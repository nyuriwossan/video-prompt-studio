// 楽曲（設計書v0.2 12章）：波形の解析、音量の山の候補、BPMのタップ、拍グリッド、音楽プロンプト工房のJSON読み込み。
// 拍の自動検出は行わない。テンポが途中で変わる曲には対応しない。
import type { AudioTrack, Marker } from '../model/types';
import { uid } from '../model/defaults';

const ms = (x: number) => Math.round(x * 1000) / 1000;

// ---------------- 波形 ----------------

export const PEAK_BUCKETS = 1200;
export const RMS_STEP = 0.1;

/** デコード済みの音声から、表示用の最大振幅（peaks）と 0.1 秒ごとの RMS を作る */
export function analyzeChannels(channels: Float32Array[], sampleRate: number): { peaks: number[]; rms: number[]; durationSec: number } {
  const len = channels[0]?.length ?? 0;
  const durationSec = len / sampleRate;
  const peaks = new Array(Math.min(PEAK_BUCKETS, Math.max(1, len))).fill(0);
  const per = len / peaks.length;
  const rmsN = Math.max(1, Math.ceil(durationSec / RMS_STEP));
  const rmsAcc = new Float64Array(rmsN);
  const rmsCnt = new Uint32Array(rmsN);
  const stepSamples = RMS_STEP * sampleRate;
  for (let i = 0; i < len; i++) {
    let v = 0;
    for (const ch of channels) v += ch[i];
    v /= channels.length;
    const a = Math.abs(v);
    const b = Math.min(peaks.length - 1, Math.floor(i / per));
    if (a > peaks[b]) peaks[b] = a;
    const r = Math.min(rmsN - 1, Math.floor(i / stepSamples));
    rmsAcc[r] += v * v;
    rmsCnt[r]++;
  }
  const rms = Array.from(rmsAcc, (s, i) => Math.round(Math.sqrt(s / Math.max(1, rmsCnt[i])) * 1000) / 1000);
  return { peaks: peaks.map((x) => Math.round(x * 1000) / 1000), rms, durationSec: ms(durationSec) };
}

/** ブラウザで音声ファイルを解析する（端末内で処理し、外部に送らない） */
export async function analyzeAudioBlob(blob: Blob): Promise<{ peaks: number[]; rms: number[]; durationSec: number }> {
  const Ctx: typeof AudioContext | undefined = (globalThis as any).AudioContext ?? (globalThis as any).webkitAudioContext;
  if (!Ctx) throw new Error('この環境では音声を解析できません');
  const ctx = new Ctx();
  try {
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    const chans: Float32Array[] = [];
    for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) chans.push(buf.getChannelData(c));
    return analyzeChannels(chans, buf.sampleRate);
  } finally {
    ctx.close?.();
  }
}

/** 音量の山の候補（推奨機能）。1秒の移動平均の極大のうち目立つものを、4秒以上離して最大8つ */
export function loudnessPeaks(rms: number[], maxCount = 8, minGapSec = 4): number[] {
  if (rms.length < 20) return [];
  const w = Math.round(1 / RMS_STEP);
  const sm = rms.map((_, i) => {
    let s = 0;
    let n = 0;
    for (let k = Math.max(0, i - w); k <= Math.min(rms.length - 1, i + w); k++) {
      s += rms[k];
      n++;
    }
    return s / n;
  });
  const mean = sm.reduce((a, b) => a + b, 0) / sm.length;
  const sd = Math.sqrt(sm.reduce((a, b) => a + (b - mean) ** 2, 0) / sm.length);
  const cand: { t: number; v: number }[] = [];
  for (let i = 1; i < sm.length - 1; i++) if (sm[i] >= sm[i - 1] && sm[i] > sm[i + 1] && sm[i] > mean + 0.5 * sd) cand.push({ t: ms(i * RMS_STEP), v: sm[i] });
  cand.sort((a, b) => b.v - a.v);
  const out: number[] = [];
  for (const c of cand) {
    if (out.length >= maxCount) break;
    if (out.every((t) => Math.abs(t - c.t) >= minGapSec)) out.push(c.t);
  }
  return out.sort((a, b) => a - b);
}

// ---------------- BPM と拍グリッド ----------------

/** タップの時刻（ミリ秒）から BPM を求める。直近8回の間隔の平均。間隔が2秒を超えたら測り直し */
export function bpmFromTaps(taps: number[]): number | null {
  const recent: number[] = [];
  for (let i = taps.length - 1; i > 0 && recent.length < 8; i--) {
    const d = taps[i] - taps[i - 1];
    if (d > 2000 || d <= 0) break;
    recent.push(d);
  }
  if (recent.length < 3) return null;
  const avg = recent.reduce((a, b) => a + b, 0) / recent.length;
  return Math.round((60000 / avg) * 10) / 10;
}

/** 楽曲内の拍の時刻（表示範囲内）。downbeat は小節の頭 */
export function beatGrid(a: Pick<AudioTrack, 'bpm' | 'beatOffset' | 'beatsPerBar'>, from: number, to: number): { t: number; downbeat: boolean }[] {
  const bpm = a.bpm?.value;
  if (!bpm || bpm <= 0) return [];
  const step = 60 / bpm;
  const out: { t: number; downbeat: boolean }[] = [];
  const k0 = Math.ceil((from - a.beatOffset) / step - 1e-9);
  for (let k = k0; ; k++) {
    const t = a.beatOffset + k * step;
    if (t > to + 1e-9) break;
    if (t >= -1e-9) out.push({ t: ms(t), downbeat: ((k % a.beatsPerBar) + a.beatsPerBar) % a.beatsPerBar === 0 });
    if (out.length > 5000) break;
  }
  return out;
}

/** 拍に吸着させる（任意。初期はオフ） */
export function snapToBeat(a: Pick<AudioTrack, 'bpm' | 'beatOffset'>, t: number): number {
  const bpm = a.bpm?.value;
  if (!bpm) return t;
  const step = 60 / bpm;
  return ms(a.beatOffset + Math.round((t - a.beatOffset) / step) * step);
}

// ---------------- 音楽プロンプト工房の JSON ----------------
// 音楽プロンプト工房（nyuriwossan/music-prompt-studio、commit 83b2736）の src/model/time.ts computeTime を読み取り専用で移植。
// 元の工房には変更を加えない。

const TEMPO_TYPICAL: Record<string, number> = { very_slow: 56, slow: 72, medium: 100, fast: 136, very_fast: 170 };
type MField<T> = { m?: string; v?: T; off?: boolean };
const mset = <T,>(f: MField<T> | undefined): f is MField<T> & { v: T } => !!f && f.m === 'set' && !f.off && f.v !== undefined && f.v !== null;

function beatsPerBarOf(meter?: string): number | null {
  if (!meter || meter === 'free') return null;
  const m = meter.match(/^(\d+)\/(\d+)$/);
  if (!m) return null;
  const n = +m[1];
  const d = +m[2];
  return d === 8 ? n / 2 : n;
}

export interface MusicSectionTime {
  name: string;
  sec: number | null;
  basis: string;
}
export interface MusicImport {
  title: string;
  sections: MusicSectionTime[];
  starts: { name: string; t: number }[];
  unknown: string[];
  bpm?: number;
  beatsPerBar?: number;
  total: number | null;
}

/** 音楽工房のプロジェクトJSONから、区間ごとの概算秒数と頭の時刻を求める（設計上の概算） */
export function readMusicStudio(text: string): MusicImport {
  let p: any;
  try {
    p = JSON.parse(text);
  } catch {
    throw new Error('JSONとして読めませんでした');
  }
  if (p?.format !== 'music-prompt-studio/project') throw new Error('音楽プロンプト工房のプロジェクトファイルではありません（format が一致しません）');
  if (typeof p.version !== 'number' || p.version > 1) throw new Error(`対応していない版です（v${p.version}）。この工房が読めるのは v1 です`);
  if (!Array.isArray(p.sections)) throw new Error('区間（sections）がありません');
  const g = p.global ?? {};
  const total: number | null = mset<number>(g.duration) ? Number(g.duration.v) : null;
  const sectionBpm = (s: any): number => {
    if (mset<number>(s?.s?.bpm)) return Number(s.s.bpm.v);
    if (mset<number>(g.bpm)) return Number(g.bpm.v);
    const feel = mset<string>(s?.s?.tempoFeel) ? s.s.tempoFeel.v : mset<string>(g.tempoFeel) ? g.tempoFeel.v : 'medium';
    return TEMPO_TYPICAL[feel] ?? 100;
  };
  const sectionMeter = (s: any): string => (mset<string>(s?.s?.meter) ? s.s.meter.v : mset<string>(g.meter) ? g.meter.v : '4/4');
  const res: MusicSectionTime[] = [];
  let fixed = 0;
  let ratioSum = 0;
  let autoCount = 0;
  for (const s of p.sections.slice(0, 200)) {
    const name = String(s?.name ?? '区間').slice(0, 60);
    const L = s?.length ?? { mode: 'auto' };
    if (L.mode === 'sec' && L.value) {
      res.push({ name, sec: Number(L.value), basis: `${L.value}秒（指定）` });
      fixed += Number(L.value);
    } else if (L.mode === 'bars' && L.value) {
      const bpb = beatsPerBarOf(sectionMeter(s));
      if (!bpb) {
        res.push({ name, sec: null, basis: '小節数指定（拍感なしのため秒換算不可）' });
        continue;
      }
      const sec = (Number(L.value) * bpb * 60) / sectionBpm(s);
      res.push({ name, sec, basis: `${L.value}小節（概算）` });
      fixed += sec;
    } else if (L.mode === 'ratio' && L.value) {
      ratioSum += Number(L.value);
      res.push({ name, sec: total ? (total * Number(L.value)) / 100 : null, basis: `全体の${L.value}%` });
    } else {
      autoCount++;
      res.push({ name, sec: null, basis: 'おまかせ' });
    }
  }
  if (total && autoCount > 0) {
    const remain = total - fixed - (total * ratioSum) / 100;
    const each = remain / autoCount;
    for (const r of res) if (r.basis === 'おまかせ') r.sec = each > 0 ? each : 0;
  }
  const starts: { name: string; t: number }[] = [];
  const unknown: string[] = [];
  let t = 0;
  let broken = false;
  for (const r of res) {
    if (broken || r.sec === null) {
      unknown.push(r.name);
      broken = true;
      continue;
    }
    starts.push({ name: r.name, t: ms(t) });
    t += r.sec;
  }
  const meter = mset<string>(g.meter) ? g.meter.v : undefined;
  return {
    title: String(g.title ?? p.name ?? '').slice(0, 100),
    sections: res.map((r) => ({ ...r, sec: r.sec === null ? null : ms(r.sec) })),
    starts,
    unknown,
    bpm: mset<number>(g.bpm) ? Number(g.bpm.v) : undefined,
    beatsPerBar: beatsPerBarOf(meter) ?? undefined,
    total,
  };
}

/** 読み込んだ区間の頭を、マーカーの「候補」として加える（確定は利用者が曲を聴いて行う） */
export function musicImportMarkers(mi: MusicImport, durationSec: number): Marker[] {
  return mi.starts
    .filter((s) => s.t <= durationSec + 1e-9)
    .map((s) => ({ id: uid('mk'), t: s.t, label: s.name, kind: 'section' as const, status: 'candidate' as const, source: 'music_studio' as const }));
}

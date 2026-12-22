// 構成の操作（設計書v0.2 5章・7章）：プリセットからの展開、尺の伸縮、同期点への合わせ込み、マーカーからのカット割り。
// どれも Project を直接書き換える関数（store.update() の中で呼ぶ）。時刻の計算は computeTimeline() に任せる。
import type { KB, Preset } from '../data/kb';
import type { Cut, Project, ShotSize, Telop } from '../model/types';
import { createCut, isSet, set, uid, valueOr } from '../model/defaults';
import { computeTimeline, ms } from '../model/timeline';
import { suggestMaterials } from './materials';
import { orderMotions, overlayStyle, recordPresetLook, releaseStyle } from './style';

const STEP = 0.5;
const MIN_CUT = 1;

/** 合計を保ったまま比例で配分し、0.5秒刻みに丸める（最大剰余法） */
export function scaleDurations(durs: number[], total: number, step = STEP, min = MIN_CUT): number[] {
  const sum = durs.reduce((a, b) => a + b, 0);
  if (!durs.length || sum <= 0) return durs.slice();
  const units = Math.round(total / step);
  const raw = durs.map((d) => (d / sum) * units);
  const minU = Math.ceil(min / step);
  const out = raw.map((r) => Math.max(minU, Math.floor(r)));
  let rest = units - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f);
  for (let k = 0; rest > 0 && k < order.length * 4; k++) {
    out[order[k % order.length].i]++;
    rest--;
  }
  // 最小尺のために超えた分は、長いカットから削る
  while (rest < 0) {
    let j = -1;
    for (let i = 0; i < out.length; i++) if (out[i] > minU && (j < 0 || out[i] > out[j])) j = i;
    if (j < 0) break;
    out[j]--;
    rest++;
  }
  return out.map((u) => ms(u * step));
}

export function telopText(kind: string, p: Project): string {
  if (kind === '名前') return p.characters[0]?.name?.trim() || '（名前）';
  if (kind === 'タイトル') return p.plan.title?.trim() || '（タイトル）';
  return `（${kind}）`;
}

/**
 * プリセットからカット列を作る。完成尺は totalSec（未指定ならプリセットの基準尺）に比例で合わせる。
 * 制作方式・優先度・試行回数は「お任せ」のまま残し、computeTimeline() が役割から決める。
 */
export function expandPreset(p: Project, kb: KB, presetId: string, totalSec?: number): { cuts: Cut[]; telops: Telop[] } {
  const preset: Preset | undefined = kb.presets.find((x) => x.id === presetId);
  if (!preset) throw new Error(`プリセット ${presetId} がありません`);
  const total = totalSec ?? preset.baseDurationSec;
  const durs = scaleDurations(
    preset.cuts.map((c) => c.sec),
    total,
  );
  const known = (id?: string) => !!id && kb.byId.has(id);
  const telops: Telop[] = [];
  const cuts = preset.cuts.map((pc, i) => {
    // 二人・集団の動作があるカットは、必要な人数を割り当てる（登録が足りなければ、足りないことを checks が知らせる）
    const need = Math.max(1, ...pc.motions.map((m) => kb.byId.get(m)?.minPeople ?? 1));
    const c = createCut({
      role: pc.role,
      label: pc.noteJa,
      durationSec: durs[i],
      subjects: pc.people === 0 ? [] : p.characters.slice(0, need).map((x) => x.id),
      shotSize: set(pc.shot as ShotSize),
      motions: pc.motions.filter(known).length ? set(orderMotions(pc.motions.filter(known), kb)) : { m: 'unset' },
      camera: known(pc.camera) ? set(pc.camera!) : { m: 'unset' },
      directions: pc.directions.filter(known).length ? set(pc.directions.filter(known)) : { m: 'unset' },
    });
    if (pc.method === 'still' || pc.method === 'title' || pc.method === 'video') c.method = set(pc.method);
    recordPresetLook(c, kb);
    if (pc.telop) {
      const inset = kb.defaults.telop?.insetSec ?? 0.3;
      telops.push({
        id: uid('tl'),
        kind: pc.telop === 'タイトル' ? 'title' : 'effect',
        text: telopText(pc.telop, p),
        anchorCutId: c.id,
        startSec: inset,
        endSec: ms(Math.max(inset + 0.5, durs[i] - inset)),
        position: pc.role === 'title' ? 'center' : 'lower_safe',
        offsetPct: 0,
        styleId: pc.telop === 'タイトル' ? set('title') : { m: 'auto' },
      });
    }
    return c;
  });
  return { cuts, telops };
}

/** カットを作り直すと消えるもの（確認画面に出す）。画像と楽曲そのものは「素材」に残る */
export function replaceLoss(p: Project): string[] {
  const out: string[] = [];
  const frames = p.cuts.reduce((a, c) => a + (c.startFrame?.assetId ? 1 : 0) + (c.endFrame?.assetId ? 1 : 0), 0);
  const refs = p.cuts.reduce((a, c) => a + c.refs.length, 0);
  const results = p.cuts.reduce((a, c) => a + c.results.length, 0);
  const free = p.cuts.filter((c) => c.freeJa?.trim() || c.freeEn?.trim() || c.beats?.length || c.avoid.length).length;
  const mats = p.materialPlan.filter((m) => m.scope === 'cut' && m.manual).length;
  out.push(`カット${p.cuts.length}個の設定（尺・動き・カメラ・映る人物など）`);
  const speech = p.cuts.filter((c) => c.speech?.text.trim()).length;
  const subs = p.telops.filter((t) => t.speechOf).length;
  if (speech) out.push(`セリフ・ナレーション${speech}件`);
  if (p.telops.length) out.push(`テロップ${p.telops.length}個${subs ? `（うちセリフ字幕${subs}個）` : ''}`);
  if (frames) out.push(`開始・終了フレームの割り当て${frames}か所`);
  if (refs) out.push(`カットごとの参照資料の割り当て${refs}か所`);
  if (free) out.push(`自由入力・時間の区切り・避けたいこと（${free}カット分）`);
  if (results) out.push(`結果の記録${results}件`);
  if (p.audio?.syncPoints.length) out.push(`楽曲の同期点${p.audio.syncPoints.length}か所`);
  if (mats) out.push(`カットごとの必要素材に付けた状態${mats}件`);
  return out;
}

/** カットを作り直したあとの後始末：なくなったカットを指す必要素材・許可・同期点を残さない */
export function afterReplaceCuts(p: Project, kb: KB): void {
  const ids = new Set(p.cuts.map((c) => c.id));
  if (p.materialPlan.length) p.materialPlan = suggestMaterials({ ...p, materialPlan: p.materialPlan.filter((m) => m.scope === 'shared') }, kb);
  p.output.allowOverLimit = p.output.allowOverLimit.filter((id) => ids.has(id));
  p.acks = p.acks.filter((k) => k.endsWith(':-') || ids.has(k.slice(k.lastIndexOf(':') + 1)));
}

/** プリセットを適用する（既存のカットとテロップを置き換える） */
export function applyPreset(p: Project, kb: KB, presetId: string): void {
  const total = isSet(p.plan.durationSec) ? p.plan.durationSec.v : undefined;
  const style = p.plan.style?.id;
  releaseStyle(p, kb);
  const { cuts, telops } = expandPreset(p, kb, presetId, total);
  p.plan.presetId = set(presetId);
  if (!total) p.plan.durationSec = set(kb.presets.find((x) => x.id === presetId)!.baseDurationSec);
  p.cuts = cuts;
  p.telops = telops;
  if (p.audio) p.audio.syncPoints = [];
  p.production.trialCutIds = { m: 'auto' };
  // 選んでいる演出スタイルは、新しいカットに重ね直す
  if (style && kb.styleById.has(style)) overlayStyle(p, kb, style);
  afterReplaceCuts(p, kb);
}

/** 各カットの尺を、合計が企画の尺（または指定値）になるよう比例で揃える。重なり（ディゾルブ）も考慮する */
export function fitToTotal(p: Project, kb: KB, total?: number): void {
  const target = total ?? valueOr(p.plan.durationSec, 0);
  if (!target || !p.cuts.length) return;
  const tl = computeTimeline(p, kb);
  const overlapSum = tl.cuts.reduce((a, c) => a + c.overlap, 0);
  const durs = scaleDurations(
    p.cuts.map((c) => c.durationSec),
    target + overlapSum,
  );
  p.cuts.forEach((c, i) => (c.durationSec = durs[i]));
  // カットに付いたテロップは相対秒なので、カットより長くならないよう縮める
  for (const t of p.telops) {
    const c = p.cuts.find((x) => x.id === t.anchorCutId);
    if (c && t.endSec > c.durationSec) {
      t.endSec = ms(Math.max(0.5, c.durationSec - (kb.defaults.telop?.insetSec ?? 0.3)));
      if (t.startSec >= t.endSec) t.startSec = 0;
    }
  }
}

/** 楽曲内の秒 → 完成映像上の秒 */
export function songToVideo(p: Project, t: number): number {
  const a = p.audio;
  if (!a) return t;
  return ms(a.bgmAt + (t - a.useFrom));
}
export function videoToSong(p: Project, t: number): number {
  const a = p.audio;
  if (!a) return t;
  return ms(a.useFrom + (t - a.bgmAt));
}

/**
 * 同期点に合わせる：「このマーカーでこのカットを始める」を満たすよう、直前のカットの尺を伸び縮みさせる。
 * 確定していないマーカーは使わない。合わせられなかったものは理由を返す。
 */
export function alignToSyncPoints(p: Project, kb: KB): string[] {
  const msgs: string[] = [];
  const a = p.audio;
  if (!a) return msgs;
  const pts = a.syncPoints
    .map((sp) => ({ sp, m: a.markers.find((m) => m.id === sp.markerId), idx: p.cuts.findIndex((c) => c.id === sp.cutId) }))
    .filter((x) => x.m && x.idx >= 0)
    .sort((x, y) => x.idx - y.idx);
  for (const { m, idx } of pts) {
    if (m!.status !== 'confirmed') {
      msgs.push(`「${m!.label}」は候補のままなので合わせませんでした（確定してから使えます）`);
      continue;
    }
    const target = songToVideo(p, m!.t);
    if (idx === 0) {
      if (Math.abs(target) > 0.05) msgs.push(`カット1は0秒から始まるため、「${m!.label}」（${target}秒）には合わせられません。BGMの開始位置で調整してください`);
      continue;
    }
    const tl = computeTimeline(p, kb);
    const diff = ms(target - tl.cuts[idx].start);
    if (Math.abs(diff) < 0.01) continue;
    const prev = p.cuts[idx - 1];
    const next = ms(prev.durationSec + diff);
    if (next < 0.5) {
      msgs.push(`カット${idx + 1}を「${m!.label}」に合わせると、カット${idx}が0.5秒未満になるため合わせませんでした`);
      continue;
    }
    prev.durationSec = next;
  }
  return msgs;
}

/** 同期点のずれを調べる（computeTimeline の検査に加える） */
export function syncIssues(p: Project, kb: KB): { cutId: string; label: string; diff: number }[] {
  const a = p.audio;
  if (!a) return [];
  const tl = computeTimeline(p, kb);
  const out: { cutId: string; label: string; diff: number }[] = [];
  for (const sp of a.syncPoints) {
    const m = a.markers.find((x) => x.id === sp.markerId);
    const c = tl.cuts.find((x) => x.id === sp.cutId);
    if (!m || !c) continue;
    const diff = ms(c.start - songToVideo(p, m.t));
    if (Math.abs(diff) > 0.05) out.push({ cutId: c.id, label: m.label, diff });
  }
  return out;
}

/**
 * 確定したマーカーでカットを割る（モードC）。BGMの使用区間を完成映像とし、マーカーの位置をカットの境にする。
 * 既存のカットは置き換える。各境に同期点を付ける。
 */
export function cutsFromMarkers(p: Project, kb: KB): void {
  const a = p.audio;
  if (!a) throw new Error('楽曲が登録されていません');
  const style = p.plan.style?.id;
  releaseStyle(p, kb);
  const len = ms(a.useTo - a.useFrom);
  const pts = a.markers
    .filter((m) => m.status === 'confirmed')
    .map((m) => ({ m, t: ms(m.t - a.useFrom) }))
    .filter((x) => x.t > 0.5 && x.t < len - 0.5)
    .sort((x, y) => x.t - y.t);
  const bounds = [0, ...pts.map((x) => x.t), len];
  const chara = p.characters[0];
  const cuts: Cut[] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const d = ms(bounds[i + 1] - bounds[i]);
    if (d < 0.5) continue;
    cuts.push(createCut({ durationSec: d, subjects: chara ? [chara.id] : [], label: i === 0 ? '冒頭' : pts[i - 1]?.m.label }));
  }
  if (!cuts.length) cuts.push(createCut({ durationSec: Math.max(1, len), subjects: chara ? [chara.id] : [] }));
  p.cuts = cuts;
  p.telops = p.telops.filter((t) => !t.anchorCutId);
  a.bgmAt = 0;
  a.syncPoints = pts
    .map((x, i) => ({ id: uid('sp'), markerId: x.m.id, cutId: cuts[i + 1]?.id }))
    .filter((x) => !!x.cutId) as { id: string; markerId: string; cutId: string }[];
  p.plan.durationSec = set(len);
  p.production.trialCutIds = { m: 'auto' };
  // 選んでいる演出スタイルは、新しいカットに重ね直す
  if (style && kb.styleById.has(style)) overlayStyle(p, kb, style);
  afterReplaceCuts(p, kb);
}

/** カットの複製（結果記録は引き継がない） */
export function duplicateCut(c: Cut): Cut {
  const copy: Cut = structuredClone(c);
  copy.id = uid('cut');
  copy.results = [];
  copy.genUnitId = undefined;
  return copy;
}

/** i 番目のカットを複製して次に入れる。セリフと、連動している字幕も一緒に複製する */
export function duplicateCutAt(d: Project, i: number): void {
  const src = d.cuts[i];
  const copy = duplicateCut(src);
  d.cuts.splice(i + 1, 0, copy);
  const sub = d.telops.find((t) => t.speechOf === src.id);
  if (sub) d.telops.push({ ...structuredClone(sub), id: uid('tl'), speechOf: copy.id, anchorCutId: copy.id });
}

/** まとめて生成：i 番目のカットを前のカットと同じ生成単位にする／外す */
export function setJoinPrev(d: Project, i: number, on: boolean) {
  const c = d.cuts[i];
  const prev = d.cuts[i - 1];
  if (!c || !prev) return;
  if (on) {
    const id = prev.genUnitId ?? uid('gu');
    prev.genUnitId = id;
    const old = c.genUnitId;
    c.genUnitId = id;
    // 後ろに同じ単位が続いていたら一緒に移す
    for (let k = i + 1; k < d.cuts.length && old && d.cuts[k].genUnitId === old; k++) d.cuts[k].genUnitId = id;
  } else {
    // 前のカットとの間で単位を分ける（このカット以降の同じ単位は新しい単位になる）
    const old = c.genUnitId;
    const rest = uid('gu');
    for (let k = i; k < d.cuts.length && old && d.cuts[k].genUnitId === old; k++) d.cuts[k].genUnitId = rest;
  }
  // 1カットだけになった単位は解除する
  const count = new Map<string, number>();
  for (const x of d.cuts) if (x.genUnitId) count.set(x.genUnitId, (count.get(x.genUnitId) ?? 0) + 1);
  for (const x of d.cuts) if (x.genUnitId && count.get(x.genUnitId) === 1) x.genUnitId = undefined;
}

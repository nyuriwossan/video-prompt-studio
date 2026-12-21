// 簡易プレビューの見た目と音量の計算（純粋関数）
import type { Project } from '../model/types';
import type { Timeline, TimelineCut } from '../model/timeline';

/** 上下のUIセーフゾーン（画面の高さに対する%）。縦型は第三者解説の目安（上10〜15%・下20〜25%）の中央をとる */
export function safeZone(aspect: string): { top: number; bottom: number; basisJa: string } {
  if (aspect === '9:16') return { top: 12.5, bottom: 22.5, basisJa: '縦型の目安（第三者解説：上10〜15%・下20〜25%の中央値）' };
  if (aspect === '4:5') return { top: 8, bottom: 12, basisJa: '工房独自の目安' };
  return { top: 5, bottom: 8, basisJa: '工房独自の目安' };
}

/** 音量を変えられる端末か（iPhoneのSafariは audio.volume を無視する） */
export function canSetVolume(): boolean {
  try {
    const a = new Audio();
    a.volume = 0.5;
    return Math.abs(a.volume - 0.5) < 0.01;
  } catch {
    return false;
  }
}

export interface Frame {
  cur: TimelineCut | undefined;
  next: TimelineCut | undefined;
  /** 次のカットの不透明度（ディゾルブ中） */
  mix: number;
  /** 色のかぶせ（フェード） */
  cover: { color: string; a: number } | null;
  /** カット内の経過（0〜1） */
  prog: number;
}

/** 時刻 t の見た目を決める（純粋関数・テスト対象） */
export function frameAt(tl: Timeline, t: number): Frame {
  const cuts = tl.cuts;
  let i = cuts.findIndex((c) => t >= c.start && t < c.end);
  if (i < 0) i = t >= tl.total ? cuts.length - 1 : 0;
  // ディゾルブの重なりでは後ろのカットが始まっているので、前のカットを主にする
  if (i > 0 && cuts[i - 1].overlap > 0 && t < cuts[i - 1].end) i = i - 1;
  const cur = cuts[i];
  const next = cuts[i + 1];
  if (!cur) return { cur, next, mix: 0, cover: null, prog: 0 };
  const prog = Math.max(0, Math.min(1, (t - cur.start) / Math.max(0.01, cur.D)));
  let mix = 0;
  let cover: Frame['cover'] = null;
  if (next && cur.overlap > 0 && t >= next.start) mix = Math.min(1, (t - next.start) / cur.overlap);
  const fadeColor = (k: string) => (k === 'fade_white' ? '#fff' : '#000');
  if ((cur.transition === 'fade_black' || cur.transition === 'fade_white') && cur.transitionSec > 0) {
    const half = cur.transitionSec / 2;
    if (t > cur.end - half) cover = { color: fadeColor(cur.transition), a: Math.min(1, (t - (cur.end - half)) / half) };
  }
  const prev = cuts[i - 1];
  if (prev && (prev.transition === 'fade_black' || prev.transition === 'fade_white') && prev.transitionSec > 0) {
    const half = prev.transitionSec / 2;
    if (t < cur.start + half) cover = { color: fadeColor(prev.transition), a: Math.max(0, 1 - (t - cur.start) / half) };
  }
  // 冒頭のフェードイン
  if (tl.opening && t < tl.opening.sec) cover = { color: fadeColor(tl.opening.kind), a: Math.max(0, 1 - t / tl.opening.sec) };
  return { cur, next, mix, cover, prog };
}

/** BGMの音量（フェードイン・アウト） */
export function bgmGain(p: Project, t: number, fadeIn: number, fadeOut: number): number {
  const a = p.audio;
  if (!a) return 0;
  const len = a.useTo - a.useFrom;
  const s = t - a.bgmAt;
  if (s < 0 || s > len) return 0;
  let g = 1;
  if (fadeIn > 0) g = Math.min(g, s / fadeIn);
  if (fadeOut > 0) g = Math.min(g, (len - s) / fadeOut);
  return Math.max(0, Math.min(1, g));
}


/** 時刻 t に表示するテロップ（p.telops の添字） */
export function telopsAt(tl: Timeline, texts: string[], t: number): number[] {
  const out: number[] = [];
  tl.telops.forEach((x, k) => {
    if (texts[k] && t >= x.start && t < x.end) out.push(k);
  });
  return out;
}

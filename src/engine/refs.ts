// 参照素材と添付順（設計書 v0.2.2 追補）。
// - 外見の参照資料はキャラクターに紐付け、そのキャラが登場するすべてのカット（生成単位）に引き継ぐ。
// - 1回の生成依頼に添付する画像は「開始フレーム → 中間フレーム → 終了フレーム → 参照資料」の順に並べ、
//   その順番で @Image1 から番号を振る（公式：種類ごとに添付順で1から、大文字小文字を区別）。
import type { KB } from '../data/kb';
import type { AssetRef, CutRef, Project, RefRole } from '../model/types';
import { computeTimeline, type TimelineCut } from '../model/timeline';

/** カットで使う参照（カット単位の refs ＋ 登場キャラの外見の参照資料）。開始・終了フレームと重複するものは除く */
export function effectiveRefs(p: Project, cutIndex: number): CutRef[] {
  const c = p.cuts[cutIndex];
  if (!c) return [];
  const frames = new Set([c.startFrame?.assetId, c.endFrame?.assetId].filter(Boolean) as string[]);
  const out: CutRef[] = [];
  const seen = new Set<string>();
  const push = (r: CutRef) => {
    if (frames.has(r.assetId) || seen.has(r.assetId)) return;
    if (!p.assetRefs.some((a) => a.id === r.assetId)) return;
    seen.add(r.assetId);
    out.push(r);
  };
  for (const r of c.refs) push(r);
  for (const chId of c.subjects) {
    const ch = p.characters.find((x) => x.id === chId);
    for (const id of ch?.refAssetIds ?? []) push({ assetId: id, role: 'identity', characterId: chId });
  }
  return out;
}

export type AttachRole = 'start_frame' | 'intermediate' | 'end_frame' | RefRole;

export interface Attachment {
  /** 添付の順番（1から）。@Image{n} の n と同じ */
  n: number;
  tag: string;
  assetId: string;
  asset: AssetRef;
  role: AttachRole;
  /** 中間フレームの目標時刻（生成クリップ内の秒） */
  atSec?: number;
  cutId?: string;
  characterId?: string;
}

export const ATTACH_ROLE_JA: Record<AttachRole, string> = {
  start_frame: '開始フレーム（このクリップの1コマ目）',
  intermediate: '中間フレーム（途中の目標の状態）',
  end_frame: '終了フレーム（このクリップの最後の状態）',
  identity: '外見の参照資料',
  outfit: '衣装の参照資料',
  background: '背景の参照資料',
  style: '画風の参照資料',
  expression: '表情の参照資料',
};

/**
 * 1回の生成依頼（生成単位）に添付する画像の並び。
 * unitCuts は同じ生成単位のカット（先頭から順）。開始フレームは先頭のカット、終了フレームは最後のカットのもの。
 */
export function attachmentsForUnit(p: Project, unitCuts: TimelineCut[]): Attachment[] {
  const list: Omit<Attachment, 'n' | 'tag'>[] = [];
  const seen = new Set<string>();
  const asset = (id?: string) => (id ? p.assetRefs.find((a) => a.id === id && a.kind === 'image') : undefined);
  const add = (id: string | undefined, role: AttachRole, extra: Partial<Attachment> = {}) => {
    const a = asset(id);
    if (!a || seen.has(a.id)) return;
    seen.add(a.id);
    list.push({ assetId: a.id, asset: a, role, ...extra });
  };
  const head = p.cuts[unitCuts[0].index];
  const last = p.cuts[unitCuts[unitCuts.length - 1].index];
  add(head.startFrame?.assetId, 'start_frame', { cutId: head.id });
  // 中間フレーム：各カットの時間の区切りに付けた画像（生成クリップ内の時刻に換算）
  for (const tc of unitCuts) {
    const c = p.cuts[tc.index];
    for (const b of c.beats ?? []) if (b.assetId) add(b.assetId, 'intermediate', { cutId: c.id, atSec: (tc.useIn ?? 0) + b.from });
    if (tc !== unitCuts[0]) add(c.startFrame?.assetId, 'intermediate', { cutId: c.id, atSec: tc.useIn ?? 0 });
  }
  add(last.endFrame?.assetId, 'end_frame', { cutId: last.id });
  for (const tc of unitCuts) for (const r of effectiveRefs(p, tc.index)) add(r.assetId, r.role, { cutId: p.cuts[tc.index].id, characterId: r.characterId });
  return list.map((x, i) => ({ ...x, n: i + 1, tag: `@Image${i + 1}` }));
}

/** 生成単位ごとのカットの並び（動画生成のカットだけ） */
export function unitsOf(p: Project, kb: KB): TimelineCut[][] {
  const tl = computeTimeline(p, kb);
  const m = new Map<string, TimelineCut[]>();
  for (const c of tl.cuts) {
    if (c.method !== 'video') continue;
    const arr = m.get(c.unitId) ?? [];
    arr.push(c);
    m.set(c.unitId, arr);
  }
  return [...m.values()];
}

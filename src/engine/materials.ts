// 必要素材の提案（設計書v0.2 9章）。① カットごとの洗い出し → ② サービスの仕様による調整 → ③ 手持ち素材との照合。
// まとめてよいのは共通素材（種類・キャラ・属性がすべて一致するもの）だけ。カット固有素材は自動ではまとめない。
// 三面図は常に任意（設定資料）。手持ちで足りる項目は「作る」に入れない。
import type { KB } from '../data/kb';
import type { AssetRef, Character, MaterialItem, MaterialType, Project, ShotSize } from '../model/types';
import { computeTimeline } from '../model/timeline';
import { isSet, valueOr } from '../model/defaults';
import { cutContext } from './elements';
import { resolveAspect } from '../model/timeline';
import { sheetInputFrom, sheetPrompts } from './refsheet';

export const MATERIAL_JA: Record<MaterialType, string> = {
  base: '基本立ち絵', three_view: '三面図・設定画', front: '正面', side: '側面', back: '背面', full_body: '全身', upper_body: '上半身', face: '顔アップ',
  expression: '表情差分', pose: 'ポーズ（全身）', costume: '衣装・小物の詳細', background: '背景', group: '集合絵', storyboard: '絵コンテ',
  start_frame: '開始フレーム', end_frame: '終了フレーム', still_image: '静止画演出の画像', title_background: 'タイトル背景', other: 'その他',
};
export const PRIORITY_JA = { required: '必須', recommended: '推奨', optional: '任意' } as const;
export const STATUS_JA = { suggested: '未定', have: '手持ちで足りる', make: '作る', skip: '使わない' } as const;

const SHOT_JA: Record<ShotSize, string> = { wide: '引き（全景）', full: '全身', upper: '上半身', closeup: '顔アップ', detail: '細部の寄り' };
const SHOT_EN: Record<ShotSize, string> = { wide: 'wide shot', full: 'full-body shot', upper: 'medium shot from the waist up', closeup: 'close-up of the face', detail: 'detail close-up' };
const OUTFIT_WORDS = /衣装|服|ドレス|コート|制服|小物|アクセ|髪飾り|剣|刀|帽子|リボン|眼鏡|outfit|dress|coat|uniform|ribbon|hat|sword|glasses|accessor/i;

function needsOf(p: Project, kb: KB, i: number): Set<string> {
  const ctx = cutContext(p, kb, i);
  const s = new Set<string>();
  for (const d of [...ctx.motions, ...(ctx.camera ? [ctx.camera] : []), ...ctx.directions]) for (const n of d.needs) s.add(n);
  return s;
}

function key(parts: (string | undefined)[]): string {
  return 'mt_' + parts.map((x) => x ?? '-').join('|').replace(/[^A-Za-z0-9_|\-]/g, '').slice(0, 70);
}

interface Draft extends Omit<MaterialItem, 'status'> {
  status?: MaterialItem['status'];
}

/** ① と ② ：規則から素材を洗い出す */
export function draftMaterials(p: Project, kb: KB): Draft[] {
  const tl = computeTimeline(p, kb);
  const svc = kb.serviceById.get(p.output.target);
  const out = new Map<string, Draft>();
  const shared = (type: MaterialType, ch: Character | undefined, rule: string, priority: Draft['priority'], reasonJa: string, cutId: string, compositionJa: string) => {
    const id = key(['s', type, ch?.id]);
    const cur = out.get(id);
    if (cur) {
      if (!cur.cutIds.includes(cutId)) cur.cutIds.push(cutId);
      if (!cur.ruleIds.includes(rule)) cur.ruleIds.push(rule);
      if (rank(priority) > rank(cur.priority)) cur.priority = priority;
      return;
    }
    out.set(id, { id, scope: 'shared', type, characterId: ch?.id, attrs: {}, priority, reasonJa, compositionJa, cutIds: [cutId], ruleIds: [rule] });
  };
  const perCut = (type: MaterialType, cutId: string, role: Draft['role'], rule: string, priority: Draft['priority'], reasonJa: string, compositionJa: string, characterId?: string) => {
    const id = key(['c', type, cutId]);
    if (out.has(id)) return;
    out.set(id, { id, scope: 'cut', type, cutId, role, characterId, attrs: {}, priority, reasonJa, compositionJa, cutIds: [cutId], ruleIds: [rule] });
  };
  p.cuts.forEach((c, i) => {
    const rc = tl.cuts[i];
    const chars = c.subjects.map((id) => p.characters.find((x) => x.id === id)).filter(Boolean) as Character[];
    const needs = needsOf(p, kb, i);
    const shot = valueOr(c.shotSize, 'upper' as ShotSize);
    const comp = cutComposition(p, kb, i);
    for (const ch of chars) shared('base', ch, 'R01', 'required', '登場するキャラの同一性の基準になる（衣装ごとに1枚）', c.id, `${ch.name || 'キャラクター'}の基本立ち絵。正面、全身、無地に近い背景`);
    if (rc.method === 'video' && rc.unitHead) perCut('start_frame', c.id, 'start_frame', 'R02', 'required', '動画生成の1コマ目。構図・画風・光はこの絵で決まる', comp, chars[0]?.id);
    if (rc.method === 'still') perCut('still_image', c.id, 'still_image', 'R02s', 'required', '静止画演出で見せる画像', comp, chars[0]?.id);
    if (rc.method === 'title') perCut('title_background', c.id, 'title_background', 'R02t', 'recommended', '文字を置く余白のある背景。凝った文字は作品紹介画像工房で作れます', `${SHOT_JA[shot]}。中央か下側に文字を置ける余白を残す`);
    if (rc.method === 'video' && (shot === 'closeup' || needs.has('face'))) for (const ch of chars) shared('face', ch, 'R03', 'required', '全身絵の切り抜きでは顔が粗くなりやすい', c.id, `${ch.name || 'キャラクター'}の顔が大きく描かれた絵`);
    if (needs.has('side') || needs.has('back'))
      for (const ch of chars) {
        shared('side', ch, 'R04', 'recommended', '振り返り・回転・オービットで見える面が変わる', c.id, `${ch.name || 'キャラクター'}の側面`);
        shared('back', ch, 'R04', 'recommended', '振り返り・回転・オービットで見える面が変わる', c.id, `${ch.name || 'キャラクター'}の背面`);
      }
    if (needs.has('end_frame') && rc.method === 'video') {
      const endOk = svc?.endFrame?.value !== false;
      perCut('end_frame', c.id, 'end_frame', 'R04e', endOk ? 'recommended' : 'optional', endOk ? '動きや表情の到達点を固定する' : '動きや表情の到達点（このサービスは終了フレームを使えないと確認されているため、絵コンテの確認用）', `${comp}の、動きが終わったときの状態`, chars[0]?.id);
    }
    if (needs.has('full_body')) perCut('pose', c.id, 'storyboard', 'R05', 'recommended', '全身の開始ポーズと決めポーズ', `${chars[0]?.name || 'キャラクター'}の全身。動き出しのポーズ`, chars[0]?.id);
    if (chars.length >= 2) perCut('group', c.id, 'start_frame', 'R07', 'required', '人数が分かる集合絵。参照画像には対象キャラを必ず明記', `${chars.map((x) => x.name || 'キャラクター').join('と')}が一緒に写る絵`);
    if (chars.length === 0) shared('background', undefined, 'R08', 'recommended', '人物なしのカットや、同じ場所に戻るカット', c.id, `${c.label || '場所'}の背景単体`);
    for (const ch of chars) if (ch.mustKeep.some((k) => OUTFIT_WORDS.test(k.text))) shared('costume', ch, 'R09', 'optional', '同一性の決め手になる衣装・小物', c.id, `${ch.name || 'キャラクター'}の衣装・小物の詳細`);
  });
  // R11：三面図だけを持っているキャラには、方向別の個別画像を推奨（三面図そのものは任意）
  for (const ch of p.characters) {
    const mine = p.assetRefs.filter((a) => a.kind === 'image' && a.characterId === ch.id);
    const hasSheet = mine.some((a) => a.type === 'three_view');
    const hasDir = mine.some((a) => ['front', 'side', 'back'].includes(a.type));
    const used = p.cuts.some((c) => c.subjects.includes(ch.id));
    if (hasSheet && !hasDir && used)
      for (const t of ['front', 'side', 'back'] as MaterialType[]) {
        const id = key(['s', t, ch.id]);
        if (!out.has(id)) out.set(id, { id, scope: 'shared', type: t, characterId: ch.id, attrs: {}, priority: 'recommended', reasonJa: '三面図は設定資料。生成には方向別の個別画像が扱いやすい（三面図から切り分けても作れます）', compositionJa: `${ch.name || 'キャラクター'}の${MATERIAL_JA[t]}（1枚に1体）`, cutIds: [], ruleIds: ['R11'] });
      }
  }
  return [...out.values()];
}

function rank(p: Draft['priority']): number {
  return p === 'required' ? 3 : p === 'recommended' ? 2 : 1;
}

/** カットの構図の説明（日本語） */
export function cutComposition(p: Project, kb: KB, i: number): string {
  const c = p.cuts[i];
  const ctx = cutContext(p, kb, i);
  const shot = isSet(c.shotSize) ? SHOT_JA[c.shotSize.v] : '';
  const who = ctx.chara?.name?.trim() || (c.subjects.length ? 'キャラクター' : '人物なし');
  const motion = ctx.motions.filter((m) => m.role !== 'timing')[0];
  return [`カット${i + 1}`, c.label, who, shot, motion ? `「${motion.nameJa}」の動き出し` : ''].filter(Boolean).join('・');
}

/** ③ 手持ち素材との照合。共通素材は種類とキャラが一致すれば「手持ちで足りる」。カット固有素材はそのカットで使っている素材だけ */
export function matchHave(p: Project, d: Draft): AssetRef | undefined {
  const imgs = p.assetRefs.filter((a) => a.kind === 'image');
  if (d.scope === 'cut') {
    const c = p.cuts.find((x) => x.id === d.cutId);
    if (!c) return undefined;
    const id = d.role === 'end_frame' ? c.endFrame?.assetId : d.role === 'start_frame' || d.role === 'still_image' || d.role === 'title_background' ? c.startFrame?.assetId : undefined;
    return imgs.find((a) => a.id === id);
  }
  const sameType = (a: AssetRef) =>
    a.type === d.type || (d.type === 'base' && ['base', 'full_body', 'front'].includes(a.type)) || (d.type === 'face' && a.type === 'face');
  return imgs.find((a) => sameType(a) && (d.characterId ? a.characterId === d.characterId : !a.characterId));
}

/** 提案を作り直し、利用者が決めた状態（作る・使わない・手持ち）は引き継ぐ */
export function suggestMaterials(p: Project, kb: KB): MaterialItem[] {
  const prev = new Map(p.materialPlan.map((m) => [m.id, m]));
  const drafts = draftMaterials(p, kb);
  const items: MaterialItem[] = drafts.map((d) => {
    const have = matchHave(p, d);
    const old = prev.get(d.id);
    let status: MaterialItem['status'] = have ? 'have' : 'suggested';
    let assetId = have?.id;
    if (old && old.manual) {
      status = old.status;
      assetId = old.assetId ?? assetId;
    }
    return { ...d, status, assetId, manual: old?.manual };
  });
  // 利用者が手で足した項目は残す
  for (const m of p.materialPlan) if (m.manual && !items.some((x) => x.id === m.id) && m.ruleIds.includes('manual')) items.push(m);
  return items.sort((a, b) => (a.scope === b.scope ? rank(b.priority) - rank(a.priority) : a.scope === 'shared' ? -1 : 1));
}

/** 作る素材（手持ちで足りず、使わないと決めていないもの） */
export function toMake(items: MaterialItem[]): MaterialItem[] {
  return items.filter((m) => m.status === 'make' || (m.status === 'suggested' && m.priority !== 'optional'));
}

// ---------------- 画像生成プロンプト ----------------

export interface ImagePrompt {
  item: MaterialItem;
  ja: string;
  en: string;
  tags: string;
  /** 日本語のため、英語のプロンプトに入れられなかった内容 */
  omitted: string[];
}

const TYPE_EN: Partial<Record<MaterialType, string>> = {
  base: 'standing full-body character reference, front view, plain light background',
  front: 'front view, full body, plain background, single character',
  side: 'side view (profile), full body, plain background, single character',
  back: 'back view, full body, plain background, single character',
  face: 'close-up portrait of the face, clear eyes, looking at the viewer',
  costume: 'detailed view of the outfit and accessories, plain background',
  background: 'background art only, no people',
  group: 'group shot with every character clearly visible',
  pose: 'full-body dynamic starting pose',
  start_frame: 'key frame of the scene',
  end_frame: 'key frame showing the final state of the motion',
  still_image: 'illustration for a slow pan-and-zoom shot',
  title_background: 'background with empty space for title text, no letters',
};

/** 作る素材の画像生成プロンプト（自然文・タグ列、日英）。文字は描かせない */
export function imagePrompts(p: Project, kb: KB, items: MaterialItem[]): ImagePrompt[] {
  const aspect = resolveAspect(p);
  const style = isSet(p.plan.styleNote) ? p.plan.styleNote.v.trim() : '';
  return items.map((item) => {
    const ch = p.characters.find((x) => x.id === item.characterId);
    const keep = (ch?.mustKeep ?? []).filter((k) => k.text.trim()).map((k) => k.text.trim());
    const cutIdx = item.cutId ? p.cuts.findIndex((c) => c.id === item.cutId) : -1;
    const c = cutIdx >= 0 ? p.cuts[cutIdx] : undefined;
    const shot = c && isSet(c.shotSize) ? c.shotSize.v : undefined;
    const name = ch?.name?.trim() || (ch ? 'キャラクター' : '');
    // 三面図と表情差分は、リファレンスシートと同じプロンプトを使う
    if (item.type === 'three_view' || item.type === 'expression') {
      const s = sheetPrompts(sheetInputFrom(p, ch, item.type === 'three_view' ? 'turnaround' : 'expression'));
      return { item, ja: s.ja, en: s.en, tags: s.tags, omitted: s.omitted };
    }
    const omitted = [...keep, style].filter((t) => t && /[\u3040-\u30ff\u3400-\u9fff]/.test(t));
    const ja = [
      `${MATERIAL_JA[item.type]}の画像を1枚。`,
      name ? `${name}を描く。` : '',
      keep.length ? `次は必ず同じにする：${keep.join('、')}。` : '',
      item.compositionJa ? `構図：${item.compositionJa}。` : '',
      shot ? `画角：${SHOT_JA[shot]}。` : '',
      style ? `画風：${style}。` : '',
      `比率：${item.scope === 'shared' ? '素材に合う比率（立ち絵は縦長）' : aspect}。`,
      c && !c.subjects.length ? '人物は描かず、場所と物だけを描く。' : '',
      '画像の中に文字は入れない。',
    ].join('');
    const enParts = [
      TYPE_EN[item.type] ?? 'illustration',
      ch?.descEn?.trim(),
      keep.filter((k) => !/[\u3040-\u30ff\u3400-\u9fff]/.test(k)).join(', '),
      shot ? SHOT_EN[shot] : '',
      style && !/[\u3040-\u30ff\u3400-\u9fff]/.test(style) ? style : '',
      c && !c.subjects.length ? 'scenery and objects only, no people' : '',
      item.scope === 'cut' ? `aspect ratio ${aspect}` : '',
      'no text, no letters, no watermark',
    ].filter(Boolean);
    const en = enParts.join(', ') + '.';
    const tags = enParts
      .join(', ')
      .split(/,\s*/)
      .map((t) => t.trim())
      .filter(Boolean)
      .join(', ');
    return { item, ja, en, tags, omitted };
  });
}

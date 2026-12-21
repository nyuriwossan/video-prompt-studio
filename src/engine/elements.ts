// 1カットのプロンプト要素を、優先度つきで組み立てる（設計書10章）。
// 優先度：locked（利用者が鍵を掛けた固定要素・画風）／P0 は文字数調整で削らない。P3→P2→P1 の順に削る。
import type { KB, DictItem } from '../data/kb';
import type { Character, Cut, Project } from '../model/types';
import { isSet, valueOr } from '../model/defaults';

export type Pri = 'locked' | 'P0' | 'P1' | 'P2' | 'P3';
export interface El {
  key: string;
  pri: Pri;
  en: string;
  ja: string;
  /** 英文に日本語が混じる（翻訳していない自由入力など） */
  untranslated?: boolean;
  /** 意味の印。同じ印の要素は最初の1つだけ残す（例：固定カメラと「カメラが動く」の言い換え） */
  sem?: string;
}

export interface Pron {
  S: string;
  s: string;
  P: string;
  p: string;
  o: string;
}

export function pronounsFor(ch: Character | undefined): Pron {
  const name = ch?.nameEn?.trim();
  switch (ch?.pronoun) {
    case 'he':
      return { S: 'He', s: 'he', P: 'His', p: 'his', o: 'him' };
    case 'neutral':
      return { S: 'The character', s: 'the character', P: "The character's", p: "the character's", o: 'the character' };
    case 'name':
      if (name) return { S: name, s: name, P: `${name}'s`, p: `${name}'s`, o: name };
      return { S: 'The character', s: 'the character', P: "The character's", p: "the character's", o: 'the character' };
    default:
      return { S: 'She', s: 'she', P: 'Her', p: 'her', o: 'her' };
  }
}

export function fillEn(t: string, pr: Pron): string {
  return t.replace(/\{S\}/g, pr.S).replace(/\{s\}/g, pr.s).replace(/\{P\}/g, pr.P).replace(/\{p\}/g, pr.p).replace(/\{o\}/g, pr.o);
}
export function fillJa(t: string, name: string): string {
  return t.replace(/\{名\}/g, name || '人物');
}

/** 文頭の代名詞・冠詞だけ小文字にする（固有名詞の名前は変えない） */
function lowerLead(en: string): string {
  return /^(She|He|Her|His|They|Their|The|A|An|Two)\b/.test(en) ? en[0].toLowerCase() + en.slice(1) : en;
}

const hasJa = (s: string) => /[\u3040-\u30ff\u3400-\u9fff\uff00-\uffef]/.test(s);

/** 避けたいことの選択肢と、肯定文への言い換え（ネガティブ欄のないサービス向け） */
export const AVOID_PRESETS: { id: string; ja: string; en: string; jaPositive: string }[] = [
  // 公式ガイドの推奨（v0.2.2）：不要なものを名指しせず、映すべき状態を肯定形で書く
  { id: 'extra_people', ja: '人数が増える', en: 'Only the specified characters appear.', jaPositive: '画面に映るのは指定した人物だけ。' },
  { id: 'face_change', ja: '顔が変わる', en: 'The face stays the same throughout the clip.', jaPositive: '顔立ちはクリップ全体で同じに保つ。' },
  { id: 'outfit_change', ja: '衣装が変わる', en: 'The outfit stays the same throughout the clip.', jaPositive: '衣装はクリップ全体で同じに保つ。' },
  { id: 'camera_move', ja: 'カメラが動く', en: 'The camera remains completely still.', jaPositive: 'カメラは完全に静止させる。' },
  { id: 'text_on_screen', ja: '文字が出る', en: 'Every surface, such as walls and signs, stays plain and blank.', jaPositive: '壁や看板などの面は無地のまま保つ。' },
  { id: 'background_change', ja: '背景が変わる', en: 'The background stays the same throughout.', jaPositive: '背景は最後まで同じに保つ。' },
  { id: 'fast_motion', ja: '急な動き', en: 'All movements are slow and smooth.', jaPositive: '動きはすべてゆっくり滑らかにする。' },
];

export interface CutContext {
  cut: Cut;
  index: number;
  chara?: Character;
  /** 登場人数（0=人物なし） */
  people: number;
  motions: DictItem[];
  camera?: DictItem;
  directions: DictItem[];
}

export function cutContext(p: Project, kb: KB, index: number): CutContext {
  const cut = p.cuts[index];
  const chara = p.characters.find((c) => c.id === cut.subjects[0]) ?? (cut.subjects.length ? undefined : undefined);
  const ids = (f: { m: string; v?: string[] }) => (isSet(f as any) ? (f.v as string[]) : []);
  return {
    cut,
    index,
    chara,
    people: cut.subjects.length,
    motions: ids(cut.motions).map((id) => kb.byId.get(id)).filter(Boolean) as DictItem[],
    camera: isSet(cut.camera) ? kb.byId.get(cut.camera.v) : undefined,
    directions: ids(cut.directions).map((id) => kb.byId.get(id)).filter(Boolean) as DictItem[],
  };
}

export function buildElements(p: Project, kb: KB, index: number): El[] {
  const ctx = cutContext(p, kb, index);
  const { cut, chara } = ctx;
  const pr = pronounsFor(chara);
  const nameJa = chara?.name?.trim() || '人物';
  const els: El[] = [];
  // P0：登場人数
  if (ctx.people === 1) els.push({ key: 'people', pri: 'P0', en: 'Only one character appears.', ja: `登場するのは${nameJa}1人だけ。`, sem: 'people_count' });
  else if (ctx.people > 1) els.push({ key: 'people', pri: 'P0', en: `Exactly ${ctx.people} characters appear.`, ja: `登場するのは${ctx.people}人だけ。`, sem: 'people_count' });
  else els.push({ key: 'people', pri: 'P0', en: 'No people appear in this shot.', ja: '人物は登場しない。' });
  // P0：動き。主動作（選んだ順）→補助動作→時間の指定の順に並べる。主動作が2つ以上なら「まず〜、次に〜」
  const mains = ctx.motions.filter((m) => m.role === 'main');
  const rest = ctx.motions.filter((m) => m.role !== 'main');
  const ordered = [...mains, ...rest];
  // 人物名は最初の動きにだけ付ける。項目ごとの主語の形（〜が／〜の／なし）に合わせ、主語が重ならないようにする
  let named = !ctx.people;
  ordered.forEach((m) => {
    let en = fillEn(m.en, pr);
    let ja = fillJa(m.ja, nameJa);
    if (!named && m.jaSubject !== 'none') {
      ja = `${nameJa}${m.jaSubject === 'no' ? 'の' : 'が'}` + ja;
      named = true;
    }
    const mi = mains.indexOf(m);
    if (mains.length > 1 && mi >= 0) {
      const last = mi === mains.length - 1 && mains.length > 2;
      en = (mi === 0 ? 'First, ' : last ? 'Finally, ' : 'Then, ') + lowerLead(en);
      ja = (mi === 0 ? 'まず、' : last ? '最後に、' : '次に、') + ja;
    }
    els.push({ key: `motion:${m.id}`, pri: 'P0', en, ja });
  });
  // P0：開始・終了状態
  if (cut.endFrame?.assetId || cut.endFrame?.materialId)
    els.push({ key: 'end_state', pri: 'P0', en: 'The clip ends matching the end frame.', ja: '最後は終了フレームの状態で終える。' });
  // P1：カメラ
  if (ctx.camera) els.push({ key: `camera:${ctx.camera.id}`, pri: 'P1', en: fillEn(ctx.camera.en, pr), ja: fillJa(ctx.camera.ja, nameJa), sem: ctx.camera.id === 'locked' ? 'camera_still' : undefined });
  // P1：速度
  const speed = valueOr(cut.speed, 'normal');
  if (speed === 'slow') els.push({ key: 'speed', pri: 'P1', en: 'Movements are slow and gentle.', ja: '動きはゆっくり穏やかに。' });
  if (speed === 'fast') els.push({ key: 'speed', pri: 'P1', en: 'Movements are quick and energetic.', ja: '動きは素早く力強く。' });
  // P1：避けたいこと（肯定文に言い換えられるもの）
  for (const a of cut.avoid) {
    const preset = AVOID_PRESETS.find((x) => x.id === a);
    if (preset && !(preset.id === 'extra_people' && ctx.people === 1))
      els.push({ key: `avoid:${a}`, pri: 'P1', en: preset.en, ja: preset.jaPositive, sem: a === 'camera_move' ? 'camera_still' : a === 'extra_people' ? 'people_count' : undefined });
  }
  // 固定（鍵つき）：キャラの固定要素
  if (chara) {
    const locked = chara.mustKeep.filter((k) => k.locked && k.text.trim());
    const loose = chara.mustKeep.filter((k) => !k.locked && k.text.trim());
    if (locked.length) {
      const list = locked.map((k) => k.text.trim()).join(', ');
      els.push({ key: 'keep_locked', pri: 'locked', en: `Keep these unchanged: ${list}.`, ja: `次を変えない：${locked.map((k) => k.text.trim()).join('、')}。`, untranslated: hasJa(list) });
    }
    if (loose.length) {
      const list = loose.map((k) => k.text.trim()).join(', ');
      els.push({ key: 'keep_loose', pri: 'P2', en: `Also keep: ${list}.`, ja: `できれば次も保つ：${loose.map((k) => k.text.trim()).join('、')}。`, untranslated: hasJa(list) });
    }
  }
  // 画風：固定なら locked、そうでなければ P2
  const style = isSet(p.plan.styleNote) ? p.plan.styleNote.v.trim() : '';
  if (style) els.push({ key: 'style', pri: p.plan.styleLocked ? 'locked' : 'P2', en: `Art style: ${style}.`, ja: `画風：${style}。`, untranslated: hasJa(style) });
  els.push({ key: 'consistency', pri: 'P2', en: 'Keep the same face, hairstyle, outfit and art style as the reference image.', ja: '顔・髪型・衣装・画風は参照画像のまま維持する。' });
  // P2：演出
  for (const d of ctx.directions) els.push({ key: `direction:${d.id}`, pri: 'P2', en: fillEn(d.en, pr), ja: fillJa(d.ja, nameJa) });
  // P2：自由入力
  if (cut.freeEn?.trim()) els.push({ key: 'free_en', pri: 'P2', en: cut.freeEn.trim(), ja: cut.freeEn.trim(), untranslated: hasJa(cut.freeEn) });
  if (cut.freeJa?.trim()) els.push({ key: 'free_ja', pri: 'P2', en: cut.freeJa.trim(), ja: cut.freeJa.trim(), untranslated: true });
  // P3：雰囲気
  if (isSet(p.plan.moods) && p.plan.moods.v.length) {
    const m = p.plan.moods.v.join(', ');
    els.push({ key: 'moods', pri: 'P3', en: `Mood: ${m}.`, ja: `雰囲気：${p.plan.moods.v.join('、')}。`, untranslated: hasJa(m) });
  }
  return dedupe(els);
}

/**
 * 同じ意味の指示を1回にまとめる。意味の印（sem）が同じ要素と、英文がすでに出た要素の英文に含まれている要素は、日本語ごと外す
 * （例：固定カメラ「Locked camera. The camera remains completely still.」と、避けたいこと「カメラが動く」の言い換え）。
 * 日英は要素単位で一緒に残す・外すので、片方の言語にだけ残ることはない。
 */
export function dedupe(els: El[]): El[] {
  const out: El[] = [];
  const norm = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').trim();
  for (const e of els) {
    const en = norm(e.en);
    if (e.sem && out.some((o) => o.sem === e.sem)) continue;
    if (en && out.some((o) => norm(o.en).includes(en))) continue;
    out.push(e);
  }
  return out;
}

/** 言い換えられなかった「避けたいこと」は、生成後の確認項目として本文の外に出す */
export function afterChecks(cut: Cut): string[] {
  return cut.avoid.map((a) => a.trim()).filter((a) => a && !AVOID_PRESETS.some((x) => x.id === a));
}

export interface FitResult {
  kept: El[];
  dropped: El[];
  /** 固定要素とP0だけで上限を超える */
  overLimit: boolean;
  length: number;
}

/**
 * 上限に収める。P3→P2→P1 の順に、後ろの要素から削る。locked と P0 は削らない（v0.2.1 補足C）。
 * それでも収まらなければ overLimit=true を返し、何も削らずに残す判断を利用者に委ねる。
 */
export function fitElements(els: El[], limit: number | null, measure: (els: El[]) => number): FitResult {
  if (limit === null) return { kept: els, dropped: [], overLimit: false, length: measure(els) };
  const core = els.filter((e) => e.pri === 'locked' || e.pri === 'P0');
  if (measure(core) > limit) return { kept: els, dropped: [], overLimit: true, length: measure(els) };
  let kept = els.slice();
  const dropped: El[] = [];
  for (const pri of ['P3', 'P2', 'P1'] as Pri[]) {
    for (let i = kept.length - 1; i >= 0 && measure(kept) > limit; i--) {
      if (kept[i].pri === pri) {
        dropped.push(kept[i]);
        kept = kept.filter((_, j) => j !== i);
      }
    }
  }
  const length = measure(kept);
  return { kept, dropped, overLimit: length > limit, length };
}

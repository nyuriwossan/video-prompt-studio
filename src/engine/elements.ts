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

/** 2人以上をまとめて指すとき。動詞の形（三人称単数）を変えずに済むよう Each character を主語にする */
const EACH: Pron = { S: 'Each character', s: 'each character', P: "Each character's", p: 'their', o: 'them' };

/** 2人以上のカットで1人を名指しする代名詞の組。だれのことか分かるよう、主語は代名詞でなく呼び名にする */
function pronounsNamed(ch: Character, label: string): Pron {
  const p = ch.pronoun === 'he' ? 'his' : ch.pronoun === 'she' ? 'her' : 'their';
  const o = ch.pronoun === 'he' ? 'him' : ch.pronoun === 'she' ? 'her' : 'them';
  const S = label[0].toUpperCase() + label.slice(1);
  return { S, s: label, P: `${S}'s`, p, o };
}

/** 英語の呼び名。英語名がなければ、性別で区別できるときは the man / the woman、できなければ番号で呼ぶ */
export function labelEn(p: Project, ch: Character): string {
  const n = ch.nameEn?.trim();
  if (n) return n;
  const same = p.characters.filter((x) => x.pronoun === ch.pronoun).length;
  if (same === 1 && ch.pronoun === 'he') return 'the man';
  if (same === 1 && ch.pronoun === 'she') return 'the woman';
  return p.characters.length > 1 ? `character ${p.characters.indexOf(ch) + 1}` : 'the character';
}
export function labelJa(p: Project, ch: Character): string {
  return ch.name.trim() || (p.characters.length > 1 ? `人物${p.characters.indexOf(ch) + 1}` : '人物');
}
const joinNamesEn = (xs: string[]) => (xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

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
  /** 映る人物（選んだ順） */
  chars: Character[];
  /** 登場人数（0=人物なし） */
  people: number;
  motions: DictItem[];
  /** 人数が合わないため出力に入れない項目（checks がエラーとして知らせる） */
  blocked: DictItem[];
  camera?: DictItem;
  directions: DictItem[];
}

export function cutContext(p: Project, kb: KB, index: number): CutContext {
  const cut = p.cuts[index];
  const chars = cut.subjects.map((id) => p.characters.find((c) => c.id === id)).filter(Boolean) as Character[];
  const people = chars.length;
  const ids = (f: { m: string; v?: string[] }) => (isSet(f as any) ? (f.v as string[]) : []);
  const motions = ids(cut.motions).map((id) => kb.byId.get(id)).filter(Boolean) as DictItem[];
  const camera = isSet(cut.camera) ? kb.byId.get(cut.camera.v) : undefined;
  const directions = ids(cut.directions).map((id) => kb.byId.get(id)).filter(Boolean) as DictItem[];
  const blocked = [...motions, ...(camera ? [camera] : []), ...directions].filter((d) => !fitsPeople(d, people));
  return { cut, index, chara: chars[0], chars, people, motions, camera, directions, blocked };
}

/** その人数のカットで使える項目か（人物なし用の言い回しがあれば0人でも使える） */
export function fitsPeople(d: DictItem, people: number): boolean {
  return people >= d.minPeople || (people === 0 && !!d.none);
}

export function buildElements(p: Project, kb: KB, index: number): El[] {
  const ctx = cutContext(p, kb, index);
  const { cut, chara, chars, people } = ctx;
  const multi = people > 1;
  const pr = multi ? EACH : pronounsFor(chara);
  const nameJa = multi ? chars.map((c) => labelJa(p, c)).join('と') : chara?.name?.trim() || '人物';
  const usable = (d: DictItem) => !ctx.blocked.includes(d);
  /** 人数に合わせた言い回し。人物なしなら人物の語を含まない文を使う */
  const say = (d: DictItem, who: Pron = pr, ja = nameJa) => {
    const t = people === 0 && d.none ? d.none : multi && d.multi ? d.multi : d;
    let en = fillEn(t.en, who);
    if (who === EACH) en = en.replace(/\btheir (surprised )?face\b/g, 'their $1faces').replace(/\btheir profile and then their back\b/g, 'their profiles and then their backs');
    return { en, ja: fillJa(t.ja, ja) };
  };
  const els: El[] = [];
  // P0：登場人数
  if (people === 1) els.push({ key: 'people', pri: 'P0', en: 'Only one character appears.', ja: `登場するのは${nameJa}1人だけ。`, sem: 'people_count' });
  else if (multi) els.push({ key: 'people', pri: 'P0', en: `Exactly ${people} characters appear: ${joinNamesEn(chars.map((c) => labelEn(p, c)))}.`, ja: `登場するのは${nameJa}の${people}人だけ。`, sem: 'people_count' });
  else els.push({ key: 'people', pri: 'P0', en: 'An unpopulated scene: only the place and objects are in view.', ja: '人物のいない場面。画面に映るのは場所と物だけ。', sem: 'people_count' });
  // P0：動き。主動作（選んだ順）→補助動作→時間の指定の順に並べる。主動作が2つ以上なら「まず〜、次に〜」
  const motions = ctx.motions.filter(usable);
  const mains = motions.filter((m) => m.role === 'main');
  const rest = motions.filter((m) => m.role !== 'main');
  const ordered = [...mains, ...rest];
  // 人物名は最初の動きにだけ付ける。項目ごとの主語の形（〜が／〜の／なし）に合わせ、主語が重ならないようにする。
  // 2人以上のカットでは、だれの動作かが変わるたびに付ける
  let named: string | null = people ? null : 'none';
  ordered.forEach((m) => {
    const actor = multi ? chars.find((c) => c.id === cut.actors?.[m.id]) : undefined;
    const t = say(m, actor ? pronounsNamed(actor, labelEn(p, actor)) : pr, actor ? labelJa(p, actor) : nameJa);
    let { en, ja } = t;
    const whoKey = actor?.id ?? 'all';
    if (people && m.jaSubject !== 'none' && named !== whoKey) {
      const n = actor ? labelJa(p, actor) : nameJa;
      const each = multi && !actor;
      ja = (m.jaSubject === 'no' ? `${n}${each ? 'それぞれ' : ''}の` : each ? `${n}がそれぞれ、` : `${n}が`) + ja;
      named = whoKey;
    }
    const mi = mains.indexOf(m);
    if (mains.length > 1 && mi >= 0) {
      const last = mi === mains.length - 1 && mains.length > 2;
      en = (mi === 0 ? 'First, ' : last ? 'Finally, ' : 'Then, ') + lowerLead(en);
      ja = (mi === 0 ? 'まず、' : last ? '最後に、' : '次に、') + ja;
    }
    // 「振り返る。髪が揺れる」のあとに、髪の揺れをもう一度言わない
    els.push({ key: `motion:${m.id}`, pri: 'P0', en, ja, sem: m.id === 'st_hair' || (m.id !== 'hair_sway' && /hair sway/i.test(en)) ? 'hair_sway' : undefined });
  });
  // P0：開始・終了状態
  if (cut.endFrame?.assetId || cut.endFrame?.materialId)
    els.push({ key: 'end_state', pri: 'P0', en: 'The clip ends matching the end frame.', ja: '最後は終了フレームの状態で終える。' });
  // P1：カメラ
  if (ctx.camera && usable(ctx.camera)) els.push({ key: `camera:${ctx.camera.id}`, pri: 'P1', ...say(ctx.camera), sem: ctx.camera.id === 'locked' ? 'camera_still' : undefined });
  // P1：速度
  const speed = valueOr(cut.speed, 'normal');
  if (speed === 'slow') els.push({ key: 'speed', pri: 'P1', en: 'Movements are slow and gentle.', ja: '動きはゆっくり穏やかに。' });
  if (speed === 'fast') els.push({ key: 'speed', pri: 'P1', en: 'Movements are quick and energetic.', ja: '動きは素早く力強く。' });
  // P1：避けたいこと（肯定文に言い換えられるもの）
  for (const a of cut.avoid) {
    const preset = AVOID_PRESETS.find((x) => x.id === a);
    // 人物なしのカットでは、人数・顔・衣装についての言い換えを入れない
    if (preset && people === 0 && ['extra_people', 'face_change', 'outfit_change'].includes(preset.id)) continue;
    if (preset && !(preset.id === 'extra_people' && people === 1))
      els.push({ key: `avoid:${a}`, pri: 'P1', en: preset.en, ja: preset.jaPositive, sem: a === 'camera_move' ? 'camera_still' : a === 'extra_people' ? 'people_count' : undefined });
  }
  // 固定（鍵つき）：キャラの固定要素。2人以上なら全員分を、だれのものか分かる形で入れる
  for (const ch of chars) {
    const forEn = multi ? ` for ${labelEn(p, ch)}` : '';
    const ofJa = multi ? `${labelJa(p, ch)}の` : '';
    const suffix = multi ? `:${ch.id}` : '';
    const locked = ch.mustKeep.filter((k) => k.locked && k.text.trim());
    const loose = ch.mustKeep.filter((k) => !k.locked && k.text.trim());
    if (locked.length) {
      const list = locked.map((k) => k.text.trim()).join(', ');
      els.push({ key: `keep_locked${suffix}`, pri: 'locked', en: `Keep these unchanged${forEn}: ${list}.`, ja: `${ofJa ? `${ofJa}次の要素を変えない` : '次を変えない'}：${locked.map((k) => k.text.trim()).join('、')}。`, untranslated: hasJa(list) });
    }
    if (loose.length) {
      const list = loose.map((k) => k.text.trim()).join(', ');
      els.push({ key: `keep_loose${suffix}`, pri: 'P2', en: `Also keep${forEn}: ${list}.`, ja: `${ofJa ? `できれば${ofJa}次の要素も保つ` : 'できれば次も保つ'}：${loose.map((k) => k.text.trim()).join('、')}。`, untranslated: hasJa(list) });
    }
  }
  // 画風：固定なら locked、そうでなければ P2
  const style = isSet(p.plan.styleNote) ? p.plan.styleNote.v.trim() : '';
  if (style) els.push({ key: 'style', pri: p.plan.styleLocked ? 'locked' : 'P2', en: `Art style: ${style}.`, ja: `画風：${style}。`, untranslated: hasJa(style) });
  if (people === 0) els.push({ key: 'consistency', pri: 'P2', en: 'Keep the same place, objects, colors and art style as the reference image.', ja: '場所・物・色・画風は参照画像のまま維持する。' });
  else if (multi) els.push({ key: 'consistency', pri: 'P2', en: "Keep each character's face, hairstyle, outfit and art style the same as in the reference images.", ja: 'それぞれの顔・髪型・衣装・画風は参照画像のまま維持する。' });
  else els.push({ key: 'consistency', pri: 'P2', en: 'Keep the same face, hairstyle, outfit and art style as the reference image.', ja: '顔・髪型・衣装・画風は参照画像のまま維持する。' });
  // P2：演出
  for (const d of ctx.directions.filter(usable)) els.push({ key: `direction:${d.id}`, pri: 'P2', ...say(d) });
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

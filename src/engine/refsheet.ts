// リファレンスシートの作成支援（v0.4.0）：4種類 × 2形式（英語タグ／文章）の画像生成プロンプト。
// 画像は外部サービスで作る。作成も登録も任意。タグの並びと文章は工房の設計案で、生成結果は未検証。
import type { Character, Project } from '../model/types';
import { isSet } from '../model/defaults';

export type SheetType = 'turnaround' | 'full' | 'expression' | 'costume';
export const SHEETS: { id: SheetType; ja: string; descJa: string; useJa: string }[] = [
  { id: 'turnaround', ja: '三面図', descJa: '正面・側面・背面の全身を、同じ縮尺で横に並べる', useJa: '振り返りや歩く姿など、見える向きが変わる動画' },
  { id: 'full', ja: '総合リファレンスシート', descJa: '三面図に、顔のアップと衣装の詳細を加える', useJa: '複数のカットで同じキャラクターを使う動画' },
  { id: 'expression', ja: '表情差分', descJa: '顔の角度と光をそろえ、表情だけを変えて並べる', useJa: '顔アップや、感情が変わるカット' },
  { id: 'costume', ja: '衣装・小物の詳細', descJa: '衣装の前後と、装飾や小物の拡大を並べる', useJa: '模様・武器・髪飾りなど、見分ける決め手がある衣装' },
];
export const EXPRESSIONS: { id: string; ja: string; en: string; tag: string }[] = [
  { id: 'neutral', ja: '通常', en: 'neutral', tag: 'expressionless' },
  { id: 'smile', ja: '笑顔', en: 'smiling', tag: 'smile' },
  { id: 'serious', ja: '真剣', en: 'serious', tag: 'serious' },
  { id: 'surprised', ja: '驚き', en: 'surprised', tag: 'surprised' },
  { id: 'shy', ja: '照れ', en: 'shy and blushing', tag: 'blush' },
  { id: 'sad', ja: '悲しみ', en: 'sad', tag: 'sad' },
  { id: 'crying', ja: '泣き顔', en: 'crying', tag: 'crying' },
  { id: 'angry', ja: '怒り', en: 'angry', tag: 'angry' },
];
export const DEFAULT_EXPRESSIONS = ['neutral', 'smile', 'serious'];
export const PERSON_TAGS = ['1girl', '1boy', '1other'] as const;

export interface SheetInput {
  type: SheetType;
  /** 表示用の名前（日本語の文章だけに入れる） */
  name: string;
  person: (typeof PERSON_TAGS)[number];
  /** 外見（英語推奨。日本語も可） */
  looks: string;
  /** 維持したい特徴（1つずつ） */
  features: string[];
  style: string;
  expressions: string[];
  /** 元になる画像を添付するか（文章形式だけ） */
  attach: boolean;
}
export interface SheetPrompts {
  tags: string;
  /** ネガティブ欄に入れるタグ（欄がある場合だけ使う） */
  negative: string;
  ja: string;
  en: string;
  /** 日本語のため、英語タグと英文に入れられなかった内容 */
  omitted: string[];
}

const JA = /[\u3040-\u30ff\u3400-\u9fff]/;
const parts = (t: string) => t.split(/[,、\n]/).map((x) => x.trim()).filter(Boolean);
const uniq = (xs: string[]) => {
  const seen = new Set<string>();
  return xs.filter((x) => {
    const k = x.toLowerCase();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

/** 登録済みのキャラクター情報から初期値を作る */
export function sheetInputFrom(p: Project, ch: Character | undefined, type: SheetType): SheetInput {
  return {
    type,
    name: ch?.name.trim() ?? '',
    person: ch?.pronoun === 'she' ? '1girl' : ch?.pronoun === 'he' ? '1boy' : '1other',
    looks: ch?.descEn?.trim() ?? '',
    features: (ch?.mustKeep ?? []).map((k) => k.text.trim()).filter(Boolean),
    style: isSet(p.plan.styleNote) ? p.plan.styleNote.v.trim() : '',
    expressions: [...DEFAULT_EXPRESSIONS],
    attach: true,
  };
}

const LAYOUT_TAGS: Record<SheetType, string[]> = {
  turnaround: ['reference sheet', 'turnaround', 'multiple views', 'full body', 'standing', 'straight-on', 'from side', 'from behind', 'expressionless'],
  full: ['reference sheet', 'concept art', 'turnaround', 'multiple views', 'full body', 'standing', 'straight-on', 'from side', 'from behind', 'portrait', 'close-up'],
  expression: ['multiple views', 'expressions', 'portrait', 'straight-on', 'looking at viewer'],
  costume: ['reference sheet', 'concept art', 'multiple views', 'full body', 'standing', 'straight-on', 'from behind', 'close-up'],
};
const LAYOUT_JA = (x: SheetInput): string[] => {
  const ex = x.expressions.map((id) => EXPRESSIONS.find((e) => e.id === id)!.ja);
  return {
    turnaround: ['同じ人物の正面・真横・真後ろの全身を、左から順に等間隔で横に並べる', '身長・縮尺・足元の高さをそろえる', 'まっすぐ立ち、腕は体から少し離す。表情は通常'],
    full: ['左側に、正面・真横・真後ろの全身を同じ縮尺で並べる', '右側に、正面の顔のアップ1つと、衣装・装飾・小物の拡大を2〜4つ置く', 'すべて同じ人物・同じ衣装で描く'],
    expression: [`同じ人物の顔から胸元までを${ex.length}つ、同じ大きさで並べる`, `左から順に、${ex.join('、')}の表情にする`, '顔の角度・髪型・衣装・光はすべて同じにし、表情だけを変える'],
    costume: ['衣装を着た全身の正面と背面を並べる', '周りに、模様・留め具・装飾・靴・小物の拡大を並べる', '形・色・素材が分かるように、影を薄くして描く'],
  }[x.type];
};
const LAYOUT_EN = (x: SheetInput): string[] => {
  const ex = x.expressions.map((id) => EXPRESSIONS.find((e) => e.id === id)!.en);
  return {
    turnaround: ['Show the same character three times in a row from left to right: front view, side view and back view, all full body', 'Keep the same height, scale and ground line in every view', 'Standing straight with arms slightly away from the body and a neutral expression'],
    full: ['On the left, show the front, side and back views, full body, at the same scale', 'On the right, add one front close-up of the face and two to four enlarged details of the outfit, ornaments and accessories', 'Every view shows the same character in the same outfit'],
    expression: [`Show ${ex.length} head-and-chest portraits of the same character at the same size`, `From left to right, the expressions are: ${ex.join(', ')}`, 'Keep the face angle, hairstyle, outfit and lighting identical; only the expression changes'],
    costume: ['Show the full outfit worn by the character from the front and from the back', 'Around them, add enlarged details of the patterns, fasteners, ornaments, shoes and accessories', 'Use light shading so that shapes, colors and materials are easy to read'],
  }[x.type];
};
const TITLE_EN: Record<SheetType, string> = { turnaround: 'a character turnaround sheet', full: 'a complete character reference sheet', expression: 'a facial expression sheet', costume: 'an outfit and accessory detail sheet' };

export function sheetPrompts(x: SheetInput): SheetPrompts {
  const looks = parts(x.looks);
  const feats = x.features.map((t) => t.trim()).filter(Boolean);
  const styles = parts(x.style);
  const omitted = uniq([...looks, ...feats, ...styles].filter((t) => JA.test(t)));
  const en = (xs: string[]) => xs.filter((t) => !JA.test(t));
  const exTags = x.type === 'expression' ? x.expressions.map((id) => EXPRESSIONS.find((e) => e.id === id)!.tag) : [];
  const tags = uniq([x.person, 'solo', ...en(looks), ...en(feats.flatMap(parts)), ...LAYOUT_TAGS[x.type], ...exTags, 'simple background', 'white background', ...en(styles)]).join(', ');
  const title = SHEETS.find((s) => s.id === x.type)!.ja;
  const who = x.name || 'キャラクター';
  const allLooks = uniq(looks);
  const extraFeats = uniq(feats).filter((f) => !allLooks.some((l) => l.toLowerCase() === f.toLowerCase()));
  const ja = [
    x.attach ? `添付した画像の${who}を基準に、${title}を1枚の画像として描いてください。` : `次の${who}の${title}を、1枚の画像として描いてください。`,
    '',
    '【保つもの】',
    x.attach ? '・添付画像の顔立ち、髪型、髪と瞳の色、体格、衣装、画風' : null,
    allLooks.length ? `・外見：${allLooks.join('、')}` : null,
    extraFeats.length ? `・必ず同じにする特徴：${extraFeats.join('、')}` : null,
    '・髪の分け目や飾りなど左右で違うものは、向きが変わっても、本人から見て同じ側に付ける',
    '',
    '【配置】',
    ...LAYOUT_JA(x).map((t) => `・${t}`),
    '',
    '【背景と仕上げ】',
    '・無地の白い背景。画像は横長',
    x.style ? `・画風：${x.style}` : null,
    '・文字、寸法線、ロゴ、透かしは入れない',
  ].filter((l) => l !== null).join('\n');
  const enLooks = uniq(en(allLooks));
  const enFeats = uniq(en(extraFeats));
  const enStyle = en(styles).join(', ');
  const enText = [
    x.attach ? `Using the character in the attached image as the reference, draw ${TITLE_EN[x.type]} as a single image.` : `Draw ${TITLE_EN[x.type]} as a single image.`,
    '',
    'Keep:',
    x.attach ? '- the same face, hairstyle, hair and eye colors, build, outfit and art style as in the attached image' : null,
    enLooks.length ? `- appearance: ${enLooks.join(', ')}` : null,
    enFeats.length ? `- features that must stay identical: ${enFeats.join(', ')}` : null,
    "- anything asymmetrical, such as the hair part or ornaments, stays on the same side of the character's own body in every view",
    '',
    'Layout:',
    ...LAYOUT_EN(x).map((t) => `- ${t}`),
    '',
    'Finish:',
    '- plain white background, landscape image',
    enStyle ? `- art style: ${enStyle}` : null,
    '- no text, measurement lines, logos or watermarks',
  ].filter((l) => l !== null).join('\n');
  return { tags, negative: 'text, watermark, signature, logo, speech bubble', ja, en: enText, omitted };
}

/** 画面で書いた内容をキャラクターに保存する。特徴は「変えてはいけない要素」、英語の外見は「外見の英語記述」に入れる */
export function saveSheetToCharacter(ch: Character, x: SheetInput): { looksSaved: boolean } {
  if (x.name.trim()) ch.name = x.name.trim().slice(0, 100);
  const old = ch.mustKeep;
  const feats = uniq(x.features.map((t) => t.trim()));
  ch.mustKeep = feats.slice(0, 50).map((text) => ({ text: text.slice(0, 300), locked: old.find((k) => k.text.trim() === text)?.locked ?? true }));
  // 外見の英語記述は、日本語が混じると英語のプロンプトに出てしまうため、英語のときだけ保存する
  const looksSaved = !JA.test(x.looks);
  if (looksSaved) ch.descEn = x.looks.trim().slice(0, 3000) || undefined;
  return { looksSaved };
}

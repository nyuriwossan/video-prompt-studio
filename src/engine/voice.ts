// 声の設定（v0.5.0）：日英の辞書53語、キャラクターからカットへの引き継ぎ、文の部品、矛盾の参考警告。
// - 音声生成プロンプトの設計支援。個々の指定が効くかは未検証で、同じ声の再現は保証しない。
// - 項目ごとに「カットの指定 → 話者のキャラクターの登録 → 何も書かない（AIにお任せ）」の順に決める。
// - 何も指定がなければ、文には何も足さない（v0.4.0 の出力と同じになる）。
// - セリフの原文には触れない。
import type { Character, Speech, VoiceItem, VoiceKey } from '../model/types';

export type VoiceGroup = VoiceItem | 'phonation' | 'emotion';
export interface VoiceWord {
  id: string;
  group: VoiceGroup;
  /** 選択肢の表示 */
  ja: string;
  /** 英語の語（PIXAI の書式で並べる形。高さ・声質・年齢感は「〜 voice」、速度は「〜 pace」に入る） */
  en: string;
  /** 「says 〜」に続く形（口調・発声方法・感情） */
  adv?: string;
  /** 日本語の文に入れる形（省略時は ja） */
  jaIn?: string;
  /** 生成で効くことを確かめたか。現在はすべて未検証 */
  ai_verified: false;
}
const w = (group: VoiceGroup, rows: [id: string, ja: string, en: string, extra?: string, jaIn?: string][]): VoiceWord[] =>
  rows.map(([id, ja, en, extra, jaIn]) => ({ id, group, ja, en, ...(['manner', 'phonation', 'emotion'].includes(group) ? { adv: extra, ...(jaIn ? { jaIn } : {}) } : extra ? { jaIn: extra } : {}), ai_verified: false }));

export const VOICE_WORDS: VoiceWord[] = [
  ...w('pitch', [
    ['p_low', '低い', 'low'],
    ['p_slightly_low', 'やや低い', 'slightly low'],
    ['p_mid', '中くらい', 'mid-range', '中くらいの高さの'],
    ['p_slightly_high', 'やや高い', 'slightly high'],
    ['p_high', '高い', 'high'],
  ]),
  ...w('timbre', [
    ['t_soft', 'やわらかい', 'soft'],
    ['t_clear', '澄んだ', 'clear'],
    ['t_deep', '深みのある', 'deep'],
    ['t_bright', '明るい', 'bright'],
    ['t_warm', '温かみのある', 'warm'],
    ['t_husky', 'ハスキー', 'husky', 'ハスキーな'],
    ['t_gravelly', '渋い', 'gravelly'],
    ['t_velvety', '艶のある', 'velvety'],
    ['t_androgynous', '中性的な', 'androgynous'],
    ['t_resonant', '重厚で響きのある', 'resonant'],
  ]),
  ...w('age', [
    ['a_child', '子ども', 'childlike'],
    ['a_teen', '十代', 'teenage'],
    ['a_young_adult', '若い大人', 'young adult'],
    ['a_mature', '落ち着いた大人', 'mature'],
    ['a_elderly', '高齢', 'elderly', '高齢の人'],
  ]),
  // 口調・発声方法・感情のうち、接頭辞のないIDは v0.4.0 の12語（言い回しを変えない）
  ...w('manner', [
    ['calm', '落ち着いて', 'calm', 'calmly'],
    ['gentle', 'やさしく', 'gentle', 'gently'],
    ['m_polite', 'ていねいに', 'polite', 'politely'],
    ['m_casual', 'くだけた', 'casual', 'casually', 'くだけた調子で'],
    ['m_curt', 'ぶっきらぼう', 'curt', 'curtly', 'ぶっきらぼうに'],
    ['m_refined', '気品のある', 'refined', 'in a refined tone', '気品のある調子で'],
    ['m_sultry', '妖艶な', 'sultry', 'in a sultry tone', '妖艶な調子で'],
    ['m_authoritative', '威厳のある', 'authoritative', 'in an authoritative tone', '威厳のある調子で'],
    ['m_aloof', '冷淡な', 'aloof', 'in an aloof tone', '冷淡な調子で'],
    ['m_friendly', '親しみやすい', 'friendly', 'in a friendly tone', '親しみやすい調子で'],
  ]),
  ...w('speed', [
    ['s_slow', 'ゆっくり', 'slow'],
    ['s_unhurried', 'ややゆっくり', 'unhurried'],
    ['s_natural', '自然な速さ', 'natural', '自然な速さで'],
    ['s_slightly_fast', 'やや速め', 'slightly fast', 'やや速めに'],
    ['s_fast', '速い', 'fast', '速く'],
  ]),
  ...w('phonation', [
    ['quiet', '小さな声で', 'quiet', 'quietly'],
    ['whisper', 'ささやくように', 'whispering', 'in a whisper'],
    ['trembling', '震える声で', 'trembling', 'in a trembling voice'],
    ['breathless', '息を切らして', 'out of breath', 'out of breath'],
    ['f_breathy', '息まじりに', 'breathy', 'in a breathy voice'],
    ['f_projected', '張りのある声で', 'projected', 'in a projected voice'],
  ]),
  ...w('emotion', [
    ['cheerful', '元気に', 'cheerful', 'cheerfully'],
    ['happy', 'うれしそうに', 'happy', 'happily'],
    ['sad', '悲しそうに', 'sad', 'sadly'],
    ['serious', '真剣に', 'serious', 'in a serious tone'],
    ['angry', '怒った声で', 'angry', 'angrily'],
    ['playful', 'いたずらっぽく', 'playful', 'playfully'],
    ['e_anxious', '不安そうに', 'anxious', 'anxiously'],
    ['e_shy', '照れて', 'shy', 'shyly'],
    ['e_surprised', '驚いて', 'surprised', 'in a surprised tone'],
    ['e_affectionate', '愛情深く', 'affectionate', 'affectionately'],
    ['e_emotionless', '無感情に', 'emotionless', 'in an emotionless tone'],
    ['e_wistful', '切なげに', 'wistful', 'wistfully'],
  ]),
];
const BY_ID = new Map(VOICE_WORDS.map((x) => [x.id, x]));
export const wordsOf = (g: VoiceGroup) => VOICE_WORDS.filter((x) => x.group === g);
export const voiceWord = (id: string) => BY_ID.get(id);

export const GROUP_JA: Record<VoiceGroup, string> = { pitch: '声の高さ', timbre: '声質', age: '年齢感', manner: '口調', speed: '発話速度', phonation: '発声方法', emotion: '感情' };
export const GROUP_MAX: Record<VoiceGroup, number> = { pitch: 1, timbre: 2, age: 1, manner: 2, speed: 1, phonation: 2, emotion: 2 };
/** キャラクターに登録でき、カットに引き継ぐ項目（発声方法と感情は場面で変わるのでカットだけ） */
export const VOICE_ITEMS: VoiceItem[] = ['pitch', 'timbre', 'age', 'manner', 'speed'];
export const VOICE_CAUTION_JA = '声の指定が効くかは未検証です。同じ声になることは保証できません。';
export const MODE_JA = { inherit: 'キャラクター設定を引き継ぐ', set: 'このカットだけ変更する', none: '指定しない（AIにお任せ）' } as const;
export type VoiceModeUi = keyof typeof MODE_JA;

const pick = (ids: string[] | undefined, g: VoiceGroup): VoiceWord[] => (ids ?? []).map((id) => BY_ID.get(id)).filter((x): x is VoiceWord => x?.group === g);

// ---------------- 引き継ぎ ----------------

/** カットでの選び方。v0.4.0 で口調を選んだカットと、声の特徴を書いたカットは「このカットだけ変更する」とみなす */
export function voiceMode(s: Speech, key: VoiceKey): VoiceModeUi {
  const o = s.voice?.[key];
  if (o) return o.m;
  if (key === 'manner' && pick(s.delivery, 'manner').length) return 'set';
  if (key === 'note' && s.voiceEn?.trim()) return 'set';
  return 'inherit';
}
export type VoiceFrom = 'cut' | 'character' | 'none' | 'empty';
export interface ResolvedVoice {
  items: Record<VoiceItem, { words: VoiceWord[]; from: VoiceFrom }>;
  /** 声の特徴（英語の自由入力。原文のまま） */
  note: { text: string; from: VoiceFrom };
  /** 口調・発声方法・感情（出力する順） */
  delivery: VoiceWord[];
  /** 年齢感との組み合わせのため、出力に入れない語 */
  withheld: VoiceWord[];
}
/** 子ども・十代の声には、艶っぽさを表す語を付けない */
const ADULT_ONLY = ['m_sultry', 't_velvety'];
const MINOR_AGES = ['a_child', 'a_teen'];

export function resolveVoice(s: Speech, ch: Character | undefined): ResolvedVoice {
  const items = {} as ResolvedVoice['items'];
  for (const k of VOICE_ITEMS) {
    const m = voiceMode(s, k);
    const own = k === 'manner' ? pick(s.delivery, 'manner') : pick(s.voice?.[k]?.v, k);
    const reg = pick(ch?.voice?.[k], k);
    items[k] = m === 'set' ? { words: own, from: 'cut' } : m === 'none' ? { words: [], from: 'none' } : { words: reg, from: reg.length ? 'character' : 'empty' };
  }
  const withheld: VoiceWord[] = [];
  if (items.age.words.some((x) => MINOR_AGES.includes(x.id)))
    for (const k of ['timbre', 'manner'] as const) {
      withheld.push(...items[k].words.filter((x) => ADULT_ONLY.includes(x.id)));
      items[k] = { ...items[k], words: items[k].words.filter((x) => !ADULT_ONLY.includes(x.id)) };
    }
  const hold = new Set(withheld.map((x) => x.id));
  const nm = voiceMode(s, 'note');
  const reg = ch?.voice?.noteEn?.trim() ?? '';
  const note: ResolvedVoice['note'] = nm === 'set' ? { text: s.voiceEn?.trim() ?? '', from: 'cut' } : nm === 'none' ? { text: '', from: 'none' } : { text: reg, from: reg ? 'character' : 'empty' };
  // カットで選んだ語は選んだ順のまま。引き継いだ口調はその前に置く
  const own = s.delivery.map((id) => BY_ID.get(id)).filter((x): x is VoiceWord => !!x && !hold.has(x.id) && ['manner', 'phonation', 'emotion'].includes(x.group) && (x.group !== 'manner' || items.manner.from === 'cut'));
  return { items, note, delivery: [...(items.manner.from === 'character' ? items.manner.words : []), ...own], withheld };
}
/** 高さ・声質・年齢感・速度のどれかが、文に入るか（口調などは v0.4.0 からある項目なので含めない） */
export const hasVoiceSpec = (v: ResolvedVoice) => (['pitch', 'timbre', 'age', 'speed'] as const).some((k) => v.items[k].words.length);

// ---------------- 文の部品 ----------------

const listEn = (xs: string[]) => (xs.length <= 2 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
/** 例：a slightly low, soft young adult voice。指定がなければ空 */
export function voicePhraseEn(v: ResolvedVoice): string {
  const adj = [...v.items.pitch.words, ...v.items.timbre.words].map((x) => x.en).join(', ');
  const t = [adj, v.items.age.words[0]?.en].filter(Boolean).join(' ');
  return t ? `${/^[aeiou]/.test(t) ? 'an' : 'a'} ${t} voice` : '';
}
/** 例：やや低い、やわらかい、若い大人の声で */
export function voicePhraseJa(v: ResolvedVoice): string {
  const adj = [...v.items.pitch.words, ...v.items.timbre.words].map((x) => x.jaIn ?? x.ja);
  const age = v.items.age.words[0];
  const t = [...adj, ...(age ? [`${age.jaIn ?? age.ja}の`] : [])].join('、');
  return t ? `${t}声で` : '';
}
export const speedEn = (v: ResolvedVoice) => (v.items.speed.words[0] ? `${/^[aeiou]/.test(v.items.speed.words[0].en) ? 'an' : 'a'} ${v.items.speed.words[0].en} pace` : '');
export const speedJa = (v: ResolvedVoice) => (v.items.speed.words[0] ? (v.items.speed.words[0].jaIn ?? v.items.speed.words[0].ja) : '');
/** 日本語の文での形 */
export const deliveryInJa = (v: ResolvedVoice) => v.delivery.map((x) => x.jaIn ?? x.ja);
export const deliveryAdv = (v: ResolvedVoice) => listEn(v.delivery.map((x) => x.adv!));

/** 一覧用：高さ・声質・年齢感・速度の日本語（出どころは付けない） */
export function voiceSpecJa(v: ResolvedVoice): string {
  return (['pitch', 'timbre', 'age', 'speed'] as const).filter((k) => v.items[k].words.length).map((k) => `${GROUP_JA[k]}：${v.items[k].words.map((x) => x.ja).join('・')}`).join('、');
}
/** 画面の1行まとめ。どこから来た値かを付ける */
export function voiceSummaryJa(v: ResolvedVoice): string {
  const src = (f: VoiceFrom) => (f === 'character' ? '（キャラクター設定）' : '（このカット）');
  const xs = VOICE_ITEMS.filter((k) => k !== 'manner' && v.items[k].words.length).map((k) => `${v.items[k].words.map((x) => x.ja).join('・')}${src(v.items[k].from)}`);
  if (v.note.text) xs.push(`${v.note.text}${src(v.note.from)}`);
  return xs.length ? xs.join('／') : '指定なし（AIにお任せ）';
}

// ---------------- 矛盾の参考警告 ----------------

const CONFLICTS: [string, string][] = [
  ['whisper', 'f_projected'],
  ['quiet', 'f_projected'],
  ['m_polite', 'm_casual'],
  ['m_polite', 'm_curt'],
  ['m_refined', 'm_casual'],
  ['m_refined', 'm_curt'],
  ['gentle', 'm_curt'],
  ['gentle', 'm_aloof'],
  ['m_friendly', 'm_aloof'],
  ['m_friendly', 'm_curt'],
  ['m_aloof', 'e_affectionate'],
  ['m_aloof', 'cheerful'],
  ['m_curt', 'e_affectionate'],
  ['gentle', 'angry'],
  ['cheerful', 'sad'],
  ['cheerful', 'e_wistful'],
  ['happy', 'sad'],
  ['happy', 'angry'],
  ['e_affectionate', 'angry'],
  ['t_clear', 't_husky'],
  ['t_clear', 't_gravelly'],
  ['t_bright', 't_deep'],
  ['p_high', 't_deep'],
  ['a_child', 't_deep'],
  ['a_child', 't_gravelly'],
  ['a_child', 't_resonant'],
];
/** 食い違いそうな組み合わせ（工房の判断。生成結果で確かめたものではない） */
export function voiceConflicts(v: ResolvedVoice): string[] {
  const words = [...v.delivery, ...(['pitch', 'timbre', 'age', 'speed'] as const).flatMap((k) => v.items[k].words)];
  const ids = new Set(words.map((x) => x.id));
  const name = (id: string) => `${GROUP_JA[BY_ID.get(id)!.group]}「${BY_ID.get(id)!.ja}」`;
  const out = CONFLICTS.filter(([a, b]) => ids.has(a) && ids.has(b)).map(([a, b]) => `${name(a)}と${name(b)}`);
  // 「無感情に」は、ほかの感情と一緒には成り立たない
  if (ids.has('e_emotionless')) for (const x of words) if (x.group === 'emotion' && x.id !== 'e_emotionless') out.push(`${name('e_emotionless')}と${name(x.id)}`);
  // 自由入力との食い違い（高さと速さだけを見る）
  const n = ` ${v.note.text.toLowerCase()} `;
  const has = (re: RegExp) => re.test(n);
  if ((ids.has('p_low') || ids.has('p_slightly_low')) && has(/\bhigh(-pitched)?\b/)) out.push(`${GROUP_JA.pitch}「低め」と、声の特徴の自由入力（high）`);
  if ((ids.has('p_high') || ids.has('p_slightly_high')) && has(/\b(low(-pitched)?|deep)\b/)) out.push(`${GROUP_JA.pitch}「高め」と、声の特徴の自由入力（low・deep）`);
  if ((ids.has('s_slow') || ids.has('s_unhurried')) && has(/\b(fast|quick|rapid)(ly)?\b/)) out.push(`${GROUP_JA.speed}「ゆっくりめ」と、声の特徴の自由入力（fast など）`);
  if ((ids.has('s_fast') || ids.has('s_slightly_fast')) && has(/\bslow(ly)?\b/)) out.push(`${GROUP_JA.speed}「速め」と、声の特徴の自由入力（slow）`);
  return out;
}

// ---------------- 編集操作 ----------------

/** 選び方を変える。「このカットだけ変更する」は、引き継いでいた値から始める。「引き継ぐ」は、このカットの指定を消す */
export function setVoiceMode(s: Speech, ch: Character | undefined, key: VoiceKey, mode: VoiceModeUi): void {
  if (voiceMode(s, key) === mode) return;
  delete s.legacyNotes;
  const v = (s.voice ??= {});
  if (key === 'manner') s.delivery = s.delivery.filter((id) => BY_ID.get(id)?.group !== 'manner');
  if (key === 'note') delete s.voiceEn;
  if (mode === 'inherit') delete v[key];
  else if (mode === 'none') v[key] = { m: 'none' };
  else {
    if (key === 'manner') {
      v.manner = { m: 'set' };
      s.delivery = [...pick(ch?.voice?.manner, 'manner').map((x) => x.id), ...s.delivery];
    } else if (key === 'note') {
      v.note = { m: 'set' };
      if (ch?.voice?.noteEn) s.voiceEn = ch.voice.noteEn;
    } else v[key] = { m: 'set', v: pick(ch?.voice?.[key], key).map((x) => x.id) };
  }
  if (!Object.keys(v).length) delete s.voice;
}
/** このカットの値を選ぶ（口調・発声方法・感情は、選んだ順を保って delivery に入れる） */
export function setVoiceWords(s: Speech, group: VoiceGroup, ids: string[]): void {
  delete s.legacyNotes;
  if (group === 'manner' || group === 'phonation' || group === 'emotion') {
    s.delivery = [...s.delivery.filter((id) => BY_ID.get(id)?.group !== group || ids.includes(id)), ...ids.filter((id) => !s.delivery.includes(id))];
    if (group === 'manner') (s.voice ??= {}).manner = { m: 'set' };
  } else (s.voice ??= {})[group] = { m: 'set', v: ids };
}
/** キャラクターに登録する。空にすると登録を外す */
export function setCharacterVoice(ch: Character, key: VoiceItem | 'noteEn', value: string[] | string): void {
  const v = (ch.voice ??= {});
  if (!value.length) delete v[key];
  else if (key === 'noteEn') v.noteEn = (value as string).slice(0, 200);
  else v[key] = value as string[];
  if (!Object.keys(v).length) delete ch.voice;
}
export const characterVoiceJa = (ch: Character): string => [...VOICE_ITEMS.flatMap((k) => pick(ch.voice?.[k], k).map((x) => x.ja)), ch.voice?.noteEn ?? ''].filter(Boolean).join('・');

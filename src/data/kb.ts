// 実行時データ（public/data/*.json）の型と読み込み。
export interface DictItem {
  id: string;
  kind: 'motion' | 'camera' | 'direction';
  nameJa: string;
  category: string;
  en: string;
  ja: string;
  tipJa: string;
  failureJa: string;
  scope: 'common' | 'service_specific';
  group: string;
  needs: string[];
  conflicts: string[];
  requires: string | null;
  status: 'unverified' | 'observed' | 'verified';
  evidenceJa: string;
  /** 動きの役割（工房独自の設計上の分類）：主動作・補助動作・時間の指定。動き以外は null */
  role: 'main' | 'aux' | 'timing' | null;
  /** 日本語で人物名をどう付けるか：ga=「名が」／no=「名の」／none=付けない */
  jaSubject: 'ga' | 'no' | 'none';
  /** この項目に必要な人数（0=人物がいなくても使える） */
  minPeople: number;
  /** 人物なしのカットで使う言い回し（人物の語を含まない） */
  none?: { en: string; ja: string };
  /** 2人以上のカットで使う言い回し */
  multi?: { en: string; ja: string };
  /** 演出スタイル用に足した語彙（辞書61項目とは別枠） */
  pack?: 'style';
}

/** 演出スタイル（SP01〜SP20）。「どう見せるか」を受け持つ。全種未検証 */
export interface StyleCut {
  role: string;
  labelJa: string;
  ratioPct: number;
  people: number;
  /** 1人のカットで映る人物の番号（省略時は1人目） */
  who?: number;
  shot: string;
  method: 'video' | 'still';
  stillMotion?: 'none' | 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right';
  main: string[];
  aux: string[];
  directions: string[];
  camera?: string;
  transition: 'cut' | 'dissolve' | 'fade_black' | 'fade_white';
  transitionSec?: number;
}
export interface StylePreset {
  id: string;
  nameJa: string;
  nameEn: string;
  category: string;
  sourceGenreJa: string;
  conceptJa: string;
  suitableJa: string;
  emotionsJa: string;
  recommendedSec: number;
  minSec: number;
  aspect: string;
  speed: 'slow' | 'normal' | 'fast';
  telopStyle: 'standard' | 'band' | 'title' | 'subtle';
  opening: { kind: 'fade_black' | 'fade_white'; sec: number } | null;
  needPeople: number;
  cuts: StyleCut[];
  telops: { cut: number; text: string }[];
  /** 後編集で実現する演出（編集指示書に載せる。生成プロンプトには入れない） */
  edit: { telopJa: string; musicSyncJa: string; notesJa: string[] };
  materialsJa: string;
  failureJa: string;
  cautionJa: string;
  differenceJa?: string;
  ai_verified: false;
  evidenceJa: string;
}

/** 初心者向けの演出プリセット（1カット用）。組み合わせとしての生成結果は未検証 */
export interface DirectionPreset {
  id: string;
  nameJa: string;
  descJa: string;
  motions: string[];
  camera?: string;
  directions: string[];
  speed?: 'slow' | 'normal' | 'fast';
}
export interface TermPair {
  id: string;
  ja: string;
  en: string;
  both: boolean;
}
export interface MotionBudgetTier {
  maxSec: number | null;
  main: number;
  aux: number;
}

export interface PresetCut {
  role: string;
  sec: number;
  shot: string;
  motions: string[];
  camera?: string;
  directions: string[];
  method?: string;
  telop?: string;
  noteJa?: string;
  /** 0=人物なし（風景・物だけのカット） */
  people?: number;
}
export interface Preset {
  id: string;
  nameJa: string;
  purpose: string;
  baseDurationSec: number;
  aspects: string[];
  aimJa: string;
  cuts: PresetCut[];
  notesJa: string;
  materialsJa: string[];
}

/** サービスプロファイルの1項目。value=null は不明で、条件判定に使わない */
export interface Spec<T = any> {
  value: T | null;
  basis: 'official' | 'official_snippet' | 'provider_reported' | 'environment' | 'experiment' | 'third_party' | 'unknown';
  checkedAt: string;
  noteJa?: string;
  sources?: string[];
  [k: string]: any;
}
export interface DurationSpec {
  min?: number;
  max?: number;
  step?: number;
  options?: number[];
}
export interface ServiceModel {
  id: string;
  nameJa: string;
  duration: Spec<DurationSpec>;
  resolution?: string;
  /** セリフの音声生成（モデルごと） */
  speech?: SpeechSpec;
}
/** セリフの音声生成への対応。value=null は未確認。langs は対応言語が分かっているときだけ */
export interface SpeechSpec extends Spec<boolean> {
  langs?: string[];
}
export interface Service {
  id: string;
  nameJa: string;
  kind: 'format' | 'service' | 'agent';
  format: string;
  priority?: boolean;
  descJa?: string;
  model?: string;
  researchDate?: string;
  basisNoteJa?: string;
  models?: ServiceModel[];
  defaultModel?: string;
  duration?: Spec<DurationSpec>;
  aspects?: Spec<string[]>;
  startFrame?: Spec<boolean>;
  endFrame?: Spec<boolean>;
  refImages?: Spec<{ max: number | null; recommended: number[] | null; syntax: string | null }>;
  negativeField?: Spec<boolean>;
  timeSegments?: Spec<{ syntax: string }>;
  promptLimit?: Spec<{ value: number; unit: 'chars' | 'tokens' }>;
  audio?: Spec<any>;
  speech?: SpeechSpec;
  costs?: Spec<{ model: string; sec: number; mode: string; credits: number }>[];
  costNoteJa?: string;
  limits?: Record<string, Spec<number>>;
  noticesJa?: string[];
  promptStyle?: string;
  [k: string]: any;
}

export interface TelopStyle {
  id: string;
  nameJa: string;
  heightPct: number;
  color: string;
  strokeColor: string | null;
  strokePx: number;
  band: { color: string; opacity: number; padPct: number } | null;
  font: 'gothic' | 'mincho';
  weight: number;
}

export interface Defaults {
  genSec: { muse: { observed: number[] } };
  priority: { required: string[] };
  maxAttempts: { required: number; optional: number; meaning: string };
  transition: Record<string, number>;
  telop: { insetSec: number; style: string; position: string; offsetPct: number };
  fade: { in: number; out: number };
  loudness: { lufs: number; truePeak: number; sfxDb: number; underVoiceDb: number; basisJa: string };
  export: { format: string; fps: number; size: Record<string, [number, number]> };
  allowedChanges: string[];
  regenConditions: string[];
  beat: { offset: number; beatsPerBar: number };
  [k: string]: any;
}

export interface KB {
  /** 辞書61項目 */
  dict: DictItem[];
  /** 演出スタイル用に足した語彙 */
  phrases: DictItem[];
  styles: StylePreset[];
  styleById: Map<string, StylePreset>;
  styleCategories: { id: string; nameJa: string }[];
  byId: Map<string, DictItem>;
  presets: Preset[];
  services: Service[];
  serviceById: Map<string, Service>;
  defaults: Defaults;
  telopStyles: TelopStyle[];
  timing: any;
  materialRules: any;
  meta: any;
  directionPresets: DirectionPreset[];
  termPairs: TermPair[];
}

export function makeKB(raw: {
  dictionary: any;
  presets: any;
  services: any;
  defaults: any;
  telop_styles: any;
  timing: any;
  material_rules: any;
  data_meta: any;
  direction_presets: any;
  term_pairs: any;
  style_phrases: any;
  style_presets: any;
}): KB {
  const dict: DictItem[] = raw.dictionary.items;
  const phrases: DictItem[] = raw.style_phrases.items;
  const styles: StylePreset[] = raw.style_presets.styles;
  const services: Service[] = raw.services.services;
  return {
    dict,
    phrases,
    styles,
    styleById: new Map(styles.map((x) => [x.id, x])),
    styleCategories: raw.style_presets.categories,
    byId: new Map([...dict, ...phrases].map((d) => [d.id, d])),
    presets: raw.presets.presets,
    services,
    serviceById: new Map(services.map((s) => [s.id, s])),
    defaults: raw.defaults,
    telopStyles: raw.telop_styles.styles,
    timing: raw.timing,
    materialRules: raw.material_rules,
    meta: raw.data_meta,
    directionPresets: raw.direction_presets.presets,
    termPairs: raw.term_pairs.pairs,
  };
}

const FILES = ['dictionary', 'presets', 'services', 'defaults', 'telop_styles', 'timing', 'material_rules', 'data_meta', 'direction_presets', 'term_pairs', 'style_phrases', 'style_presets'] as const;

export async function loadKB(base = './data/'): Promise<KB> {
  const parts = await Promise.all(
    FILES.map(async (f) => {
      const r = await fetch(base + f + '.json');
      if (!r.ok) throw new Error(`データ ${f}.json を読み込めませんでした（${r.status}）`);
      return [f, await r.json()] as const;
    }),
  );
  return makeKB(Object.fromEntries(parts) as any);
}

export const BASIS_JA: Record<Spec['basis'], string> = {
  official: '公式本文で確認',
  official_snippet: '公式（検索結果の抜粋のみ）',
  provider_reported: '提供元の報告',
  environment: '実行環境で確認',
  experiment: '実験での観察',
  third_party: '第三者の情報',
  unknown: '未確認',
};

export const STATUS_JA: Record<DictItem['status'], string> = {
  unverified: '未検証',
  observed: '観察あり',
  verified: '検証済み',
};

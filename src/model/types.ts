// 共通映像設計データ（設計書v0.2 6章）。特定の生成AIに依存しない。project.json がこの形で保存され、唯一の正になる。

/** 値の取り方。auto=お任せ / unset=指定なし / none=使わない / set=指定 */
export type FieldMode = 'auto' | 'unset' | 'none' | 'set';
export interface Field<T> {
  m: FieldMode;
  v?: T;
  /** 値を保持したまま出力しない */
  off?: boolean;
}

export type Mode = 'image' | 'pv' | 'music';
export type Aspect = '9:16' | '16:9' | '4:5' | '1:1';
export type SnsId = 'vertical_short' | 'feed' | 'horizontal';
export type ShotSize = 'wide' | 'full' | 'upper' | 'closeup' | 'detail';
export type CutMethod = 'video' | 'still' | 'title';
export type TransitionKind = 'cut' | 'dissolve' | 'fade_black' | 'fade_white';
export type Pronoun = 'she' | 'he' | 'neutral' | 'name';
export type RefRole = 'identity' | 'outfit' | 'background' | 'style' | 'expression';
export type MaterialType =
  | 'base' | 'three_view' | 'front' | 'side' | 'back' | 'full_body' | 'upper_body' | 'face'
  | 'expression' | 'pose' | 'costume' | 'background' | 'group' | 'storyboard'
  | 'start_frame' | 'end_frame' | 'still_image' | 'title_background' | 'other';
export type TelopStyleId = 'standard' | 'band' | 'title' | 'subtle';
export type ServiceId = string;

export interface Plan {
  purpose: Field<string>;
  durationSec: Field<number>;
  sns: Field<SnsId>;
  aspect: Field<Aspect>;
  presetId: Field<string>;
  styleNote: Field<string>;
  /** 画風の文言を固定する（文字数調整で削らない） */
  styleLocked: boolean;
  moods: Field<string[]>;
  appeal: Field<string>;
  title?: string;
  credits?: string;
  style?: StyleChoice;
}

export interface KeepItem {
  text: string;
  /** true なら文字数調整で削らない（既定 true） */
  locked: boolean;
}

/** キャラクターに登録でき、カットに引き継ぐ声の項目（値は engine/voice.ts の VOICE_WORDS のID） */
export type VoiceItem = 'pitch' | 'timbre' | 'age' | 'manner' | 'speed';
/** note = 声の特徴の自由入力 */
export type VoiceKey = VoiceItem | 'note';
export interface CharacterVoice {
  pitch?: string[];
  timbre?: string[];
  age?: string[];
  manner?: string[];
  speed?: string[];
  /** 声の特徴（英語の自由入力） */
  noteEn?: string;
}
/**
 * カットでの声の指定。項目がなければ「キャラクター設定を引き継ぐ」。
 * set=このカットだけ変更する／none=指定しない（AIにお任せ）。
 * 口調の値は Speech.delivery に、声の特徴の値は Speech.voiceEn に入る（v0.4.0 から続く入れ場所）。
 */
export interface CutVoice {
  pitch?: { m: 'set' | 'none'; v?: string[] };
  timbre?: { m: 'set' | 'none'; v?: string[] };
  age?: { m: 'set' | 'none'; v?: string[] };
  manner?: { m: 'set' | 'none'; v?: string[] };
  speed?: { m: 'set' | 'none'; v?: string[] };
  note?: { m: 'set' | 'none'; v?: string[] };
}

export interface Character {
  id: string;
  name: string;
  pronoun: Pronoun;
  /** 英文プロンプトで名前を使うときの表記（例: Teo） */
  nameEn?: string;
  descEn?: string;
  mustKeep: KeepItem[];
  allowedChanges: Field<string[]>;
  regenConditions: Field<string[]>;
  /**
   * 外見の参照資料（三面図・設定画など）。このキャラが登場するすべてのカット（生成単位）に引き継いで添付する（v0.2.2）。
   * カット単位の refs と合わせて使う。
   */
  refAssetIds?: string[];
  /** 基本の声（v0.5.0）。話者にしたカットに引き継ぐ。同じ声の再現を保証するものではない */
  voice?: CharacterVoice;
}

export interface AssetAttrs {
  outfit?: string;
  location?: string;
  pose?: string;
  expression?: string;
  shotSize?: ShotSize;
  timeOfDay?: string;
}

export interface AssetRef {
  id: string;
  kind: 'image' | 'audio';
  name: string;
  mime: string;
  ext: string;
  bytes: number;
  width?: number;
  height?: number;
  durationSec?: number;
  type: MaterialType;
  characterId?: string;
  attrs: AssetAttrs;
  usage: 'generation' | 'design_only';
  rights?: { source?: string; license?: string; memo?: string };
  addedAt: string;
}

export interface FrameRef {
  assetId?: string;
  materialId?: string;
}

export interface CutRef {
  assetId: string;
  role: RefRole;
  characterId?: string;
}

/** 実測した解像度とfps（v0.2.2：生成・納品を区別して記録する） */
export interface MeasuredVideo {
  width?: number;
  height?: number;
  fps?: number;
}

export interface ResultLog {
  at: string;
  serviceId: string;
  model?: string;
  method: CutMethod;
  attempt: number;
  promptSnapshot?: string;
  outcome: 'adopted' | 'rejected' | 'retry' | 'replaced';
  reason?: string;
  issues: string[];
  fileName?: string;
  note?: string;
  source: 'manual' | 'import';
  /** 生成クリップ（中間素材）の実測値 */
  generated?: MeasuredVideo;
  /** 納品物の値。upscaled=true はネイティブ生成ではなく拡大したもの */
  delivered?: MeasuredVideo & { upscaled?: boolean; upscaleMethod?: string };
}

/** 演出スタイルが受け持つ項目（どう見せるか）。aux は補助動作の一覧 */
export interface LookValues {
  camera?: Field<string>;
  aux?: string[];
  directions?: Field<string[]>;
  speed?: Field<'slow' | 'normal' | 'fast'>;
  transition?: { kind: Field<TransitionKind>; sec: number };
  stillMotion?: Field<'none' | 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right'>;
}
export type LookKey = keyof LookValues;

/**
 * 見せ方の値がどこから来たかの記録（手動編集を項目ごとに守るため）。今の値と違えば、手で変えたとみなす。
 * 記録がない項目は、値が入っていれば手動とみなす（この機能より前に作ったカットも守られる）。
 */
export interface CutLook {
  /** 構成プリセットが入れた値 */
  preset?: LookValues;
  /** 演出スタイルが入れた値 */
  applied?: LookValues;
  /** 演出スタイルを重ねる直前の値（解除すると戻る） */
  base?: LookValues;
  /** 手で変えたと分かっている項目 */
  manual?: LookKey[];
  /** ディゾルブの重なり分として尺に足した秒数（次のカットの開始と完成尺を変えないため） */
  addedSec?: number;
}

export type SpeechLang = 'ja' | 'en' | 'zh' | 'ko' | 'other';
/** 声の用意のしかた：generate=動画と一緒に生成する／post=別に用意した音声を後編集で重ねる */
export type SpeechSource = 'generate' | 'post';

/** セリフ・ナレーション（v0.4.0）。なければ「セリフなし」。1カットに1人分 */
export interface Speech {
  kind: 'line' | 'narration';
  /** 声の主。セリフは映る人物から選ぶ。ナレーションでは任意（なければ画面外の語り手） */
  speakerId?: string;
  /** お任せ：セリフ=動画と一緒に生成、ナレーション=後編集で重ねる */
  source: Field<SpeechSource>;
  /** 発話内容。入力した原文のまま出力する */
  text: string;
  lang: SpeechLang;
  /** 口調・発声方法・感情（engine/voice.ts の VOICE_WORDS のID。選んだ順に出力する） */
  delivery: string[];
  /** 話し方の補足（英語） */
  deliveryEn?: string;
  /** 声の特徴（英語。PIXAI の公式書式で最初に書く項目） */
  voiceEn?: string;
  /** 声の項目ごとの上書き（v0.5.0） */
  voice?: CutVoice;
  /** v0.4.0 で書いた自由入力。v0.4.0 が出していた範囲にだけ出力する（声の設定を編集すると外れる） */
  legacyNotes?: boolean;
  /** 発話の区間。完成映像でのカットの開始からの秒。なければカット全体を目安にする */
  timing?: { start: number; end: number };
}

export interface Cut {
  id: string;
  label?: string;
  role?: string;
  method: Field<CutMethod>;
  /** 完成映像上の尺 D（前後のトランジションを含む） */
  durationSec: number;
  /** 生成尺 G（動画生成のみ） */
  genSec: Field<number>;
  /** 生成クリップ内の採用開始秒 */
  useIn: Field<number>;
  genUnitId?: string;
  stillMotion: Field<'none' | 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right'>;
  transitionOut: { kind: Field<TransitionKind>; sec: number };
  priority: Field<'required' | 'optional'>;
  /** 試行回数の上限。自動再生成の許可ではない（v0.2.1） */
  maxAttempts: Field<number>;
  fallback: Field<'still' | 'drop' | 'none'>;
  genAudio: Field<'remove' | 'use' | 'replace'>;
  subjects: string[];
  startFrame?: FrameRef;
  endFrame?: FrameRef;
  refs: CutRef[];
  shotSize: Field<ShotSize>;
  motions: Field<string[]>;
  /** 2人以上のカットで、その動作をだれがするか（動作ID → キャラクターID または 'all'）。なければ全員 */
  actors?: Record<string, string>;
  camera: Field<string>;
  directions: Field<string[]>;
  speed: Field<'slow' | 'normal' | 'fast'>;
  /** 時間の区切り。assetId があれば中間フレーム（その時刻の目標の状態）として扱う（v0.2.2） */
  beats?: { from: number; to: number; textJa: string; textEn?: string; assetId?: string }[];
  avoid: string[];
  freeJa?: string;
  freeEn?: string;
  sfx?: string;
  speech?: Speech;
  results: ResultLog[];
  look?: CutLook;
}

/** テロップの種類（v0.4.0）。どれも後編集で載せる */
export type TelopKind = 'title' | 'effect' | 'subtitle';

export interface Telop {
  id: string;
  kind: TelopKind;
  /**
   * セリフ字幕の連動先のカットID。文面と表示時間はそのカットのセリフから取る（computeTimeline() が出す）。
   * manual にある項目は手で直した値（text・startSec・endSec）を使う。
   */
  speechOf?: string;
  manual?: ('text' | 'time')[];
  text: string;
  /**
   * 表示区間。anchorCutId がなければ完成映像上の絶対秒。
   * anchorCutId があれば、そのカットの開始からの相対秒（カットが動くと一緒に動く）。絶対秒は computeTimeline() が出す。
   */
  startSec: number;
  endSec: number;
  anchorCutId?: string;
  position: 'top_safe' | 'center' | 'lower_safe';
  offsetPct: number;
  styleId: Field<TelopStyleId>;
  /** 演出スタイルが入れた見た目と、その前の値 */
  look?: { applied?: Field<TelopStyleId>; base?: Field<TelopStyleId>; manual?: boolean };
}

/** 冒頭の入り方（1カット目のフェードイン）。編集で付ける */
export interface Opening {
  kind: 'fade_black' | 'fade_white';
  sec: number;
}

/** 選んでいる演出スタイル。overlay=今のカットに重ねた／base=スタイルの5カットから作った */
export interface StyleChoice {
  id: string;
  mode: 'overlay' | 'base';
  openingApplied?: Opening;
}

export interface Marker {
  id: string;
  t: number;
  label: string;
  kind: 'section' | 'peak' | 'afterglow' | 'other';
  status: 'candidate' | 'confirmed';
  source: 'user' | 'music_studio' | 'rms';
}

export interface Loudness {
  lufs: number;
  truePeak: number;
  sfxDb: number;
  underVoiceDb: number;
}

export interface AudioTrack {
  assetId: string;
  durationSec: number;
  peaks: number[];
  rms: number[];
  useFrom: number;
  useTo: number;
  bgmAt: number;
  fadeIn: Field<number>;
  fadeOut: Field<number>;
  bpm?: { value: number; source: 'manual' | 'tap' | 'music_studio'; confirmed: boolean };
  beatOffset: number;
  beatsPerBar: number;
  loudness: Field<Loudness>;
  markers: Marker[];
  syncPoints: { id: string; markerId: string; cutId: string }[];
}

export interface MaterialItem {
  id: string;
  scope: 'shared' | 'cut';
  type: MaterialType;
  characterId?: string;
  attrs: AssetAttrs;
  cutId?: string;
  role?: 'start_frame' | 'end_frame' | 'still_image' | 'title_background' | 'storyboard';
  priority: 'required' | 'recommended' | 'optional';
  reasonJa: string;
  compositionJa: string;
  cutIds: string[];
  ruleIds: string[];
  status: 'suggested' | 'have' | 'make' | 'skip';
  assetId?: string;
  manual?: boolean;
}

export interface ZipSettings {
  /** 楽曲を含める */
  includeAudio: boolean;
  /** カットで使う素材だけを含める */
  onlyUsed: boolean;
}

export interface OutputSettings {
  /** 出力先（generic_en / generic_ja / pixai / pixai_studio / muse / その他のサービスID） */
  target: ServiceId;
  pixaiModel?: string;
  /** Muse 宛てで辞書の英語例文を参考として併記する */
  museEnglishReference: boolean;
  /** 利用者が上限超過のまま出力することを選んだカット */
  allowOverLimit: string[];
  zip?: ZipSettings;
}

export interface ConsultSettings {
  scope: 'strict' | 'adjust' | 'bold';
  purposes: string[];
  extraJa?: string;
}

export interface Project {
  format: 'video-prompt-studio/project';
  version: number;
  appVersion: string;
  id: string;
  /** 保存のたびに+1。出力に入れて版の取り違えを検出する */
  revision: number;
  name: string;
  createdAt: string;
  updatedAt: string;
  mode: Mode;
  plan: Plan;
  characters: Character[];
  assetRefs: AssetRef[];
  audio?: AudioTrack;
  cuts: Cut[];
  opening?: Opening;
  telops: Telop[];
  materialPlan: MaterialItem[];
  production: { trialCutIds: Field<string[]> };
  output: OutputSettings;
  consult: ConsultSettings;
  /** 利用者が「意図的に採用」した警告のID */
  acks: string[];
}

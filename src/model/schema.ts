// 読み込み時の検査（zod）。読み込むJSONは信用せず、形が合わなければ何も変えずに拒否する。
import { z } from 'zod';

const field = <T extends z.ZodTypeAny>(v: T) =>
  z.object({ m: z.enum(['auto', 'unset', 'none', 'set']), v: v.optional(), off: z.boolean().optional() });

const id = z.string().min(1).max(80);
const num = z.number().finite();
const shot = z.enum(['wide', 'full', 'upper', 'closeup', 'detail']);
const materialType = z.enum([
  'base', 'three_view', 'front', 'side', 'back', 'full_body', 'upper_body', 'face', 'expression', 'pose', 'costume',
  'background', 'group', 'storyboard', 'start_frame', 'end_frame', 'still_image', 'title_background', 'other',
]);
const attrs = z.object({
  outfit: z.string().max(200).optional(),
  location: z.string().max(200).optional(),
  pose: z.string().max(200).optional(),
  expression: z.string().max(200).optional(),
  shotSize: shot.optional(),
  timeOfDay: z.string().max(200).optional(),
});
const frame = z.object({ assetId: id.optional(), materialId: id.optional() });
const result = z.object({
  at: z.string(),
  serviceId: z.string(),
  model: z.string().optional(),
  method: z.enum(['video', 'still', 'title']),
  attempt: z.number().int().min(1).max(1000),
  promptSnapshot: z.string().max(50000).optional(),
  outcome: z.enum(['adopted', 'rejected', 'retry', 'replaced']),
  reason: z.string().max(2000).optional(),
  issues: z.array(z.string().max(500)).max(100),
  fileName: z.string().max(300).optional(),
  note: z.string().max(5000).optional(),
  source: z.enum(['manual', 'import']),
  generated: z.object({ width: z.number().int().positive().optional(), height: z.number().int().positive().optional(), fps: num.positive().max(240).optional() }).optional(),
  delivered: z.object({ width: z.number().int().positive().optional(), height: z.number().int().positive().optional(), fps: num.positive().max(240).optional(), upscaled: z.boolean().optional(), upscaleMethod: z.string().max(200).optional() }).optional(),
});

const transition = z.object({ kind: field(z.enum(['cut', 'dissolve', 'fade_black', 'fade_white'])), sec: num.min(0).max(10) });
const stillMotion = field(z.enum(['none', 'zoom_in', 'zoom_out', 'pan_left', 'pan_right']));
const speed = field(z.enum(['slow', 'normal', 'fast']));
const lookValues = z.object({
  camera: field(z.string().max(60)).optional(),
  aux: z.array(z.string().max(60)).max(20).optional(),
  directions: field(z.array(z.string().max(60)).max(20)).optional(),
  speed: speed.optional(),
  transition: transition.optional(),
  stillMotion: stillMotion.optional(),
});
const telopStyle = field(z.enum(['standard', 'band', 'title', 'subtle']));
const opening = z.object({ kind: z.enum(['fade_black', 'fade_white']), sec: num.min(0).max(5) });

const voiceIds = z.array(z.string().max(40)).max(5);
const cutVoiceItem = z.object({ m: z.enum(['set', 'none']), v: voiceIds.optional() }).optional();

const speech = z.object({
  kind: z.enum(['line', 'narration']),
  speakerId: id.optional(),
  source: field(z.enum(['generate', 'post'])),
  text: z.string().max(500),
  lang: z.enum(['ja', 'en', 'zh', 'ko', 'other']),
  delivery: z.array(z.string().max(40)).max(10),
  deliveryEn: z.string().max(200).optional(),
  voiceEn: z.string().max(200).optional(),
  voice: z.object({ pitch: cutVoiceItem, timbre: cutVoiceItem, age: cutVoiceItem, manner: cutVoiceItem, speed: cutVoiceItem, note: cutVoiceItem }).optional(),
  legacyNotes: z.boolean().optional(),
  timing: z.object({ start: num, end: num }).optional(),
});

export const cutSchema = z.object({
  id,
  label: z.string().max(200).optional(),
  role: z.string().max(40).optional(),
  method: field(z.enum(['video', 'still', 'title'])),
  durationSec: num.min(0.1).max(600),
  genSec: field(num.min(0.1).max(600)),
  useIn: field(num.min(0).max(600)),
  genUnitId: z.string().max(80).optional(),
  stillMotion,
  transitionOut: transition,
  priority: field(z.enum(['required', 'optional'])),
  maxAttempts: field(z.number().int().min(1).max(20)),
  fallback: field(z.enum(['still', 'drop', 'none'])),
  genAudio: field(z.enum(['remove', 'use', 'replace'])),
  subjects: z.array(id).max(20),
  startFrame: frame.optional(),
  endFrame: frame.optional(),
  refs: z.array(z.object({ assetId: id, role: z.enum(['identity', 'outfit', 'background', 'style', 'expression']), characterId: id.optional() })).max(50),
  shotSize: field(shot),
  motions: field(z.array(z.string().max(60)).max(20)),
  actors: z.record(z.string().max(60), z.string().max(80)).optional(),
  camera: field(z.string().max(60)),
  directions: field(z.array(z.string().max(60)).max(20)),
  speed,
  beats: z.array(z.object({ from: num, to: num, textJa: z.string().max(2000), textEn: z.string().max(2000).optional(), assetId: id.optional() })).max(50).optional(),
  avoid: z.array(z.string().max(500)).max(50),
  freeJa: z.string().max(5000).optional(),
  freeEn: z.string().max(5000).optional(),
  sfx: z.string().max(1000).optional(),
  speech: speech.optional(),
  results: z.array(result).max(500),
  look: z.object({
    preset: lookValues.optional(),
    applied: lookValues.optional(),
    base: lookValues.optional(),
    manual: z.array(z.enum(['camera', 'aux', 'directions', 'speed', 'transition', 'stillMotion'])).max(10).optional(),
    addedSec: num.min(0).max(10).optional(),
  }).optional(),
});

export const projectSchema = z.object({
  format: z.literal('video-prompt-studio/project'),
  version: z.number().int().min(1),
  appVersion: z.string().max(40),
  id,
  revision: z.number().int().min(0),
  name: z.string().max(200),
  createdAt: z.string(),
  updatedAt: z.string(),
  mode: z.enum(['image', 'pv', 'music']),
  plan: z.object({
    purpose: field(z.string().max(60)),
    durationSec: field(num.min(1).max(600)),
    sns: field(z.enum(['vertical_short', 'feed', 'horizontal'])),
    aspect: field(z.enum(['9:16', '16:9', '4:5', '1:1'])),
    presetId: field(z.string().max(20)),
    styleNote: field(z.string().max(2000)),
    styleLocked: z.boolean(),
    moods: field(z.array(z.string().max(100)).max(20)),
    appeal: field(z.string().max(1000)),
    title: z.string().max(200).optional(),
    credits: z.string().max(1000).optional(),
    style: z.object({ id: z.string().max(20), mode: z.enum(['overlay', 'base']), openingApplied: opening.optional() }).optional(),
  }),
  characters: z.array(z.object({
    id,
    name: z.string().max(100),
    pronoun: z.enum(['she', 'he', 'neutral', 'name']),
    nameEn: z.string().max(100).optional(),
    descEn: z.string().max(3000).optional(),
    mustKeep: z.array(z.object({ text: z.string().max(300), locked: z.boolean() })).max(50),
    allowedChanges: field(z.array(z.string().max(200)).max(30)),
    regenConditions: field(z.array(z.string().max(200)).max(30)),
    refAssetIds: z.array(id).max(20).optional(),
    voice: z.object({ pitch: voiceIds.optional(), timbre: voiceIds.optional(), age: voiceIds.optional(), manner: voiceIds.optional(), speed: voiceIds.optional(), noteEn: z.string().max(200).optional() }).optional(),
  })).max(20),
  assetRefs: z.array(z.object({
    id,
    kind: z.enum(['image', 'audio']),
    name: z.string().max(200),
    mime: z.string().max(60),
    ext: z.string().max(10),
    bytes: z.number().int().min(0),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    durationSec: num.min(0).optional(),
    type: materialType,
    characterId: id.optional(),
    attrs,
    usage: z.enum(['generation', 'design_only']),
    rights: z.object({ source: z.string().max(300).optional(), license: z.string().max(300).optional(), memo: z.string().max(1000).optional() }).optional(),
    addedAt: z.string(),
  })).max(500),
  audio: z.object({
    assetId: id,
    durationSec: num.min(0),
    peaks: z.array(num).max(20000),
    rms: z.array(num).max(20000),
    useFrom: num.min(0),
    useTo: num.min(0),
    bgmAt: num.min(0),
    fadeIn: field(num.min(0).max(30)),
    fadeOut: field(num.min(0).max(30)),
    bpm: z.object({ value: num.min(20).max(400), source: z.enum(['manual', 'tap', 'music_studio']), confirmed: z.boolean() }).optional(),
    beatOffset: num,
    beatsPerBar: z.number().int().min(1).max(16),
    loudness: field(z.object({ lufs: num, truePeak: num, sfxDb: num, underVoiceDb: num })),
    markers: z.array(z.object({ id, t: num.min(0), label: z.string().max(100), kind: z.enum(['section', 'peak', 'afterglow', 'other']), status: z.enum(['candidate', 'confirmed']), source: z.enum(['user', 'music_studio', 'rms']) })).max(500),
    syncPoints: z.array(z.object({ id, markerId: id, cutId: id })).max(200),
  }).optional(),
  cuts: z.array(cutSchema).min(1).max(200),
  opening: opening.optional(),
  telops: z.array(z.object({
    id,
    kind: z.enum(['title', 'effect', 'subtitle']),
    speechOf: id.optional(),
    manual: z.array(z.enum(['text', 'time'])).max(2).optional(),
    text: z.string().max(500),
    startSec: num,
    endSec: num,
    anchorCutId: id.optional(),
    position: z.enum(['top_safe', 'center', 'lower_safe']),
    offsetPct: num.min(-50).max(50),
    styleId: telopStyle,
    look: z.object({ applied: telopStyle.optional(), base: telopStyle.optional(), manual: z.boolean().optional() }).optional(),
  })).max(200),
  materialPlan: z.array(z.object({
    id,
    scope: z.enum(['shared', 'cut']),
    type: materialType,
    characterId: id.optional(),
    attrs,
    cutId: id.optional(),
    role: z.enum(['start_frame', 'end_frame', 'still_image', 'title_background', 'storyboard']).optional(),
    priority: z.enum(['required', 'recommended', 'optional']),
    reasonJa: z.string().max(2000),
    compositionJa: z.string().max(2000),
    cutIds: z.array(id).max(200),
    ruleIds: z.array(z.string().max(20)).max(20),
    status: z.enum(['suggested', 'have', 'make', 'skip']),
    assetId: id.optional(),
    manual: z.boolean().optional(),
  })).max(1000),
  production: z.object({ trialCutIds: field(z.array(id).max(50)) }),
  output: z.object({
    target: z.string().max(40),
    pixaiModel: z.string().max(40).optional(),
    museEnglishReference: z.boolean(),
    allowOverLimit: z.array(id).max(200),
    zip: z.object({ includeAudio: z.boolean(), onlyUsed: z.boolean() }).optional(),
  }),
  consult: z.object({ scope: z.enum(['strict', 'adjust', 'bold']), purposes: z.array(z.string().max(60)).max(30), extraJa: z.string().max(5000).optional() }),
  acks: z.array(z.string().max(120)).max(500),
});

/** zod のエラーを日本語の短い一覧にする */
export function describeZodError(e: z.ZodError, max = 5): string {
  return e.issues
    .slice(0, max)
    .map((i) => `・${i.path.join('.') || '(全体)'}：${i.message}`)
    .join('\n');
}

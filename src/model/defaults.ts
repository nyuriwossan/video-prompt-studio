// 既定値と生成関数。「お任せ」の具体的な値は resolve.ts が kb.defaults から決める。
import type { Character, Cut, Field, Mode, Project } from './types';
import { APP_VERSION } from '../env';

/**
 * 版2：演出スタイル・だれの動作か・冒頭のフェードインを追加（項目の追加だけ。版1の内容はそのまま）
 * 版3：セリフ・ナレーション（cut.speech）と、テロップの種類（telop.kind）を追加
 * 版4：キャラクターの声（character.voice）と、カットごとの上書き（speech.voice）を追加
 */
export const PROJECT_VERSION = 4;

export function uid(prefix: string): string {
  const r = crypto.getRandomValues(new Uint8Array(6));
  return prefix + '_' + Array.from(r, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 10);
}

export const auto = <T>(): Field<T> => ({ m: 'auto' });
export const unset = <T>(): Field<T> => ({ m: 'unset' });
export const set = <T>(v: T): Field<T> => ({ m: 'set', v });
export const isSet = <T>(f: Field<T> | undefined): f is Field<T> & { v: T } =>
  !!f && f.m === 'set' && !f.off && f.v !== undefined;
/** 指定値があればそれを、なければ fallback を返す */
export const valueOr = <T>(f: Field<T> | undefined, fallback: T): T => (isSet(f) ? f.v : fallback);

export function createCut(partial: Partial<Cut> = {}): Cut {
  return {
    id: uid('cut'),
    method: auto(),
    durationSec: 4,
    genSec: auto(),
    useIn: auto(),
    stillMotion: auto(),
    transitionOut: { kind: auto(), sec: 0 },
    priority: auto(),
    maxAttempts: auto(),
    fallback: auto(),
    genAudio: auto(),
    subjects: [],
    refs: [],
    shotSize: auto(),
    motions: unset(),
    camera: unset(),
    directions: unset(),
    speed: auto(),
    avoid: [],
    results: [],
    ...partial,
  };
}

export function createCharacter(partial: Partial<Character> = {}): Character {
  return {
    id: uid('chara'),
    name: '',
    pronoun: 'she',
    mustKeep: [],
    allowedChanges: auto(),
    regenConditions: auto(),
    ...partial,
  };
}

export function createProject(mode: Mode = 'image', name = '新しいプロジェクト'): Project {
  const now = new Date().toISOString();
  const chara = createCharacter({ name: '' });
  return {
    format: 'video-prompt-studio/project',
    version: PROJECT_VERSION,
    appVersion: APP_VERSION,
    id: uid('p'),
    revision: 0,
    name,
    createdAt: now,
    updatedAt: now,
    mode,
    plan: {
      purpose: auto(),
      durationSec: mode === 'image' ? auto() : set(20),
      sns: set('vertical_short'),
      aspect: auto(),
      presetId: auto(),
      styleNote: unset(),
      styleLocked: true,
      moods: unset(),
      appeal: unset(),
    },
    characters: [chara],
    assetRefs: [],
    cuts: [createCut({ subjects: [chara.id], durationSec: 4 })],
    telops: [],
    materialPlan: [],
    production: { trialCutIds: auto() },
    output: { target: 'pixai', museEnglishReference: true, allowOverLimit: [] },
    consult: { scope: 'adjust', purposes: [] },
    acks: [],
  };
}

export const SNS_ASPECT: Record<string, '9:16' | '16:9' | '4:5' | '1:1'> = {
  vertical_short: '9:16',
  feed: '4:5',
  horizontal: '16:9',
};

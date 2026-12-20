// 環境ごとの名前。保存領域・キャッシュの名前はここだけで作る（設計書4章・11章）。
declare const __VPS_ENV__: 'prod' | 'staging' | 'dev';
declare const __VPS_BUILD__: string;
declare const __VPS_VERSION__: string;

export type EnvName = 'prod' | 'staging' | 'dev';

const g = globalThis as any;
export const ENV: EnvName = typeof __VPS_ENV__ !== 'undefined' ? __VPS_ENV__ : (g.__VPS_TEST_ENV__ ?? 'dev');
export const BUILD: string = typeof __VPS_BUILD__ !== 'undefined' ? __VPS_BUILD__ : 'test';
export const APP_VERSION: string = typeof __VPS_VERSION__ !== 'undefined' ? __VPS_VERSION__ : '0.0.0-test';

export function namesFor(env: EnvName) {
  return {
    db: `video-prompt-studio:${env}:v1`,
    lsPrefix: `vps:${env}:`,
    cachePrefix: `vps-${env}-`,
  };
}
export const NAMES = namesFor(ENV);

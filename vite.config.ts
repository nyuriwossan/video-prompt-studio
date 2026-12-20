import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// 環境はビルドモードで決める。保存領域・SW・キャッシュの名前はすべてここから派生させる（設計書4章）。
function envOf(mode: string): 'prod' | 'staging' | 'dev' {
  if (mode === 'production') return 'prod';
  if (mode === 'staging') return 'staging';
  return 'dev';
}

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

/** ビルド成果物の一覧から Service Worker とマニフェストを書き出す */
function pwa(env: string, build: string): Plugin {
  return {
    name: 'vps-pwa',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const staging = env === 'staging';
      const manifest = {
        id: staging ? './?app=vps-staging' : './?app=vps',
        name: staging ? '動画プロンプト工房（検証版）' : '動画プロンプト工房 — Video Prompt Studio',
        short_name: staging ? '動画工房（検証）' : '動画プロンプト工房',
        description: 'あなたの世界を、動き出す物語に。SNS宣伝用の短い動画を、外部の生成AIで作るための設計と指示書を作る無料Webアプリ。',
        lang: 'ja',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#14121c',
        theme_color: '#14121c',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      };
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: JSON.stringify(manifest, null, 2) });
      // public/ の静的ファイル（data/*.json・icons）はバンドルに入らないため、別に列挙して事前キャッシュに含める
      const pub = fileURLToPath(new URL('./public/', import.meta.url));
      const walk = (dir: string): string[] =>
        readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [relative(pub, join(dir, d.name)).split(sep).join('/')]));
      const files = Array.from(new Set([...Object.keys(bundle).filter((f) => !f.endsWith('.map') && f !== 'index.html'), ...walk(pub), 'manifest.webmanifest'])).sort();
      const sw = readFileSync(new URL('./src/sw-template.js', import.meta.url), 'utf8')
        .replace('__VPS_ENV__', JSON.stringify(env))
        .replace('__VPS_BUILD__', JSON.stringify(build))
        .replace('__VPS_FILES__', JSON.stringify(files));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: sw });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = envOf(mode);
  const build = `${pkg.version}-${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}`;
  return {
    base: './',
    plugins: [react(), pwa(env, build)],
    define: {
      __VPS_ENV__: JSON.stringify(env),
      __VPS_BUILD__: JSON.stringify(build),
      __VPS_VERSION__: JSON.stringify(pkg.version),
    },
    build: { target: 'es2020', chunkSizeWarningLimit: 900 },
    test: { environment: 'node', include: ['tests/unit/**/*.test.ts'] },
  } as any;
});

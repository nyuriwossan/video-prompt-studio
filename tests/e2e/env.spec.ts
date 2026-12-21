import { test, expect, type Page } from '@playwright/test';

// 本番・検証版・既存工房のデータが互いに影響しないことを確かめる（設計書 v0.2.1 補足5）。
// GitHub Pages の工房はすべて同じオリジン（nyuriwossan.github.io）に並ぶため、同じ条件をローカルで再現する。

test.skip(({ isMobile }) => isMobile, '環境分離はビューポートに依存しないため、デスクトップでのみ実行');

async function swReady(page: Page) {
  await page.waitForFunction(async () => {
    const r = await navigator.serviceWorker.getRegistration();
    // activate（古いキャッシュの削除）が終わるまで待つ
    return r?.active?.state === 'activated';
  }, undefined, { timeout: 15000 });
}
async function newImageProject(page: Page) {
  await page.getByRole('button', { name: /手持ちの画像を動かす/ }).click();
  await expect(page.locator('.topbar')).toContainText('保存済み', { timeout: 5000 });
}
async function cacheUrls(page: Page) {
  return page.evaluate(async () => {
    const out: Record<string, string[]> = {};
    for (const k of await caches.keys()) out[k] = (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname);
    return out;
  });
}

test('本番・検証版・既存工房の保存データが分かれていて、互いに消さない', async ({ page }) => {
  // 1. 既存工房のデータを用意
  await page.goto('/other-workshop/');
  await page.evaluate(() => (window as any).seed());

  // 2. 本番版で作る
  await page.goto('/video-prompt-studio/');
  await swReady(page);
  await newImageProject(page);

  // 3. 検証版で作る（本番の Service Worker のスコープ内だが、本番SWは /staging/ を扱わない）
  await page.goto('/video-prompt-studio/staging/');
  await expect(page.getByText('検証版（staging）')).toBeVisible();
  await newImageProject(page);
  await swReady(page);
  await page.reload();
  const ctrl = await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? '');
  expect(ctrl === '' || ctrl.endsWith('/video-prompt-studio/staging/sw.js'), `検証版ページを制御しているSW: ${ctrl}`).toBe(true);

  // 4. 本番に戻ると、検証版のプロジェクトは見えない（一覧は1件）
  await page.goto('/video-prompt-studio/');
  await expect(page.locator('section', { hasText: '続きから' }).locator('button.entry')).toHaveCount(1);
  const prodCtrl = await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? '');
  expect(prodCtrl).toMatch(/\/video-prompt-studio\/sw\.js$/);

  // 5. 保存先の名前
  const dbs = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).sort());
  expect(dbs).toEqual(['story-showcase-studio', 'video-prompt-studio:prod:v1', 'video-prompt-studio:staging:v1']);
  const keys = await page.evaluate(() => Object.keys(localStorage).sort());
  for (const k of keys) {
    if (k === 'music-prompt-studio:project' || k === 'settings') continue;
    expect(k, `工房のlocalStorageキー ${k}`).toMatch(/^vps:(prod|staging):/);
  }
  expect(keys.some((k) => k.startsWith('vps:prod:'))).toBe(true);
  expect(keys.some((k) => k.startsWith('vps:staging:'))).toBe(true);

  // 6. キャッシュ：本番キャッシュに /staging/ が混ざらず、検証版キャッシュは /staging/ だけ
  const caches = await cacheUrls(page);
  const prod = Object.keys(caches).filter((k) => k.startsWith('vps-prod-'));
  const stg = Object.keys(caches).filter((k) => k.startsWith('vps-staging-'));
  expect(prod.length).toBe(1);
  expect(stg.length).toBe(1);
  expect(caches[prod[0]].length).toBeGreaterThan(3);
  expect(caches[prod[0]].filter((u) => u.includes('/staging/'))).toEqual([]);
  expect(caches[stg[0]].every((u) => u.startsWith('/video-prompt-studio/staging/'))).toBe(true);
  expect(caches['story-showcase-v1']).toEqual(['/other-workshop/marker']);

  // 7. 既存工房のデータがそのまま残っている
  await page.goto('/other-workshop/');
  const r = await page.evaluate(() => (window as any).check());
  expect(r.ls).toEqual(['{"keep":true}', 'other-workshop-settings']);
  expect(r.idb).toEqual({ keep: true });
  expect(r.cache).toBe('keep');
});

test('検証版のビルドを更新しても、本番のキャッシュと既存工房のキャッシュは消えない', async ({ page }) => {
  await page.goto('/other-workshop/');
  await page.evaluate(() => (window as any).seed());
  await page.goto('/video-prompt-studio/');
  await swReady(page);
  await page.goto('/video-prompt-studio/staging/');
  await swReady(page);
  // 古いビルドのキャッシュを模して置き、検証版SWを入れ直す（activate で自分の古いキャッシュだけ消す）
  await page.evaluate(async () => {
    await (await caches.open('vps-staging-oldbuild')).put('/video-prompt-studio/staging/old', new Response('old'));
    await (await caches.open('vps-prod-oldbuild')).put('/video-prompt-studio/old', new Response('old'));
    const r = await navigator.serviceWorker.getRegistration();
    await r?.unregister();
  });
  await page.reload();
  await page.evaluate(() => navigator.serviceWorker.register('./sw.js', { scope: './' }));
  await swReady(page);
  await page.waitForTimeout(500);
  const names = await page.evaluate(async () => (await caches.keys()).sort());
  expect(names).not.toContain('vps-staging-oldbuild');
  expect(names).toContain('vps-prod-oldbuild'); // 本番の古いキャッシュは本番SWだけが扱う
  expect(names).toContain('story-showcase-v1');
  expect(names.filter((n) => n.startsWith('vps-prod-')).length).toBeGreaterThanOrEqual(2);
});

test('一度開いたあとはオフラインでも起動できる（本番）', async ({ page, context }) => {
  await page.goto('/video-prompt-studio/');
  await swReady(page);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('あなたの世界を、動き出す物語に。')).toBeVisible();
  await page.getByRole('button', { name: /手持ちの画像を動かす/ }).click();
  await expect(page.getByRole('heading', { name: '素材' })).toBeVisible();
  await context.setOffline(false);
});

import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(__dirname, 'fixtures');
const SHOTS = path.join(__dirname, '..', '..', 'reports', 'screens');
fs.mkdirSync(SHOTS, { recursive: true });

function watchExternal(page: Page) {
  const external: string[] = [];
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith('http://localhost:4319/') && !u.startsWith('blob:') && !u.startsWith('data:')) external.push(u);
  });
  return external;
}
async function shot(page: Page, name: string) {
  await page.screenshot({ path: path.join(SHOTS, `${test.info().project.name}-${name}.png`), fullPage: true });
}
async function tab(page: Page, name: string) {
  await page.getByRole('navigation', { name: '画面の切り替え' }).getByRole('button', { name }).click();
}

const pageErrors: string[] = [];
test.beforeEach(async ({ page }) => {
  pageErrors.length = 0;
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && pageErrors.push(m.text()));
});
test.afterEach(() => {
  expect(pageErrors, 'ページ内のエラー').toEqual([]);
});

test('モードA：画像→動き→Muse指示書→再読み込みで復元→ZIP往復', async ({ page }) => {
  const external = watchExternal(page);
  await page.goto('/video-prompt-studio/staging/');
  await expect(page.getByText('あなたの世界を、動き出す物語に。')).toBeVisible();
  await expect(page.getByText('検証版', { exact: false }).first()).toBeVisible();
  await shot(page, '01-start');

  await page.getByRole('button', { name: /手持ちの画像を動かす/ }).click();
  await page.locator('input[type=file][accept^="image"]').setInputFiles(path.join(FIX, 'still.png'));
  await expect(page.locator('.thumb .badge.lock', { hasText: '開始フレームに使用中' })).toBeVisible();
  await page.getByRole('textbox', { name: '名前' }).first().fill('ユリ');
  await page.getByRole('button', { name: '＋ 要素を追加' }).click();
  await page.getByRole('textbox', { name: '固定要素1' }).fill('silver long hair');
  await shot(page, '02-assets');

  await tab(page, 'カット');
  await page.getByRole('button', { name: /瞬き・呼吸/ }).first().click();
  await page.getByRole('button', { name: /髪の揺れ/ }).first().click();
  await page.getByRole('button', { name: /固定カメラ/ }).first().click();
  await expect(page.getByText('コツ：').first()).toBeVisible();
  await page.getByText('制作の条件').click();
  await expect(page.getByText('自動で再生成してよいという許可ではありません').first()).toBeVisible();
  await shot(page, '03-cut');

  await tab(page, '出力');
  await page.getByRole('radio', { name: /^Muse（/ }).click();
  const brief = page.locator('.out').first();
  await expect(brief).toContainText('ユリ');
  const all = (await page.locator('.out').allTextContents()).join('\n');
  expect(all).toContain('試行回数の上限');
  expect(all).toContain('silver long hair');
  await shot(page, '04-output-muse');

  await page.getByRole('radio', { name: /PIXAI/ }).first().click();
  const pix = (await page.locator('.out').allTextContents()).join('\n');
  expect(pix).toMatch(/blink|breath/i);
  await shot(page, '05-output-pixai');

  // 保存（600ms〜2s）を待ってから再読み込み
  await expect(page.locator('.topbar')).toContainText('保存済み', { timeout: 5000 });
  await page.reload();
  await page.getByRole('button', { name: /画像から動画/ }).first().click();
  await tab(page, '出力');
  const again = (await page.locator('.out').allTextContents()).join('\n');
  expect(again).toMatch(/blink|breath/i);

  // ZIP 書き出し → 削除 → 読み込み
  await tab(page, 'その他');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /ZIPで書き出す/ }).click()]);
  // 出力先のディレクトリ名に全角文字が入ると Chrome がファイルを読めないため、ASCIIのパスに保存する
  const zipPath = path.join(os.tmpdir(), `vps-e2e-${test.info().project.name}.zip`);
  await dl.saveAs(zipPath);
  expect(fs.statSync(zipPath).size).toBeGreaterThan(5000);
  await shot(page, '06-more');
  await page.getByRole('button', { name: '削除' }).first().click();
  await page.getByRole('dialog', { name: '確認' }).getByRole('button', { name: '削除する' }).click();
  await expect(page.getByText('あなたの世界を、動き出す物語に。')).toBeVisible();
  await page.locator('input[type=file][accept^=".zip"]').first().setInputFiles(zipPath);
  await expect(page.locator('.toast').filter({ hasText: '読み込みました' })).toBeVisible();
  await tab(page, '素材');
  await expect(page.locator('.thumb .badge.lock', { hasText: '開始フレームに使用中' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: '固定要素1' })).toHaveValue('silver long hair');

  expect(external, '外部への通信がないこと').toEqual([]);
});

test('開始フレームと出力比率が違うときの警告', async ({ page }) => {
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /手持ちの画像を動かす/ }).click();
  await page.locator('input[type=file][accept^="image"]').setInputFiles(path.join(FIX, 'wide.png'));
  await tab(page, '企画');
  await page.getByLabel('比率').selectOption('9:16');
  await tab(page, 'カット');
  await page.getByRole('button', { name: /瞬き・呼吸/ }).first().click();
  await expect(page.locator('.issue').filter({ hasText: '比率' }).first()).toBeVisible();
  await shot(page, '07-aspect-warning');
});

test('Undo・Redo', async ({ page }) => {
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /手持ちの画像を動かす/ }).click();
  await tab(page, 'カット');
  const chip = page.getByRole('button', { name: /瞬き・呼吸/ }).first();
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '元に戻す' }).click();
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'やり直す' }).click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
});

test('演出プリセット：まとめて設定し、元に戻すで適用前に戻る', async ({ page }) => {
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /手持ちの画像を動かす/ }).click();
  await tab(page, 'カット');
  // 先に個別設定をしておく
  await page.getByRole('group', { name: /^主動作/ }).first().getByRole('button', { name: /視線移動/ }).click();
  const presets = page.getByRole('group', { name: '1カットの演出例' });
  await presets.getByRole('button', { name: '振り返り' }).click();
  await expect(page.locator('.toast').filter({ hasText: '元に戻す' })).toBeVisible();
  await expect(page.getByRole('button', { name: /視線移動/ }).first()).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: /固定カメラ/ }).first()).toHaveAttribute('aria-pressed', 'true');
  await expect(presets.getByRole('button', { name: '振り返り' })).toHaveAttribute('aria-pressed', 'true');
  await shot(page, '08-preset');
  await page.getByRole('button', { name: '元に戻す' }).click();
  await expect(page.getByRole('button', { name: /視線移動/ }).first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /固定カメラ/ }).first()).toHaveAttribute('aria-pressed', 'false');
  await expect(presets.getByRole('button', { name: '振り返り' })).toHaveAttribute('aria-pressed', 'false');
});

test('かんたん表示では主動作は1つ、補助動作は複数', async ({ page }) => {
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /手持ちの画像を動かす/ }).click();
  await tab(page, 'カット');
  const mains = page.locator('[role=group][aria-label^="主動作"]');
  await mains.getByRole('button', { name: /視線移動/ }).click();
  await mains.getByRole('button', { name: /笑顔・笑い/ }).click();
  await expect(mains.getByRole('button', { name: /視線移動/ })).toHaveAttribute('aria-pressed', 'false');
  await expect(mains.getByRole('button', { name: /笑顔・笑い/ })).toHaveAttribute('aria-pressed', 'true');
  const auxs = page.locator('[role=group][aria-label^="補助動作"]');
  await auxs.getByRole('button', { name: /瞬き・呼吸/ }).click();
  await auxs.getByRole('button', { name: /髪の揺れ/ }).click();
  await expect(auxs.getByRole('button', { name: /瞬き・呼吸/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(auxs.getByRole('button', { name: /髪の揺れ/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('時間の指定（詳細）')).toHaveCount(0);
  await auxs.getByRole('button', { name: /衣装の揺れ/ }).click();
  await expect(page.locator('.issue').filter({ hasText: '工房独自の設計上の目安' }).first()).toBeVisible();
  await shot(page, '09-budget-warning');
});

test('素材画面に開始フレームと三面図・設定画の使い分けが出る', async ({ page }) => {
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /手持ちの画像を動かす/ }).click();
  const t = page.getByRole('table', { name: '素材の使い分け' });
  await expect(t).toContainText('動画の1コマ目として使う絵');
  await expect(t).toContainText('外見の参照資料');
});

test('画像2枚（単独イラスト＋リファレンスシート）→ Muse指示書と ZIP に両方が入る → 読み込み直しても役割が残る', async ({ page }) => {
  const external = watchExternal(page);
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /手持ちの画像を動かす/ }).click();
  await page.getByRole('textbox', { name: '名前' }).first().fill('セオドア');
  await page.locator('input[type=file][accept^="image"]').setInputFiles(path.join(FIX, 'still.png'));
  await expect(page.locator('.thumb .badge.lock', { hasText: '開始フレームに使用中' })).toBeVisible();
  await page.locator('input[type=file][accept^="image"]').setInputFiles(path.join(FIX, 'wide.png'));
  await expect(page.locator('.thumb .badge', { hasText: '参照資料として添付' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'wide.pngの使い方' })).toHaveValue('ref');
  await expect(page.getByRole('combobox', { name: 'still.pngの使い方' })).toHaveValue('start');
  await shot(page, '10-two-images');

  await tab(page, 'カット');
  await page.getByRole('group', { name: '1カットの演出例' }).getByRole('button', { name: '静かな佇まい' }).click();
  await tab(page, '出力');
  await page.getByRole('radio', { name: /^Muse（/ }).click();
  const brief = (await page.locator('.out').first().textContent()) ?? '';
  expect(brief).toMatch(/still__\w+\.png：開始フレーム/);
  expect(brief).toMatch(/wide__\w+\.png：外見の参照資料（対象：セオドア）/);
  expect(brief).toMatch(/セオドアがゆっくり瞬きし/);
  expect(brief).not.toMatch(/セオドアが[^。]{0,4}が/);
  await shot(page, '11-muse-two-images');

  // ZIP に2枚とも入る
  await tab(page, 'その他');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /ZIPで書き出す/ }).click()]);
  const zipPath = path.join(os.tmpdir(), `vps-e2e-two-${test.info().project.name}.zip`);
  await dl.saveAs(zipPath);
  const { unzipSync } = await import('fflate');
  const names = Object.keys(unzipSync(new Uint8Array(fs.readFileSync(zipPath))));
  expect(names.filter((n) => n.startsWith('materials/') && n.endsWith('.png'))).toHaveLength(2);
  expect(names).toContain('project.json');

  // 削除して読み込み直す
  await page.getByRole('button', { name: '削除' }).first().click();
  await page.getByRole('dialog', { name: '確認' }).getByRole('button', { name: '削除する' }).click();
  // スタート画面に戻ってから読み込む（「その他」画面の読み込み欄が消える途中でファイルを渡さないため）
  await expect(page.getByText('あなたの世界を、動き出す物語に。')).toBeVisible();
  await page.locator('input[type=file][accept^=".zip"]').first().setInputFiles(zipPath);
  await expect(page.locator('.toast').filter({ hasText: '読み込みました' })).toBeVisible();
  await tab(page, '素材');
  await expect(page.getByRole('combobox', { name: 'wide.pngの使い方' })).toHaveValue('ref');
  await expect(page.getByRole('combobox', { name: 'still.pngの使い方' })).toHaveValue('start');
  await expect(page.locator('.thumb img')).toHaveCount(2);
  expect(external).toEqual([]);
});

test('保存直後にページを閉じても、開き直すと変更が残っている', async ({ page, context }) => {
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /手持ちの画像を動かす/ }).click();
  await expect(page.locator('.topbar')).toContainText('保存済み', { timeout: 5000 });
  await page.getByRole('textbox', { name: '名前' }).first().fill('閉じる直前の名前');
  // 自動保存（0.6秒後）を待たずに閉じる
  await page.close({ runBeforeUnload: false });
  const p2 = await context.newPage();
  await p2.goto('/video-prompt-studio/staging/');
  await p2.getByRole('button', { name: /画像から動画/ }).first().click();
  await p2.getByRole('navigation', { name: '画面の切り替え' }).getByRole('button', { name: '素材' }).click();
  await expect(p2.getByRole('textbox', { name: '名前' }).first()).toHaveValue('閉じる直前の名前');
});

test('Muse指示書の日本語で主語が重ならない（視線移動）', async ({ page }) => {
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /手持ちの画像を動かす/ }).click();
  await page.getByRole('textbox', { name: '名前' }).first().fill('セオドア');
  await tab(page, 'カット');
  await page.locator('[role=group][aria-label^="主動作"]').getByRole('button', { name: /視線移動/ }).click();
  await page.locator('[role=group][aria-label^="補助動作"]').getByRole('button', { name: /瞬き・呼吸/ }).click();
  await page.getByRole('button', { name: /固定カメラ/ }).first().click();
  await page.getByRole('group', { name: '避けたいこと' }).getByRole('button', { name: 'カメラが動く' }).click();
  await tab(page, '出力');
  await page.getByRole('radio', { name: /^Muse（/ }).click();
  const brief = (await page.locator('.out').first().textContent()) ?? '';
  expect(brief).toMatch(/セオドアの視線が窓からカメラへ移る/);
  expect(brief).not.toMatch(/セオドアが視線が/);
  const ja = brief.slice(brief.indexOf('## 生成の指示'), brief.indexOf('### 参考：英語'));
  expect(ja.match(/静止/g)).toHaveLength(1);
  const en = brief.slice(brief.indexOf('### 参考：英語'));
  expect(en.match(/completely still/g)?.length).toBe(1);
});

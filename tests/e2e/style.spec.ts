import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(__dirname, 'fixtures');
const SHOTS = path.join(__dirname, '..', '..', 'reports', 'screens');
fs.mkdirSync(SHOTS, { recursive: true });
const shot = (page: Page, name: string, full = true) => page.screenshot({ path: path.join(SHOTS, `${test.info().project.name}-st-${name}.png`), fullPage: full });
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: '画面の切り替え' }).getByRole('button', { name, exact: true }).click();
const pageErrors: string[] = [];
const external: string[] = [];
test.beforeEach(async ({ page }) => {
  pageErrors.length = 0;
  external.length = 0;
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && pageErrors.push(m.text()));
  page.on('request', (r) => /^(http:\/\/localhost:4319\/|blob:|data:)/.test(r.url()) || external.push(r.url()));
});
test.afterEach(() => {
  expect(pageErrors, 'ページ内のエラー').toEqual([]);
  expect(external, '外部への送信がない').toEqual([]);
});
const undo = (page: Page) => page.getByRole('button', { name: '元に戻す' }).click();
const pick = async (page: Page, cat: string, name: string) => {
  await page.getByRole('group', { name: '演出スタイルの分類' }).getByRole('button', { name: cat }).click();
  await page.getByRole('button', { name: `${name}の詳細を見る` }).click();
};

test('併用：プリセット→手で変える→重ねる（残る項目の確認）→Undo→切り替え→保存・再読み込み→解除', async ({ page }) => {
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /PV・MVを作る/ }).click();
  await expect(page.getByRole('region', { name: '演出スタイル' })).toContainText('未検証の設計提案');
  await page.getByLabel('構成プリセット').selectOption('P01');
  await page.getByRole('button', { name: 'このプリセットでカットを作る' }).click();
  const rows = page.locator('.cut-row');
  await expect(rows).toHaveCount(7);
  const total = () => page.locator('.card').first().locator('b').first().textContent();
  expect(await total()).toBe('20秒');
  // カット1のカメラだけ手で変える
  await rows.nth(0).getByRole('button', { name: '編集', exact: true }).click();
  await page.getByRole('button', { name: 'チルト（上下）' }).click();
  await tab(page, '企画');
  await shot(page, '01-list');
  await pick(page, '雰囲気', '日常・癒やし');
  const dlg = page.getByRole('dialog', { name: '日常・癒やし' });
  await expect(dlg).toContainText('未検証の設計提案');
  await expect(dlg).toContainText('編集で付ける演出');
  await shot(page, '02-detail', false);
  await dlg.getByRole('button', { name: '今のカットに重ねる' }).click();
  await expect(dlg).toContainText(/変わる項目：\d+件/);
  await expect(dlg).toContainText('手で変えてあるので残す項目：1件');
  await expect(dlg).toContainText('カット1のカメラ：チルト');
  await shot(page, '03-confirm', false);
  await dlg.getByRole('button', { name: 'この内容で重ねる' }).click();
  // カット数・完成尺・開始時刻は同じ
  await expect(rows).toHaveCount(7);
  expect(await total()).toBe('20秒');
  await expect(rows.nth(1)).toContainText('3〜');
  await expect(page.getByText('演出スタイル：日常・癒やし')).toBeVisible();
  await expect(page.getByLabel('冒頭の入り方')).toHaveValue('fade_black');
  await shot(page, '04-compose');
  // Undo 1回で適用前に戻る
  await undo(page);
  await expect(page.getByText('演出スタイル：なし')).toBeVisible();
  await expect(page.getByLabel('冒頭の入り方')).toHaveValue('');
  await page.getByRole('button', { name: 'やり直す' }).click();
  await expect(page.getByText('演出スタイル：日常・癒やし')).toBeVisible();
  // 切り替え
  await page.getByRole('button', { name: '変更・解除' }).click();
  await pick(page, '雰囲気', 'ダーク・ゴシック');
  const d2 = page.getByRole('dialog', { name: 'ダーク・ゴシック' });
  await d2.getByRole('button', { name: '今のカットに重ねる' }).click();
  await expect(d2).toContainText('カメラ：チルト');
  await d2.getByRole('button', { name: 'この内容で重ねる' }).click();
  await rows.nth(0).getByRole('button', { name: '編集', exact: true }).click();
  await expect(page.getByText(/演出スタイル「ダーク・ゴシック」.*手で変えたカメラは/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'チルト（上下）' })).toHaveAttribute('aria-pressed', 'true');
  // 保存・再読み込み
  await expect(page.locator('.topbar')).toContainText('保存済み', { timeout: 5000 });
  await page.reload();
  await page.getByRole('button', { name: /PV・MV.*20/ }).last().click();
  await expect(page.getByText('演出スタイル：ダーク・ゴシック')).toBeVisible();
  // 解除：手で変えたカメラは残る
  await page.getByRole('button', { name: '変更・解除' }).click();
  await page.getByRole('button', { name: '解除する' }).click();
  const d3 = page.getByRole('dialog', { name: '演出スタイルを解除する' });
  await expect(d3).toContainText('手で変えてあるので残す項目：1件');
  await d3.getByRole('button', { name: '解除する' }).click();
  await tab(page, '構成');
  await expect(page.getByText('演出スタイル：なし')).toBeVisible();
  expect(await total()).toBe('20秒');
  // 構成プリセットの再適用：消えるものを示す
  await tab(page, '企画');
  await page.getByRole('button', { name: 'このプリセットでカットを作る' }).click();
  await expect(page.getByRole('dialog', { name: '確認' })).toContainText('カット7個の設定');
  await expect(page.getByRole('dialog', { name: '確認' })).toContainText('テロップ2個');
});

test('スタイルだけ：5カット→自由に編集→人物を外すと矛盾を表示→指示書・ZIPに反映', async ({ page }) => {
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /PV・MVを作る/ }).click();
  await pick(page, 'キャラ紹介', '二人関係性');
  await expect(page.getByRole('dialog')).toContainText('2人の登場人物が必要です');
  await expect(page.getByRole('button', { name: 'このスタイルの5カットから作る' })).toBeDisabled();
  await page.getByRole('dialog').getByRole('button', { name: '閉じる' }).click();
  await pick(page, '物語・予告', 'シネマティック予告');
  const dlg = page.getByRole('dialog', { name: 'シネマティック予告' });
  await dlg.getByRole('button', { name: 'このスタイルの5カットから作る' }).click();
  await dlg.getByRole('radio', { name: /30秒/ }).click();
  await expect(dlg).toContainText('消えるもの');
  await shot(page, '05-base', false);
  await dlg.getByRole('button', { name: '5カットで作り直す' }).click();
  const rows = page.locator('.cut-row');
  await expect(rows).toHaveCount(5);
  await expect(page.locator('.card').first()).toContainText('30秒');
  await page.getByRole('button', { name: '＋ カットを追加' }).click();
  await expect(rows).toHaveCount(6);
  await undo(page);
  await expect(rows).toHaveCount(5);
  // 人物を外す → 矛盾
  await rows.nth(2).getByRole('button', { name: '編集', exact: true }).click();
  await page.getByRole('group', { name: '映る人物' }).getByRole('button').first().click();
  await expect(page.getByText(/映る人物がいないのに、人物の動作/)).toBeVisible();
  await shot(page, '06-conflict');
  await page.getByRole('group', { name: '映る人物' }).getByRole('button').first().click();
  await expect(page.getByText(/映る人物がいないのに、人物の動作/)).toHaveCount(0);
  // 出力
  await tab(page, '出力');
  await page.getByRole('radio', { name: /Muse Video 2（API）/ }).click();
  await page.locator('summary').filter({ hasText: /^カット2（/ }).click();
  await expect(page.locator('.out').filter({ hasText: 'An unpopulated scene' }).first()).toBeVisible();
  await expect(page.locator('.topbar')).toContainText('保存済み', { timeout: 5000 });
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: '制作一式ZIPを書き出す', exact: true }).click();
  const z = path.join(os.tmpdir(), `vps-style-${Date.now()}.zip`);
  await (await dl).saveAs(z);
  const f = unzipSync(new Uint8Array(fs.readFileSync(z)));
  expect(strFromU8(f['edit/edit_plan.md'])).toContain('白フラッシュは生成せず');
  expect(strFromU8(f['prompts/video_muse_video_2_api.md'])).not.toMatch(/フラッシュ|flash/i);
  expect(JSON.parse(strFromU8(f['project.json'])).plan.style).toMatchObject({ id: 'SP01', mode: 'base' });
});

test('モードA：完成尺・生成尺・採用開始を変えられ、食い違いを知らせ、指示書に反映される', async ({ page }) => {
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /手持ちの画像を動かす/ }).click();
  await page.locator('input[type=file][accept^="image"]').setInputFiles(path.join(FIX, 'still.png'));
  await expect(page.locator('.thumb')).toHaveCount(1);
  await tab(page, 'カット');
  await expect(page.getByRole('region', { name: '演出スタイル' })).toHaveCount(0);
  await page.getByLabel('完成映像上の尺（秒）').fill('4');
  await page.locator('summary').filter({ hasText: '制作の条件' }).click();
  const gen = page.locator('.field').filter({ hasText: '生成尺' }).filter({ has: page.getByRole('button', { name: 'お任せ' }) });
  await gen.first().getByRole('button', { name: 'お任せ' }).click();
  await page.getByLabel('生成尺', { exact: true }).fill('6');
  const use = page.locator('.field').filter({ hasText: '採用開始' });
  await use.getByRole('button', { name: 'お任せ' }).click();
  await page.getByLabel(/採用開始/).fill('1.5');
  await tab(page, '出力');
  await page.getByRole('radio', { name: /^Muse（/ }).click();
  const out = async () => (await page.locator('.out').allTextContents()).join('\n');
  expect(await out()).toContain('生成尺：6秒　完成尺：4秒');
  expect(await out()).toContain('生成クリップの1.5〜5.5秒を使ってください');
  await tab(page, 'カット');
  await page.locator('summary').filter({ hasText: '制作の条件' }).click();
  await page.getByLabel(/採用開始/).fill('3');
  await expect(page.getByText(/採用区間（3〜7秒）が生成尺（6秒）を超えています/)).toBeVisible();
});

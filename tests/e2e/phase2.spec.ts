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

async function shot(page: Page, name: string) {
  await page.screenshot({ path: path.join(SHOTS, `${test.info().project.name}-p2-${name}.png`), fullPage: true });
}
async function tab(page: Page, name: string) {
  await page.getByRole('navigation', { name: '画面の切り替え' }).getByRole('button', { name, exact: true }).click();
}
function watchExternal(page: Page) {
  const external: string[] = [];
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith('http://localhost:4319/') && !u.startsWith('blob:') && !u.startsWith('data:')) external.push(u);
  });
  return external;
}
async function confirmAsk(page: Page, label: string) {
  await page.getByRole('dialog').getByRole('button', { name: label }).click();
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

test('モードB：プリセット→構成（まとめて生成・テロップ）→プレビュー→必要素材→Muse API・制作一式ZIP→結果JSON', async ({ page }) => {
  const external = watchExternal(page);
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /PV・MVを作る/ }).click();

  // 企画：完成尺とプリセット
  await page.getByLabel('完成尺（秒）').fill('20');
  await page.getByLabel('構成プリセット').selectOption('P01');
  await page.getByRole('button', { name: 'このプリセットでカットを作る' }).click();
  await expect(page.getByRole('heading', { name: '構成' })).toBeVisible();
  const rows = page.locator('.cut-row');
  await expect(rows).toHaveCount(7);
  await expect(page.locator('.card').first()).toContainText('20秒');
  await shot(page, '01-compose');

  // まとめて生成（カット3をカット2と）→ 生成回数が1つ減る
  const before = await page.locator('.card').first().textContent();
  const genBefore = Number(/動画の生成(\d+)回/.exec(before ?? '')?.[1]);
  await rows.nth(2).getByText('前のカットとまとめて生成').click();
  await expect(page.locator('.card').first()).toContainText(`動画の生成${genBefore - 1}回`);
  // 元に戻す
  await page.getByRole('button', { name: '元に戻す' }).click();
  await expect(page.locator('.card').first()).toContainText(`動画の生成${genBefore}回`);
  await rows.nth(2).getByText('前のカットとまとめて生成').click();

  // テロップ追加
  await page.getByRole('button', { name: '＋ テロップを追加' }).click();
  await page.getByLabel('テロップの文面').last().fill('星を継ぐ者');
  await shot(page, '02-compose-telop');

  // プレビュー（BGMなしでも動く）
  await page.getByRole('button', { name: '▶ プレビュー' }).click();
  const pv = page.getByRole('dialog', { name: '簡易プレビュー' });
  await expect(pv).toBeVisible();
  await pv.getByRole('button', { name: '次のカット' }).click();
  await expect(pv).toContainText('カット2/7');
  await pv.getByRole('button', { name: '再生' }).click();
  await page.waitForTimeout(700);
  await pv.getByRole('button', { name: '一時停止' }).click();
  await expect(pv.locator('.pv-safe.top')).toBeVisible();
  await shot(page, '03-preview');
  await pv.getByRole('button', { name: '閉じる' }).click();

  // カット編集（カット切り替え）
  await rows.nth(0).getByRole('button', { name: '編集', exact: true }).click();
  await expect(page.getByRole('heading', { name: /カット 1の演出/ })).toBeVisible();
  await page.getByRole('button', { name: '次のカット' }).first().click();
  await expect(page.getByRole('heading', { name: /カット 2の演出/ })).toBeVisible();
  await page.getByRole('button', { name: '← 構成' }).click();

  // 素材：画像2枚、2枚目を外見の参照資料に
  await tab(page, '素材');
  await page.locator('input[type=file][accept^="image"]').setInputFiles([path.join(FIX, 'still.png'), path.join(FIX, 'wide.png')]);
  await expect(page.locator('.thumb')).toHaveCount(2);
  await page.getByRole('textbox', { name: '名前' }).first().fill('セオドア');
  await page.getByRole('button', { name: /wide\.png の設定を開く|wide.pngの設定を開く/ }).click();
  await page.getByText('の外見の参照資料にする').click();
  await page.getByRole('dialog').getByRole('button', { name: '閉じる' }).last().click();
  await page.getByRole('button', { name: '必要素材を提案する' }).click();
  await expect(page.getByRole('heading', { name: '共通の素材' })).toBeVisible();
  await expect(page.getByText('画像生成プロンプト').first()).toBeVisible();
  await shot(page, '04-materials');

  // カット1の開始フレームに still.png
  await tab(page, '構成');
  await rows.nth(0).getByRole('button', { name: '編集', exact: true }).click();
  await page.getByRole('button', { name: /still\.pngを/ }).first().click();
  await page.getByRole('button', { name: '← 構成' }).click();

  // 出力：Muse Video 2（API）
  await tab(page, '出力');
  await page.getByRole('radio', { name: /Muse Video 2（API）/ }).click();
  await page.locator('summary').filter({ hasText: /^カット1（0/ }).click();
  const out1 = (await page.locator('.out').allTextContents()).join('\n');
  expect(out1).toContain('@Image1');
  expect(out1).toContain('Open directly on @Image1');
  expect(out1).toMatch(/@Image2.*(Theodore|セオドア|character)/s);
  await expect(page.getByRole('heading', { name: '制作一式', exact: true })).toBeVisible();
  await expect(page.getByText('ゲート1').first()).toBeVisible();
  await shot(page, '05-output');

  // ZIP
  await expect(page.locator('.topbar')).toContainText('保存済み', { timeout: 5000 });
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: '制作一式ZIPを書き出す', exact: true }).click();
  const d = await dl;
  const zipPath = path.join(os.tmpdir(), `vps-prod-${Date.now()}.zip`);
  await d.saveAs(zipPath);
  const files = unzipSync(new Uint8Array(fs.readFileSync(zipPath)));
  const names = Object.keys(files);
  for (const n of ['README.md', 'instruction.md', 'prompts/video_muse_video_2_api.md', 'prompts/video_pixai.md', 'prompts/images.md', 'edit/edit_plan.md', 'edit/cuts.csv', 'edit/telops.csv', 'edit/sync.csv', 'project.json', 'manifest.json']) expect(names, n).toContain(n);
  expect(names.filter((n) => n.startsWith('materials/')).length).toBe(2);
  const ins = strFromU8(files['instruction.md']);
  expect(ins).toContain('第1部');
  expect(ins).toContain('第2部');
  expect(ins).toContain('解像度');
  const cuts = strFromU8(files['edit/cuts.csv']);
  expect([...files['edit/cuts.csv'].slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // Excel 用の BOM
  expect(cuts).toContain('未記録');
  expect(strFromU8(files['edit/telops.csv'])).toContain('星を継ぐ者');
  const manifest = JSON.parse(strFromU8(files['manifest.json']));
  expect(manifest.kind).toBe('production');
  const proj = JSON.parse(strFromU8(files['project.json']));

  // 分割ZIP（小さい一式なので1個）：名前に共通のプロジェクトIDと分割番号
  await page.getByRole('button', { name: '分割ZIPを作る' }).click();
  await expect(page.getByText('分割ZIP（1個）')).toBeVisible();
  await expect(page.getByText('受け渡しの案内文')).toBeVisible();
  const dl2 = page.waitForEvent('download');
  await page.getByRole('button', { name: '分割1を保存' }).click();
  expect((await dl2).suggestedFilename()).toMatch(new RegExp(`^vps_production_${proj.id}_r\\d+_part_01_of_01\\.zip$`));

  // 結果JSONの読み込み（別プロジェクト扱いの確認・0は未記録）
  const result = {
    format: 'video-prompt-studio/result-log',
    version: 1,
    projectId: proj.id,
    revision: proj.revision,
    service: 'muse',
    entries: [
      { cutId: proj.cuts[0].id, attempt: 1, outcome: 'adopted', generated: { width: 910, height: 512, fps: 30 }, delivered: { width: 0, height: 0, fps: 0 } },
      { cutId: 'cut_nai', attempt: 1, outcome: 'rejected' },
    ],
  };
  const rp = path.join(os.tmpdir(), `vps-result-${Date.now()}.json`);
  fs.writeFileSync(rp, JSON.stringify(result));
  await page.getByRole('button', { name: '結果JSONを読み込む' }).click();
  await page.locator('input[type=file][accept^=".json"]').last().setInputFiles(rp);
  const dlg = page.getByRole('dialog', { name: '結果を取り込む' });
  await expect(dlg).toContainText('1件の結果');
  await expect(dlg).toContainText('見つからない');
  await dlg.getByRole('button', { name: '取り込む' }).click();
  await page.getByText(/^カット1：1／上限/).click();
  await expect(page.getByText('生成クリップ：910×512・30fps')).toBeVisible();
  await expect(page.getByText('納品物：未記録')).toBeVisible();
  await shot(page, '06-results');

  expect(external, '外部への送信がない').toEqual([]);
});

test('モードC：楽曲→波形→音楽工房JSON→マーカー確定→カット割り→同期点→プレビュー', async ({ page }) => {
  const external = watchExternal(page);
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /楽曲から映像を設計する/ }).click();
  await expect(page.getByRole('heading', { name: '素材', exact: true })).toBeVisible();
  await page.locator('input[type=file][accept^="audio"]').setInputFiles(path.join(FIX, 'song.wav'));
  await expect(page.getByText('楽曲を登録しました')).toBeVisible();

  await tab(page, '構成');
  await expect(page.getByRole('img', { name: /波形（24\.0秒/ })).toBeVisible({ timeout: 10_000 });
  // 解析（端末内）が終わるまで待つ
  await expect(page.getByText('波形を解析しています')).toHaveCount(0, { timeout: 10_000 });

  // 音楽工房JSON → 候補
  await page.getByText('音楽プロンプト工房のプロジェクトを読み込む').click();
  await page.locator('input[type=file][accept^=".json"]').first().setInputFiles(path.join(FIX, 'music_project.json'));
  const dlg = page.getByRole('dialog', { name: '音楽工房から読み込む' });
  await expect(dlg).toContainText('星の歌');
  await expect(dlg).toContainText('約8秒');
  await dlg.getByRole('button', { name: '候補として加える' }).click();
  await expect(page.getByText(/候補を\d個加えました/)).toBeVisible();
  // 候補のままでは割れない：Aメロとサビを確定
  const markerRow = (label: string) => page.locator('.card.soft').filter({ has: page.locator(`input[value="${label}"]`) });
  await markerRow('Aメロ').getByRole('button', { name: '確定', exact: true }).click();
  await markerRow('サビ').getByRole('button', { name: '確定', exact: true }).click();
  await shot(page, '07-music');

  await page.getByRole('button', { name: 'マーカーでカットを割る' }).click();
  await confirmAsk(page, 'カットを割る');
  // イントロ 4小節=8秒、Aメロ 2小節=4秒 → 0-8, 8-12, 12-24
  await expect(page.locator('.cut-row')).toHaveCount(3);
  await expect(page.locator('.cut-row').nth(1)).toContainText('8〜12秒');
  await expect(page.locator('.cut-row').nth(2)).toContainText('12〜24秒');

  // カット2の尺をずらす → 同期点のずれ → 同期点に合わせる
  await page.getByLabel('カット1の尺').fill('7');
  await expect(page.getByText(/同期点「Aメロ」とカット2の開始が1秒ずれています/)).toBeVisible();
  await page.getByRole('button', { name: '同期点に合わせる' }).click();
  await expect(page.getByText(/同期点「Aメロ」/)).toHaveCount(0);
  await expect(page.locator('.cut-row').nth(1)).toContainText('8〜12秒');

  // テンポ（タップ）と拍への吸着は確定後のみ
  await page.getByText(/テンポと拍/).click();
  await expect(page.getByLabel('BPM')).toHaveValue('120');
  await shot(page, '08-music-cuts');

  // プレビュー（BGMあり）
  await page.getByRole('button', { name: '▶ プレビュー' }).click();
  const pv = page.getByRole('dialog', { name: '簡易プレビュー' });
  await pv.getByRole('button', { name: '再生' }).click();
  await page.waitForTimeout(1500);
  // 再生中：表示中の時刻とカットが、BGMの再生位置から求めたものと1フレーム以内で一致する
  for (let k = 0; k < 3; k++) {
    const s = await pv.evaluate((el) => {
      const a = el.querySelector('audio') as HTMLAudioElement;
      const st = el.querySelector('.pv-stage') as HTMLElement;
      return { at: a.currentTime, t: Number(st.dataset.t), cut: Number(st.dataset.cut), paused: a.paused };
    });
    expect(s.paused).toBe(false);
    expect(Math.abs(s.at - s.t)).toBeLessThan(1 / 30 + 0.02); // 1フレーム＋描画1回分
    expect(s.cut).toBe(s.t < 8 ? 0 : s.t < 12 ? 1 : 2);
    await page.waitForTimeout(300);
  }
  await pv.getByRole('button', { name: '一時停止' }).click();
  // シーク：8秒の直後へ → カット2
  await pv.getByLabel('再生位置').fill('8.05');
  await expect(pv.locator('.pv-stage')).toHaveAttribute('data-cut', '1');
  await pv.getByLabel('再生位置').fill('7.95');
  await expect(pv.locator('.pv-stage')).toHaveAttribute('data-cut', '0');
  const txt = await pv.locator('.pv-bar b').textContent();
  const t = Number(/(\d+\.\d)／/.exec(txt ?? '')?.[1]);
  expect(t).toBeGreaterThan(0.3);
  await shot(page, '09-preview-bgm');
  await pv.getByRole('button', { name: '閉じる' }).click();

  expect(external, '外部への送信がない').toEqual([]);
});

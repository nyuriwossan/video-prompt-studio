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
const shot = (page: Page, name: string, full = true) => page.screenshot({ path: path.join(SHOTS, `${test.info().project.name}-sp-${name}.png`), fullPage: full });
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: '画面の切り替え' }).getByRole('button', { name, exact: true }).click();
const undo = (page: Page) => page.getByRole('button', { name: '元に戻す' }).click();
const speech = (page: Page) => page.getByRole('region', { name: 'セリフ・ナレーション' });
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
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

test('モードA：セリフ→字幕の簡易設定→プレビュー→出力と編集指示書→Undo→保存・再読み込み', async ({ page }) => {
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /手持ちの画像を動かす/ }).click();
  await page.locator('input[type=file][accept^="image"]').setInputFiles(path.join(FIX, 'still.png'));
  await page.getByRole('textbox', { name: '名前' }).first().fill('ユリ');
  await tab(page, 'カット');
  const s = speech(page);
  await s.getByRole('button', { name: 'キャラクターのセリフ' }).click();
  await expect(s.getByLabel('話者')).toContainText('お任せ（ユリ）');
  await s.getByRole('textbox', { name: /発話内容/ }).fill('ただいま。');
  await s.getByText('声の詳細').click();
  await s.getByRole('button', { name: '小さな声で' }).click();
  await expect(s.getByRole('status', { name: 'このカットの音の扱い' })).toContainText('声は動画と一緒に生成します');
  await s.getByLabel('字幕に入れる（編集で載せる）').check();
  await expect(s.getByLabel('字幕の文面')).toHaveValue('ただいま。');
  // 時刻を指定すると字幕も動く
  await s.getByText('発話タイミング（詳細）').click();
  await s.getByLabel('発話の時刻を指定する').check();
  await s.getByLabel('発話の開始').fill('1');
  await s.getByLabel('発話の終了').fill('2.5');
  await expect(s.getByLabel('字幕の開始')).toHaveValue('1');
  await expect(s.getByLabel('字幕の終了')).toHaveValue('2.5');
  await s.getByLabel('字幕の位置').selectOption('top_safe');
  await s.getByLabel('字幕のスタイル').selectOption('band');
  // 文面だけ手で直す → 時間は連動したまま → 合わせ直す
  await s.getByLabel('字幕の文面').fill('ただいま');
  await expect(s).toContainText('文面は手で変えてあります');
  await s.getByLabel('発話の終了').fill('3');
  await expect(s.getByLabel('字幕の終了')).toHaveValue('3');
  await s.getByRole('button', { name: 'セリフに合わせ直す' }).click();
  await expect(s.getByLabel('字幕の文面')).toHaveValue('ただいま。');
  await undo(page);
  await expect(s.getByLabel('字幕の文面')).toHaveValue('ただいま');
  await page.getByRole('button', { name: 'やり直す' }).click();
  await expect(s.getByLabel('字幕の文面')).toHaveValue('ただいま。');
  await noSideScroll(page);
  await shot(page, '01-modeA-cut');
  // 指で押せる大きさ
  for (const b of await s.locator('button:visible, select:visible, input[type=number]:visible').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(36);
  await s.getByRole('button', { name: '▶ 字幕の位置と時間を確かめる' }).click();
  const pv = page.getByRole('dialog', { name: '簡易プレビュー' });
  await expect(pv.locator('.pv-telop')).toHaveCount(0);
  await pv.getByLabel('再生位置').fill('2');
  await expect(pv.locator('.pv-telop')).toHaveText('ただいま。');
  await shot(page, '02-modeA-preview', false);
  await pv.getByRole('button', { name: '閉じる' }).click();

  await tab(page, '出力');
  await page.getByRole('radio', { name: /^PIXAI 動画/ }).click();
  await expect(page.getByTestId('out-英語プロンプト（Prompt欄）')).toContainText('[1s-3s]: Voice line');
  await expect(page.getByTestId('out-設定メモ')).toContainText('音声設定（Add Audio）：日本語（JA）を選ぶ');
  await page.getByText('PIXAI 動画生成の仕様と根拠').click();
  await expect(page.locator('table.spec')).toContainText('セリフの音声生成（モデル）');
  await expect(page.locator('table.spec')).toContainText('音声設定（送信時に選ぶ）');
  await page.getByRole('radio', { name: /Muse Video 2/ }).click();
  await expect(page.getByTestId('out-英語プロンプト')).toContainText('says quietly in Japanese, "ただいま。"');
  const plan = page.getByRole('region', { name: '編集指示書' });
  await expect(plan).toContainText('セリフ字幕（カット1）：「ただいま。」1〜3秒、上のセーフゾーン内、スタイル「帯」');
  const [dl] = await Promise.all([page.waitForEvent('download'), plan.getByRole('button', { name: 'speech.csv' }).click()]);
  expect(fs.readFileSync((await dl.path())!, 'utf8')).toContain('ただいま。,ja,小さな声で,generate,1,3,specified,1,3,use,yes,');
  await shot(page, '03-modeA-output');

  await expect(page.locator('.topbar')).toContainText('保存済み', { timeout: 5000 });
  await page.reload();
  await page.getByRole('button', { name: /画像から動画/ }).first().click();
  await expect(speech(page).getByLabel('字幕の文面')).toHaveValue('ただいま。');
  await expect(speech(page).getByLabel('字幕の位置')).toHaveValue('top_safe');
  // セリフをなしにすると字幕も消え、1回のUndoで両方戻る
  await speech(page).getByRole('button', { name: 'なし', exact: true }).click();
  await tab(page, '出力');
  await expect(page.getByRole('region', { name: '編集指示書' })).toHaveCount(0);
  await undo(page);
  await expect(page.getByRole('region', { name: '編集指示書' })).toContainText('ただいま。');
});

test('複数カット：人物なしのナレーション、字幕の連動、演出スタイルの切り替え、複製、ZIP', async ({ page }) => {
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /PV・MVを作る/ }).click();
  await page.getByLabel('構成プリセット').selectOption('P01');
  await page.getByRole('button', { name: 'このプリセットでカットを作る' }).click();
  const rows = page.locator('.cut-row');
  await rows.nth(1).getByRole('button', { name: '編集', exact: true }).click();
  const people = page.getByRole('group', { name: '映る人物' }).getByRole('button');
  for (const b of await people.all()) if ((await b.getAttribute('aria-pressed')) === 'true') await b.click();
  const s = speech(page);
  await s.getByRole('button', { name: 'ナレーション' }).click();
  await expect(s.getByLabel('声の主')).toHaveValue('');
  await s.getByRole('textbox', { name: /発話内容/ }).fill('その日、空を見た。');
  await expect(s.getByRole('status', { name: 'このカットの音の扱い' })).toContainText('声は後編集で重ねます');
  await expect(s.getByRole('status', { name: 'このカットの音の扱い' })).toContainText('別の設定です（今は「除去する」');
  await expect(page.getByLabel('警告とエラー')).not.toContainText(/話者|ナレーション/);
  await s.getByLabel('字幕に入れる（編集で載せる）').check();
  await noSideScroll(page);
  await shot(page, '04-narration');
  await tab(page, '構成');
  const linked = page.locator('[data-telop=subtitle]');
  await expect(linked).toContainText('カット2のセリフと連動');
  await expect(rows.nth(1)).toContainText('ナレーション・画面外の語り手「その日、空を見た。」');
  await linked.getByLabel('テロップの文面').fill('空を見た。');
  // 種類の切り替え
  await page.getByRole('button', { name: '＋ テロップを追加' }).click();
  const last = page.locator('[data-telop]').last();
  await expect(last.getByLabel('テロップの種類')).toHaveValue('effect');
  await last.getByLabel('テロップの種類').selectOption('title');
  await last.getByLabel('テロップの文面').fill('一行目\n二行目');
  await noSideScroll(page);
  await shot(page, '05-telops');
  // 演出スタイルを重ねても残る
  await tab(page, '企画');
  await page.getByRole('group', { name: '演出スタイルの分類' }).getByRole('button', { name: '雰囲気' }).click();
  await page.getByRole('button', { name: '日常・癒やしの詳細を見る' }).click();
  await page.getByRole('button', { name: '今のカットに重ねる' }).click();
  await page.getByRole('button', { name: 'この内容で重ねる' }).click();
  await expect(linked.getByLabel('テロップの文面')).toHaveValue('空を見た。');
  await expect(rows.nth(1)).toContainText('「その日、空を見た。」');
  await undo(page);
  await expect(linked.getByLabel('テロップの文面')).toHaveValue('空を見た。');
  // 複製
  await rows.nth(1).getByRole('button', { name: '複製' }).click();
  await expect(linked).toHaveCount(2);
  await undo(page);
  await expect(linked).toHaveCount(1);
  // ZIP
  await tab(page, '出力');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '制作一式ZIPを書き出す' }).click()]);
  const f = unzipSync(new Uint8Array(fs.readFileSync((await dl.path())!)));
  expect(strFromU8(f['edit/speech.csv'])).toContain('その日、空を見た。');
  expect(strFromU8(f['edit/telops.csv'])).toContain('subtitle,2');
  expect(strFromU8(f['edit/edit_plan.md'])).toContain('別に用意した音声ファイルを重ねる');
  expect(Object.entries(f).filter(([k]) => k.startsWith('prompts/')).some(([, v]) => strFromU8(v).includes('その日、空を見た'))).toBe(false);
  // 構成を作り直す前の確認
  await tab(page, '企画');
  await page.getByRole('button', { name: 'このプリセットでカットを作る' }).click();
  await expect(page.getByRole('dialog').last()).toContainText('セリフ・ナレーション1件');
});

test('リファレンスシート：企画から開く→種類と表情→コピー→保存→素材からも開ける', async ({ page }) => {
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /PV・MVを作る/ }).click();
  await page.getByRole('region', { name: 'リファレンスシート' }).getByRole('button', { name: 'ガイドとプロンプトを開く' }).click();
  const d = page.getByRole('dialog', { name: 'リファレンスシートを作る' });
  await d.getByRole('textbox', { name: /外見/ }).fill('long silver hair, blue eyes');
  await d.getByRole('textbox', { name: /維持したい特徴/ }).fill('red ribbon\n左耳のピアス');
  await expect(d.getByTestId('out-英語タグ')).toContainText('1girl, solo, long silver hair, blue eyes, red ribbon, reference sheet, turnaround');
  await expect(d).toContainText('日本語の内容は、英語タグと英文に入れていません');
  await shot(page, '06-refsheet', false);
  await d.getByRole('button', { name: '表情差分' }).click();
  await d.getByRole('button', { name: '驚き' }).click();
  await expect(d.getByTestId('out-日本語の文章')).toContainText('通常、笑顔、真剣、驚き');
  await d.getByRole('button', { name: '総合リファレンスシート' }).click();
  await expect(d.getByTestId('out-日本語の文章')).toContainText('左耳のピアス');
  await d.getByLabel('元になるキャラクター画像を添付する').uncheck();
  await expect(d.getByTestId('out-日本語の文章')).not.toContainText('添付');
  await noSideScroll(page);
  expect(await d.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  await shot(page, '07-refsheet-full', false);
  await d.getByRole('button', { name: '外見と特徴をキャラクターに保存' }).click();
  await d.getByRole('button', { name: '素材の画面へ' }).click();
  await expect(page.getByRole('textbox', { name: '固定要素1' })).toHaveValue('red ribbon');
  await page.getByRole('button', { name: 'リファレンスシートのプロンプトを作る' }).click();
  await expect(d.getByRole('textbox', { name: /外見/ })).toHaveValue('long silver hair, blue eyes');
  await d.getByRole('button', { name: '閉じる' }).click();
  await undo(page);
  await expect(page.getByRole('textbox', { name: '固定要素1' })).toHaveCount(0);
});

test('旧形式（版2）で保存したプロジェクトを開ける。セリフなしのまま、テロップに種類が付く', async ({ page }) => {
  const v2 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'unit', 'fixtures', 'v2_projects.json'), 'utf8')).styled;
  await page.goto('/video-prompt-studio/staging/');
  await expect(page.getByText('あなたの世界を、動き出す物語に。')).toBeVisible();
  await page.evaluate(
    (p) =>
      new Promise<void>((ok, ng) => {
        const r = indexedDB.open('video-prompt-studio:staging:v1');
        r.onerror = () => ng(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('projects', 'readwrite');
          tx.objectStore('projects').put(p, p.id);
          tx.oncomplete = () => (db.close(), ok());
          tx.onerror = () => ng(tx.error);
        };
      }),
    { ...v2, name: '旧形式', updatedAt: new Date().toISOString() },
  );
  await page.reload();
  await page.getByRole('button', { name: /旧形式/ }).first().click();
  await expect(page.locator('.cut-row')).toHaveCount(v2.cuts.length);
  await expect(page.getByLabel('テロップの種類').first()).toBeVisible();
  const kinds = await page.getByLabel('テロップの種類').evaluateAll((xs) => xs.map((x) => (x as HTMLSelectElement).value));
  expect(kinds).toEqual(v2.telops.map((t: any) => (t.styleId.v === 'title' ? 'title' : 'effect')));
  await page.locator('.cut-row').first().getByRole('button', { name: '編集', exact: true }).click();
  await expect(speech(page).getByRole('button', { name: 'なし', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('声の設定：キャラクターに登録→カットに引き継ぐ→このカットだけ変更→指定しない→引き継ぎに戻す→Undo・再読み込み', async ({ page }) => {
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /手持ちの画像を動かす/ }).click();
  await page.getByRole('textbox', { name: '名前' }).first().fill('レン');
  await page.getByText('声（任意）').click();
  const chara = (n: string) => page.getByRole('group', { name: `${n}（キャラクター）` });
  await expect(page.getByText('声の指定が効くかは未検証です。同じ声になることは保証できません。').first()).toBeVisible();
  await chara('声の高さ').getByRole('button', { name: 'やや低い' }).click();
  await chara('声質').getByRole('button', { name: 'やわらかい' }).click();
  await chara('声質').getByRole('button', { name: '艶のある' }).click();
  await chara('声質').getByRole('button', { name: 'ハスキー' }).click();
  await expect(page.getByText('2つまで選べます')).toBeVisible();
  await chara('口調').getByRole('button', { name: 'ていねいに' }).click();
  await noSideScroll(page);
  await shot(page, '10-character-voice');

  await tab(page, 'カット');
  const s = speech(page);
  await s.getByRole('button', { name: 'キャラクターのセリフ' }).click();
  await s.getByRole('textbox', { name: /発話内容/ }).fill('あなたの望みを聞かせてください。');
  // 基本に出るのは口調と感情だけ。詳細は畳まれている
  await expect(s.getByLabel('口調の選び方')).toHaveValue('inherit');
  await expect(s.getByLabel('口調の選び方').locator('option')).toHaveText(['キャラクター設定を引き継ぐ', 'このカットだけ変更する', '指定しない（AIにお任せ）']);
  await expect(s.locator('[data-voice=manner] [data-inherited]')).toHaveText('ていねいに（レンの設定）');
  // 選択肢の文字が、欄の幅で切れない
  const fits = (l: string) => s.getByLabel(l).evaluate((e: HTMLSelectElement) => { const c = document.createElement('canvas').getContext('2d')!; const st = getComputedStyle(e); c.font = st.font; return Math.max(...[...e.options].map((o) => c.measureText(o.text).width)) + parseFloat(st.paddingLeft) + parseFloat(st.paddingRight) <= e.clientWidth; });
  expect(await fits('口調の選び方')).toBe(true);
  await expect(s.getByLabel('声の高さの選び方')).toBeHidden();
  await expect(s.getByRole('note', { name: '使われる声' })).toHaveText('声：やや低い（キャラクター設定）／やわらかい・艶のある（キャラクター設定）');
  await s.getByRole('group', { name: '感情' }).getByRole('button', { name: '切なげに' }).click();
  await shot(page, '11-cut-voice-basic');
  await s.getByText('声の詳細').click();
  await expect(s.locator('[data-voice=age] [data-inherited]')).toHaveText('登録なし：AIにお任せ');
  // このカットだけ変更：引き継いでいた値から始まる
  await s.getByLabel('声の高さの選び方').selectOption('set');
  await expect(s.getByRole('group', { name: '声の高さ' }).getByRole('button', { name: 'やや低い' })).toHaveAttribute('aria-pressed', 'true');
  await s.getByRole('group', { name: '声の高さ' }).getByRole('button', { name: '高い', exact: true }).click();
  await s.getByLabel('声質の選び方').selectOption('none');
  await expect(s.getByRole('note', { name: '使われる声' })).toHaveText('声：高い（このカット）');
  await expect(s.getByText('このカットの指定 2')).toBeVisible();
  await s.getByLabel('発話速度の選び方').selectOption('set');
  await s.getByRole('group', { name: '発話速度' }).getByRole('button', { name: 'やや速め' }).click();
  await noSideScroll(page);
  await shot(page, '12-cut-voice-detail');
  for (const b of await s.locator('button:visible, select:visible').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(36);
  // 引き継ぎに戻す → 元に戻す → やり直す
  await s.getByLabel('声の高さの選び方').selectOption('inherit');
  await expect(s.getByRole('note', { name: '使われる声' })).toContainText('やや低い（キャラクター設定）');
  await undo(page);
  await expect(s.getByLabel('声の高さの選び方')).toHaveValue('set');
  await page.getByRole('button', { name: 'やり直す' }).click();
  await expect(s.getByLabel('声の高さの選び方')).toHaveValue('inherit');

  await tab(page, '出力');
  await page.getByRole('radio', { name: /^PIXAI 動画/ }).click();
  await expect(page.getByTestId('out-英語プロンプト（Prompt欄）')).toContainText('a slightly low voice, polite, wistful, slightly fast pace: "あなたの望みを聞かせてください。"');
  await expect(page.locator('main')).toContainText('同じ声になることは保証できません');

  await expect(page.locator('.topbar')).toContainText('保存済み', { timeout: 5000 });
  await page.reload();
  await page.getByRole('button', { name: /画像から動画/ }).first().click();
  await speech(page).getByText('声の詳細').click();
  await expect(speech(page).getByLabel('声質の選び方')).toHaveValue('none');
  await expect(speech(page).getByRole('note', { name: '使われる声' })).toHaveText('声：やや低い（キャラクター設定）／やや速め（このカット）');
  // 矛盾は参考表示。出力は止まらない
  await speech(page).getByLabel('口調の選び方').selectOption('set');
  await speech(page).getByRole('group', { name: '口調' }).getByRole('button', { name: 'くだけた' }).click();
  await expect(page.getByLabel('警告とエラー')).toContainText('食い違いそうな組み合わせ');
});

test('ナレーション：声の主がなければAIにお任せと表示し、選ぶとその人の声を引き継ぐ', async ({ page }) => {
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /手持ちの画像を動かす/ }).click();
  await page.getByRole('textbox', { name: '名前' }).first().fill('レン');
  await page.getByText('声（任意）').click();
  await page.getByRole('group', { name: '口調（キャラクター）' }).getByRole('button', { name: '威厳のある' }).click();
  await tab(page, 'カット');
  const s = speech(page);
  await s.getByRole('button', { name: 'ナレーション' }).click();
  await expect(s.locator('[data-voice=manner] [data-inherited]')).toHaveText('声の主が未選択：AIにお任せ');
  await s.getByLabel('声の主').selectOption({ label: 'レン' });
  await expect(s.locator('[data-voice=manner] [data-inherited]')).toHaveText('威厳のある（レンの設定）');
});

test('キャラクターの削除：登録した声は、そのカットの出力から消える。カットで選んだ値は残り、元に戻すと戻る', async ({ page }) => {
  await page.goto('/video-prompt-studio/staging/');
  await page.getByRole('button', { name: /手持ちの画像を動かす/ }).click();
  await page.getByRole('textbox', { name: '名前' }).first().fill('レン');
  await page.getByRole('button', { name: /キャラクターを追加/ }).click();
  await page.getByRole('textbox', { name: '名前' }).nth(1).fill('ミラ');
  await page.getByText('声（任意）').nth(1).click();
  await page.getByRole('group', { name: '口調（キャラクター）' }).getByRole('button', { name: '威厳のある' }).click();
  await tab(page, 'カット');
  const s = speech(page);
  await s.getByRole('button', { name: 'ナレーション' }).click();
  await s.getByRole('textbox', { name: /発話内容/ }).fill('夜が明ける。');
  await s.getByLabel('声の主').selectOption({ label: 'ミラ' });
  await s.getByRole('group', { name: '感情' }).getByRole('button', { name: '切なげに' }).click();
  await expect(s.locator('[data-voice=manner] [data-inherited]')).toHaveText('威厳のある（ミラの設定）');

  await tab(page, '素材');
  await page.getByRole('button', { name: '削除', exact: true }).last().click();
  await page.getByRole('dialog').getByRole('button', { name: '削除', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '名前' })).toHaveCount(1);
  await tab(page, 'カット');
  await expect(s.locator('[data-voice=manner] [data-inherited]')).toHaveText('声の主が未選択：AIにお任せ');
  await expect(s.getByRole('group', { name: '感情' }).getByRole('button', { name: '切なげに' })).toHaveAttribute('aria-pressed', 'true');
  await expect(s.getByRole('textbox', { name: /発話内容/ })).toHaveValue('夜が明ける。');
  await undo(page);
  await expect(s.locator('[data-voice=manner] [data-inherited]')).toHaveText('威厳のある（ミラの設定）');
});

test('v0.4.0（版3）で保存したプロジェクトを開ける。話し方は「このカットだけ変更する」として残る', async ({ page }) => {
  const v3 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'unit', 'fixtures', 'v3_projects.json'), 'utf8')).words;
  await page.goto('/video-prompt-studio/staging/');
  await expect(page.getByText('あなたの世界を、動き出す物語に。')).toBeVisible();
  await page.evaluate(
    (p) =>
      new Promise<void>((ok, ng) => {
        const r = indexedDB.open('video-prompt-studio:staging:v1');
        r.onerror = () => ng(r.error);
        r.onsuccess = () => {
          const tx = r.result.transaction('projects', 'readwrite');
          tx.objectStore('projects').put(p, p.id);
          tx.oncomplete = () => (r.result.close(), ok());
          tx.onerror = () => ng(tx.error);
        };
      }),
    { ...v3, mode: 'pv', name: '版3の作品', updatedAt: new Date().toISOString() },
  );
  await page.reload();
  await page.getByRole('button', { name: /版3の作品/ }).first().click();
  await page.locator('.cut-row').first().getByRole('button', { name: '編集', exact: true }).click();
  await expect(speech(page).getByLabel('口調の選び方')).toHaveValue('set');
  await expect(speech(page).getByRole('group', { name: '口調' }).getByRole('button', { name: '落ち着いて' })).toHaveAttribute('aria-pressed', 'true');
});
void os;

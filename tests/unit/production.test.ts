// Phase 2：必要素材・バッチ計画・生成プロンプト・制作指示書・編集指示書・結果JSON・制作一式ZIP
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { createProject, createCut, set } from '../../src/model/defaults';
import { computeTimeline } from '../../src/model/timeline';
import { applyPreset } from '../../src/engine/compose';
import { suggestMaterials, toMake, imagePrompts } from '../../src/engine/materials';
import { batchPlan, productionDocs, allUnitPrompts, trialCutIds, consultText, editSpec } from '../../src/engine/production';
import { attachmentsForUnit, unitsOf, effectiveRefs } from '../../src/engine/refs';
import { planResultImport, applyResultImport } from '../../src/engine/results';
import { _setDbName, putAsset } from '../../src/storage/db';
import { sha256 } from '../../src/storage/bundle';
import { exportProductionZip, estimateProduction, exportProductionSplit, oversizeAssets, splitHandoffText, SPLIT_MAX_BYTES } from '../../src/storage/production';
import { importProjectZip } from '../../src/storage/archive';
import type { AssetRef, Project } from '../../src/model/types';
import { kb as loadKb } from './helpers';
import { outputCut } from '../../src/engine/output';

const kb = loadKb();
let n = 0;
beforeEach(() => _setDbName(`vps-prod-${++n}`));

function img(id: string, type: AssetRef['type'], characterId?: string, w = 720, h = 1280): AssetRef {
  return { id, kind: 'image', name: `${type}.png`, mime: 'image/png', ext: 'png', bytes: 100, width: w, height: h, type, characterId, attrs: {}, usage: 'generation', addedAt: '' };
}
function pv(): Project {
  const p = createProject('pv', 'PV');
  p.output.target = 'muse';
  p.characters[0].name = 'セオドア';
  p.characters[0].pronoun = 'he';
  p.plan.durationSec = set(20);
  applyPreset(p, kb, 'P01');
  return p;
}

describe('必要素材の提案', () => {
  it('手持ちで足りる項目は「作る」に入らず、三面図は必須にならず、カット固有素材は勝手にまとまらない', () => {
    const p = pv();
    const ch = p.characters[0].id;
    p.assetRefs.push(img('img_base', 'base', ch), img('img_sheet', 'three_view', ch, 1600, 900));
    const items = suggestMaterials(p, kb);
    const base = items.find((m) => m.type === 'base')!;
    expect(base.status).toBe('have');
    expect(toMake(items).some((m) => m.type === 'base')).toBe(false);
    expect(items.some((m) => m.type === 'three_view')).toBe(false);
    expect(items.filter((m) => m.type === 'three_view' || (['front', 'side', 'back'].includes(m.type) && m.priority === 'required'))).toHaveLength(0);
    const starts = items.filter((m) => m.type === 'start_frame');
    expect(starts).toHaveLength(computeTimeline(p, kb).genCount);
    expect(new Set(starts.map((m) => m.cutId)).size).toBe(starts.length);
    for (const s of starts) expect(s.scope).toBe('cut');
  });
  it('振り返りがあれば側面・背面（共通・推奨）、2人以上なら集合絵（カット固有・必須）', () => {
    const p = createProject('pv', 'x');
    const a = p.characters[0];
    const b = { ...a, id: 'chara_b', name: 'B' };
    p.characters.push(b);
    p.cuts = [createCut({ subjects: [a.id], motions: set(['turn_around']) }), createCut({ subjects: [a.id, b.id] })];
    const items = suggestMaterials(p, kb);
    expect(items.find((m) => m.type === 'back' && m.characterId === a.id)?.priority).toBe('recommended');
    const g = items.find((m) => m.type === 'group')!;
    expect([g.scope, g.priority, g.cutId]).toEqual(['cut', 'required', p.cuts[1].id]);
  });
  it('利用者が決めた状態は作り直しても引き継ぐ', () => {
    const p = pv();
    p.materialPlan = suggestMaterials(p, kb);
    const t = p.materialPlan.find((m) => m.type === 'start_frame')!;
    t.status = 'skip';
    t.manual = true;
    expect(suggestMaterials(p, kb).find((m) => m.id === t.id)!.status).toBe('skip');
  });
  it('画像生成プロンプトは日英とタグ列があり、文字を描かせない', () => {
    const p = pv();
    p.characters[0].mustKeep = [{ text: 'silver hair', locked: true }];
    const ip = imagePrompts(p, kb, toMake(suggestMaterials(p, kb)));
    expect(ip.length).toBeGreaterThan(0);
    for (const x of ip) {
      expect(x.ja).toMatch(/文字は入れない/);
      expect(x.en).toMatch(/no text/);
      expect(x.tags.length).toBeGreaterThan(0);
    }
    expect(ip.find((x) => x.item.type === 'base')!.en).toMatch(/silver hair/);
  });
});

describe('生成バッチ計画と承認ゲート', () => {
  it('Museの上限（動画6・画像4）内で区切り、ゲート3つが入る', () => {
    const p = createProject('pv', 'x');
    p.output.target = 'muse';
    p.plan.durationSec = set(60);
    applyPreset(p, kb, 'P08');
    p.materialPlan = suggestMaterials(p, kb);
    const plan = batchPlan(p, kb);
    expect(plan.videoLimit).toBe(6);
    expect(plan.imageLimit).toBe(4);
    for (const b of plan.batches) {
      if (b.kind === 'image') expect(b.materials!.length).toBeLessThanOrEqual(4);
      if (b.kind === 'main' || b.kind === 'trial') expect(b.units!.length).toBeLessThanOrEqual(6);
    }
    const gates = plan.batches.filter((b) => b.gateAfter).map((b) => b.gateAfter!.no);
    expect(gates).toEqual([1, 2, 3]);
    expect(plan.batches.find((b) => b.kind === 'trial')).toBeTruthy();
    const unitsInBatches = plan.batches.flatMap((b) => b.units ?? []).length;
    expect(unitsInBatches).toBe(plan.genUnits);
  });
  it('試作カットはお任せで山場（climax）の最初の動画生成カット', () => {
    const p = pv();
    const ids = trialCutIds(p, kb);
    expect(p.cuts.find((c) => c.id === ids[0])!.role).toBe('climax');
  });
  it('上限が未確認のサービスでは区切らず、その旨を示す', () => {
    const p = pv();
    p.output.target = 'generic_en';
    const plan = batchPlan(p, kb);
    expect(plan.limitBasisJa).toMatch(/未確認/);
    expect(plan.batches.filter((b) => b.kind === 'main')).toHaveLength(1);
  });
});

describe('参照と添付順（v0.2.2）', () => {
  it('開始フレーム→中間→終了→参照の順で @Image1 から番号を振り、外見の参照資料はキャラから引き継ぐ', () => {
    const p = pv();
    const ch = p.characters[0];
    p.assetRefs.push(img('img_s', 'start_frame', ch.id), img('img_e', 'end_frame', ch.id), img('img_m', 'pose', ch.id), img('img_sheet', 'three_view', ch.id, 1600, 900));
    ch.refAssetIds = ['img_sheet'];
    const c = p.cuts[1];
    c.startFrame = { assetId: 'img_s' };
    c.endFrame = { assetId: 'img_e' };
    c.beats = [{ from: 1, to: 2, textJa: '途中', assetId: 'img_m' }];
    expect(effectiveRefs(p, 1).map((r) => r.assetId)).toEqual(['img_sheet']);
    expect(effectiveRefs(p, 3).map((r) => r.assetId)).toEqual(['img_sheet']);
    const u = unitsOf(p, kb).find((x) => x[0].id === c.id)!;
    const at = attachmentsForUnit(p, u);
    expect(at.map((a) => [a.tag, a.role])).toEqual([
      ['@Image1', 'start_frame'],
      ['@Image2', 'intermediate'],
      ['@Image3', 'end_frame'],
      ['@Image4', 'identity'],
    ]);
  });
  it('生成プロンプトは映像と音だけ：タグと役割があり、制作メモや否定の名指しを含まない', () => {
    const p = pv();
    const ch = p.characters[0];
    p.assetRefs.push(img('img_s', 'start_frame', ch.id), img('img_sheet', 'three_view', ch.id, 1600, 900));
    ch.refAssetIds = ['img_sheet'];
    p.cuts[0].startFrame = { assetId: 'img_s' };
    p.cuts[0].avoid = ['text_on_screen', 'extra_people'];
    const up = allUnitPrompts(p, kb)[0];
    expect(up.en).toMatch(/Open directly on @Image1/);
    expect(up.en).toMatch(/looks like the character in @Image2/);
    expect(up.ja).toMatch(/セオドアの外見は@Image2/);
    expect(up.en).toMatch(/No speech, no music/);
    expect(up.en).toMatch(/stays plain and blank/);
    for (const t of [up.ja, up.en]) {
      expect(t).not.toMatch(/採用区間|テロップ|試行|最大試行|編集で|後で/);
      expect(t).not.toMatch(/\bno (text|letters|logos|extra people)\b/i);
    }
  });
});

describe('Muse Video 2（API）のカット別出力', () => {
  it('英語プロンプトに @Image タグ、添付順の一覧、まとめて生成の知らせが出る', () => {
    const p = pv();
    p.output.target = 'muse_video_2_api';
    const ch = p.characters[0];
    p.assetRefs.push(img('img_s', 'start_frame', ch.id), img('img_sheet', 'three_view', ch.id, 1600, 900));
    ch.refAssetIds = ['img_sheet'];
    p.cuts[0].startFrame = { assetId: 'img_s' };
    const o = outputCut(p, kb, 0);
    const prompt = o.sections.find((x) => x.id === 'prompt')!.text;
    expect(prompt).toMatch(/Open directly on @Image1/);
    const attach = o.sections.find((x) => x.id === 'attach')!.text;
    expect(attach).toMatch(/^@Image1：開始フレーム/);
    expect(attach).toMatch(/@Image2：/);
    if (p.cuts.length > 1) {
      p.cuts[1].genUnitId = 'gu1';
      p.cuts[0].genUnitId = 'gu1';
      const o2 = outputCut(p, kb, 1);
      expect(o2.notices[0]).toMatch(/まとめて1回で生成/);
    }
  });
});

describe('制作指示書・編集指示書', () => {
  it('第1部（制作指示）と第2部（生成プロンプト）に分かれ、ゲート・解像度の区別・結果JSONを含む', () => {
    const p = pv();
    const d = productionDocs(p, kb);
    const i1 = d.instruction.indexOf('# 第1部 制作指示');
    const i2 = d.instruction.indexOf('# 第2部 生成プロンプト');
    expect(i1).toBeGreaterThan(0);
    expect(i2).toBeGreaterThan(i1);
    const part1 = d.instruction.slice(i1, i2);
    expect(part1).toMatch(/ゲート1：絵コンテの承認/);
    expect(part1).toMatch(/ゲート2：動きとカメラの確認/);
    expect(part1).toMatch(/ゲート3：粗編集の確認/);
    expect(part1).toMatch(/ネイティブ出力を超える解像度を、生成時に要求しない/);
    expect(part1).toMatch(/自動で再生成してよいという許可ではない/);
    expect(part1).toMatch(/video-prompt-studio\/result-log/);
    expect(d.instruction).not.toMatch(/保証します|必ず成功|確実に/);
  });
  it('編集指示書のCSVは完成尺と一致し、実測のない解像度は「未記録」（推測しない）', () => {
    const p = pv();
    const tl = computeTimeline(p, kb);
    const e = editSpec(p, kb);
    const rows = e.cutsCsv.trim().split('\r\n');
    expect(rows).toHaveLength(tl.cuts.length + 1);
    const last = rows[rows.length - 1].split(',');
    expect(Number(last[6])).toBe(tl.total);
    expect(rows[1]).toMatch(/未記録/);
    expect(e.telopsCsv.trim().split('\r\n').length).toBe(p.telops.length + 1);
  });
  it('結果に実測値があれば解像度の列に入り、拡大の有無を区別する', () => {
    const p = pv();
    p.cuts[0].results.push({ at: '', serviceId: 'muse', method: 'video', attempt: 1, outcome: 'adopted', issues: [], source: 'import', generated: { width: 512, height: 910, fps: 30 }, delivered: { width: 1080, height: 1920, fps: 30, upscaled: true, upscaleMethod: 'lanczos' } });
    const row = editSpec(p, kb).cutsCsv.split('\r\n')[1];
    expect(row).toMatch(/512,910,30,1080,1920,30/);
    expect(row).toMatch(/yes,lanczos/);
  });
  it('AI相談文は選んだ用途と変更範囲を含み、断定を避けるよう頼む', () => {
    const t = consultText(pv(), kb, ['structure'], 'strict', { characters: true, cuts: true, materials: false, music: false, edit: false });
    expect(t).toMatch(/構成の相談/);
    expect(t).toMatch(/言い回しの改善だけ/);
    expect(t).toMatch(/断定せず/);
  });
});

describe('制作結果JSONの読み込み', () => {
  const log = (p: Project, extra: object = {}) =>
    JSON.stringify({ format: 'video-prompt-studio/result-log', version: 1, projectId: p.id, revision: p.revision, service: 'muse', reportedAt: '2026-12-22T00:00:00Z', entries: [{ cutId: p.cuts[0].id, attempt: 1, outcome: 'adopted', generated: { width: 910, height: 512, fps: 30 }, delivered: { width: 0, height: 0, fps: 0, upscaled: false } }, { cutId: 'cut_none', attempt: 1, outcome: 'retry' }], ...extra });
  it('各カットの結果記録に追記し（source=import）、存在しないカットは一覧で知らせる', () => {
    const p = pv();
    const plan = planResultImport(p, log(p));
    expect(plan.ok).toBe(true);
    expect(plan.confirm).toEqual([]);
    expect(plan.notes[0]).toMatch(/cut_none/);
    expect(applyResultImport(p, plan)).toBe(1);
    const r = p.cuts[0].results[0];
    expect(r.source).toBe('import');
    expect(r.generated).toEqual({ width: 910, height: 512, fps: 30 });
    expect(r.delivered?.width).toBeUndefined();
  });
  it('重複は上書きせず、別プロジェクト・古い版は確認を求め、壊れた形式は何も変えない', () => {
    const p = pv();
    applyResultImport(p, planResultImport(p, log(p)));
    const again = planResultImport(p, log(p));
    expect(again.add).toHaveLength(0);
    expect(again.notes.some((x) => /上書きしません/.test(x))).toBe(true);
    expect(planResultImport(p, log(p, { projectId: 'p_other' })).confirm[0]).toMatch(/別のプロジェクト/);
    p.revision = 5;
    expect(planResultImport(p, log(p, { revision: 2 })).confirm[0]).toMatch(/古い版/);
    const bad = planResultImport(p, '{"format":"x"}');
    expect(bad.ok).toBe(false);
  });
});

describe('制作一式ZIP', () => {
  it('中身と指示書・CSV・manifest・project.json が一致し、容量を作成前に見積もれる。工房で読み込み直せる', async () => {
    const p = pv();
    const bytes = new Uint8Array(3000).map((_, i) => (i * 13) % 256);
    const id = 'img_' + (await sha256(bytes));
    p.assetRefs.push({ ...img(id, 'start_frame', p.characters[0].id), bytes: bytes.length });
    p.cuts[0].startFrame = { assetId: id };
    await putAsset({ id, blob: new Blob([bytes], { type: 'image/png' }), mime: 'image/png', bytes: bytes.length, savedAt: '' });
    const est = estimateProduction(p, { includeAudio: true, onlyUsed: true });
    expect(est.images).toBe(3000);
    const r = await exportProductionZip(p, kb, { includeAudio: true, onlyUsed: true });
    const files = unzipSync(new Uint8Array(await r.blob.arrayBuffer()));
    const names = Object.keys(files).sort();
    for (const f of ['README.md', 'instruction.md', 'prompts/video_muse.md', 'prompts/video_pixai.md', 'prompts/images.md', 'edit/edit_plan.md', 'edit/cuts.csv', 'edit/telops.csv', 'edit/sync.csv', 'project.json', 'manifest.json']) expect(names).toContain(f);
    const mat = names.find((x) => x.startsWith('materials/'))!;
    expect(mat).toMatch(/^materials\/01_/);
    const instruction = strFromU8(files['instruction.md']);
    expect(instruction).toContain(mat.replace('materials/', ''));
    const manifest = JSON.parse(strFromU8(files['manifest.json']));
    expect(manifest.kind).toBe('production');
    expect(manifest.assets[0].path).toBe(mat);
    expect(manifest.documents.map((d: any) => d.path)).toContain('instruction.md');
    expect(JSON.parse(strFromU8(files['project.json'])).id).toBe(p.id);
    const back = await importProjectZip(r.blob, 'new');
    expect(back.project.cuts).toHaveLength(p.cuts.length);
  });
});

describe('技術検証：100MB級の制作一式ZIP', () => {
  it('素材合計 約105MB でも ZIP を作れ、全素材のハッシュが manifest と一致する', async () => {
    const p = pv();
    const MB = 1024 * 1024;
    const t0 = Date.now();
    for (let k = 0; k < 5; k++) {
      const bytes = new Uint8Array(21 * MB);
      let x = 12345 + k;
      for (let i = 0; i < bytes.length; i += 4) {
        x = (x * 1103515245 + 12345) >>> 0;
        bytes[i] = x & 255;
        bytes[i + 1] = (x >>> 8) & 255;
        bytes[i + 2] = (x >>> 16) & 255;
        bytes[i + 3] = (x >>> 24) & 255;
      }
      const id = `img_big${k}`;
      await putAsset({ id, blob: new Blob([bytes], { type: 'image/png' }), mime: 'image/png', bytes: bytes.length, savedAt: new Date().toISOString() });
      p.assetRefs.push({ ...img(id, 'start_frame', p.characters[0].id), bytes: bytes.length, ext: 'png' });
      p.cuts[k].startFrame = { assetId: id };
    }
    const est = estimateProduction(p, { includeAudio: true, onlyUsed: true });
    expect(est.total).toBeGreaterThan(100 * MB);
    const r = await exportProductionZip(p, kb, { includeAudio: true, onlyUsed: true });
    expect(r.missing).toEqual([]);
    expect(r.bytes).toBeGreaterThan(100 * MB);
    const files = unzipSync(new Uint8Array(await r.blob.arrayBuffer()));
    const man = JSON.parse(strFromU8(files['manifest.json']));
    expect(man.assets).toHaveLength(5);
    for (const a of man.assets) expect(await sha256(files[a.path])).toBe(a.sha256);
    console.log(`100MB級ZIP：${(r.bytes / MB).toFixed(1)}MB、${Date.now() - t0}ms（Node・fake-indexeddb）`);
  }, 120_000);
});

describe('分割ZIP（Museへの受け渡し）', () => {
  const MB = 1024 * 1024;
  async function addBig(p: Project, k: number, size: number, cut: number) {
    const bytes = new Uint8Array(size);
    for (let i = 0; i < size; i += 4096) bytes[i] = (i / 4096 + k) & 255;
    const id = `img_s${k}`;
    await putAsset({ id, blob: new Blob([bytes], { type: 'image/png' }), mime: 'image/png', bytes: size, savedAt: new Date().toISOString() });
    p.assetRefs.push({ ...img(id, 'start_frame', p.characters[0].id), bytes: size, ext: 'png' });
    p.cuts[cut].startFrame = { assetId: id };
    return bytes;
  }
  it('1ファイル24MB以下を目安に分け、全分割に同じ manifest（全素材と分割先）、分割番号と共通のプロジェクトIDを付ける', async () => {
    const p = pv();
    const originals = new Map<string, Uint8Array>();
    const sizes = [9, 8, 7, 6, 5, 4];
    for (let k = 0; k < sizes.length; k++) originals.set(`img_s${k}`, await addBig(p, k, sizes[k] * MB, k));
    const opt = { includeAudio: true, onlyUsed: true };
    expect(oversizeAssets(p, opt)).toEqual([]);
    const r = await exportProductionSplit(p, kb, opt);
    expect(r.parts.length).toBeGreaterThanOrEqual(2);
    expect(r.oversize).toEqual([]);
    const n = r.parts.length;
    const merged: Record<string, Uint8Array> = {};
    let manText = '';
    for (const part of r.parts) {
      expect(part.bytes).toBeLessThanOrEqual(SPLIT_MAX_BYTES);
      expect(part.overLimit).toBe(false);
      expect(part.fileName).toBe(`vps_production_${p.id}_r${p.revision}_part_${String(part.no).padStart(2, '0')}_of_${String(n).padStart(2, '0')}.zip`);
      const files = unzipSync(new Uint8Array(await part.blob.arrayBuffer()));
      const m = strFromU8(files['manifest.json']);
      if (manText) expect(m).toBe(manText);
      manText = m;
      expect(files[`parts/part_${String(part.no).padStart(2, '0')}_of_${String(n).padStart(2, '0')}.md`]).toBeTruthy();
      for (const k of Object.keys(files)) if (k !== 'manifest.json') expect(merged[k], `重複 ${k}`).toBeUndefined();
      Object.assign(merged, files);
      // 文書一式は分割1だけ
      expect(!!files['instruction.md']).toBe(part.no === 1);
    }
    const man = JSON.parse(manText);
    expect(man.projectId).toBe(p.id);
    expect(man.split.partCount).toBe(n);
    expect(man.assets).toHaveLength(6);
    for (const a of man.assets) {
      // 分割先の記録と、実際に入っている分割が一致する
      const part = man.split.parts.find((x: any) => x.no === a.part);
      expect(part.files).toContain(a.path);
      // 画質・音質は変えない：中身が元と同じ
      expect(await sha256(merged[a.path])).toBe(a.sha256);
      expect(merged[a.path]).toEqual(originals.get(a.assetId));
    }
    for (const d of man.documents) expect(await sha256(merged[d.path]), d.path).toBe(d.sha256);
    expect(strFromU8(merged['README.md'])).toContain('分割ZIPについて');
    expect(splitHandoffText(p, r.parts)).toContain(`${n} 個のZIP`);
    // 分割ZIPの1つは工房に読み込めず、理由を示す。一括ZIPは従来どおり1つ
    await expect(importProjectZip(r.parts[0].blob)).rejects.toThrow(/分割ZIP/);
    const whole = await exportProductionZip(p, kb, opt);
    expect(whole.bytes).toBeGreaterThan(SPLIT_MAX_BYTES);
    const wf = unzipSync(new Uint8Array(await whole.blob.arrayBuffer()));
    expect(JSON.parse(strFromU8(wf['manifest.json'])).split).toBeUndefined();
  }, 60_000);
  it('単独で目安を超える素材は警告し、変換せずにその素材だけのZIPにする', async () => {
    const p = pv();
    const big = await addBig(p, 0, 26 * MB, 0);
    await addBig(p, 1, 2 * MB, 1);
    const opt = { includeAudio: true, onlyUsed: true };
    expect(oversizeAssets(p, opt).map((a) => a.id)).toEqual(['img_s0']);
    const r = await exportProductionSplit(p, kb, opt);
    expect(r.oversize).toHaveLength(1);
    const over = r.parts.filter((x) => x.overLimit);
    expect(over).toHaveLength(1);
    const files = unzipSync(new Uint8Array(await over[0].blob.arrayBuffer()));
    const mats = Object.keys(files).filter((k) => k.startsWith('materials/'));
    expect(mats).toHaveLength(1);
    expect(files[mats[0]]).toEqual(big);
    for (const x of r.parts.filter((x) => !x.overLimit)) expect(x.bytes).toBeLessThanOrEqual(SPLIT_MAX_BYTES);
  }, 60_000);
});

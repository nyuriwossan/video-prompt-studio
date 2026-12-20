import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { _setDbName, putProject, getProject, putAsset, getAsset, RevisionConflict, cleanupAssets } from '../../src/storage/db';
import { exportProjectZip, importProjectZip, exportBackupZip, importBackupZip, verifyManifest } from '../../src/storage/archive';
import { unpack, pack, sha256 } from '../../src/storage/bundle';
import { createProject } from '../../src/model/defaults';

let n = 0;
beforeEach(() => _setDbName(`vps-test-${++n}`));

async function seed() {
  const p = createProject('image', 'ZIPテスト');
  const bytes = new Uint8Array(4096).map((_, i) => (i * 7) % 256);
  const id = 'img_' + (await sha256(bytes));
  p.assetRefs.push({ id, kind: 'image', name: '開始.png', mime: 'image/png', ext: 'png', bytes: bytes.length, width: 720, height: 1280, type: 'start_frame', attrs: {}, usage: 'generation', addedAt: '' });
  p.cuts[0].startFrame = { assetId: id };
  await putAsset({ id, blob: new Blob([bytes], { type: 'image/png' }), mime: 'image/png', bytes: bytes.length, savedAt: '' });
  const rev = await putProject(p, -1);
  return { p: { ...p, revision: rev }, id, bytes };
}

describe('IndexedDB', () => {
  it('保存のたびに revision が上がり、古い版からの保存は競合になる', async () => {
    const p = createProject();
    expect(await putProject(p, -1)).toBe(0);
    expect(await putProject(p, 0)).toBe(1);
    await expect(putProject(p, 0)).rejects.toBeInstanceOf(RevisionConflict);
    expect((await getProject(p.id))!.revision).toBe(1);
  });
  it('素材を保存して読み戻せる（Blob を保存できない環境では ArrayBuffer で退避）', async () => {
    const { id, bytes } = await seed();
    const a = await getAsset(id);
    expect(new Uint8Array(await a!.blob.arrayBuffer())).toEqual(bytes);
  });
  it('未使用素材の整理は参照されていない素材だけを消す', async () => {
    const { id } = await seed();
    await putAsset({ id: 'img_orphan', blob: new Blob([new Uint8Array(10)]), mime: 'image/png', bytes: 10, savedAt: '' });
    const r = await cleanupAssets();
    expect(r.removed).toBe(1);
    expect(await getAsset(id)).toBeTruthy();
    expect(await getAsset('img_orphan')).toBeUndefined();
  });
});

describe('ZIP', () => {
  it('プロジェクトZIPを書き出して読み込むと同じ内容になる（同じIDは別プロジェクトとして追加）', async () => {
    const { p, bytes } = await seed();
    const { blob, missing } = await exportProjectZip(p);
    expect(missing).toEqual([]);
    const files = await unpack(blob);
    const m = await verifyManifest(files);
    expect(m.assets[0].roles).toEqual([{ cutId: p.cuts[0].id, role: 'start_frame' }]);
    expect(m.assets[0].path).toMatch(/^materials\/[A-Za-z0-9._-]+$/);
    expect(m.projectId).toBe(p.id);
    const r = await importProjectZip(blob);
    expect(r.project.id).not.toBe(p.id);
    expect(r.project.cuts[0].startFrame!.assetId).toBe(p.cuts[0].startFrame!.assetId);
    const a = await getAsset(p.assetRefs[0].id);
    expect(new Uint8Array(await a!.blob.arrayBuffer())).toEqual(bytes);
  });
  it('中身を1バイトでも変えたZIPは拒否し、何も取り込まない', async () => {
    const { p } = await seed();
    const { blob } = await exportProjectZip(p);
    const files = await unpack(blob);
    const k = Object.keys(files).find((x) => x.startsWith('materials/'))!;
    files[k][10] ^= 0xff;
    const bad = pack(files);
    await expect(importProjectZip(bad)).rejects.toThrow(/ハッシュ/);
  });
  it('許可していないパスや圧縮されたZIPは拒否', async () => {
    const evil = new Blob([zipSync({ '../evil.txt': strToU8('x') }, { level: 0 })]);
    await expect(unpack(evil)).rejects.toThrow();
    const deflated = new Blob([zipSync({ 'project.json': strToU8('{"a":1}'.repeat(100)) }, { level: 6 })]);
    await expect(unpack(deflated)).rejects.toThrow();
  });
  it('全体バックアップを書き出して読み込める', async () => {
    await seed();
    const b = await exportBackupZip();
    expect(b.count).toBe(1);
    _setDbName(`vps-test-restore-${n}`);
    const r = await importBackupZip(b.blob);
    expect(r.added).toBe(1);
  });
});

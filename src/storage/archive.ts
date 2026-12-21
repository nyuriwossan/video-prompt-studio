// プロジェクトZIP・全体バックアップZIPの書き出しと読み込み（設計書10章・11章）。
// manifest.json が素材と役割の対応の正。読み込みは全ハッシュを照合し、1つでも合わなければ何も取り込まない。
import { strToU8, strFromU8 } from 'fflate';
import { pack, unpack, sha256, type Files } from './bundle';
import { asciiName, makeThumbFromBlob } from './assets';
import { getAsset, putAsset, getProject, putProject, listProjects, setMeta } from './db';
import type { AssetRef, Project } from '../model/types';
import { migrateProject } from '../model/migrate';
import { uid } from '../model/defaults';
import { APP_VERSION } from '../env';

export interface ManifestAsset {
  path: string;
  assetId: string;
  sha256: string;
  bytes: number;
  width?: number;
  height?: number;
  durationSec?: number;
  characterId?: string;
  roles: { cutId?: string; role: string }[];
  rights?: AssetRef['rights'];
  /** 分割ZIPのとき、この素材が入っている分割番号（1から） */
  part?: number;
}
/** 分割ZIPの管理情報（全分割に同じ manifest を入れる） */
export interface SplitInfo {
  partCount: number;
  /** 1ファイルの目安（バイト） */
  maxBytes: number;
  noteJa: string;
  parts: { no: number; fileName: string; files: string[]; overLimit: boolean }[];
}
export interface Manifest {
  format: 'video-prompt-studio/manifest';
  version: 1;
  kind: 'project' | 'backup' | 'production';
  projectId?: string;
  revision?: number;
  generatedAt: string;
  app: string;
  documents: { path: string; sha256: string }[];
  assets: ManifestAsset[];
  missing: string[];
  split?: SplitInfo;
}

/** 素材がどのカットのどの役割で使われているか */
export function assetRoles(p: Project): Map<string, { cutId?: string; role: string }[]> {
  const m = new Map<string, { cutId?: string; role: string }[]>();
  const add = (id: string | undefined, role: string, cutId?: string) => {
    if (!id) return;
    const list = m.get(id) ?? [];
    if (!list.some((x) => x.cutId === cutId && x.role === role)) list.push({ cutId, role });
    m.set(id, list);
  };
  for (const c of p.cuts) {
    add(c.startFrame?.assetId, 'start_frame', c.id);
    add(c.endFrame?.assetId, 'end_frame', c.id);
    for (const r of c.refs) add(r.assetId, r.role, c.id);
    for (const b of c.beats ?? []) add(b.assetId, 'intermediate', c.id);
  }
  for (const ch of p.characters) for (const id of ch.refAssetIds ?? []) add(id, 'identity');
  if (p.audio) add(p.audio.assetId, 'bgm');
  for (const a of p.assetRefs) if (a.usage === 'design_only') add(a.id, 'design_only');
  return m;
}

export function materialPath(a: AssetRef, prefix = ''): string {
  return `materials/${prefix}${asciiName(a.name)}__${a.id.slice(4, 12)}.${a.ext}`;
}

async function addAssets(files: Files, refs: AssetRef[], roles: Map<string, { cutId?: string; role: string }[]>) {
  const assets: ManifestAsset[] = [];
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const a of refs) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    const st = await getAsset(a.id);
    if (!st) {
      missing.push(a.id);
      continue;
    }
    const bytes = new Uint8Array(await st.blob.arrayBuffer());
    const path = materialPath(a);
    files[path] = bytes;
    assets.push({
      path,
      assetId: a.id,
      sha256: await sha256(bytes),
      bytes: bytes.length,
      width: a.width,
      height: a.height,
      durationSec: a.durationSec,
      characterId: a.characterId,
      roles: roles.get(a.id) ?? [],
      rights: a.rights,
    });
  }
  return { assets, missing };
}

export async function buildManifest(
  files: Files,
  kind: Manifest['kind'],
  assets: ManifestAsset[],
  missing: string[],
  p?: Project,
): Promise<Manifest> {
  const documents = [];
  const assetPaths = new Set(assets.map((a) => a.path));
  for (const path of Object.keys(files).sort()) {
    if (path === 'manifest.json' || assetPaths.has(path)) continue;
    documents.push({ path, sha256: await sha256(files[path]) });
  }
  return {
    format: 'video-prompt-studio/manifest',
    version: 1,
    kind,
    projectId: p?.id,
    revision: p?.revision,
    generatedAt: new Date().toISOString(),
    app: APP_VERSION,
    documents,
    assets,
    missing,
  };
}

export async function exportProjectZip(p: Project): Promise<{ blob: Blob; missing: string[]; bytes: number }> {
  const files: Files = {};
  files['project.json'] = strToU8(JSON.stringify(p, null, 2));
  const { assets, missing } = await addAssets(files, p.assetRefs, assetRoles(p));
  files['manifest.json'] = strToU8(JSON.stringify(await buildManifest(files, 'project', assets, missing, p), null, 2));
  const blob = pack(files);
  return { blob, missing, bytes: blob.size };
}

/** 書き出す前に ZIP の容量を見積もる（素材の合計＋文書） */
export function estimateZipBytes(p: Project, includeAudio = true): { total: number; images: number; audio: number } {
  let images = 0;
  let audio = 0;
  for (const a of p.assetRefs) {
    if (a.kind === 'image') images += a.bytes;
    else if (includeAudio) audio += a.bytes;
  }
  return { total: images + audio + 200_000, images, audio };
}

/** manifest と中身を照合する。合わなければ例外 */
export async function verifyManifest(files: Files): Promise<Manifest> {
  const raw = files['manifest.json'];
  if (!raw) throw new Error('manifest.json がありません');
  let m: Manifest;
  try {
    m = JSON.parse(strFromU8(raw));
  } catch {
    throw new Error('manifest.json を読めません');
  }
  if (m.format !== 'video-prompt-studio/manifest' || m.version !== 1) throw new Error('manifest.json の形式が違います');
  if (m.split && m.split.partCount > 1)
    throw new Error(`分割ZIP（全${m.split.partCount}個）の1つです。工房に読み込み直すには、一括の制作一式ZIPかプロジェクトZIPを使ってください`);
  const listed = new Set<string>(['manifest.json']);
  for (const d of [...m.documents, ...m.assets]) {
    const f = files[d.path];
    if (!f) throw new Error(`manifest にある ${d.path} が ZIP にありません`);
    if ((await sha256(f)) !== d.sha256) throw new Error(`${d.path} のハッシュが一致しません（ファイルが変わっています）`);
    listed.add(d.path);
  }
  for (const a of m.assets) if (!a.assetId.endsWith(a.sha256)) throw new Error(`${a.path} の素材IDと中身が一致しません`);
  for (const path of Object.keys(files)) if (!listed.has(path)) throw new Error(`manifest にない ${path} が入っています`);
  return m;
}

async function storeAssetsFrom(files: Files, m: Manifest, refs: AssetRef[]) {
  for (const ma of m.assets) {
    const ref = refs.find((r) => r.id === ma.assetId);
    const mime = ref?.mime ?? 'application/octet-stream';
    const blob = new Blob([new Uint8Array(files[ma.path])], { type: mime });
    const thumb = ref?.kind === 'image' ? await makeThumbFromBlob(blob) : undefined;
    await putAsset({ id: ma.assetId, blob, thumb, mime, bytes: blob.size, savedAt: new Date().toISOString() });
  }
}

export interface ImportOutcome {
  project: Project;
  warnings: string[];
}

/** プロジェクトZIP（または制作一式ZIP）を読み込む。同じIDがあれば既定で別プロジェクトとして追加 */
export async function importProjectZip(file: Blob, mode: 'new' | 'replace' = 'new'): Promise<ImportOutcome> {
  const files = await unpack(file);
  const m = await verifyManifest(files);
  if (!files['project.json']) throw new Error('project.json がありません');
  const r = migrateProject(JSON.parse(strFromU8(files['project.json'])));
  if (!r.ok || !r.project) throw new Error(r.error);
  const warnings = [...r.warnings];
  if (m.missing?.length) warnings.push(`書き出し時に見つからなかった素材が ${m.missing.length} 件あります（欠落として表示されます）`);
  await storeAssetsFrom(files, m, r.project.assetRefs);
  const saved = await saveImported(r.project, mode, warnings);
  return { project: saved, warnings };
}

async function saveImported(p: Project, mode: 'new' | 'replace', warnings: string[]): Promise<Project> {
  const existing = await getProject(p.id);
  if (existing && mode === 'new') {
    p = { ...p, id: uid('p'), name: p.name + '（読み込み）', revision: 0 };
    warnings.push('同じIDのプロジェクトがあったため、別のプロジェクトとして追加しました');
  }
  if (existing && mode === 'replace') {
    await setMeta(`replaced:${existing.id}:${Date.now()}`, existing);
    warnings.push('置き換える前のプロジェクトを退避しました');
  }
  const base = existing && mode === 'replace' ? existing.revision : -1;
  const rev = await putProject(p, base);
  return { ...p, revision: rev };
}

export async function importProjectJSONText(text: string): Promise<ImportOutcome> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('JSONとして読めません');
  }
  const r = migrateProject(raw);
  if (!r.ok || !r.project) throw new Error(r.error);
  const saved = await saveImported(r.project, 'new', r.warnings);
  return { project: saved, warnings: r.warnings };
}

export async function exportBackupZip(): Promise<{ blob: Blob; count: number; missing: string[] }> {
  const metas = await listProjects();
  const projects: Project[] = [];
  for (const mt of metas) {
    const p = await getProject(mt.id);
    if (p) projects.push(p);
  }
  const files: Files = {};
  files['backup.json'] = strToU8(JSON.stringify({ format: 'video-prompt-studio/backup', version: 1, exportedAt: new Date().toISOString(), projects }, null, 2));
  const refs = projects.flatMap((p) => p.assetRefs);
  const roles = new Map<string, { cutId?: string; role: string }[]>();
  for (const p of projects) for (const [k, v] of assetRoles(p)) roles.set(k, [...(roles.get(k) ?? []), ...v]);
  const { assets, missing } = await addAssets(files, refs, roles);
  files['manifest.json'] = strToU8(JSON.stringify(await buildManifest(files, 'backup', assets, missing), null, 2));
  return { blob: pack(files), count: projects.length, missing };
}

export async function importBackupZip(file: Blob): Promise<{ added: number; warnings: string[] }> {
  const files = await unpack(file);
  const m = await verifyManifest(files);
  if (!files['backup.json']) throw new Error('backup.json がありません（全体バックアップではありません）');
  const data = JSON.parse(strFromU8(files['backup.json']));
  if (data.format !== 'video-prompt-studio/backup' || !Array.isArray(data.projects)) throw new Error('全体バックアップの形式ではありません');
  const checked: Project[] = [];
  const warnings: string[] = [];
  for (const raw of data.projects) {
    const r = migrateProject(raw);
    if (!r.ok || !r.project) throw new Error(`「${raw?.name ?? '?'}」：${r.error}`);
    checked.push(r.project);
    warnings.push(...r.warnings);
  }
  await storeAssetsFrom(files, m, checked.flatMap((p) => p.assetRefs));
  for (const p of checked) await saveImported(p, 'new', warnings);
  return { added: checked.length, warnings };
}

/** ダウンロード用のファイル名（ASCIIのみ） */
export function zipFileName(p: Project, kind: string): string {
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `vps_${kind}_${asciiName(p.name, 24)}_${stamp}.zip`;
}

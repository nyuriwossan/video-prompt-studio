// 端末内の保存（IndexedDB）。DB名は環境ごとに分ける（設計書4章・11章）。
// 同じオリジンを共有する他の工房の DB・localStorage・キャッシュは一切走査・削除しない。
import { NAMES } from '../env';
import type { Project } from '../model/types';

export interface StoredAsset {
  id: string;
  blob: Blob;
  thumb?: Blob;
  mime: string;
  bytes: number;
  savedAt: string;
}

export interface ProjectMeta {
  id: string;
  name: string;
  mode: Project['mode'];
  updatedAt: string;
  revision: number;
}

let connection: Promise<IDBDatabase> | undefined;
let dbName = NAMES.db;

/** テスト用：DB名を差し替える */
export function _setDbName(name: string) {
  dbName = name;
  connection = undefined;
}

export function db(): Promise<IDBDatabase> {
  if (!connection)
    connection = new Promise<IDBDatabase>((ok, fail) => {
      const r = indexedDB.open(dbName, 1);
      r.onupgradeneeded = () => {
        for (const k of ['projects', 'assets', 'meta']) if (!r.result.objectStoreNames.contains(k)) r.result.createObjectStore(k);
      };
      r.onsuccess = () => {
        r.result.onversionchange = () => {
          r.result.close();
          connection = undefined;
        };
        ok(r.result);
      };
      r.onerror = () => fail(r.error);
      r.onblocked = () => fail(new Error('他のタブで工房が開いています。閉じてから再読み込みしてください'));
    });
  return connection;
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((ok, fail) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((ok, fail) => {
    tx.oncomplete = () => ok();
    tx.onerror = () => fail(tx.error);
    tx.onabort = () => fail(tx.error ?? new Error('保存が中断されました'));
  });
}

export class RevisionConflict extends Error {
  constructor(public stored: number) {
    super('別のタブでこのプロジェクトが更新されています');
  }
}

/** 保存。baseRevision より新しい版が保存済みなら RevisionConflict。成功すると revision を+1した値を返す */
export async function putProject(p: Project, baseRevision: number): Promise<number> {
  const d = await db();
  const tx = d.transaction(['projects', 'meta'], 'readwrite');
  const store = tx.objectStore('projects');
  const cur: Project | undefined = await req(store.get(p.id));
  if (cur && cur.revision > baseRevision) {
    tx.abort();
    throw new RevisionConflict(cur.revision);
  }
  const next = { ...p, revision: baseRevision + 1, updatedAt: new Date().toISOString() };
  store.put(next, p.id);
  await done(tx);
  return next.revision;
}

export async function getProject(id: string): Promise<Project | undefined> {
  const d = await db();
  return req(d.transaction('projects').objectStore('projects').get(id));
}

export async function listProjects(): Promise<ProjectMeta[]> {
  const d = await db();
  const all: Project[] = await req(d.transaction('projects').objectStore('projects').getAll());
  return all
    .map((p) => ({ id: p.id, name: p.name, mode: p.mode, updatedAt: p.updatedAt, revision: p.revision }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function deleteProject(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction('projects', 'readwrite');
  tx.objectStore('projects').delete(id);
  await done(tx);
}

/** Blob 保存に失敗する環境向けに ArrayBuffer で退避して再試行する（作品紹介画像工房と同じ考え方） */
export async function putAsset(a: StoredAsset): Promise<void> {
  const d = await db();
  try {
    const tx = d.transaction('assets', 'readwrite');
    tx.objectStore('assets').put(a, a.id);
    await done(tx);
  } catch (e: any) {
    if (e?.name !== 'UnknownError' && e?.name !== 'DataCloneError') throw e;
    const tx = d.transaction('assets', 'readwrite');
    tx.objectStore('assets').put(
      { ...a, blob: { buffer: await a.blob.arrayBuffer(), type: a.mime }, thumb: a.thumb ? { buffer: await a.thumb.arrayBuffer(), type: a.thumb.type } : undefined },
      a.id,
    );
    await done(tx);
  }
}

function revive(b: any): Blob | undefined {
  if (!b) return undefined;
  if (b instanceof Blob) return b;
  if (b.buffer) return new Blob([b.buffer], { type: b.type });
  return undefined;
}

export async function getAsset(id: string): Promise<StoredAsset | undefined> {
  const d = await db();
  const a: any = await req(d.transaction('assets').objectStore('assets').get(id));
  if (!a) return undefined;
  return { ...a, blob: revive(a.blob)!, thumb: revive(a.thumb) };
}

export async function hasAsset(id: string): Promise<boolean> {
  const d = await db();
  const k = await req(d.transaction('assets').objectStore('assets').getKey(id));
  return k !== undefined;
}

export async function assetKeys(): Promise<string[]> {
  const d = await db();
  return (await req(d.transaction('assets').objectStore('assets').getAllKeys())) as string[];
}

/** どのプロジェクトからも参照されていない素材を消す（利用者の明示操作でのみ呼ぶ） */
export async function cleanupAssets(): Promise<{ removed: number; bytes: number }> {
  const d = await db();
  const projects: Project[] = await req(d.transaction('projects').objectStore('projects').getAll());
  const used = new Set(projects.flatMap((p) => p.assetRefs.map((a) => a.id)));
  const tx = d.transaction('assets', 'readwrite');
  const store = tx.objectStore('assets');
  const keys = (await req(store.getAllKeys())) as string[];
  let removed = 0;
  let bytes = 0;
  for (const k of keys) {
    if (used.has(k)) continue;
    const a: any = await req(store.get(k));
    bytes += a?.bytes ?? 0;
    store.delete(k);
    removed++;
  }
  await done(tx);
  return { removed, bytes };
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const d = await db();
  return req(d.transaction('meta').objectStore('meta').get(key));
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  const d = await db();
  const tx = d.transaction('meta', 'readwrite');
  tx.objectStore('meta').put(value, key);
  await done(tx);
}

/** この工房のDB内の素材の合計バイト数 */
export async function ownUsage(): Promise<number> {
  const d = await db();
  const all: any[] = await req(d.transaction('assets').objectStore('assets').getAll());
  return all.reduce((s, a) => s + (a?.bytes ?? 0), 0);
}

/** 起動時に書き込めるかを確かめる（プライベートブラウズ等で失敗する） */
export async function probeWritable(): Promise<boolean> {
  try {
    await setMeta('probe', Date.now());
    return true;
  } catch {
    return false;
  }
}

// localStorage は表示設定だけに使い、必ず環境の接頭辞を付ける
export function lsGet(key: string): string | null {
  try {
    return localStorage.getItem(NAMES.lsPrefix + key);
  } catch {
    return null;
  }
}
export function lsSet(key: string, value: string): boolean {
  try {
    localStorage.setItem(NAMES.lsPrefix + key, value);
    return true;
  } catch {
    return false;
  }
}

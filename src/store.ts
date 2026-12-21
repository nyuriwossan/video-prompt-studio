// 状態管理。音楽プロンプト工房 src/store/store.ts（useSyncExternalStore＋スナップショット式Undo）を移植し、
// 保存先を IndexedDB に替えた（docs/REUSE.md）。自動保存は変更後600ms、連続操作中も最大2秒。
import { useSyncExternalStore } from 'react';
import type { KB } from './data/kb';
import type { Mode, Project } from './model/types';
import { createProject } from './model/defaults';
import { migrateProject } from './model/migrate';
import { PROJECT_VERSION } from './model/defaults';
import { putProject, getProject, listProjects, deleteProject, lsGet, lsSet, lsDel, RevisionConflict, probeWritable, type ProjectMeta } from './storage/db';

export type Screen = 'start' | 'plan' | 'assets' | 'compose' | 'cut' | 'output' | 'more';
export type SaveState = 'saved' | 'pending' | 'saving' | 'error' | 'conflict' | 'memory';
export interface Settings {
  hand: 'right' | 'left';
  uiMode: 'beginner' | 'expert';
}

interface State {
  kb: KB | null;
  project: Project | null;
  screen: Screen;
  /** カット編集で開いているカットの番号 */
  cutIndex: number;
  settings: Settings;
  save: SaveState;
  saveError?: string;
  list: ProjectMeta[];
  toast?: { msg: string; id: number };
  past: Project[];
  future: Project[];
  writable: boolean;
  /** 最後に保存できた時刻（診断用） */
  lastSavedAt?: string;
}

function loadSettings(): Settings {
  try {
    const s = JSON.parse(lsGet('settings') || '{}');
    return { hand: s.hand === 'left' ? 'left' : 'right', uiMode: s.uiMode === 'expert' ? 'expert' : 'beginner' };
  } catch {
    return { hand: 'right', uiMode: 'beginner' };
  }
}

let state: State = {
  kb: null,
  project: null,
  screen: 'start',
  cutIndex: 0,
  settings: loadSettings(),
  save: 'saved',
  list: [],
  past: [],
  future: [],
  writable: true,
};
const listeners = new Set<() => void>();
function emit() {
  for (const l of listeners) l();
}
function setState(patch: Partial<State>) {
  state = { ...state, ...patch };
  emit();
}
export function getState() {
  return state;
}
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => sel(state),
  );
}

// ---- 保存 ----
let timer: ReturnType<typeof setTimeout> | undefined;
let firstPendingAt = 0;
/** 最後に保存できた revision（別タブとの競合検出の基準） */
let baseRevision = -1;
/** 保存は1つずつ順番に行う（前の保存が終わる前に次の保存が始まると、自分自身との競合になるため） */
let chain: Promise<void> = Promise.resolve();

// ---- 保存しきれなかった変更の控え（localStorage・同期書き込み） ----
// IndexedDB への保存は非同期のため、Safari を閉じる直前の変更は書き込みが終わらないことがある。
// 変更のたびに同期で書ける localStorage に控えを残し、次に開いたときに IndexedDB より新しければ復元する。
interface Draft {
  id: string;
  /** 控えを作ったときに保存済みだった revision */
  base: number;
  at: string;
  project: Project;
}
function writeDraft() {
  const p = state.project;
  if (!p || !state.writable) return;
  lsSet('draft', JSON.stringify({ id: p.id, base: baseRevision, at: new Date().toISOString(), project: p } satisfies Draft));
}
function readDraft(): Draft | null {
  try {
    const d = JSON.parse(lsGet('draft') || 'null');
    return d && typeof d.id === 'string' && d.project ? d : null;
  } catch {
    return null;
  }
}

/** 保存の記録（診断用・直近10件）。「その他」画面に表示する */
export function saveLog(): { at: string; kind: string; msg: string }[] {
  try {
    return JSON.parse(lsGet('saveLog') || '[]');
  } catch {
    return [];
  }
}
function logSave(kind: string, msg: string) {
  const log = [{ at: new Date().toISOString(), kind, msg }, ...saveLog()].slice(0, 10);
  lsSet('saveLog', JSON.stringify(log));
}

function persist(): Promise<void> {
  timer = undefined;
  firstPendingAt = 0;
  chain = chain.then(doPersist, doPersist);
  return chain;
}

async function doPersist() {
  const p = state.project;
  if (!p || state.save === 'conflict' || !state.writable) return;
  setState({ save: 'saving' });
  try {
    const rev = await putProject(p, baseRevision);
    baseRevision = rev;
    const same = state.project === p;
    if (state.project && state.project.id === p.id) state = { ...state, project: { ...state.project, revision: rev } };
    // 保存した内容が最新なら控えは不要。保存中に変更があれば、その控えを残す
    if (same && !timer) lsDel('draft');
    else writeDraft();
    setState({ save: timer ? 'pending' : 'saved', saveError: undefined, lastSavedAt: new Date().toISOString() });
    refreshList();
  } catch (e: any) {
    logSave(e?.name ?? 'Error', e?.message ?? String(e));
    if (e instanceof RevisionConflict) setState({ save: 'conflict', saveError: '別のタブでこのプロジェクトが更新されました。このタブでは保存を止めています。再読み込みすると最新の内容を開けます。' });
    else setState({ save: 'error', saveError: `保存できませんでした（${e?.name ?? 'Error'}：${e?.message ?? String(e)}）。変更はこの端末に控えてあり、次に開いたときに復元を試みます。` });
  }
}

function scheduleSave() {
  if (!state.writable) {
    setState({ save: 'memory' });
    return;
  }
  writeDraft();
  const now = Date.now();
  if (!firstPendingAt) firstPendingAt = now;
  if (timer) clearTimeout(timer);
  const wait = Math.max(0, Math.min(600, firstPendingAt + 2000 - now));
  timer = setTimeout(persist, wait);
  if (state.save !== 'conflict') setState({ save: 'pending' });
}

export async function flushSave() {
  if (timer) {
    clearTimeout(timer);
    await persist();
  } else await chain;
}

export function retrySave() {
  setState({ save: 'pending' });
  persist();
}

// ---- 編集 ----
let lastCoalesce: { key: string; at: number } | null = null;

/** プロジェクトを変更する。coalesce を付けると、連続した入力を1つのUndoにまとめる */
export function update(fn: (draft: Project) => void, opts: { coalesce?: string } = {}) {
  const p = state.project;
  if (!p) return;
  const draft = structuredClone(p);
  fn(draft);
  const now = Date.now();
  const merge = opts.coalesce && lastCoalesce && lastCoalesce.key === opts.coalesce && now - lastCoalesce.at < 1500;
  lastCoalesce = opts.coalesce ? { key: opts.coalesce, at: now } : null;
  const past = merge ? state.past : [...state.past, p].slice(-50);
  setState({ project: draft, past, future: [] });
  scheduleSave();
}

export function undo() {
  const prev = state.past.at(-1);
  if (!prev || !state.project) return;
  setState({ project: { ...prev, revision: state.project.revision }, past: state.past.slice(0, -1), future: [state.project, ...state.future] });
  lastCoalesce = null;
  scheduleSave();
}
export function redo() {
  const next = state.future[0];
  if (!next || !state.project) return;
  setState({ project: { ...next, revision: state.project.revision }, past: [...state.past, state.project], future: state.future.slice(1) });
  lastCoalesce = null;
  scheduleSave();
}

// ---- 画面・設定 ----
export function setScreen(screen: Screen) {
  setState({ screen });
  window.scrollTo?.(0, 0);
}
/** カット編集を開く */
export function openCut(index: number) {
  const n = state.project?.cuts.length ?? 1;
  setState({ cutIndex: Math.max(0, Math.min(n - 1, index)), screen: 'cut' });
  window.scrollTo?.(0, 0);
}
export function saveSettings(patch: Partial<Settings>) {
  const s = { ...state.settings, ...patch };
  lsSet('settings', JSON.stringify(s));
  setState({ settings: s });
}
let toastId = 0;
export function toast(msg: string) {
  const id = ++toastId;
  setState({ toast: { msg, id } });
  setTimeout(() => {
    if (state.toast?.id === id) setState({ toast: undefined });
  }, 2600);
}

// ---- プロジェクト ----
export async function refreshList() {
  try {
    setState({ list: await listProjects() });
  } catch {
    /* 一覧は表示できなくても編集は続けられる */
  }
}

export async function init(kb: KB) {
  const writable = await probeWritable();
  setState({ kb, writable, save: writable ? 'saved' : 'memory' });
  await refreshList();
  // 一度も保存できないまま閉じたプロジェクトの控えがあれば、保存し直して一覧に出す
  const d = readDraft();
  if (writable && d && !state.list.some((x) => x.id === d.id) && d.base === -1) {
    try {
      await putProject({ ...d.project, revision: 0 }, -1);
      logSave('restore', `保存しきれていなかった「${d.project.name}」を控えから復元しました`);
      lsDel('draft');
      await refreshList();
    } catch (e: any) {
      logSave(e?.name ?? 'Error', `控えからの復元に失敗：${e?.message ?? e}`);
    }
  }
  // 起動時は続きから開かず、スタート画面で選ばせる（誤操作で上書きしないため）
}

export async function openNew(mode: Mode) {
  await flushSave();
  const p = createProject(mode, mode === 'image' ? '画像から動画' : mode === 'pv' ? 'PV・MV' : '楽曲から映像');
  baseRevision = -1;
  lastCoalesce = null;
  setState({ project: p, past: [], future: [], save: 'pending', cutIndex: 0, screen: mode === 'image' ? 'assets' : mode === 'music' ? 'assets' : 'plan' });
  lsSet('lastProject', p.id);
  scheduleSave();
}

export async function openProject(id: string) {
  await flushSave();
  let p = await getProject(id).catch(() => undefined);
  const d = readDraft();
  let restored = false;
  if (d && d.id === id) {
    // 控えが保存済みの版を元にしていて、保存済みの版より後に作られていれば、控えのほうが新しい
    if (p && d.base >= p.revision && d.at > p.updatedAt) {
      p = { ...d.project, revision: p.revision };
      restored = true;
    } else if (!p) {
      p = { ...d.project, revision: -1 };
      restored = true;
    } else lsDel('draft');
  }
  if (!p) {
    toast('プロジェクトが見つかりません');
    return;
  }
  if (p.version !== PROJECT_VERSION) {
    // 古い形式で保存されたプロジェクトは、開くときに移行する（保存は次に編集したとき）
    const r = migrateProject(p);
    if (!r.ok || !r.project) {
      toast(r.error ?? 'このプロジェクトを開けません');
      return;
    }
    p = { ...r.project, revision: p.revision };
  }
  baseRevision = p.revision;
  lastCoalesce = null;
  setState({ project: p, past: [], future: [], save: 'saved', saveError: undefined, cutIndex: 0, screen: p.mode === 'image' ? 'cut' : 'compose' });
  lsSet('lastProject', p.id);
  if (restored) {
    logSave('restore', `「${p.name}」の保存しきれていなかった変更を控えから復元しました`);
    toast('前回保存しきれていなかった変更を復元しました');
    scheduleSave();
  }
}

export async function closeProject() {
  await flushSave();
  setState({ project: null, past: [], future: [], screen: 'start' });
  refreshList();
}

export async function removeProject(id: string) {
  await deleteProject(id);
  if (readDraft()?.id === id) lsDel('draft');
  if (state.project?.id === id) setState({ project: null, screen: 'start' });
  refreshList();
}

/** 読み込み・複製で保存済みのプロジェクトを開く */
export function adoptSavedProject(p: Project) {
  baseRevision = p.revision;
  setState({ project: p, past: [], future: [], save: 'saved', cutIndex: 0, screen: p.mode === 'image' ? 'cut' : 'compose' });
  refreshList();
}

// ページを離れる前に保存を試みる。控えは変更のたびに同期で書いてあるので、ここで終わらなくても次回に復元できる
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    if (timer || state.save !== 'saved') writeDraft();
    if (timer) persist();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (timer || state.save !== 'saved') writeDraft();
      if (timer) persist();
    }
  });
}

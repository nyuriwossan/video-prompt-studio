// 状態管理。音楽プロンプト工房 src/store/store.ts（useSyncExternalStore＋スナップショット式Undo）を移植し、
// 保存先を IndexedDB に替えた（docs/REUSE.md）。自動保存は変更後600ms、連続操作中も最大2秒。
import { useSyncExternalStore } from 'react';
import type { KB } from './data/kb';
import type { Mode, Project } from './model/types';
import { createProject } from './model/defaults';
import { putProject, getProject, listProjects, deleteProject, lsGet, lsSet, RevisionConflict, probeWritable, type ProjectMeta } from './storage/db';

export type Screen = 'start' | 'plan' | 'assets' | 'cut' | 'output' | 'more';
export type SaveState = 'saved' | 'pending' | 'saving' | 'error' | 'conflict' | 'memory';
export interface Settings {
  hand: 'right' | 'left';
  uiMode: 'beginner' | 'expert';
}

interface State {
  kb: KB | null;
  project: Project | null;
  screen: Screen;
  settings: Settings;
  save: SaveState;
  saveError?: string;
  list: ProjectMeta[];
  toast?: { msg: string; id: number };
  past: Project[];
  future: Project[];
  writable: boolean;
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

async function persist() {
  timer = undefined;
  firstPendingAt = 0;
  const p = state.project;
  if (!p || state.save === 'conflict' || !state.writable) return;
  setState({ save: 'saving' });
  try {
    const rev = await putProject(p, baseRevision);
    baseRevision = rev;
    if (state.project && state.project.id === p.id) state = { ...state, project: { ...state.project, revision: rev } };
    setState({ save: timer ? 'pending' : 'saved', saveError: undefined });
    refreshList();
  } catch (e: any) {
    if (e instanceof RevisionConflict) setState({ save: 'conflict', saveError: '別のタブでこのプロジェクトが更新されました。このタブでは保存を止めています。再読み込みすると最新の内容を開けます。' });
    else setState({ save: 'error', saveError: e?.message ?? String(e) });
  }
}

function scheduleSave() {
  if (!state.writable) {
    setState({ save: 'memory' });
    return;
  }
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
  }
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
  const last = lsGet('lastProject');
  if (last && state.list.some((x) => x.id === last)) {
    // 起動時は続きから開かず、スタート画面で選ばせる（誤操作で上書きしないため）
  }
}

export async function openNew(mode: Mode) {
  await flushSave();
  const p = createProject(mode, mode === 'image' ? '画像から動画' : mode === 'pv' ? 'PV・MV' : '楽曲から映像');
  baseRevision = -1;
  lastCoalesce = null;
  setState({ project: p, past: [], future: [], save: 'pending', screen: mode === 'image' ? 'assets' : 'plan' });
  lsSet('lastProject', p.id);
  scheduleSave();
}

export async function openProject(id: string) {
  await flushSave();
  const p = await getProject(id);
  if (!p) {
    toast('プロジェクトが見つかりません');
    return;
  }
  baseRevision = p.revision;
  lastCoalesce = null;
  setState({ project: p, past: [], future: [], save: 'saved', saveError: undefined, screen: p.mode === 'image' ? 'cut' : 'plan' });
  lsSet('lastProject', p.id);
}

export async function closeProject() {
  await flushSave();
  setState({ project: null, past: [], future: [], screen: 'start' });
  refreshList();
}

export async function removeProject(id: string) {
  await deleteProject(id);
  if (state.project?.id === id) setState({ project: null, screen: 'start' });
  refreshList();
}

/** 読み込み・複製で保存済みのプロジェクトを開く */
export function adoptSavedProject(p: Project) {
  baseRevision = p.revision;
  setState({ project: p, past: [], future: [], save: 'saved', screen: p.mode === 'image' ? 'cut' : 'plan' });
  refreshList();
}

// ページを離れる前に保存を試みる
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    if (timer) persist();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && timer) persist();
  });
}

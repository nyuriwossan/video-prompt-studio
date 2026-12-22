// 保存データの移行と検査。新しい版のファイルは拒否し、古い版は MIGRATIONS で順に上げる。
import type { Project } from './types';
import { PROJECT_VERSION } from './defaults';
import { projectSchema, describeZodError } from './schema';

export interface ImportResult {
  ok: boolean;
  project?: Project;
  warnings: string[];
  error?: string;
}

/** 版ごとの移行関数（例: 1: (p) => { …; p.version = 2; return p; }） */
const MIGRATIONS: Record<number, (p: any) => any> = {
  // 1→2：追加項目はすべて省略できるので、内容は変えずに版だけ上げる
  1: (p) => ({ ...p, version: 2 }),
  // 2→3：セリフは「なし」のまま。テロップに種類を付ける（スタイルが「タイトル」ならタイトル、ほかは演出テロップ）
  // 3→4：声の項目は「登録なし・引き継ぐ」のまま。自由入力は、v0.4.0 が出していた範囲にだけ出す印を付けて、出力を保つ
  3: (p) => ({
    ...p,
    version: 4,
    cuts: Array.isArray(p.cuts) ? p.cuts.map((c: any) => (c?.speech && (c.speech.voiceEn || c.speech.deliveryEn) ? { ...c, speech: { ...c.speech, legacyNotes: true } } : c)) : p.cuts,
  }),
  2: (p) => ({
    ...p,
    version: 3,
    telops: Array.isArray(p.telops) ? p.telops.map((t: any) => ({ ...t, kind: t?.styleId?.m === 'set' && t.styleId.v === 'title' ? 'title' : 'effect' })) : p.telops,
  }),
};

export function migrateProject(raw: unknown): ImportResult {
  const warnings: string[] = [];
  if (!raw || typeof raw !== 'object') return { ok: false, warnings, error: 'JSONの形式が正しくありません' };
  let p: any = structuredClone(raw);
  if (p.format !== 'video-prompt-studio/project') {
    return { ok: false, warnings, error: '動画プロンプト工房のプロジェクトではありません（format が一致しません）' };
  }
  if (typeof p.version !== 'number') return { ok: false, warnings, error: '版の情報がありません' };
  if (p.version > PROJECT_VERSION) return { ok: false, warnings, error: `新しい形式（v${p.version}）のファイルです。アプリを更新してから読み込んでください` };
  while (p.version < PROJECT_VERSION) {
    const m = MIGRATIONS[p.version];
    if (!m) return { ok: false, warnings, error: `v${p.version} からの移行手順がありません` };
    p = m(p);
    warnings.push(`データ形式を v${p.version} に移行しました`);
  }
  const r = projectSchema.safeParse(p);
  if (!r.success) return { ok: false, warnings, error: '内容が正しくありません。\n' + describeZodError(r.error) };
  const proj = r.data as Project;
  // 参照整合性：存在しない素材・キャラへの参照は外して知らせる
  const assetIds = new Set(proj.assetRefs.map((a) => a.id));
  const charaIds = new Set(proj.characters.map((c) => c.id));
  for (const c of proj.cuts) {
    for (const k of ['startFrame', 'endFrame'] as const) {
      const f = c[k];
      if (f?.assetId && !assetIds.has(f.assetId)) {
        warnings.push(`カットの${k === 'startFrame' ? '開始' : '終了'}フレームの素材が見つからないため外しました`);
        delete f.assetId;
      }
    }
    const before = c.refs.length;
    c.refs = c.refs.filter((r) => assetIds.has(r.assetId));
    if (c.refs.length < before) warnings.push('見つからない参照画像を外しました');
    c.subjects = c.subjects.filter((s) => charaIds.has(s));
    if (c.speech?.speakerId && !charaIds.has(c.speech.speakerId)) {
      delete c.speech.speakerId;
      warnings.push('見つからない話者を外しました');
    }
  }
  // 連動先のセリフがない字幕は、今の文面と時間のまま普通の字幕として残す
  for (const t of proj.telops)
    if (t.speechOf && !proj.cuts.some((c) => c.id === t.speechOf && c.speech)) {
      delete t.speechOf;
      delete t.manual;
    }
  return { ok: true, project: proj, warnings };
}

export function exportProjectJSON(p: Project): string {
  return JSON.stringify({ ...p, exportedAt: new Date().toISOString() }, null, 2);
}

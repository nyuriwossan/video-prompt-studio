// 制作結果JSONの読み込み（設計書10章）。
// 形式と版を検査し、不正なら何も変えない。projectId が違う場合と、revision が現在より古い場合は警告して確認を取る。
// 存在しない cutId の行は取り込まず一覧で示す。同じ cutId・attempt の重複は上書きせずに知らせる。
// 結果は記録するだけで、辞書の検証状態は自動では変えない。
import { z } from 'zod';
import type { Project, ResultLog } from '../model/types';

const measured = z.object({ width: z.number().int().positive().optional(), height: z.number().int().positive().optional(), fps: z.number().positive().max(240).optional() }).partial();
const entry = z.object({
  cutId: z.string().min(1).max(80),
  attempt: z.number().int().min(1).max(1000),
  method: z.enum(['video', 'still', 'title']).optional(),
  model: z.string().max(200).optional(),
  outcome: z.enum(['adopted', 'rejected', 'retry', 'replaced']),
  reason: z.string().max(2000).optional(),
  issues: z.array(z.string().max(500)).max(100).optional(),
  fileName: z.string().max(300).optional(),
  note: z.string().max(5000).optional(),
  generated: measured.optional(),
  delivered: measured.extend({ upscaled: z.boolean().optional(), upscaleMethod: z.string().max(200).optional() }).optional(),
});
const resultLog = z.object({
  format: z.literal('video-prompt-studio/result-log'),
  version: z.literal(1),
  projectId: z.string().max(80),
  revision: z.number().int().min(0).optional(),
  service: z.string().max(60).optional(),
  reportedAt: z.string().max(60).optional(),
  entries: z.array(entry).min(1).max(1000),
});

export interface ResultImportPlan {
  ok: boolean;
  error?: string;
  /** 確認が必要な警告（プロジェクト違い・古い版） */
  confirm: string[];
  /** 取り込めない行・重複などの知らせ */
  notes: string[];
  add: { cutId: string; log: ResultLog }[];
}

/** ゼロ値（0）は「未記録」として扱い、取り込まない */
function cleanMeasured<T extends { width?: number; height?: number; fps?: number }>(m?: T): T | undefined {
  if (!m) return undefined;
  const out: any = { ...m };
  for (const k of ['width', 'height', 'fps']) if (!out[k]) delete out[k];
  return Object.keys(out).length ? out : undefined;
}

export function planResultImport(p: Project, text: string): ResultImportPlan {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'JSONとして読めませんでした', confirm: [], notes: [], add: [] };
  }
  // 「0」を未記録として送ってくることがあるので、検査の前に取り除く
  if (raw && typeof raw === 'object' && Array.isArray((raw as any).entries))
    for (const e of (raw as any).entries) {
      if (e?.generated) e.generated = cleanMeasured(e.generated);
      if (e?.delivered) e.delivered = cleanMeasured(e.delivered);
    }
  const r = resultLog.safeParse(raw);
  if (!r.success) return { ok: false, error: '制作結果の形式（video-prompt-studio/result-log 版1）ではありません：' + r.error.issues.slice(0, 3).map((i) => `${i.path.join('.')} ${i.message}`).join('／'), confirm: [], notes: [], add: [] };
  const d = r.data;
  const confirm: string[] = [];
  const notes: string[] = [];
  if (d.projectId !== p.id) confirm.push(`この結果は別のプロジェクト（${d.projectId}）のものです。開いているプロジェクト（${p.id}）に取り込みますか？`);
  if (d.revision !== undefined && d.revision < p.revision) confirm.push(`この結果は古い版（版${d.revision}）の指示書に対するものです（現在は版${p.revision}）。取り込みますか？`);
  const add: { cutId: string; log: ResultLog }[] = [];
  for (const e of d.entries) {
    const cut = p.cuts.find((c) => c.id === e.cutId);
    if (!cut) {
      notes.push(`カットID ${e.cutId} は見つからないため取り込みませんでした（${e.outcome}・${e.attempt}回目）`);
      continue;
    }
    if (cut.results.some((x) => x.attempt === e.attempt) || add.some((x) => x.cutId === e.cutId && x.log.attempt === e.attempt)) {
      notes.push(`カット${p.cuts.indexOf(cut) + 1}の${e.attempt}回目はすでに記録があるため、上書きしませんでした`);
      continue;
    }
    add.push({
      cutId: e.cutId,
      log: {
        at: d.reportedAt && !Number.isNaN(Date.parse(d.reportedAt)) ? d.reportedAt : new Date().toISOString(),
        serviceId: d.service ?? 'unknown',
        model: e.model,
        method: e.method ?? 'video',
        attempt: e.attempt,
        outcome: e.outcome,
        reason: e.reason,
        issues: e.issues ?? [],
        fileName: e.fileName,
        note: e.note,
        source: 'import',
        generated: cleanMeasured(e.generated),
        delivered: e.delivered ? { ...cleanMeasured(e.delivered), upscaled: e.delivered.upscaled, upscaleMethod: e.delivered.upscaleMethod || undefined } : undefined,
      },
    });
  }
  return { ok: true, confirm, notes, add };
}

/** 計画どおりに追記する（store.update の中で呼ぶ） */
export function applyResultImport(p: Project, plan: ResultImportPlan): number {
  let n = 0;
  for (const a of plan.add) {
    const c = p.cuts.find((x) => x.id === a.cutId);
    if (!c) continue;
    c.results.push(a.log);
    n++;
  }
  return n;
}

// 制作一式ZIP（設計書10章）：指示書・生成プロンプト・画像プロンプト・編集指示書（MD・CSV）・素材・project.json・manifest.json。
// 素材のファイル名には添付順の通し番号を付ける（指示書の @Image 表と照らし合わせやすくするため）。
import { strToU8 } from 'fflate';
import { pack, sha256, type Files } from './bundle';
import { getAsset } from './db';
import { assetRoles, buildManifest, type ManifestAsset } from './archive';
import type { Project } from '../model/types';
import type { KB } from '../data/kb';
import { productionDocs, productionNames, allUnitPrompts, studioPlan } from '../engine/production';
import { outputCut } from '../engine/output';
import { computeTimeline } from '../model/timeline';

export interface ProductionOptions {
  includeAudio: boolean;
  onlyUsed: boolean;
}

/** カットで使っている素材（開始・終了・中間フレーム、参照、キャラの外見の参照資料、BGM） */
export function usedAssetIds(p: Project): Set<string> {
  const s = new Set<string>();
  for (const c of p.cuts) {
    if (c.startFrame?.assetId) s.add(c.startFrame.assetId);
    if (c.endFrame?.assetId) s.add(c.endFrame.assetId);
    for (const r of c.refs) s.add(r.assetId);
    for (const b of c.beats ?? []) if (b.assetId) s.add(b.assetId);
  }
  for (const ch of p.characters) if (p.cuts.some((c) => c.subjects.includes(ch.id))) for (const id of ch.refAssetIds ?? []) s.add(id);
  if (p.audio) s.add(p.audio.assetId);
  return s;
}

/** 作る前の容量の見積もり（内訳つき） */
export function estimateProduction(p: Project, opt: ProductionOptions): { total: number; images: number; audio: number; docs: number; files: number } {
  const used = usedAssetIds(p);
  let images = 0;
  let audio = 0;
  let files = 0;
  for (const a of p.assetRefs) {
    if (opt.onlyUsed && !used.has(a.id)) continue;
    if (a.kind === 'audio') {
      if (!opt.includeAudio) continue;
      audio += a.bytes;
    } else images += a.bytes;
    files++;
  }
  const docs = 120_000 + p.cuts.length * 6_000;
  return { total: images + audio + docs, images, audio, docs, files };
}

function readme(p: Project, kb: KB, opt: ProductionOptions): string {
  const tl = computeTimeline(p, kb);
  return [
    `# 制作一式：${p.name}`,
    '',
    `完成尺 ${tl.total}秒・カット ${tl.cuts.length}・出力先 ${kb.serviceById.get(p.output.target)?.nameJa ?? p.output.target}`,
    '',
    '| ファイル | 中身 |',
    '|---|---|',
    '| instruction.md | 制作指示書（第1部：担当者への指示、第2部：生成プロンプト） |',
    `| prompts/video_${p.output.target.replace(/[^a-z0-9_]/g, '_')}.md | 生成単位ごとの生成プロンプトと添付順 |`,
    '| prompts/video_pixai.md | 代替用：PIXAI 向けのカット別プロンプト |',
    ...(p.output.target === 'pixai_studio' ? ['| prompts/studio_plan.md | PIXAI Studio のショット表とシーケンス配置案（PCでの作業前提） |'] : []),
    '| prompts/images.md | 作る素材の画像生成プロンプト |',
    '| edit/edit_plan.md | 編集指示書（数値） |',
    '| edit/cuts.csv・telops.csv・sync.csv | 編集用の表（Excel・Numbers で開けます） |',
    `| materials/ | 素材。先頭の番号は最初に使う順${opt.onlyUsed ? '（カットで使う素材だけ）' : ''}${opt.includeAudio ? '' : '。楽曲は含めていません'} |`,
    '| project.json・manifest.json | 工房で読み込み直すためのデータと、素材と役割の対応表 |',
    '',
    '生成AIの結果は保証できません。承認ゲートで止めて、確認しながら進めてください。',
  ].join('\n');
}

export async function exportProductionZip(p: Project, kb: KB, opt: ProductionOptions): Promise<{ blob: Blob; missing: string[]; bytes: number }> {
  const files: Files = {};
  const docs = productionDocs(p, kb);
  const names = productionNames(p, kb);
  const sid = p.output.target.replace(/[^a-z0-9_]/g, '_');
  files['README.md'] = strToU8(readme(p, kb, opt));
  files['instruction.md'] = strToU8(docs.instruction);
  files[`prompts/video_${sid}.md`] = strToU8(docs.videoPrompts);
  // 代替用の PIXAI 向けプロンプト（カット別）
  if (sid !== 'pixai') {
    const alt = { ...p, output: { ...p.output, target: 'pixai' } };
    const tl = computeTimeline(alt, kb);
    const lines = ['# 代替用：PIXAI 向けのカット別プロンプト', '', 'Museで動画生成ができない場合に使います。', ''];
    tl.cuts.forEach((c, i) => {
      if (c.method !== 'video') return;
      const o = outputCut(alt, kb, i);
      lines.push(`## カット${i + 1}`, '', ...o.sections.filter((s) => s.copy).flatMap((s) => [`### ${s.label}`, '', s.text, '']));
    });
    files['prompts/video_pixai.md'] = strToU8(lines.join('\n'));
  }
  void allUnitPrompts;
  if (sid === 'pixai_studio') files['prompts/studio_plan.md'] = strToU8(studioPlanWithPrompts(p, kb));
  files['prompts/images.md'] = strToU8(docs.imagePromptsMd);
  files['edit/edit_plan.md'] = strToU8(docs.editPlan);
  files['edit/cuts.csv'] = strToU8(docs.cutsCsv);
  files['edit/telops.csv'] = strToU8(docs.telopsCsv);
  files['edit/sync.csv'] = strToU8(docs.syncCsv);
  files['project.json'] = strToU8(JSON.stringify(p, null, 2));
  const used = usedAssetIds(p);
  const roles = assetRoles(p);
  const assets: ManifestAsset[] = [];
  const missing: string[] = [];
  for (const a of p.assetRefs) {
    if (opt.onlyUsed && !used.has(a.id)) continue;
    if (a.kind === 'audio' && !opt.includeAudio) continue;
    const st = await getAsset(a.id);
    if (!st) {
      missing.push(a.id);
      continue;
    }
    const bytes = new Uint8Array(await st.blob.arrayBuffer());
    const path = 'materials/' + (names.get(a.id) ?? `${a.id}.${a.ext}`);
    files[path] = bytes;
    assets.push({ path, assetId: a.id, sha256: await sha256(bytes), bytes: bytes.length, width: a.width, height: a.height, durationSec: a.durationSec, characterId: a.characterId, roles: roles.get(a.id) ?? [], rights: a.rights });
  }
  files['manifest.json'] = strToU8(JSON.stringify(await buildManifest(files, 'production', assets, missing, p), null, 2));
  const blob = pack(files);
  return { blob, missing, bytes: blob.size };
}

/** PIXAI Studio のショット表＋配置案（プロンプトはカット別の出力をそのまま使う） */
export function studioPlanWithPrompts(p: Project, kb: KB): string {
  const tl = computeTimeline(p, kb);
  const prompts = new Map<number, string>();
  tl.cuts.forEach((c, i) => {
    if (c.method !== 'video') return;
    const t = outputCut(p, kb, i).sections.find((s) => s.id === 'prompt')?.text;
    if (t) prompts.set(i, t);
  });
  return studioPlan(p, kb, tl, undefined, prompts);
}

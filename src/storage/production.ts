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
    ...(tl.speeches.length ? ['| edit/speech.csv | セリフ・ナレーションの原文、話者、時刻、声の用意のしかた |'] : []),
    `| materials/ | 素材。先頭の番号は最初に使う順${opt.onlyUsed ? '（カットで使う素材だけ）' : ''}${opt.includeAudio ? '' : '。楽曲は含めていません'} |`,
    '| project.json・manifest.json | 工房で読み込み直すためのデータと、素材と役割の対応表 |',
    '',
    '生成AIの結果は保証できません。承認ゲートで止めて、確認しながら進めてください。',
  ].join('\n');
}

interface Built {
  docs: Files;
  assets: { meta: ManifestAsset; bytes: Uint8Array }[];
  missing: string[];
}

/** 制作一式の中身（文書と素材）を組み立てる。一括ZIPと分割ZIPで同じものを使う */
async function buildProduction(p: Project, kb: KB, opt: ProductionOptions, split?: { count: number }): Promise<Built> {
  const files: Files = {};
  const docs = productionDocs(p, kb);
  const names = productionNames(p, kb);
  const sid = p.output.target.replace(/[^a-z0-9_]/g, '_');
  files['README.md'] = strToU8(readme(p, kb, opt) + (split ? '\n\n' + splitGuide(p, split.count) : ''));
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
  if (docs.speechCsv) files['edit/speech.csv'] = strToU8(docs.speechCsv);
  files['project.json'] = strToU8(JSON.stringify(p, null, 2));
  const used = usedAssetIds(p);
  const roles = assetRoles(p);
  const assets: Built['assets'] = [];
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
    assets.push({ bytes, meta: { path, assetId: a.id, sha256: await sha256(bytes), bytes: bytes.length, width: a.width, height: a.height, durationSec: a.durationSec, characterId: a.characterId, roles: roles.get(a.id) ?? [], rights: a.rights } });
  }
  return { docs: files, assets, missing };
}

export async function exportProductionZip(p: Project, kb: KB, opt: ProductionOptions): Promise<{ blob: Blob; missing: string[]; bytes: number }> {
  const b = await buildProduction(p, kb, opt);
  const files: Files = { ...b.docs };
  for (const a of b.assets) files[a.meta.path] = a.bytes;
  files['manifest.json'] = strToU8(JSON.stringify(await buildManifest(files, 'production', b.assets.map((a) => a.meta), b.missing, p), null, 2));
  const blob = pack(files);
  return { blob, missing: b.missing, bytes: blob.size };
}

// ---------------- 分割ZIP（Museへの受け渡し用） ----------------

/** 分割の目安：1ファイル24MB以下（Museで観察された25MBの制限に余裕を持たせた値。公式の上限ではない） */
export const SPLIT_MAX_BYTES = 24 * 1024 * 1024;
/** 分割ごとの管理用ファイル（manifest・案内）のための予備 */
const PART_RESERVE = 256 * 1024;

/** 無圧縮ZIPでの1項目の大きさ（ローカルヘッダー30＋中央ディレクトリ46＋名前2回＋中身） */
function entryBytes(path: string, size: number): number {
  return 76 + 2 * strToU8(path).length + size;
}

/** 単独で目安を超える素材（分割しても1つのZIPが目安を超える）。画質・音質は変えない */
export function oversizeAssets(p: Project, opt: ProductionOptions, maxBytes = SPLIT_MAX_BYTES) {
  const used = usedAssetIds(p);
  return p.assetRefs.filter((a) => (!opt.onlyUsed || used.has(a.id)) && (a.kind !== 'audio' || opt.includeAudio) && entryBytes(`materials/${a.id}.${a.ext}`, a.bytes) + 22 + PART_RESERVE > maxBytes);
}

export interface SplitPart {
  no: number;
  fileName: string;
  blob: Blob;
  bytes: number;
  /** 単独で目安を超える素材が入っていて、このZIPが目安を超える */
  overLimit: boolean;
}

function partLabel(no: number, count: number) {
  return `part_${String(no).padStart(2, '0')}_of_${String(count).padStart(2, '0')}`;
}

/** 分割ZIPのファイル名：共通のプロジェクトIDと分割番号を入れる（英数字のみ） */
export function splitFileName(p: Project, no: number, count: number): string {
  return `vps_production_${p.id.replace(/[^A-Za-z0-9_-]/g, '')}_r${p.revision}_${partLabel(no, count)}.zip`;
}

function splitGuide(p: Project, count: number): string {
  return [
    '## 分割ZIPについて',
    '',
    `この制作一式は ${count} 個のZIPに分けてあります（プロジェクトID ${p.id}・版 ${p.revision}）。ファイル名の末尾の part_NN_of_${String(count).padStart(2, '0')} が分割番号です。`,
    '',
    '1. すべてのZIPがそろっているか、ファイル名の分割番号で確かめる',
    '2. すべてのZIPを同じフォルダに展開する（同じ名前のフォルダは中身が合わさります。manifest.json はどのZIPにも同じものが入っています）',
    '3. 展開すると、instruction.md・prompts/・edit/・materials/ がそろった一つの制作一式に戻る',
    '4. manifest.json の split.parts に、どのファイルがどのZIPに入っているかがあります。assets の sha256 で中身を照合できます',
    '5. そろってから、instruction.md の指示に従って作業を始める',
    '',
    '分割は受け渡しの容量のためだけで、素材の画質・音質は変えていません。',
  ].join('\n');
}

function partNote(p: Project, no: number, count: number, files: string[], overLimit: boolean): string {
  return [
    `# 分割ZIP ${no} / ${count}`,
    '',
    `プロジェクト：${p.name}（ID ${p.id}・版 ${p.revision}）`,
    '',
    `この制作一式は ${count} 個のZIPに分けてあります。すべてを同じフォルダに展開すると、一つの制作一式に戻ります。作業の手順と全体の説明は、分割1の README.md と instruction.md にあります。`,
    '',
    ...(overLimit ? ['このZIPは、単独で分割の目安を超える素材を含むため、目安より大きくなっています。', ''] : []),
    '## このZIPに入っているファイル',
    '',
    ...files.map((f) => `- ${f}`),
  ].join('\n');
}

/**
 * 制作一式を、1ファイル maxBytes 以下を目安に分割する。
 * 分割1に文書一式と入るだけの素材、以降に残りの素材。素材は大きい順に詰める（ファイルは分けない・変換しない）。
 * 全分割に同じ manifest.json（全素材と分割先）を入れる。
 */
export async function exportProductionSplit(p: Project, kb: KB, opt: ProductionOptions, maxBytes = SPLIT_MAX_BYTES): Promise<{ parts: SplitPart[]; missing: string[]; oversize: string[] }> {
  // 分割数は詰めてみないと決まらないので、仮の数で文書を作ってから数え直す（README の大きさはほぼ変わらない）
  let count = 1;
  let b = await buildProduction(p, kb, opt, { count: 99 });
  const docBytes = Object.entries(b.docs).reduce((s, [k, v]) => s + entryBytes(k, v.length), 0);
  const cap = (first: boolean) => maxBytes - 22 - PART_RESERVE - (first ? docBytes : 0);
  const bins: { items: Built['assets']; used: number; over: boolean }[] = [{ items: [], used: 0, over: false }];
  const oversize: string[] = [];
  const sorted = [...b.assets].sort((x, y) => y.bytes.length - x.bytes.length);
  for (const a of sorted) {
    const sz = entryBytes(a.meta.path, a.bytes.length);
    if (sz > cap(false)) {
      // 単独で目安を超える：その素材だけのZIPにする（画質は変えない）
      oversize.push(a.meta.path);
      bins.push({ items: [a], used: sz, over: true });
      continue;
    }
    const bin = bins.find((x, i) => !x.over && x.used + sz <= cap(i === 0));
    if (bin) {
      bin.items.push(a);
      bin.used += sz;
    } else bins.push({ items: [a], used: sz, over: false });
  }
  count = bins.length;
  b = await buildProduction(p, kb, opt, { count });
  // 分割1以外も文書は持たない。素材を元の順（番号順）に並べ直す
  for (const bin of bins) bin.items.sort((x, y) => x.meta.path.localeCompare(y.meta.path));
  const byPath = new Map(b.assets.map((a) => [a.meta.path, a]));
  const parts = bins.map((bin, i) => {
    const no = i + 1;
    const files: string[] = [...(no === 1 ? Object.keys(b.docs) : []), `parts/${partLabel(no, count)}.md`, ...bin.items.map((x) => x.meta.path), 'manifest.json'];
    return { no, bin, files, fileName: splitFileName(p, no, count) };
  });
  const metas = parts.flatMap((pt) => pt.bin.items.map((x) => ({ ...byPath.get(x.meta.path)!.meta, part: pt.no })));
  // manifest の documents には、全分割の文書（分割ごとの案内を含む）を入れる
  const allDocs: Files = { ...b.docs };
  for (const pt of parts) allDocs[`parts/${partLabel(pt.no, count)}.md`] = strToU8(partNote(p, pt.no, count, pt.files, pt.bin.over));
  const manifest = await buildManifest(allDocs, 'production', metas, b.missing, p);
  manifest.split = {
    partCount: count,
    maxBytes,
    noteJa: '受け渡しの容量のための分割。目安はMuseで観察された25MBの制限に余裕を持たせた値で、公式の上限ではない。素材の画質・音質は変えていない。',
    parts: parts.map((pt) => ({ no: pt.no, fileName: pt.fileName, files: pt.files, overLimit: pt.bin.over })),
  };
  const manBytes = strToU8(JSON.stringify(manifest, null, 2));
  const out: SplitPart[] = parts.map((pt) => {
    const files: Files = {};
    if (pt.no === 1) Object.assign(files, b.docs);
    const note = `parts/${partLabel(pt.no, count)}.md`;
    files[note] = allDocs[note];
    for (const x of pt.bin.items) files[x.meta.path] = byPath.get(x.meta.path)!.bytes;
    files['manifest.json'] = manBytes;
    const blob = pack(files);
    return { no: pt.no, fileName: pt.fileName, blob, bytes: blob.size, overLimit: blob.size > maxBytes };
  });
  return { parts: out, missing: b.missing, oversize };
}

/** 分割ZIPを1つずつ添付するときの案内文（Museへのメッセージに貼る） */
export function splitHandoffText(p: Project, parts: { no: number; fileName: string }[]): string {
  const n = parts.length;
  return [
    `これから動画の制作一式を ${n} 個のZIPに分けて送ります（プロジェクトID ${p.id}・版 ${p.revision}）。`,
    '容量の制限のため、1回に1つずつ添付します。すべてそろうまで作業を始めないでください。',
    '',
    ...parts.map((x) => `- ${x.no}/${n}：${x.fileName}`),
    '',
    'すべて届いたら、同じフォルダに展開して一つの制作一式に戻してください。manifest.json の split.parts に、どのファイルがどのZIPに入っているかがあります。',
    'そろったら README.md と instruction.md を読み、指示に従ってください。',
  ].join('\n');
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

// 制作一式の文書（設計書v0.2 10章、v0.2.2 追補）。
// - 生成バッチ計画と承認ゲート
// - 生成プロンプト（映像と音だけ・肯定形・@Imageタグ付き）と、制作指示（担当者向け）の分離
// - Muse向け制作指示書（複数カット）、編集指示書（Markdown・CSV）、用途別のAI相談文
// 時刻はすべて computeTimeline() の結果を使う。
import type { KB, Service } from '../data/kb';
import type { MaterialItem, Project } from '../model/types';
import { computeTimeline, resolveAspect, fmtTime, ms, type Timeline, type TimelineCut, type Issue } from '../model/timeline';
import { isSet, valueOr } from '../model/defaults';
import { buildElements, afterChecks, cutContext, labelEn } from './elements';
import { attachmentsForUnit, unitsOf, ATTACH_ROLE_JA, type Attachment } from './refs';
import { suggestMaterials, toMake, imagePrompts, MATERIAL_JA, PRIORITY_JA } from './materials';
import { motionBudgetFor } from './checks';
import { styleEditNotes } from './style';
import { duckRanges, oneLine, quoteJa, speakerJa, speechChecks, speechEditLines, speechRows, speechSentence, speechTimeOf, SPEECH_CSV_HEAD, SPEECH_KIND_JA } from './speech';
import { materialPath } from '../storage/archive';
import { APP_VERSION } from '../env';

const METHOD_JA = { video: '動画生成', still: '静止画演出', title: 'タイトルカード' } as const;
const TRANS_JA = { cut: 'カット', dissolve: 'ディゾルブ', fade_black: '黒へフェード', fade_white: '白へフェード' } as const;
const GEN_AUDIO_JA = { remove: '除去する（無音）', use: 'そのまま使う', replace: '除去して別の音源に差し替える' } as const;
const STILL_JA = { none: '動かさない', zoom_in: 'ゆっくりズームイン', zoom_out: 'ゆっくりズームアウト', pan_left: '左へパン', pan_right: '右へパン' } as const;
const POS_JA = { top_safe: '上のセーフゾーン内', center: '中央', lower_safe: '下のセーフゾーン内' } as const;

// ---------------- 試作カットと生成バッチ ----------------

/** 試作カット（お任せ：役割が山場の最初の動画生成カット、なければ最も長い動画生成カット） */
export function trialCutIds(p: Project, kb: KB, tl = computeTimeline(p, kb)): string[] {
  if (isSet(p.production.trialCutIds)) return p.production.trialCutIds.v.filter((id) => tl.cuts.some((c) => c.id === id && c.method === 'video'));
  const video = tl.cuts.filter((c) => c.method === 'video');
  if (!video.length) return [];
  const climax = video.find((c) => p.cuts[c.index].role === 'climax');
  if (climax) return [climax.id];
  return [video.slice().sort((a, b) => b.D - a.D)[0].id];
}

export interface Batch {
  no: number;
  kind: 'image' | 'trial' | 'main' | 'edit';
  titleJa: string;
  /** 画像バッチ：作る素材。動画バッチ：生成単位（カットの並び） */
  materials?: MaterialItem[];
  units?: TimelineCut[][];
  gateAfter?: { no: number; titleJa: string; checksJa: string[] };
  noteJa?: string;
}

export interface BatchPlan {
  batches: Batch[];
  imageLimit: number | null;
  videoLimit: number | null;
  limitBasisJa: string;
  genUnits: number;
  imagesToMake: number;
  issues: Issue[];
}

function chunk<T>(arr: T[], n: number | null): T[][] {
  if (!n || n <= 0) return arr.length ? [arr] : [];
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

/**
 * 生成バッチ計画（設計書10章）。画像バッチ → ゲート1（絵コンテ）→ 試作バッチ → ゲート2（動きとカメラ）→ 本生成バッチ → 編集 → ゲート3（粗編集）。
 * 本数の上限はサービス情報から読み、未確認なら区切らずに「上限未確認」と書く。数えるのはカット数ではなく生成単位。
 */
export function batchPlan(p: Project, kb: KB): BatchPlan {
  const svc = kb.serviceById.get(p.output.target);
  const tl = computeTimeline(p, kb);
  const imageLimit = svc?.limits?.imagesPerRequest?.value ?? null;
  const videoLimit = svc?.limits?.videoClipsPerRequest?.value ?? null;
  const basis = [svc?.limits?.imagesPerRequest, svc?.limits?.videoClipsPerRequest].some((x) => x?.basis && x.basis !== 'unknown')
    ? `${svc?.nameJa}の本数上限（画像${imageLimit ?? '未確認'}枚・動画${videoLimit ?? '未確認'}本／1依頼）で区切る`
    : '本数の上限が未確認のため、区切らずに並べる';
  const mats = toMake(p.materialPlan.length ? p.materialPlan : suggestMaterials(p, kb));
  const units = unitsOf(p, kb);
  const trial = new Set(trialCutIds(p, kb, tl));
  const trialUnits = units.filter((u) => u.some((c) => trial.has(c.id)));
  const rest = units.filter((u) => !trialUnits.includes(u));
  const isReq = (u: TimelineCut[]) => u.some((c) => c.priority === 'required');
  const ordered = [...rest.filter(isReq), ...rest.filter((u) => !isReq(u))];
  const batches: Batch[] = [];
  let no = 1;
  const imgChunks = chunk(
    mats.slice().sort((a, b) => (a.priority === b.priority ? 0 : a.priority === 'required' ? -1 : 1)),
    imageLimit,
  );
  imgChunks.forEach((m, i) => batches.push({ no: no++, kind: 'image', titleJa: `画像バッチ${imgChunks.length > 1 ? ` ${i + 1}` : ''}（素材を作る）`, materials: m }));
  const gate1 = { no: 1, titleJa: 'ゲート1：絵コンテの承認', checksJa: ['作った素材と手持ちの素材で、全カットの開始フレーム（静止画）がそろっている', '簡易プレビューで、絵の並び・テロップ・尺に違和感がない', 'キャラクターの顔・髪型・衣装が素材どうしで一致している'] };
  if (batches.length) batches[batches.length - 1].gateAfter = gate1;
  else batches.push({ no: no++, kind: 'image', titleJa: '画像バッチ（作る素材なし）', materials: [], noteJa: '手持ちの素材で足りています', gateAfter: gate1 });
  if (trialUnits.length) {
    batches.push({
      no: no++,
      kind: 'trial',
      titleJa: '試作バッチ',
      units: trialUnits,
      noteJa: '1本だけ試して、動きとカメラが意図どおりかを確かめてから本生成に進む',
      gateAfter: { no: 2, titleJa: 'ゲート2：動きとカメラの確認', checksJa: ['動き・カメラ・尺が指示どおりか（フレーム抽出で確認）', '顔・衣装・画風が素材と一致しているか', '生成音声の扱い（除去・使用）が指示どおりか', '本生成に進む前に、指示の直しが必要か利用者が判断する'] },
    });
  }
  chunk(ordered, videoLimit).forEach((u, i, all) =>
    batches.push({ no: no++, kind: 'main', titleJa: `本生成バッチ${all.length > 1 ? ` ${i + 1}` : ''}`, units: u, noteJa: '必須のカットを先に生成する。再生成は次のバッチに回し、最大試行回数を超えたら差し替えの設定に従う' }),
  );
  batches.push({
    no: no++,
    kind: 'edit',
    titleJa: '編集（結合・BGM・テロップ・書き出し）',
    noteJa: '編集指示書の数値どおりに結合し、完成品の解像度・fpsに変換する',
    gateAfter: { no: 3, titleJa: 'ゲート3：粗編集の確認', checksJa: ['尺・カット点・同期点が編集指示書どおりか', 'テロップがセーフゾーン内にあり、読める大きさか', '音量とフェード、生成音声の除去が指示どおりか', ...(tl.speeches.length ? ['セリフ・ナレーション・字幕の文面と時刻が合い、声が聞き取れるか'] : []), '解像度・fps、アップスケールの有無が記録されているか'] },
  });
  const issues: Issue[] = [];
  if (videoLimit === null && units.length > 1) issues.push({ level: 'info', code: 'BATCH_LIMIT_UNKNOWN', msg: `${svc?.nameJa ?? '選んだサービス'}の1回の依頼で生成できる本数が未確認のため、バッチを区切っていません。` });
  return { batches, imageLimit, videoLimit, limitBasisJa: basis, genUnits: units.length, imagesToMake: mats.length, issues };
}

/** 生成戦略の注意（公式推奨・工房の目安）。checks に加えて表示する */
export function strategyIssues(p: Project, kb: KB): Issue[] {
  const out: Issue[] = [];
  const tl = computeTimeline(p, kb);
  const official = p.output.target === 'muse' || p.output.target === 'muse_video_2_api';
  for (const u of unitsOf(p, kb)) {
    const G = u[0].G ?? 0;
    const mains = u.flatMap((c) => cutContext(p, kb, c.index).motions.filter((m) => m.role === 'main'));
    if (official && G > 12 && (u.length > 2 || mains.length > motionBudgetFor(kb, 10).main))
      out.push({
        level: 'info',
        code: 'GEN_LONG_MANY_BEATS',
        cutId: u[0].id,
        msg: `カット${u[0].index + 1}からの生成（${G}秒）は、動きの節目が多い長めの1テイクです。公式ガイドは約10秒を品質と指示追従の最適点とし、節目が多い場面は約10秒単位に分けることを勧めています（公式推奨・効果は未検証）。`,
        options: ['まとめて生成するカットを分けて、約10秒以内の生成単位にする', 'このまま1テイクで生成し、結果を見て後半だけ作り直す'],
      });
    const shortShots = u.length;
    if (official && shortShots > 16)
      out.push({ level: 'warning', code: 'TOO_MANY_SHOTS', cutId: u[0].id, msg: `1回の生成に${shortShots}ショットを入れています。公式ガイドは、1ショット約1.5秒の構成なら1依頼16ショット以下を目安にしています（APIの上限ではありません）。` });
  }
  void tl;
  return out;
}

// ---------------- 生成プロンプト（映像と音だけ） ----------------

export interface UnitPrompt {
  unitNo: number;
  cuts: TimelineCut[];
  attachments: Attachment[];
  G: number;
  ja: string;
  en: string;
  checks: string[];
}

function nameJa(p: Project, id?: string) {
  return p.characters.find((x) => x.id === id)?.name?.trim() || 'キャラクター';
}
function nameEn(p: Project, id?: string) {
  const ch = p.characters.find((x) => x.id === id);
  return ch ? labelEn(p, ch) : 'the character';
}

/**
 * 1つの生成単位の生成プロンプト。映像に映るもの・聞こえるものだけを書き、制作メモ（採用区間・テロップ・試行回数など）は入れない。
 * 参照は「名前（@ImageN）」の形で初出に書き、以降は名前で呼ぶ（公式推奨）。
 */
export function unitPrompt(p: Project, kb: KB, unit: TimelineCut[], unitNo: number): UnitPrompt {
  const at = attachmentsForUnit(p, unit);
  const G = unit[0].G ?? unit.reduce((a, c) => a + c.D, 0);
  const ja: string[] = [];
  const en: string[] = [];
  const multi = unit.length > 1;
  const speeches = computeTimeline(p, kb).speeches;
  const spoken = (c: TimelineCut) => speeches.find((x) => x.cutId === c.id && x.source === 'generate');
  const anySpoken = unit.some(spoken);
  ja.push(multi ? `${G}秒の動画。${unit.length}つのショットを順に、カットでつなぐ。` : `${G}秒の連続した1ショット。`);
  en.push(multi ? `A ${G}-second video with ${unit.length} shots in order, joined by cuts.` : `A ${G}-second continuous shot.`);
  // 参照の一覧（タグと役割）
  const refLines = at.map((a) => {
    if (a.role === 'start_frame') return { ja: `${a.tag}は最初のショットの1コマ目`, en: `${a.tag} is the opening frame` };
    if (a.role === 'end_frame') return { ja: `${a.tag}は最後の状態`, en: `${a.tag} is the closing frame` };
    if (a.role === 'intermediate') return { ja: `${a.tag}は約${ms(a.atSec ?? 0)}秒の時点の状態`, en: `${a.tag} is the state around ${ms(a.atSec ?? 0)} seconds` };
    const who = a.characterId ? nameJa(p, a.characterId) : '';
    const whoEn = a.characterId ? nameEn(p, a.characterId) : '';
    if (a.role === 'identity') return { ja: `${who}の外見は${a.tag}（顔・髪型・衣装・画風）`, en: `${whoEn} looks like the character in ${a.tag} (face, hair, outfit and art style)` };
    return { ja: `${a.tag}は${ATTACH_ROLE_JA[a.role]}`, en: `${a.tag} is the ${a.role} reference` };
  });
  if (refLines.length) {
    ja.push('参照：' + refLines.map((r) => r.ja).join('。') + '。');
    en.push('References: ' + refLines.map((r) => r.en).join('. ') + '.');
  }
  unit.forEach((tc, k) => {
    const els = buildElements(p, kb, tc.index).filter((e) => !e.key.startsWith('free_') || !e.untranslated || true);
    const open = at.find((a) => a.cutId === p.cuts[tc.index].id && (a.role === 'start_frame' || (a.role === 'intermediate' && k > 0 && a.atSec === tc.useIn)));
    // セリフのある単位では、ショットの時刻も発話の時刻も、生成クリップの先頭からの秒でそろえる
    const t0 = ms((tc.useIn ?? 0) - (anySpoken ? 0 : unit[0].useIn ?? 0));
    const t1 = ms(t0 + tc.D);
    const headJa = multi ? `ショット${k + 1}（${t0}〜${t1}秒）${open ? `：${open.tag}から始める。` : '：'}` : open ? `${open.tag}から始める。` : '';
    const headEn = multi ? `Shot ${k + 1} (${t0}-${t1} s)${open ? ` opens on ${open.tag}.` : ':'}` : open ? `Open directly on ${open.tag}.` : '';
    ja.push(headJa + els.map((e) => e.ja).join(''));
    en.push([headEn, ...els.map((e) => e.en)].filter(Boolean).join(' '));
    for (const b of p.cuts[tc.index].beats ?? []) {
      const img = b.assetId ? at.find((a) => a.assetId === b.assetId) : undefined;
      const tt = ms(t0 + b.from);
      ja.push(`約${tt}秒：${b.textJa}${img ? `（${img.tag}の状態）` : ''}`);
      if (b.textEn || img) en.push(`Around ${tt} seconds: ${b.textEn ?? ''}${img ? ` reaching the state in ${img.tag}.` : ''}`.trim());
    }
    if (anySpoken) {
      const sp = spoken(tc);
      if (sp) {
        const says = speechSentence(p, p.cuts[tc.index], sp.auto ? null : sp.clipStart);
        ja.push(says.ja);
        en.push(says.en);
      } else {
        ja.push('このショットではだれも話さない。');
        en.push('No speech in this shot.');
      }
    }
  });
  const end = at.find((a) => a.role === 'end_frame');
  if (end) {
    ja.push(`最後は${end.tag}の状態で終える。`);
    en.push(`End on ${end.tag}.`);
  }
  if (!multi) {
    ja.push('カットは入れない。');
    en.push('One continuous shot, no cuts.');
  }
  const silent = unit.every((c) => c.genAudio !== 'use');
  if (anySpoken) {
    ja.push('音楽なし。');
    en.push('No music.');
  } else if (silent) {
    ja.push('台詞なし、音楽なし。');
    en.push('No speech, no music.');
  } else if (unit.some((c) => speeches.some((x) => x.cutId === c.id))) {
    // 声は後編集で重ねるので、生成クリップには話し声を入れない
    ja.push('台詞なし。');
    en.push('No speech.');
  }
  const checks = unit.flatMap((c) => [...afterChecks(p.cuts[c.index]), ...speechChecks(p, p.cuts[c.index], spoken(c))]);
  return { unitNo, cuts: unit, attachments: at, G, ja: ja.join('\n'), en: en.join('\n'), checks };
}

export function allUnitPrompts(p: Project, kb: KB): UnitPrompt[] {
  return unitsOf(p, kb).map((u, i) => unitPrompt(p, kb, u, i + 1));
}

// ---------------- ファイル名（添付順の番号付き） ----------------

/** 制作一式ZIPでの素材のファイル名。最初に使われる順の通し番号を付ける（添付順と照らし合わせやすくする） */
export function productionNames(p: Project, kb: KB): Map<string, string> {
  const order: string[] = [];
  const push = (id?: string) => id && !order.includes(id) && p.assetRefs.some((a) => a.id === id) && order.push(id);
  for (const u of allUnitPrompts(p, kb)) for (const a of u.attachments) push(a.assetId);
  for (const c of p.cuts) push(c.startFrame?.assetId);
  for (const a of p.assetRefs) push(a.id);
  const m = new Map<string, string>();
  order.forEach((id, i) => {
    const a = p.assetRefs.find((x) => x.id === id)!;
    m.set(id, materialPath(a, `${String(i + 1).padStart(2, '0')}_`).replace('materials/', ''));
  });
  return m;
}

// ---------------- 制作指示書（Muse向け・複数カット） ----------------

function header(p: Project): string {
  return `プロジェクト：${p.name}（ID ${p.id}／版 ${p.revision}）　生成日時：${new Date().toLocaleString('ja-JP')}　動画プロンプト工房 ${APP_VERSION}`;
}

export interface ProductionDocs {
  instruction: string;
  videoPrompts: string;
  imagePromptsMd: string;
  editPlan: string;
  cutsCsv: string;
  telopsCsv: string;
  /** セリフ・ナレーションの一覧（あるときだけ） */
  speechCsv?: string;
  syncCsv: string;
  checklist: string[];
  plan: BatchPlan;
}

/** SNS公開前の確認事項（出力画面と指示書の両方に載せる） */
export function publishChecklist(p: Project, kb: KB): string[] {
  const out = ['BGMと素材の出典・利用条件を確認した', '使った生成サービスの商用利用・公開の条件を確認した', 'テロップに使うフォントのライセンスを確認した'];
  const missing = p.assetRefs.filter((a) => !a.rights?.source && !a.rights?.license);
  if (missing.length) out.push(`出典・権利メモが未入力の素材：${missing.map((a) => a.name).join('、')}（制作と出力は続けられます）`);
  void kb;
  return out;
}

function csvEscape(v: unknown): string {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function csv(rows: unknown[][]): string {
  return '\uFEFF' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n') + '\r\n';
}

/** 編集指示書（数値仕様）と CSV 3種 */
export function editSpec(p: Project, kb: KB, tl: Timeline = computeTimeline(p, kb), names = productionNames(p, kb)) {
  const aspect = resolveAspect(p);
  const size = kb.defaults.export.size[aspect] ?? [1080, 1920];
  const fps = kb.defaults.export.fps;
  const file = (id?: string) => (id ? names.get(id) ?? '' : '');
  const lastResult = (i: number) => {
    const rs = p.cuts[i].results.filter((r) => r.outcome === 'adopted');
    return rs[rs.length - 1] ?? p.cuts[i].results[p.cuts[i].results.length - 1];
  };
  const cutsRows: unknown[][] = [
    ['project_id', 'revision', 'cut_no', 'cut_id', 'method', 'start_sec', 'end_sec', 'duration_sec', 'file', 'gen_sec', 'use_in_sec', 'use_out_sec', 'transition', 'transition_sec', 'gen_audio', 'still_motion', 'generated_w', 'generated_h', 'generated_fps', 'final_w', 'final_h', 'final_fps', 'scale_ratio', 'upscaled', 'upscale_method', 'fps_conversion', 'opening_fade', 'opening_fade_sec'],
  ];
  tl.cuts.forEach((c, i) => {
    const cut = p.cuts[i];
    const r = lastResult(i);
    const gw = r?.generated?.width;
    const gh = r?.generated?.height;
    const gf = r?.generated?.fps;
    const ratio = gw && gh ? ms(Math.max(size[0] / gw, size[1] / gh)) : '';
    cutsRows.push([
      p.id, p.revision, i + 1, c.id, c.method, c.start, c.end, c.D,
      c.method === 'video' ? r?.fileName ?? `（生成単位${c.unitId === c.id ? '' : '・まとめて生成'}のクリップ）` : file(cut.startFrame?.assetId),
      c.G ?? '', c.useIn ?? '', c.useOut ?? '', c.transition, c.transitionSec, c.method === 'video' ? c.genAudio : '',
      c.method === 'still' ? valueOr(cut.stillMotion, 'zoom_in') : '',
      gw ?? '未記録', gh ?? '未記録', gf ?? '未記録', size[0], size[1], fps, ratio,
      r?.delivered?.upscaled === undefined ? (ratio && Number(ratio) > 1 ? '要確認（拡大が必要）' : '') : r.delivered.upscaled ? 'yes' : 'no',
      r?.delivered?.upscaleMethod ?? '',
      gf && gf !== fps ? `${gf}fps → ${fps}fps` : gf ? 'なし' : '未記録',
      i === 0 && tl.opening ? tl.opening.kind : '', i === 0 && tl.opening ? tl.opening.sec : '',
    ]);
  });
  const styles = kb.telopStyles;
  const telRows: unknown[][] = [['project_id', 'revision', 'text', 'start_sec', 'end_sec', 'position', 'offset_pct', 'style', 'height_pct', 'color', 'stroke_color', 'stroke_px', 'band', 'font', 'kind', 'speech_cut_no']];
  p.telops.forEach((t, k) => {
    const st = styles.find((s) => s.id === valueOr(t.styleId, kb.defaults.telop?.style ?? 'standard')) ?? styles[0];
    const r = tl.telops[k];
    telRows.push([p.id, p.revision, r.text, r.start, r.end, t.position, t.offsetPct, st.id, st.heightPct, st.color, st.strokeColor ?? '', st.strokePx, st.band ? `${st.band.color}/${st.band.opacity}` : '', st.font, t.kind, t.speechOf ? tl.cuts.findIndex((c) => c.id === t.speechOf) + 1 : '']);
  });
  const syncRows: unknown[][] = [['project_id', 'revision', 'video_sec', 'marker', 'song_sec', 'cut_no']];
  if (p.audio)
    for (const sp of p.audio.syncPoints) {
      const m = p.audio.markers.find((x) => x.id === sp.markerId);
      const ci = tl.cuts.findIndex((c) => c.id === sp.cutId);
      if (!m || ci < 0) continue;
      syncRows.push([p.id, p.revision, ms(p.audio.bgmAt + (m.t - p.audio.useFrom)), m.label, m.t, ci + 1]);
    }
  const a = p.audio;
  const loud = valueOr(a?.loudness, kb.defaults.loudness);
  const fadeIn = valueOr(a?.fadeIn, kb.defaults.fade.in);
  const fadeOut = valueOr(a?.fadeOut, kb.defaults.fade.out);
  const audioAsset = a ? p.assetRefs.find((x) => x.id === a.assetId) : undefined;
  const md: string[] = [];
  md.push(`# 編集指示書`, '', header(p), '', `完成尺：${tl.total}秒（${fmtTime(tl.total)}）　比率：${aspect}　カット数：${tl.cuts.length}`, '');
  md.push('## 書き出し', `- 形式：${kb.defaults.export.format}`, `- 完成品：${size[0]}×${size[1]}、${fps}fps`, '- 生成クリップの解像度・fpsは cuts.csv に実測値を書く（未記録のカットは「未記録」。推測の値は入れない）', '- 完成品の解像度に合わせて拡大したクリップは「アップスケール」として記録し、ネイティブの高解像度生成と区別する（拡大率・方法を cuts.csv に書く）', '');
  md.push('## カット表', '', '| # | 方式 | 開始 | 終了 | 尺 | 素材・クリップ | 採用区間 | 次への転換 | 生成音声 |', '|---|---|---|---|---|---|---|---|---|');
  tl.cuts.forEach((c, i) => {
    const cut = p.cuts[i];
    md.push(`| ${i + 1} | ${METHOD_JA[c.method]}${c.method === 'still' ? `（${STILL_JA[valueOr(cut.stillMotion, 'zoom_in')]}）` : ''} | ${c.start} | ${c.end} | ${c.D} | ${c.method === 'video' ? `生成${c.unitHead ? '' : '（まとめて生成）'}` : file(cut.startFrame?.assetId) || '（未登録）'} | ${c.method === 'video' ? `${c.useIn}〜${c.useOut}秒` : '—'} | ${TRANS_JA[c.transition]}${c.transitionSec ? ` ${c.transitionSec}秒` : ''} | ${c.method === 'video' ? GEN_AUDIO_JA[c.genAudio] : '—'} |`);
  });
  if (tl.opening) md.push('', `冒頭：${tl.opening.sec}秒かけて${tl.opening.kind === 'fade_white' ? '白' : '黒'}からフェードインする`);
  if (tl.cuts.at(-1)?.transition.startsWith('fade')) md.push('', `終わり：最後の${tl.cuts.at(-1)!.transitionSec}秒で${tl.cuts.at(-1)!.transition === 'fade_white' ? '白' : '黒'}へフェードアウトする（カット表では、最後のカットの「次への転換」に書いている）`);
  const speechLines = speechEditLines(p, tl);
  if (speechLines.length) md.push('', ...speechLines);
  const styleNotes = styleEditNotes(p, kb);
  if (styleNotes.length) md.push('', `## 後編集で実現する演出（演出スタイル「${kb.styleById.get(p.plan.style!.id)!.nameJa}」・未検証の設計提案）`, ...styleNotes.map((x) => `- ${x}`), '- ここに書いた演出は生成プロンプトに入れていない。編集で付ける');
  md.push('', '## BGM');
  if (a && audioAsset) {
    md.push(`- ファイル：${file(a.assetId)}`, `- 楽曲内の使用区間：${a.useFrom}〜${a.useTo}秒`, `- 完成映像上の開始位置：${a.bgmAt}秒`, `- フェード：イン${fadeIn}秒、アウト${fadeOut}秒`);
    md.push('', '## 音量', `- 全体：${loud.lufs} LUFS（統合）、トゥルーピーク ${loud.truePeak} dBTP（${kb.defaults.loudness.basisJa}）`, `- 効果音はBGMより${-loud.sfxDb}dB下、生成音声を使う区間はBGMを${-loud.underVoiceDb}dB下げる`);
  } else {
    md.push('- BGMなし');
    if (tl.speeches.length || tl.cuts.some((c) => c.method === 'video' && c.genAudio === 'use')) md.push('', '## 音量', `- 全体：${loud.lufs} LUFS（統合）、トゥルーピーク ${loud.truePeak} dBTP（${kb.defaults.loudness.basisJa}）`);
  }
  if (tl.speeches.length) {
    const ducks = duckRanges(tl);
    if (a && audioAsset) for (const d of ducks) md.push(`- BGMを${-loud.underVoiceDb}dB下げる区間：${d.start}〜${d.end}秒（カット${d.cuts.join('・')}の声）`);
    else if (ducks.length) md.push(`- あとでBGMを足す場合は、次の区間で${-loud.underVoiceDb}dB下げる：${ducks.map((d) => `${d.start}〜${d.end}秒（カット${d.cuts.join('・')}）`).join('、')}`);
    md.push('- 声がBGMや環境音に埋もれず聞き取れるかは、耳で確かめる');
  }
  md.push('', '## 同期点');
  if (syncRows.length > 1) for (const r of syncRows.slice(1)) md.push(`- ${r[2]}秒：「${r[3]}」でカット${r[5]}を始める`);
  else md.push('- なし');
  md.push('', '## テロップ');
  if (p.telops.length)
    p.telops.forEach((t, k) => {
      const st = styles.find((s) => s.id === valueOr(t.styleId, kb.defaults.telop?.style ?? 'standard')) ?? styles[0];
      md.push(`- ${t.kind === 'subtitle' ? `セリフ字幕${t.speechOf ? `（カット${tl.cuts.findIndex((c) => c.id === t.speechOf) + 1}）` : ''}：` : ''}「${oneLine(tl.telops[k].text)}」${tl.telops[k].start}〜${tl.telops[k].end}秒、${POS_JA[t.position]}${t.offsetPct ? `（オフセット${t.offsetPct}%）` : ''}、スタイル「${st.nameJa}」：文字の高さ${st.heightPct}%・${st.color}${st.strokeColor ? `・縁取り${st.strokeColor} ${st.strokePx}px` : ''}${st.band ? `・帯 ${st.band.color} 不透明度${st.band.opacity}` : ''}・${st.font === 'mincho' ? '明朝体' : 'ゴシック体'}`);
    });
  else md.push('- なし');
  md.push('', '## 確認項目', '- 尺と解像度・fpsが指示どおりか', tl.speeches.length ? '- 生成音声が、カットごとの指示どおり（使う・除去・差し替え）になっているか' : '- 生成音声が指示どおり除去されているか', ...(tl.speeches.length ? ['- セリフ・ナレーションの文面と時刻が合い、字幕とずれていないか', '- 声の区間でBGMが下がり、声が聞き取れるか'] : []), '- テロップがセーフゾーン内にあり、読める大きさか', '- アップスケールの有無と方法が記録されているか');
  return { md: md.join('\n'), cutsCsv: csv(cutsRows), telopsCsv: csv(telRows), speechCsv: tl.speeches.length ? csv([SPEECH_CSV_HEAD, ...speechRows(p, tl)]) : undefined, syncCsv: csv(syncRows) };
}

/**
 * PIXAI Studio 向け：ショット表＋シーケンス配置案（PCでの作業前提）。
 * 時刻は編集指示書と同じ computeTimeline() の結果を使う。プロンプトは PIXAI 動画生成と同じ書式（カット別）。
 */
export function studioPlan(p: Project, kb: KB, tl: Timeline = computeTimeline(p, kb), names = productionNames(p, kb), prompts?: Map<number, string>): string {
  const file = (id?: string) => (id ? names.get(id) ?? '' : '');
  const L: string[] = ['# PIXAI Studio：ショット表とシーケンス配置案', '', header(p), '', 'PIXAI Studio は PC（ブラウザ）での作業を前提にしています。時刻は編集指示書と同じ計算結果です。', ''];
  L.push('## ショット表', '', '| # | 方式 | 開始フレーム | 生成尺 | 採用区間 | 完成尺 |', '|---|---|---|---|---|---|');
  tl.cuts.forEach((c, i) => {
    const cut = p.cuts[i];
    L.push(`| ${i + 1} | ${METHOD_JA[c.method]} | ${file(cut.startFrame?.assetId) || '（未登録）'} | ${c.method === 'video' ? `${c.G}秒` : '—'} | ${c.method === 'video' ? `${c.useIn}〜${c.useOut}秒` : '—'} | ${c.D}秒 |`);
  });
  if (prompts?.size) {
    L.push('', '## ショットごとのプロンプト（英語）');
    for (const [i, t] of prompts) L.push('', `### ショット${i + 1}`, '', '```', t, '```');
  }
  L.push('', '## シーケンス配置案', '', '| トラック | 置くもの | 開始 | 終了 | 補足 |', '|---|---|---|---|---|');
  tl.cuts.forEach((c, i) => {
    const cut = p.cuts[i];
    const what = c.method === 'video' ? `ショット${i + 1}の生成クリップ（${c.useIn}〜${c.useOut}秒を使う）` : `${file(cut.startFrame?.assetId) || '画像（未登録）'}（${c.method === 'still' ? '静止画' : 'タイトル背景'}）`;
    L.push(`| 映像1 | ${what} | ${c.start} | ${c.end} | ${c.transition === 'cut' ? '' : `次へ${TRANS_JA[c.transition]} ${c.transitionSec}秒`} |`);
  });
  if (tl.opening) L.push(`| 効果 | 冒頭のフェードイン（${tl.opening.kind === 'fade_white' ? '白' : '黒'}から） | 0 | ${tl.opening.sec} | |`);
  for (const s of tl.speeches) if (s.source === 'post' || tl.cuts[s.index].genAudio === 'replace') L.push(`| 音声（声） | ${SPEECH_KIND_JA[p.cuts[s.index].speech!.kind]}「${oneLine(p.cuts[s.index].speech!.text).replace(/\|/g, '｜')}」（別に用意した音声） | ${s.start} | ${s.end} | カット${s.index + 1} |`);
  p.telops.forEach((t, k) => L.push(`| テロップ | 「${oneLine(tl.telops[k].text)}」 | ${tl.telops[k].start} | ${tl.telops[k].end} | ${POS_JA[t.position]} |`));
  if (p.audio) {
    const a = p.audio;
    L.push(`| 音声 | ${file(a.assetId) || 'BGM'}（曲の${a.useFrom}〜${a.useTo}秒） | ${a.bgmAt} | ${ms(a.bgmAt + a.useTo - a.useFrom)} | フェード イン${valueOr(a.fadeIn, kb.defaults.fade.in)}秒・アウト${valueOr(a.fadeOut, kb.defaults.fade.out)}秒 |`);
  }
  L.push('', '生成クリップの音声は、編集指示書の指定どおりに扱ってください。クレジットは送信時に消費されます。');
  return L.join('\n');
}

/** 制作一式の文書をまとめて作る */
export function productionDocs(p: Project, kb: KB): ProductionDocs {
  const tl = computeTimeline(p, kb);
  const svc = kb.serviceById.get(p.output.target);
  const names = productionNames(p, kb);
  const plan = batchPlan(p, kb);
  const units = allUnitPrompts(p, kb);
  const mats = p.materialPlan.length ? p.materialPlan : suggestMaterials(p, kb);
  const make = toMake(mats);
  const imgs = imagePrompts(p, kb, make);
  const edit = editSpec(p, kb, tl, names);
  const checklist = publishChecklist(p, kb);
  const aspect = resolveAspect(p);
  const size = kb.defaults.export.size[aspect]?.join('×') ?? '';
  const fps = kb.defaults.export.fps;
  const file = (id?: string) => (id ? names.get(id) ?? '' : '');
  const cntBy = (m: string) => tl.cuts.filter((c) => c.method === m).length;
  const trial = trialCutIds(p, kb, tl);

  // ---- 生成プロンプト（prompts/video_*.md と指示書の第2部に同じものを入れる） ----
  const vp: string[] = [`# 生成プロンプト（${svc?.nameJa ?? p.output.target}）`, '', header(p), '', '映像に映るもの・聞こえるものだけを書いています。制作メモ（採用区間・テロップ・試行回数など）は第1部の制作指示にあります。', ''];
  if (tl.speeches.some((s) => s.source === 'generate')) vp.push('セリフのある生成単位では、日本語とEnglishのどちらか一方だけを使ってください（同じセリフを2回入れないため）。引用符の中は読み上げる内容で、画面の文字として描かせないでください。', '');
  for (const u of units) {
    vp.push(`## 生成単位${u.unitNo}：カット${u.cuts.map((c) => c.index + 1).join('・')}（生成尺${u.G}秒）`, '');
    vp.push('### 添付する画像（この順番で添付。番号が @Image の番号）', '');
    if (u.attachments.length) vp.push('| 順 | タグ | ファイル | 役割 |', '|---|---|---|---|', ...u.attachments.map((a) => `| ${a.n} | ${a.tag} | ${file(a.assetId)} | ${ATTACH_ROLE_JA[a.role]}${a.characterId ? `（${nameJa(p, a.characterId)}）` : ''} |`));
    else vp.push('（添付なし）');
    vp.push('', '### 日本語', '', u.ja, '', '### English', '', u.en, '');
  }
  if (!units.length) vp.push('動画生成のカットはありません。');

  // ---- 画像生成プロンプト ----
  const ip: string[] = ['# 作る素材の画像生成プロンプト', '', header(p), ''];
  if (!imgs.length) ip.push('作る素材はありません（手持ちの素材で足りています）。');
  imgs.forEach((x, i) => {
    ip.push(`## ${i + 1}. ${MATERIAL_JA[x.item.type]}${x.item.characterId ? `（${nameJa(p, x.item.characterId)}）` : ''}${x.item.cutId ? `：カット${p.cuts.findIndex((c) => c.id === x.item.cutId) + 1}` : ''}　［${PRIORITY_JA[x.item.priority]}・${x.item.scope === 'shared' ? '共通素材' : 'カット固有素材'}］`, '', `理由：${x.item.reasonJa}`, '', '日本語：', '', x.ja, '', 'English:', '', x.en, '', 'タグ：', '', x.tags, '');
  });

  // ---- 制作指示書 ----
  const L: string[] = [];
  L.push('# 動画制作の依頼', '', header(p), '');
  L.push('この依頼は2部に分かれています。第1部は担当者（Muse）への制作指示で、映像には描きません。第2部は動画生成モデルに渡す生成プロンプトです。', '');
  L.push('# 第1部 制作指示', '');
  L.push('## 1. 制作サマリー');
  L.push(`- 目的：${isSet(p.plan.appeal) ? p.plan.appeal.v : isSet(p.plan.purpose) ? p.plan.purpose.v : '作品の魅力が伝わる短い動画'}`);
  L.push(`- 完成尺：${tl.total}秒　比率：${aspect}`);
  L.push(`- 完成品の納品形式：MP4（H.264＋AAC）、${size}、${fps}fps（最終編集で変換。「解像度とフレームレート」を参照）`);
  L.push(`- カット数：${tl.cuts.length}（動画生成${cntBy('video')}・静止画演出${cntBy('still')}・タイトルカード${cntBy('title')}）`);
  L.push(`- 動画の生成：${plan.genUnits}回（生成単位）　作る画像：${plan.imagesToMake}枚`);
  L.push(`- バッチ：${plan.batches.length}　承認ゲート：3（絵コンテ／動きとカメラ／粗編集）`);
  L.push('', '## 2. 制作目的と演出方針');
  if (isSet(p.plan.appeal)) L.push(`- 伝えたいこと：${p.plan.appeal.v}`);
  if (isSet(p.plan.moods)) L.push(`- 雰囲気：${p.plan.moods.v.join('、')}`);
  if (isSet(p.plan.styleNote)) L.push(`- 画風：${p.plan.styleNote.v}${p.plan.styleLocked ? '（固定）' : ''}`);
  const preset = isSet(p.plan.presetId) ? kb.presets.find((x) => x.id === p.plan.presetId.v) : undefined;
  if (preset) L.push(`- 構成：${preset.nameJa}（${preset.aimJa}）`);
  const style = p.plan.style ? kb.styleById.get(p.plan.style.id) : undefined;
  if (style) L.push(`- 演出スタイル：${style.nameJa}（${style.conceptJa}）。未検証の設計提案で、カメラ・補助動作・光などは各カットの生成プロンプトに、転換・テロップなどは編集指示書に反映済み`);
  L.push('', '## 3. キャラクター');
  for (const ch of p.characters) {
    if (!p.cuts.some((c) => c.subjects.includes(ch.id))) continue;
    const keep = ch.mustKeep.filter((k) => k.text.trim());
    L.push(`### ${ch.name || 'キャラクター'}`);
    if (keep.length) L.push(`- 変えてはいけない要素：${keep.map((k) => k.text.trim()).join('、')}`);
    L.push(`- 許容できる変化：${valueOr(ch.allowedChanges, kb.defaults.allowedChanges).join('、')}`);
    L.push(`- 再生成を検討する条件：${valueOr(ch.regenConditions, kb.defaults.regenConditions).join('、')}`);
    const sheets = (ch.refAssetIds ?? []).map(file).filter(Boolean);
    if (sheets.length) L.push(`- 外見の参照資料：${sheets.join('、')}（このキャラが登場するすべての生成に毎回添付する）`);
  }
  L.push('', '## 4. 添付素材と役割（manifest.json と同じ内容）', '', '| ファイル | 種類 | 使うカット・役割 |', '|---|---|---|');
  for (const a of p.assetRefs) {
    const uses: string[] = [];
    p.cuts.forEach((c, i) => {
      if (c.startFrame?.assetId === a.id) uses.push(`カット${i + 1}：開始フレーム`);
      if (c.endFrame?.assetId === a.id) uses.push(`カット${i + 1}：終了フレーム`);
      if (c.refs.some((r) => r.assetId === a.id)) uses.push(`カット${i + 1}：参照`);
      if ((c.beats ?? []).some((b) => b.assetId === a.id)) uses.push(`カット${i + 1}：中間フレーム`);
    });
    if (p.characters.some((ch) => ch.refAssetIds?.includes(a.id))) uses.push('外見の参照資料（登場する全カット）');
    if (p.audio?.assetId === a.id) uses.push('BGM');
    L.push(`| ${file(a.id)} | ${a.kind === 'audio' ? '楽曲' : MATERIAL_JA[a.type]} | ${uses.join('、') || '（使用なし）'} |`);
  }
  L.push('', '## 5. 生成バッチ計画と承認ゲート', `- 区切り方：${plan.limitBasisJa}`, '- 各ゲートでは作業を止め、確認事項を利用者に示して承認を得てから次へ進む。ゲートを飛ばさない', '');
  for (const b of plan.batches) {
    L.push(`### バッチ${b.no}：${b.titleJa}`);
    if (b.materials) for (const m of b.materials) L.push(`- 画像：${MATERIAL_JA[m.type]}${m.characterId ? `（${nameJa(p, m.characterId)}）` : ''}${m.cutId ? ` カット${p.cuts.findIndex((c) => c.id === m.cutId) + 1}` : ''}［${PRIORITY_JA[m.priority]}］`);
    if (b.units) for (const u of b.units) L.push(`- 動画：生成単位${units.find((x) => x.cuts[0].id === u[0].id)?.unitNo ?? '?'}（カット${u.map((c) => c.index + 1).join('・')}、生成尺${u[0].G}秒）${u.some((c) => trial.includes(c.id)) ? '　※試作' : ''}`);
    if (b.noteJa) L.push(`- ${b.noteJa}`);
    if (b.gateAfter) {
      L.push('', `**${b.gateAfter.titleJa}**（ここで止めて利用者の承認を得る）`);
      for (const x of b.gateAfter.checksJa) L.push(`- [ ] ${x}`);
    }
    L.push('');
  }
  L.push('## 6. カット別の実行仕様', '');
  tl.cuts.forEach((c, i) => {
    const cut = p.cuts[i];
    L.push(`### カット${i + 1}${cut.label ? `：${cut.label}` : ''}`);
    L.push(`- 制作方式：${METHOD_JA[c.method]}　完成映像上：${c.start}〜${c.end}秒（${c.D}秒）`);
    if (c.method === 'video') {
      const u = units.find((x) => x.cuts.some((y) => y.id === c.id));
      L.push(`- 生成：生成単位${u?.unitNo ?? '?'}（生成尺${c.G}秒）の${c.useIn}〜${c.useOut}秒を採用${c.unitHead ? '' : '（まとめて生成）'}`);
      L.push(`- 生成音声：${GEN_AUDIO_JA[c.genAudio]}`);
      L.push(`- 最大試行回数：${c.maxAttempts}回（試行回数の上限。自動で再生成してよいという許可ではない。再生成の前に、崩れた箇所と理由を伝えて利用者の確認を取る）`);
      L.push(`- 上限に達したとき：${c.fallback === 'still' ? '開始フレームを使った静止画演出への差し替えを提案する' : c.fallback === 'drop' ? 'このカットを使わない前提で報告する' : '差し替えずに報告する'}`);
    } else if (c.method === 'still') {
      L.push(`- 画像：${file(cut.startFrame?.assetId) || '（作る素材）'}、動き：${STILL_JA[valueOr(cut.stillMotion, 'zoom_in')]}`);
    } else L.push(`- 背景：${file(cut.startFrame?.assetId) || '（作る素材）'}。文字は編集で載せる`);
    const sp = speechTimeOf(tl, c.id);
    if (sp) L.push(`- ${SPEECH_KIND_JA[cut.speech!.kind]}（${speakerJa(p, cut)}）：${quoteJa(oneLine(cut.speech!.text))}　完成映像の${sp.start}〜${sp.end}秒。${sp.source === 'generate' ? '動画と一緒に生成する（第2部のプロンプトに入っている）' : '別に用意した音声を編集で重ねる（生成プロンプトには入っていない。上の「生成音声」とは別）'}`);
    L.push(`- 優先度：${c.priority === 'required' ? '必須' : '落としてよい'}${trial.includes(c.id) ? '　※試作カット' : ''}`);
    L.push('');
  });
  L.push('## 7. 作る画像素材', make.length ? `- ${make.length}枚。画像生成プロンプトは prompts/images.md にあります` : '- なし（手持ちの素材で足りています）');
  for (const m of make) L.push(`  - ${MATERIAL_JA[m.type]}${m.characterId ? `（${nameJa(p, m.characterId)}）` : ''}：${m.compositionJa}`);
  L.push('', '## 8. BGM');
  if (p.audio) {
    const loud = valueOr(p.audio.loudness, kb.defaults.loudness);
    L.push(`- ファイル：${file(p.audio.assetId)}、使用区間 ${p.audio.useFrom}〜${p.audio.useTo}秒、完成映像上の開始 ${p.audio.bgmAt}秒`, `- フェード：イン${valueOr(p.audio.fadeIn, kb.defaults.fade.in)}秒、アウト${valueOr(p.audio.fadeOut, kb.defaults.fade.out)}秒`, `- 音量：${loud.lufs} LUFS、トゥルーピーク ${loud.truePeak} dBTP（目安）`);
    const sync = edit.syncCsv.split('\r\n').slice(1).filter(Boolean);
    if (sync.length) L.push(`- 同期点：edit/sync.csv の絶対時刻どおり（${sync.length}か所）`);
  } else L.push('- なし');
  if (tl.speeches.length) L.push('- セリフ・ナレーションの時刻、BGMを下げる区間は edit/edit_plan.md と edit/speech.csv のとおり');
  L.push('', '## 9. テロップ', p.telops.length ? '- edit/telops.csv の数値どおりに編集で載せる（生成動画の中には描かせない）' : '- なし');
  L.push('', '## 10. 編集と書き出し', '- edit/edit_plan.md と edit/cuts.csv の数値どおりに結合する');
  L.push('', '## 11. 解像度とフレームレート',
    '- 生成：動画生成モデルのネイティブ出力（そのモデルが生成できる解像度・fps）のまま生成する。ネイティブ出力を超える解像度を、生成時に要求しない',
    '- 中間素材：生成したクリップの解像度とfpsを実測し、結果に記録する',
    `- 最終編集・納品：完成品を ${size}・${fps}fps に変換して納品する`,
    '- アップスケーリング：生成時より大きい解像度に拡大した場合は「アップスケール」と明記し、元の解像度・拡大後の解像度・使った方法を報告する。ネイティブの高解像度生成とは区別する');
  L.push('', '## 12. 試行と費用', '- 1回の結果でプロンプトの良し悪しを決めない。追加のテイクは費用との交換で、既定ではない', '- 有料サービスの利用やクレジット消費を伴う生成は、この依頼とは別に利用者の承認が必要。承認なしに実行しない');
  L.push('', '## 13. 禁止事項', '- 生成動画の中に文字を描かせない（タイトル・テロップは編集で載せる）', '- 制作メモ（採用区間・テロップ・試行回数など）を生成プロンプトに書かない', '- 確認していない素材や情報を、確認したと書かない', '- 未検証の効果を断定しない', '- 有料サービスに切り替える前に利用者の承認を取る', '- 承認ゲートを飛ばさない', '- アップスケールした映像を、高解像度で生成したと報告しない');
  L.push('', '## 14. 完成条件', '- 尺・比率・完成品の解像度とfps・音声・テロップの数値が指示どおりであること（数値で確認する）', '- 動きの自然さと音の最終判断は利用者が行う。フレーム抽出の結果を添えて報告する');
  L.push('', '## 15. SNS公開前の確認事項', ...checklist.map((x) => `- [ ] ${x}`));
  L.push('', '## 16. 結果の返し方', '生成と編集が終わったら、次の形のJSONで返す（工房の「その他」から読み込めます）。', '```json',
    JSON.stringify({ format: 'video-prompt-studio/result-log', version: 1, projectId: p.id, revision: p.revision, service: p.output.target, reportedAt: 'ISO8601', entries: tl.cuts.filter((c) => c.method === 'video').slice(0, 2).map((c) => ({ cutId: c.id, attempt: 1, method: c.method, model: '', outcome: 'adopted | rejected | retry | replaced', reason: '', issues: [], fileName: '', generated: { width: 0, height: 0, fps: 0 }, delivered: { width: 0, height: 0, fps: 0, upscaled: false, upscaleMethod: '' } })) }, null, 2),
    '```', '- cutId は上のカット別の実行仕様と同じIDを使う。同じカットを作り直したら attempt を1つ増やす');
  L.push('', '## 17. 生成できない環境だった場合', '- 動画生成が使えない場合は、prompts/ にある PIXAI 向けのプロンプトへの切り替えか、静止画演出での納品を利用者に提案する');
  L.push('', '# 第2部 生成プロンプト', '', ...vp.slice(4));
  return { instruction: L.join('\n'), videoPrompts: vp.join('\n'), imagePromptsMd: ip.join('\n'), editPlan: edit.md, cutsCsv: edit.cutsCsv, telopsCsv: edit.telopsCsv, speechCsv: edit.speechCsv, syncCsv: edit.syncCsv, checklist, plan };
}

// ---------------- 用途別の AI 相談文 ----------------

export const CONSULT_PURPOSES: { id: string; ja: string; askJa: string }[] = [
  { id: 'structure', ja: '構成の相談', askJa: 'このカット構成で伝えたいことが伝わるか、順番・尺・山場の置き方について改善案をください。' },
  { id: 'images', ja: '画像素材の制作', askJa: '「作る素材」の一覧について、各画像を作るための具体的な画像生成プロンプト（日本語と英語）を作ってください。' },
  { id: 'prompt', ja: 'プロンプトの最適化', askJa: '各カットの動画生成プロンプトを、意味を変えずに分かりやすく整えてください。英語は動画生成AIに渡せる自然な文にしてください。' },
  { id: 'edit', ja: '編集・結合の依頼', askJa: '編集指示書の数値どおりに、生成したクリップ・BGM・テロップを結合する手順を示してください。' },
];
export const CONSULT_SCOPES: { id: 'strict' | 'adjust' | 'bold'; ja: string; ruleJa: string }[] = [
  { id: 'strict', ja: '文言の調整だけ', ruleJa: '尺・カット数・演出の内容は変えず、言い回しの改善だけにしてください。' },
  { id: 'adjust', ja: '演出の調整まで', ruleJa: 'カット数と尺は変えず、動き・カメラ・演出の提案は構いません。変えた箇所は理由を添えて示してください。' },
  { id: 'bold', ja: '構成の変更まで', ruleJa: 'カットの追加・削除・並べ替えを含めて提案して構いません。変更前後を対比できる形で示してください。' },
];

/** 用途別の相談文。含める情報は利用者が選ぶ（画像そのものは含めない） */
export function consultText(p: Project, kb: KB, purposeIds: string[], scope: 'strict' | 'adjust' | 'bold', include: { characters: boolean; cuts: boolean; materials: boolean; music: boolean; edit: boolean }, extraJa = ''): string {
  const tl = computeTimeline(p, kb);
  const L: string[] = ['あなたは短い動画の制作に詳しい相談相手です。次の動画の設計について相談します。', ''];
  const ps = CONSULT_PURPOSES.filter((x) => purposeIds.includes(x.id));
  L.push('## 相談したいこと', ...(ps.length ? ps.map((x) => `- ${x.ja}：${x.askJa}`) : ['- 全体を見て、気になる点を挙げてください。']));
  L.push('', '## 変えてよい範囲', `- ${CONSULT_SCOPES.find((x) => x.id === scope)!.ruleJa}`, '- 生成AIの結果は保証できないため、断定せず「〜とされる」「〜の可能性がある」の形で答えてください。', '- 根拠が公式の情報か、経験則か、推測かを区別してください。');
  L.push('', '## 動画の概要', `- 完成尺：${tl.total}秒、比率：${resolveAspect(p)}、カット数：${tl.cuts.length}`, `- 出力先：${kb.serviceById.get(p.output.target)?.nameJa ?? p.output.target}`);
  if (isSet(p.plan.appeal)) L.push(`- 伝えたいこと：${p.plan.appeal.v}`);
  if (isSet(p.plan.styleNote)) L.push(`- 画風：${p.plan.styleNote.v}`);
  if (p.plan.style && kb.styleById.has(p.plan.style.id)) L.push(`- 演出スタイル：${kb.styleById.get(p.plan.style.id)!.nameJa}（${kb.styleById.get(p.plan.style.id)!.conceptJa}・未検証の設計提案）`);
  if (include.characters) {
    L.push('', '## キャラクター');
    for (const ch of p.characters) L.push(`- ${ch.name || 'キャラクター'}：変えてはいけない要素 ${ch.mustKeep.filter((k) => k.text.trim()).map((k) => k.text.trim()).join('、') || '（なし）'}`);
  }
  if (include.cuts) {
    L.push('', '## カット構成');
    tl.cuts.forEach((c, i) => {
      const ctx = cutContext(p, kb, i);
      L.push(`- カット${i + 1}（${c.start}〜${c.end}秒、${METHOD_JA[c.method]}）${p.cuts[i].label ?? ''}：動き ${ctx.motions.map((m) => m.nameJa).join('・') || 'なし'}／カメラ ${ctx.camera?.nameJa ?? '指定なし'}`);
    });
  }
  if (include.materials) {
    const mats = p.materialPlan.length ? p.materialPlan : suggestMaterials(p, kb);
    L.push('', '## 素材', ...mats.map((m) => `- ${MATERIAL_JA[m.type]}${m.characterId ? `（${nameJa(p, m.characterId)}）` : ''}：${m.status === 'have' ? '手持ちあり' : '作る予定'}`));
  }
  if (include.music && p.audio) {
    L.push('', '## 楽曲', `- 使用区間 ${p.audio.useFrom}〜${p.audio.useTo}秒、BPM ${p.audio.bpm?.value ?? '未設定'}`, ...p.audio.markers.filter((m) => m.status === 'confirmed').map((m) => `- ${m.t}秒：${m.label}`));
  }
  if (include.edit) L.push('', '## 編集', ...tl.speeches.map((s) => `- ${SPEECH_KIND_JA[p.cuts[s.index].speech!.kind]}（カット${s.index + 1}・${speakerJa(p, p.cuts[s.index])}）${quoteJa(oneLine(p.cuts[s.index].speech!.text))}${s.start}〜${s.end}秒`), ...tl.telops.map((t) => `- テロップ「${oneLine(t.text)}」${t.start}〜${t.end}秒`));
  if (extraJa.trim()) L.push('', '## 補足', extraJa.trim());
  return L.join('\n');
}

export function serviceOf(p: Project, kb: KB): Service | undefined {
  return kb.serviceById.get(p.output.target);
}

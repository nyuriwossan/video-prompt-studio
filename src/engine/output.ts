// サービス別の出力（Phase 1：単一カット。汎用英語／汎用日本語／PIXAI／Muse単カット指示書）。
// 時刻・尺はすべて computeTimeline() の結果を使う。数値をここで計算し直さない。
import type { KB, Service } from '../data/kb';
import type { Project } from '../model/types';
import { computeTimeline, resolveAspect, durationSpecFor, ms, type TimelineCut, type Issue } from '../model/timeline';
import { isSet, valueOr } from '../model/defaults';
import { buildElements, fitElements, afterChecks, cutContext, type El } from './elements';
import { materialPath } from '../storage/archive';
import { effectiveRefs, unitsOf, ATTACH_ROLE_JA } from './refs';
import { unitPrompt } from './production';
import { hasVoiceSpec, VOICE_CAUTION_JA } from './voice';
import { englishOnly, voiceOf, oneLine, pixaiAudioSetting, quoteJa, speakerJa, speechChecks, speechMemo, speechNotices, speechPixai, speechSentence, speechTimeOf, subtitleOf, SPEECH_KIND_JA } from './speech';
import { APP_VERSION } from '../env';

export interface OutSection {
  id: string;
  label: string;
  text: string;
  /** コピー用の本文か（説明文は false） */
  copy: boolean;
}
export interface CutOutput {
  serviceId: string;
  serviceJa: string;
  sections: OutSection[];
  log: string[];
  notices: string[];
  issues: Issue[];
  overLimit: boolean;
  length: number;
  limit: number | null;
}

const GEN_AUDIO_JA = { remove: '生成された音声は除去する（無音にする）', use: '生成された音声をそのまま使う', replace: '生成された音声は除去し、指定の音源に差し替える' } as const;
const METHOD_JA = { video: '動画生成', still: '静止画演出', title: 'タイトルカード' } as const;

function header(p: Project): string {
  return `プロジェクト：${p.name}（ID ${p.id}／版 ${p.revision}）　生成日時：${new Date().toLocaleString('ja-JP')}　動画プロンプト工房 ${APP_VERSION}`;
}

const REF_ROLE_JA: Record<string, string> = { identity: '外見の参照資料', outfit: '衣装の参照資料', background: '背景の参照資料', style: '画風の参照資料', expression: '表情の参照資料' };
const REF_PURPOSE_JA: Record<string, string> = {
  identity: 'キャラクターの顔・髪型・衣装を伝えるために添付します',
  outfit: '衣装の形や色を伝えるために添付します',
  background: '背景の様子を伝えるために添付します',
  style: '画風を伝えるために添付します',
  expression: '表情を伝えるために添付します',
};
function refRoleJa(role: string, type?: string): string {
  const base = REF_ROLE_JA[role] ?? '参照資料';
  return type === 'three_view' ? `${base}（三面図・設定画）` : base;
}

function frameName(p: Project, assetId?: string): string | null {
  const a = p.assetRefs.find((x) => x.id === assetId);
  return a ? materialPath(a).replace('materials/', '') : null;
}

function limitOf(svc: Service | undefined): number | null {
  const l = svc?.promptLimit?.value;
  return l && l.unit === 'chars' ? l.value : null;
}

function joinEn(els: El[]) {
  return els.map((e) => e.en).join(' ');
}

function commonNotices(svc: Service | undefined): string[] {
  const n = [...(svc?.noticesJa ?? [])];
  if (svc && svc.kind !== 'format' && svc.researchDate) n.push(`このサービスの情報の確認日：${svc.researchDate}`);
  return n;
}

function settingsMemo(p: Project, rc: TimelineCut, kb: KB): string[] {
  const aspect = resolveAspect(p);
  const lines = [`比率：${aspect}`, `制作方式：${METHOD_JA[rc.method]}`, `完成映像上の尺：${rc.D}秒`];
  if (rc.method === 'video' && rc.G !== null) {
    const { modelJa } = durationSpecFor(p, kb);
    lines.push(`生成尺：${rc.G}秒${modelJa ? `（${modelJa}）` : ''}`);
    if (rc.G - rc.D > 1e-9) lines.push(`採用区間：生成クリップの${rc.useIn}〜${rc.useOut}秒を使う（編集で切る）`);
  }
  lines.push(`音声：${GEN_AUDIO_JA[rc.genAudio]}`);
  const c = p.cuts[rc.index];
  lines.push(...speechMemo(p, c, speechTimeOf(computeTimeline(p, kb), c.id)));
  const sf = frameName(p, c.startFrame?.assetId);
  const ef = frameName(p, c.endFrame?.assetId);
  if (sf) lines.push(`開始フレーム：${sf}`);
  if (ef) lines.push(`終了フレーム：${ef}`);
  return lines;
}

function fitFor(els: El[], limit: number | null, prefix = '') {
  return fitElements(els, limit, (xs) => (prefix + joinEn(xs)).length);
}

function logOf(fit: ReturnType<typeof fitElements>, els: El[], svc?: Service): string[] {
  const log: string[] = [];
  for (const d of fit.dropped) log.push(`文字数の上限に収めるため「${d.en.slice(0, 40)}…」（${d.pri}）を省略しました`);
  if (fit.overLimit) log.push('固定要素と主な動きだけで上限を超えています。自動では何も削っていません');
  if (els.some((e) => e.untranslated)) log.push('日本語の入力は翻訳せずにそのまま入れています');
  if (svc && svc.negativeField?.value !== true) log.push('ネガティブ欄は確認できていないため、避けたいことは肯定文に言い換えて本文に入れました');
  return log;
}

export function outputCut(p: Project, kb: KB, index: number): CutOutput {
  const tl = computeTimeline(p, kb);
  const rc = tl.cuts[index];
  const svc = kb.serviceById.get(p.output.target);
  const target = svc?.format ?? 'generic_en';
  const els = buildElements(p, kb, index);
  const issues = tl.issues.filter((i) => !i.cutId || i.cutId === rc.id);
  const cut = p.cuts[index];
  const st = speechTimeOf(tl, cut.id);
  const checks = [...afterChecks(cut), ...speechChecks(p, cut, st)];
  // 動画と一緒に生成するセリフ。字数の調整では削らない
  if (st?.source === 'generate' && target !== 'muse_brief') {
    const says = speechSentence(p, cut, st.auto ? null : st.clipStart);
    els.push({ key: 'speech', pri: 'locked', en: target === 'pixai' ? speechPixai(p, cut, st) : says.en, ja: says.ja });
    if (target !== 'pixai') els.push({ key: 'no_music', pri: 'P1', en: 'No music.', ja: '音楽なし。' });
  }
  const base = { serviceId: p.output.target, serviceJa: svc?.nameJa ?? p.output.target, issues };
  if (target === 'muse_brief') return museBrief(p, kb, rc, els, checks, base);
  if (target === 'generic_ja') {
    const text = els.map((e) => e.ja).join('');
    return {
      ...base,
      sections: [
        { id: 'prompt', label: '指示文（日本語）', text, copy: true },
        { id: 'settings', label: '設定メモ', text: settingsMemo(p, rc, kb).join('\n'), copy: true },
        ...(checks.length ? [{ id: 'checks', label: '生成後の確認項目', text: checks.map((c) => '・' + c).join('\n'), copy: true }] : []),
      ],
      log: [],
      notices: [...commonNotices(svc), ...speechNotices(p, kb, tl, index)],
      overLimit: false,
      length: text.length,
      limit: null,
    };
  }
  if (target === 'pixai') return pixai(p, kb, rc, els, checks, base, svc);
  if (target === 'muse_api_en' && rc.method === 'video') return museApi(p, kb, rc, base, svc);
  // 汎用英語（他のサービスもこの書式＋制約の注意）
  const limit = limitOf(svc);
  const fit = fitFor(els, limit);
  const text = joinEn(fit.kept);
  return {
    ...base,
    sections: [
      { id: 'prompt', label: '英語プロンプト', text, copy: true },
      { id: 'ja', label: '日本語の意味', text: fit.kept.map((e) => e.ja).join(''), copy: false },
      { id: 'settings', label: '設定メモ', text: settingsMemo(p, rc, kb).join('\n'), copy: true },
      ...(checks.length ? [{ id: 'checks', label: '生成後の確認項目（本文には入れていない）', text: checks.map((c) => '・' + c).join('\n'), copy: true }] : []),
    ],
    log: logOf(fit, els, svc?.kind === 'format' ? undefined : svc),
    notices: [...commonNotices(svc), ...speechNotices(p, kb, tl, index)],
    overLimit: fit.overLimit,
    length: text.length,
    limit,
  };
}

/** Muse Video 2（API）：英語プロンプト＋添付順の @Image タグ。まとめて生成するカットは単位ごとに1本 */
function museApi(p: Project, kb: KB, rc: TimelineCut, base: any, svc?: Service): CutOutput {
  const units = unitsOf(p, kb);
  const k = units.findIndex((u) => u.some((c) => c.id === rc.id));
  const up = unitPrompt(p, kb, units[k], k + 1);
  const limit = limitOf(svc);
  const attach = up.attachments.map((a) => `${a.tag}：${ATTACH_ROLE_JA[a.role]}${a.atSec !== undefined && a.role === 'intermediate' ? `（約${a.atSec}秒）` : ''} → ${materialPath(a.asset).replace('materials/', '')}`);
  const notices = [...commonNotices(svc), ...speechNotices(p, kb, computeTimeline(p, kb), rc.index)];
  if (up.cuts.length > 1) notices.unshift(`このカットは、カット${up.cuts.map((c) => c.index + 1).join('・')}とまとめて1回で生成します（${up.G}秒）。下のプロンプトはまとめた単位の分です。`);
  return {
    ...base,
    sections: [
      { id: 'prompt', label: '英語プロンプト', text: up.en, copy: true },
      { id: 'ja', label: '日本語の意味', text: up.ja, copy: false },
      { id: 'attach', label: '添付する素材（この順に添付。番号が @Image の番号です）', text: attach.length ? attach.join('\n') : '（添付なし）', copy: true },
      { id: 'settings', label: '設定メモ', text: settingsMemo(p, rc, kb).join('\n'), copy: true },
      ...(up.checks.length ? [{ id: 'checks', label: '生成後の確認項目（本文には入れていない）', text: up.checks.map((c) => '・' + c).join('\n'), copy: true }] : []),
    ],
    log: [],
    notices,
    overLimit: limit !== null && up.en.length > limit,
    length: up.en.length,
    limit,
  };
}

function pixai(p: Project, kb: KB, rc: TimelineCut, els: El[], checks: string[], base: any, svc?: Service): CutOutput {
  const c = p.cuts[rc.index];
  const ctx = cutContext(p, kb, rc.index);
  const refLines: string[] = [];
  const hasStart = !!c.startFrame?.assetId;
  const hasEnd = !!c.endFrame?.assetId;
  const extra = effectiveRefs(p, rc.index);
  const roleEn: Record<string, string> = { identity: 'character reference', outfit: 'outfit reference', background: 'background reference', style: 'art style reference', expression: 'expression reference' };
  if (extra.length) {
    // マルチリファレンス：@image1 から順に役割を明記
    let n = 1;
    if (hasStart) refLines.push(`@image${n++} is the starting composition.`);
    for (const r of extra) {
      const who = r.characterId ? p.characters.find((x) => x.id === r.characterId)?.nameEn : undefined;
      refLines.push(`@image${n++} is the ${roleEn[r.role] ?? 'reference'}${who ? ` for ${who}` : ''}.`);
    }
  }
  const prefix = refLines.length ? refLines.join(' ') + ' ' : '';
  // 区間指定（[0s-2s]: …）は対応が公式に確認できているので使う
  const beats = (c.beats ?? []).filter((b) => b.textEn?.trim());
  // セリフと併用するときは、区切りの秒も発話と同じ「生成クリップの先頭から」にそろえる
  const off = speechTimeOf(computeTimeline(p, kb), c.id)?.source === 'generate' ? rc.useIn ?? 0 : 0;
  const beatText = beats.map((b) => `[${ms(b.from + off)}s-${ms(b.to + off)}s]: ${b.textEn!.trim()}`).join(' ');
  const limit = limitOf(svc);
  const fit = fitFor(els, limit === null ? null : limit - beatText.length - 1, prefix);
  const text = (prefix + joinEn(fit.kept) + (beatText ? ' ' + beatText : '')).trim();
  const model = (svc?.models ?? []).find((m) => m.id === (p.output.pixaiModel || svc?.defaultModel));
  const settings = settingsMemo(p, rc, kb);
  settings.unshift(`モード：${extra.length ? 'マルチリファレンス（参照画像を @image で指定）' : hasEnd ? '開始・終了フレーム（First & Last Frames）' : '開始フレーム'}`);
  if (model) settings.unshift(`モデル：${model.nameJa}（初回は低コストのモデル・Basic・短い尺で試すのが公式ガイドの推奨）`);
  // モデルが音声に対応しているかと、送信時に選ぶ音声設定（Add Audio）は別のもの
  const speechSetting = pixaiAudioSetting(c, speechTimeOf(computeTimeline(p, kb), c.id));
  const audio = speechSetting ?? (rc.genAudio === 'use' ? '音声：利用者の指定に従う（SEのみ／セリフ）' : '音声：無音（Add Audio で「無音」を選ぶ）');
  const costs = (svc?.costs ?? []).map((x) => `・${x.value?.model} ${x.value?.sec}秒 ${x.value?.mode}：${x.value?.credits?.toLocaleString()}クレジット（確認日 ${x.checkedAt}）`);
  const sections: OutSection[] = [
    { id: 'prompt', label: '英語プロンプト（Prompt欄）', text, copy: true },
    { id: 'ja', label: '日本語の意味', text: fit.kept.map((e) => e.ja).join(''), copy: false },
    { id: 'settings', label: '設定メモ', text: [...settings, audio].join('\n'), copy: true },
    {
      id: 'precheck',
      label: '送信前チェック',
      text: [
        '・生成ボタンに表示されるクレジット数を確認した（送信時に消費・取り消し不可）',
        `・開始フレームの画像を選んだ${hasStart ? '' : '（まだ登録されていません）'}`,
        '・顔と手がはっきりした画像で、比率が出力と合っている',
        ctx.motions.length ? `・動きは${ctx.motions.length}つ（5秒なら1つ、多くて2つが公式ガイドの目安）` : '・動きがまだ選ばれていません（5秒なら1つ、多くて2つが公式ガイドの目安）',
      ].join('\n'),
      copy: false,
    },
    ...(costs.length ? [{ id: 'cost', label: 'クレジットの目安（公式で確認できた値のみ）', text: costs.join('\n'), copy: false }] : []),
    ...(checks.length ? [{ id: 'checks', label: '生成後の確認項目（本文には入れていない）', text: checks.map((x) => '・' + x).join('\n'), copy: true }] : []),
  ];
  return { ...base, sections, log: logOf(fit, els, svc), notices: [...commonNotices(svc), ...speechNotices(p, kb, computeTimeline(p, kb), rc.index)], overLimit: fit.overLimit, length: text.length, limit };
}

function museBrief(p: Project, kb: KB, rc: TimelineCut, els: El[], checks: string[], base: any): CutOutput {
  const c = p.cuts[rc.index];
  const svc = kb.serviceById.get('muse');
  const { chars } = cutContext(p, kb, rc.index);
  const aspect = resolveAspect(p);
  const files: string[] = [];
  const sf = frameName(p, c.startFrame?.assetId);
  const ef = frameName(p, c.endFrame?.assetId);
  if (sf) files.push(`・${sf}：開始フレーム（start_frame）。このカットの1コマ目の構図・画風・光`);
  if (ef) files.push(`・${ef}：終了フレーム（end_frame）。このカットの最後の状態`);
  for (const r of effectiveRefs(p, rc.index)) {
    const n = frameName(p, r.assetId);
    if (!n || n === sf || n === ef) continue;
    const a = p.assetRefs.find((x) => x.id === r.assetId);
    const who = r.characterId ? p.characters.find((x) => x.id === r.characterId)?.name?.trim() : '';
    files.push(`・${n}：${refRoleJa(r.role, a?.type)}${who ? `（対象：${who}）` : ''}。${REF_PURPOSE_JA[r.role] ?? '参照のために添付します'}。動画の1コマ目として使う素材ではありません`);
  }
  const st = speechTimeOf(computeTimeline(p, kb), c.id);
  const beatOff = st?.source === 'generate' ? rc.useIn ?? 0 : 0;
  // セリフは「生成の指示」に1回だけ書く（英語の参考には入れない）
  const jaText = els.map((e) => e.ja).join('') + (st?.source === 'generate' ? `${speechSentence(p, c, st.auto ? null : st.clipStart).ja}音楽なし。` : '');
  const enRef = p.output.museEnglishReference ? els.map((e) => e.en).join(' ') : '';
  const lines: string[] = [];
  lines.push(`# 動画制作の依頼（1カット）`, '', header(p), '');
  lines.push('## 制作サマリー');
  lines.push(`- 目的：${isSet(p.plan.appeal) ? p.plan.appeal.v : 'キャラクターの魅力が伝わる短い動画'}`);
  lines.push(`- 比率：${aspect}${aspect === '4:5' || aspect === '1:1' ? '（Museでの生成は未検証。生成後に編集で整形してください）' : ''}`);
  lines.push(`- 制作方式：${METHOD_JA[rc.method]}`);
  if (rc.method === 'video' && rc.G !== null) {
    lines.push(`- 生成尺：${rc.G}秒　完成尺：${rc.D}秒`);
    if (rc.G - rc.D > 1e-9) lines.push(`- 採用区間：生成クリップの${rc.useIn}〜${rc.useOut}秒を使ってください`);
  } else lines.push(`- 完成尺：${rc.D}秒`);
  const finalSize = kb.defaults.export.size[aspect]?.join('×') ?? '';
  const finalFps = kb.defaults.export.fps;
  lines.push(`- 完成品の納品形式：MP4（H.264＋AAC）、${finalSize}、${finalFps}fps（最終編集で変換。下の「解像度とフレームレート」を参照）`);
  lines.push(
    '',
    '## 解像度とフレームレート',
    '- 生成：動画生成モデルのネイティブ出力（そのモデルが生成できる解像度・fps）のまま生成してください。ネイティブ出力を超える解像度を、生成時に要求しないでください',
    '- 中間素材：生成したクリップの解像度とfpsを実測し、結果に記録してください',
    `- 最終編集・納品：完成品を ${finalSize}・${finalFps}fps に変換して納品してください`,
    '- アップスケーリング：生成時より大きい解像度に拡大した場合は「アップスケール」と明記し、元の解像度・拡大後の解像度・使った方法を報告してください。ネイティブの高解像度生成とは区別します',
  );
  lines.push('', '## 添付素材と役割', files.length ? files.join('\n') : '・（添付なし）');
  lines.push('', '## 生成の指示', jaText);
  if (c.beats?.length) lines.push('', '### 時間の区切り', ...c.beats.map((b) => `- ${ms(b.from + beatOff)}-${ms(b.to + beatOff)}秒：${b.textJa}`));
  if (enRef) lines.push('', `### 参考：英語の指示（意味は上の日本語と同じ${st?.source === 'generate' ? '。セリフは上にだけ書いてある' : ''}）`, enRef);
  if (!chars.length) lines.push('', '## 登場人物', '- なし（人物のいないカット）', '- 再生成を検討する条件：人物が描かれる、場所や物の形が大きく崩れる');
  for (const ch of chars) {
    lines.push('', chars.length > 1 ? `## キャラクター：${ch.name || '（名前未入力）'}` : '## キャラクター');
    if (chars.length === 1) lines.push(`- 名前：${ch.name || '（未入力）'}`);
    const keep = ch.mustKeep.filter((k) => k.text.trim());
    if (keep.length) lines.push(`- 変えてはいけない要素：${keep.map((k) => k.text.trim()).join('、')}`);
    lines.push(`- 許容できる変化：${valueOr(ch.allowedChanges, kb.defaults.allowedChanges).join('、')}`);
    lines.push(`- 再生成を検討する条件：${valueOr(ch.regenConditions, kb.defaults.regenConditions).join('、')}`);
  }
  if (st?.source === 'generate') {
    lines.push('', '## 音声', `- ${GEN_AUDIO_JA[rc.genAudio]}`, `- ${SPEECH_KIND_JA[c.speech!.kind]}：「生成の指示」にある文面を、一字も変えずに1回だけ話させてください。動画生成のプロンプトでは、話者の名前を書き、セリフを引用符で囲んでください`, '- 引用符の中は読み上げる内容です。画面の文字として描かせないでください', `- 発話の目安：クリップ内の${st.clipStart}〜${st.clipEnd}秒${st.auto ? '（時刻の指定なし。採用区間の目安）' : ''}。実際の発話時刻を結果に書いてください`);
    const v = voiceOf(p, c);
    const notes = c.speech!.legacyNotes ? [] : [englishOnly(v.note.text), englishOnly(c.speech!.deliveryEn)].filter(Boolean);
    if (notes.length) lines.push(`- 声と話し方の補足（英語のまま渡します）：${notes.join('／')}`);
    if (hasVoiceSpec(v) || notes.length) lines.push(`- 声の指定は希望です。${VOICE_CAUTION_JA}`);
  } else lines.push('', '## 音声', `- ${GEN_AUDIO_JA[rc.genAudio]}。生成直後のクリップには、無音を指示しても音声が付くことがあるため、納品前に確認してください`);
  if (st?.source === 'post')
    lines.push('', '## 編集で重ねる音声（生成プロンプトには書かない）', `- ${SPEECH_KIND_JA[c.speech!.kind]}（${speakerJa(p, c)}）：${quoteJa(oneLine(c.speech!.text))}`, `- このカットの開始から${st.inStart}〜${st.inEnd}秒${st.auto ? '（時刻の指定なし。目安）' : ''}。音声ファイルは利用者が別に用意します`, '- 上の「音声」は生成クリップの音声の扱いで、この音声とは別です');
  const sub = subtitleOf(p, c.id);
  if (sub) {
    const tl = computeTimeline(p, kb);
    const r = tl.telops[p.telops.indexOf(sub)];
    const from = tl.cuts[rc.index].start;
    lines.push('', '## 字幕（編集で載せる。映像の中には描かせない）', `- ${quoteJa(oneLine(r.text))}：このカットの開始から${ms(r.start - from)}〜${ms(r.end - from)}秒。位置とスタイルは編集指示書のとおり`);
  }
  lines.push('', '## 試行と費用');
  lines.push(`- 最大試行回数：${rc.maxAttempts}回。これは試行回数の上限であり、自動で再生成してよいという許可ではありません。再生成する前に、崩れた箇所と理由を伝えて利用者の確認を取ってください`);
  lines.push(`- 上限に達しても条件を満たさない場合：${rc.fallback === 'still' ? '開始フレームを使った静止画演出（ゆっくりしたズーム等）への差し替えを提案してください' : rc.fallback === 'drop' ? 'このカットは使わない前提で報告してください' : '差し替えは行わず、結果を報告してください'}`);
  lines.push('- 有料サービスの利用やクレジット消費を伴う生成は、この依頼とは別に利用者の承認が必要です。承認なしに実行しないでください');
  if (checks.length) lines.push('', '## 生成後の確認項目', ...checks.map((x) => `- ${x}`));
  lines.push('', '## 禁止事項', '- 生成動画の中に文字を描かせない（タイトル・テロップは編集で載せる）', '- 確認していない素材や情報を、確認したと書かない', '- 未検証の効果を断定しない', '- アップスケールした映像を、高解像度で生成したと報告しない');
  lines.push('', '## 完成条件', `- 尺・比率・完成品の解像度とfps・音声の扱いが上記のとおりであること（数値で確認してください）`, '- 動きの自然さと音の最終判断は利用者が行います。フレーム抽出の結果を添えて報告してください');
  lines.push('', '## 結果の返し方', '次の形のJSONで返してください（工房に制作結果を記録するための形式です）。', '```json', JSON.stringify({ format: 'video-prompt-studio/result-log', version: 1, projectId: p.id, revision: p.revision, service: 'muse', reportedAt: 'ISO8601', entries: [{ cutId: c.id, attempt: 1, method: rc.method, model: 'Muse Video', outcome: 'adopted | rejected | retry | replaced', reason: '', issues: [], fileName: '', generated: { width: 0, height: 0, fps: 0 }, delivered: { width: 0, height: 0, fps: 0, upscaled: false, upscaleMethod: '' } }] }, null, 2), '```');
  lines.push('', '## 生成できない環境だった場合', '- 動画生成が使えない場合は、PIXAI向けのプロンプトへの切り替えか、静止画演出での納品を利用者に提案してください');
  const text = lines.join('\n');
  return {
    ...base,
    sections: [{ id: 'brief', label: 'Museへの制作指示書', text, copy: true }],
    log: els.some((e) => e.untranslated) ? [] : [],
    notices: [...(svc?.noticesJa ?? []), ...(svc?.basisNoteJa ? [svc.basisNoteJa] : []), ...speechNotices(p, kb, computeTimeline(p, kb), rc.index)],
    overLimit: false,
    length: text.length,
    limit: null,
  };
}

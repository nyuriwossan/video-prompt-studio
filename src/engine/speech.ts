// セリフ・ナレーション（v0.4.0）：生成プロンプトの文、設定メモ、編集指示、注意。
// - 発話内容は原文のまま、1つのプロンプトに1回だけ書く（Muse Video 2 公式ガイド：話者を書く・引用符で囲む・1回だけ）。
// - 後編集で重ねる音声は、生成プロンプトには一切書かない（制作メモが映像に出ることがある、と公式ガイドが注意している）。
// - 時刻は computeTimeline() の speeches だけを使う。
import type { KB } from '../data/kb';
import type { Cut, Project, Speech, SpeechLang, Telop } from '../model/types';
import { computeTimeline, hasSpeech, ms, speechSupport, speechWindow, type Issue, type SpeechTime, type Timeline } from '../model/timeline';
import { auto, isSet, uid } from '../model/defaults';
import { labelEn, labelJa } from './elements';
import { deliveryAdv, deliveryInJa, hasVoiceSpec, resolveVoice, speedEn, speedJa, VOICE_CAUTION_JA, voiceConflicts, voicePhraseEn, voicePhraseJa, voiceSpecJa, type ResolvedVoice } from './voice';

export const SPEECH_KIND_JA = { line: 'セリフ', narration: 'ナレーション' } as const;
export const SOURCE_JA = { generate: '動画と一緒に生成する', post: '別に用意した音声を後編集で重ねる' } as const;
export const LANGS: { v: SpeechLang; ja: string; en: string }[] = [
  { v: 'ja', ja: '日本語', en: 'Japanese' },
  { v: 'en', ja: '英語', en: 'English' },
  { v: 'zh', ja: '中国語', en: 'Chinese' },
  { v: 'ko', ja: '韓国語', en: 'Korean' },
  { v: 'other', ja: 'その他', en: '' },
];
const langJa = (l: SpeechLang) => LANGS.find((x) => x.v === l)!.ja;
const langEn = (l: SpeechLang) => LANGS.find((x) => x.v === l)!.en;

const JA = /[\u3040-\u30ff\u3400-\u9fff]/;
/** 英語の補足。日本語が混じるものは、読み上げられる恐れがあるためプロンプトに入れない（注意で知らせる） */
export const englishOnly = (t?: string) => (t?.trim() && !JA.test(t) ? t.trim().replace(/[.。]+$/, '') : '');

/** 原文を引用符で囲む。原文の文字は変えない（原文に " があれば “ ” を、「 があれば『 』を使う） */
export function quoteEn(t: string): string {
  const x = t.trim();
  return x.includes('"') ? `“${x}”` : `"${x}"`;
}
export function quoteJa(t: string): string {
  const x = t.trim();
  return /[「」]/.test(x) ? `『${x}』` : `「${x}」`;
}
/** 1行にして見せる形（一覧用）。正確な原文は speech.csv とプロンプトにある */
export const oneLine = (t: string) => t.trim().replace(/\r?\n/g, '（改行）');

/** 話者。セリフで未選択のときは、映る人物が1人ならその人 */
export function speakerOf(p: Project, c: Cut) {
  const s = c.speech!;
  const id = s.speakerId ?? (s.kind === 'line' && c.subjects.length === 1 ? c.subjects[0] : undefined);
  return p.characters.find((x) => x.id === id);
}
/** そのキャラクターが話すカット（1から数えた番号） */
export const cutsWithSpeaker = (p: Project, charaId: string): number[] => p.cuts.flatMap((c, i) => (c.speech && speakerOf(p, c)?.id === charaId ? [i + 1] : []));
export function speakerJa(p: Project, c: Cut): string {
  const ch = speakerOf(p, c);
  if (c.speech!.kind === 'narration') return ch ? `${labelJa(p, ch)}（画面外の声）` : '画面外の語り手';
  return ch ? labelJa(p, ch) : '話者（未指定）';
}
/** そのカットで使われる声（キャラクター設定の引き継ぎを含む） */
export const voiceOf = (p: Project, c: Cut): ResolvedVoice => resolveVoice(c.speech!, speakerOf(p, c));
export function deliveryJa(p: Project, c: Cut): string {
  const v = voiceOf(p, c);
  return [...deliveryInJa(v), c.speech!.deliveryEn?.trim(), v.note.text ? `声：${v.note.text}` : ''].filter(Boolean).join('、');
}
const cap = (t: string) => t[0].toUpperCase() + t.slice(1);
/** 引用のすぐ後に句点を補うか（原文の終わりに句読点があれば補わない） */
const endEn = (t: string) => (/[.!?。！？…]$/.test(t.trim()) ? '' : '.');

/** 「話者が話す」文。atSec は、そのプロンプトの中での開始の目安（時刻を指定したときだけ） */
export function speechSentence(p: Project, c: Cut, atSec: number | null): { en: string; ja: string } {
  const s = c.speech!;
  const ch = speakerOf(p, c);
  const v = voiceOf(p, c);
  const pace = speedEn(v);
  const how = [[deliveryAdv(v), pace && `at ${pace}`].filter(Boolean).join(' '), englishOnly(s.deliveryEn)].filter(Boolean).join(', ');
  const lang = langEn(s.lang) ? `in ${langEn(s.lang)}` : '';
  const tail = [how, lang].filter(Boolean).join(' ');
  const howJa = [voicePhraseJa(v), ...deliveryInJa(v), speedJa(v)].filter(Boolean).join('、');
  // 声の説明。ナレーションの自由入力は、v0.4.0 のデータでは出していなかったので、そのまま出さない
  const voice = [voicePhraseEn(v), s.kind === 'narration' && s.legacyNotes ? '' : englishOnly(v.note.text)].filter(Boolean).join(', ');
  const withVoice = voice ? `, with ${voice},` : '';
  const says = `${tail ? ` ${tail}` : ''}, ${quoteEn(s.text)}${endEn(s.text)}`;
  const at = atSec !== null ? `Around ${atSec} seconds, ` : '';
  const atJa = atSec !== null ? `約${atSec}秒から、` : '';
  const jaTail = `${howJa ? `${howJa}、` : ''}${s.lang === 'other' ? '' : `${langJa(s.lang)}で`}${quoteJa(s.text)}と話す。`;
  if (s.kind === 'narration') {
    const who = ch ? `${labelEn(p, ch)}'s voice, off-screen${withVoice || ','}` : `an off-screen narrator${withVoice}`;
    const en = at + (at ? who : cap(who)) + ' says' + says + (c.subjects.length ? ' Everyone on screen stays silent with a closed mouth.' : '');
    return { en, ja: `${atJa}${ch ? `${labelJa(p, ch)}の声が画面の外から` : '画面の外の語り手が'}、${jaTail}${c.subjects.length ? '画面に映る人物は、口を閉じたまま話さない。' : ''}` };
  }
  const who = ch ? labelEn(p, ch) : 'the character';
  return { en: at + (at ? who : cap(who)) + withVoice + ' says' + says, ja: `${atJa}${ch ? labelJa(p, ch) : '人物'}が、${jaTail}` };
}

/** PIXAI の公式書式：声の特徴、感情、引用符で囲んだセリフ（その言語の文字で書く） */
export function speechPixai(p: Project, c: Cut, t: SpeechTime): string {
  const s = c.speech!;
  const ch = speakerOf(p, c);
  const who = s.kind === 'narration' ? (ch ? `${labelEn(p, ch)} off-screen` : 'off-screen narrator') : ch ? labelEn(p, ch) : '';
  const v = voiceOf(p, c);
  const head = ['Voice line', who, voicePhraseEn(v), englishOnly(v.note.text), ...v.delivery.map((d) => d.en), speedEn(v).replace(/^an? /, ''), englishOnly(s.deliveryEn)].filter(Boolean).join(', ');
  const seg = t.auto || t.clipStart === null ? '' : `[${t.clipStart}s-${t.clipEnd}s]: `;
  return `${seg}${head}: ${quoteEn(s.text)}`;
}

/** そのカットのセリフの時刻（発話内容がなければ undefined） */
export const speechTimeOf = (tl: Timeline, cutId: string) => tl.speeches.find((x) => x.cutId === cutId);
/** 動画と一緒に生成するセリフがあるか */
export const generatesSpeech = (tl: Timeline, cutId: string) => speechTimeOf(tl, cutId)?.source === 'generate';

const BLOCK_JA = {
  method: '動画を生成しないカットのため',
  service: '出力先のサービスは音声を生成しないとされるため',
  lang: '出力先のサービスで、この言語の音声生成を確認できていないため',
} as const;
export const blockedJa = (t: SpeechTime) => (t.blocked ? BLOCK_JA[t.blocked] : '');

/** 出力先のサービスの対応状況（セリフのあるカットの出力に付ける） */
export function speechSupportJa(p: Project, kb: KB): string {
  const s = speechSupport(p, kb);
  const basis = { official: '公式', official_snippet: '公式の抜粋', provider_reported: '提供元の報告', experiment: '実験', environment: '環境で確認', third_party: '事前調査・第三者', unknown: '' }[s.basis];
  const head = s.supported === true ? `セリフの音声生成：対応（${basis}）` : s.supported === false ? `セリフの音声生成：非対応とされる（${basis}）` : 'セリフの音声生成：未確認';
  return `${s.modelJa ? `${s.modelJa}　` : ''}${head}。${s.noteJa ? `${s.noteJa}。` : ''}`;
}
export function speechNotices(p: Project, kb: KB, tl: Timeline, i: number): string[] {
  const t = speechTimeOf(tl, p.cuts[i].id);
  if (!t) return [];
  if (t.source === 'post') return ['このカットの音声は後編集で重ねます。生成プロンプトには入れていません（文面と時刻は編集指示書にあります）。'];
  return [speechSupportJa(p, kb), 'セリフ付きの生成は、工房の実践検証ではまだ試していません（未検証）。話し方の書き方は工房の設計案です。', ...(hasVoiceSpec(voiceOf(p, p.cuts[i])) ? [VOICE_CAUTION_JA] : [])];
}

/** 設定メモに足す行 */
export function speechMemo(p: Project, c: Cut, t: SpeechTime | undefined): string[] {
  if (!t) return [];
  const s = c.speech!;
  const k = SPEECH_KIND_JA[s.kind];
  if (t.source === 'post') return [`${k}：後編集で重ねる（生成プロンプトには入れていない。生成音声の設定とは別）`];
  return [`${k}：動画と一緒に生成する（${langJa(s.lang)}・${speakerJa(p, c)}）${t.clipStart !== null ? `。クリップ内の${t.clipStart}〜${t.clipEnd}秒${t.auto ? '（時刻の指定なし。採用区間の目安）' : ''}` : ''}`, ...(voiceSpecJa(voiceOf(p, c)) ? [`声の指定：${voiceSpecJa(voiceOf(p, c))}（未検証。同じ声になる保証はない）`] : [])];
}
/** PIXAI の音声設定（Add Audio）。モデルの対応とは別の、送信時に選ぶ設定 */
export function pixaiAudioSetting(c: Cut, t: SpeechTime | undefined): string | null {
  if (t?.source !== 'generate') return null;
  const code: Record<string, string> = { ja: 'JA', en: 'EN', zh: 'ZH', ko: 'KO' };
  return `音声設定（Add Audio）：${langJa(c.speech!.lang)}（${code[c.speech!.lang] ?? '—'}）を選ぶ`;
}

/** 生成後の確認項目 */
export function speechChecks(p: Project, c: Cut, t: SpeechTime | undefined): string[] {
  if (t?.source !== 'generate') return [];
  return [
    'セリフが原文どおりに発音されているか（読み違い・言い直し・繰り返しがないか）',
    `発話が採用区間（クリップの${ms(t.clipStart! - t.inStart)}秒から使う）に収まっているか。実際の時刻を記録し、字幕を合わせ直す`,
    c.speech!.kind === 'line' ? `${speakerJa(p, c)}の口の動きが合い、ほかの人物が話していないか` : '画面に映る人物の口が動いていないか',
    '音楽や、画面の中の文字が入っていないか',
    ...(hasVoiceSpec(voiceOf(p, c)) ? ['声の高さ・声質・年齢感・速さが希望に近いか（指定が効くかは未検証）'] : []),
  ];
}

// ---------------- 編集指示 ----------------

/** 編集指示書の「セリフ・ナレーション」 */
export function speechEditLines(p: Project, tl: Timeline): string[] {
  if (!tl.speeches.length) return [];
  const L = ['## セリフ・ナレーション'];
  for (const t of tl.speeches) {
    const c = p.cuts[t.index];
    const s = c.speech!;
    const how = deliveryJa(p, c);
    const spec = voiceSpecJa(voiceOf(p, c));
    L.push('', `### カット${t.index + 1}：${SPEECH_KIND_JA[s.kind]}（${speakerJa(p, c)}）`);
    L.push(`- 文面：${quoteJa(oneLine(s.text))}（${langJa(s.lang)}）${how ? `　話し方：${how}` : ''}`);
    if (spec) L.push(`- 声の希望：${spec}（${t.source === 'generate' ? '生成プロンプトに書いた希望' : '録音や読み上げ音声を選ぶときの目安'}。同じ声になる保証はない）`);
    L.push(`- 完成映像での時刻：${t.start}〜${t.end}秒${t.auto ? '（時刻の指定なし。カット全体を目安にした値）' : ''}`);
    if (t.source === 'generate') {
      const mode = tl.cuts[t.index].genAudio;
      L.push(`- 音声：生成クリップの音声（クリップ内の${t.clipStart}〜${t.clipEnd}秒）。${mode === 'use' ? '残して使う' : mode === 'replace' ? '生成音声は除去し、別に用意した声に差し替える（口の動きに合わせる）' : '生成音声を除去する設定のため、声は残らない'}`);
    } else L.push(`- 音声：別に用意した音声ファイルを重ねる（利用者が用意する）。生成クリップの音声の扱い（カット表の「生成音声」）とは別${t.blocked ? `。${blockedJa(t)}、後編集に回している` : ''}`);
  }
  L.push('', '- 時刻は設計上の目安。生成した音声や録音の実際の長さを確かめてから、音声・字幕・BGMを下げる区間を合わせる');
  if (tl.speeches.some((t) => t.source === 'generate')) L.push('- 生成クリップの声と環境音は1本の音声になっている。声だけを取り出せるとは限らない');
  return L;
}

/** BGMを下げる区間（完成映像の秒）。重なる区間はまとめる。声が残らないカットは含めない */
export function duckRanges(tl: Timeline): { start: number; end: number; cuts: number[] }[] {
  const xs = tl.speeches
    .filter((t) => t.source === 'post' || tl.cuts[t.index].genAudio !== 'remove')
    .filter((t) => t.end > t.start)
    .map((t) => ({ start: t.start, end: t.end, cuts: [t.index + 1] }))
    .sort((a, b) => a.start - b.start);
  const out: typeof xs = [];
  for (const x of xs) {
    const last = out[out.length - 1];
    if (last && x.start <= last.end + 1e-9) {
      last.end = Math.max(last.end, x.end);
      last.cuts.push(...x.cuts);
    } else out.push(x);
  }
  return out;
}

export const SPEECH_CSV_HEAD = ['project_id', 'revision', 'cut_no', 'cut_id', 'kind', 'speaker', 'text', 'lang', 'delivery', 'voice_source', 'start_sec', 'end_sec', 'timing', 'clip_start_sec', 'clip_end_sec', 'gen_audio', 'subtitle', 'voice'];
export function speechRows(p: Project, tl: Timeline): unknown[][] {
  return tl.speeches.map((t) => {
    const c = p.cuts[t.index];
    const s = c.speech!;
    const tc = tl.cuts[t.index];
    return [p.id, p.revision, t.index + 1, c.id, s.kind, speakerJa(p, c), s.text.trim(), s.lang, deliveryJa(p, c), t.source, t.start, t.end, t.auto ? 'estimate' : 'specified', t.source === 'generate' ? t.clipStart : '', t.source === 'generate' ? t.clipEnd : '', tc.method === 'video' ? tc.genAudio : '', subtitleOf(p, c.id) ? 'yes' : 'no', voiceSpecJa(voiceOf(p, c))];
  });
}

// ---------------- 編集操作 ----------------

export const subtitleOf = (p: Project, cutId: string): Telop | undefined => p.telops.find((t) => t.speechOf === cutId);

/** セリフを変える。連動している字幕の控え（text）もそろえる */
export function editSpeech(d: Project, cutId: string, fn: (s: Speech) => void): void {
  const c = d.cuts.find((x) => x.id === cutId);
  if (!c?.speech) return;
  fn(c.speech);
  const t = subtitleOf(d, cutId);
  if (t && !t.manual?.includes('text')) t.text = c.speech.text;
}
/** 種類を変える。「なし」にすると、連動している字幕も外す */
export function setSpeechKind(d: Project, cutId: string, kind: Speech['kind'] | undefined): void {
  const c = d.cuts.find((x) => x.id === cutId);
  if (!c) return;
  if (!kind) {
    delete c.speech;
    d.telops = d.telops.filter((t) => t.speechOf !== cutId);
    return;
  }
  if (c.speech) {
    c.speech.kind = kind;
    // セリフの話者は映る人物だけ。ナレーションの声の主は引き継がない
    if (kind === 'line' && c.speech.speakerId && !c.subjects.includes(c.speech.speakerId)) delete c.speech.speakerId;
  } else c.speech = { kind, source: auto(), text: '', lang: 'ja', delivery: [] };
}
/** 字幕に入れる／外す */
export function setSubtitle(d: Project, kb: KB, cutId: string, on: boolean): void {
  const cur = subtitleOf(d, cutId);
  if (!on) {
    d.telops = d.telops.filter((t) => t.speechOf !== cutId);
    return;
  }
  const c = d.cuts.find((x) => x.id === cutId);
  if (cur || !c?.speech) return;
  const w = defaultWindow(d, kb, cutId);
  d.telops.push({ id: uid('tl'), kind: 'subtitle', speechOf: cutId, anchorCutId: cutId, text: c.speech.text, startSec: w.lo, endSec: w.hi, position: 'lower_safe', offsetPct: 0, styleId: auto() });
}
function defaultWindow(d: Project, kb: KB, cutId: string) {
  const tl = computeTimeline(d, kb);
  return speechWindow(tl.cuts, tl.cuts.findIndex((x) => x.id === cutId), tl.opening?.sec ?? 0, kb.defaults.telop?.insetSec ?? 0.3);
}
/** 字幕の文面・時間を手で直す。直した項目だけ連動を止める */
export function editSubtitle(d: Project, kb: KB, telopId: string, patch: { text?: string; start?: number; end?: number }): void {
  const t = d.telops.find((x) => x.id === telopId);
  if (!t?.speechOf) return;
  const mark = (k: 'text' | 'time') => (t.manual = [...new Set([...(t.manual ?? []), k])]);
  if (patch.text !== undefined) {
    t.text = patch.text;
    mark('text');
  }
  if (patch.start !== undefined || patch.end !== undefined) {
    if (!t.manual?.includes('time')) {
      // 連動中の値から始める
      const st = speechTimeOf(computeTimeline(d, kb), t.speechOf);
      if (st) [t.startSec, t.endSec] = [st.inStart, st.inEnd];
    }
    if (patch.start !== undefined) t.startSec = ms(patch.start);
    if (patch.end !== undefined) t.endSec = ms(patch.end);
    mark('time');
  }
}
/** セリフに合わせ直す（文面も時間も連動に戻す） */
export function relinkSubtitle(d: Project, telopId: string): void {
  const t = d.telops.find((x) => x.id === telopId);
  if (!t?.speechOf) return;
  delete t.manual;
  t.text = d.cuts.find((c) => c.id === t.speechOf)?.speech?.text ?? t.text;
}
/** 時刻の指定を始める・やめる */
export function setSpeechTiming(d: Project, kb: KB, cutId: string, on: boolean): void {
  const c = d.cuts.find((x) => x.id === cutId);
  if (!c?.speech) return;
  if (!on) delete c.speech.timing;
  else {
    const w = defaultWindow(d, kb, cutId);
    c.speech.timing = { start: w.lo, end: w.hi };
  }
}

// ---------------- 注意（どれも出力を止めない） ----------------

/** 日本語の発話の長さの目安（1秒あたりの文字数）。個人差があるため、参考の表示にだけ使う */
export const JA_CHARS_PER_SEC = 5;

export function speechIssues(p: Project, kb: KB, tl: Timeline): Issue[] {
  const out: Issue[] = [];
  p.cuts.forEach((c, i) => {
    const s = c.speech;
    if (!s) return;
    const tc = tl.cuts[i];
    const k = SPEECH_KIND_JA[s.kind];
    const add = (level: Issue['level'], code: string, msg: string, options?: string[]) => out.push({ level, code, cutId: c.id, msg: `カット${i + 1}：${msg}`, options });
    if (!hasSpeech(c)) {
      add('warning', 'SPEECH_EMPTY', `${k}の発話内容が空です。出力には入れていません。`, ['発話内容を入力する', '「セリフなし」にする']);
      return;
    }
    const t = speechTimeOf(tl, c.id)!;
    if (s.kind === 'line') {
      const ch = speakerOf(p, c);
      if (!ch) add('warning', 'SPEECH_NO_SPEAKER', c.subjects.length ? '話者が選ばれていません。だれのセリフか、プロンプトで名指しできません。' : '映る人物がいないため、セリフの話者がいません。', c.subjects.length ? ['「話者」で人物を選ぶ'] : ['「映る人物」でキャラクターを選ぶ', '画面外の声なら「ナレーション」にする']);
      else if (!c.subjects.includes(ch.id)) add('warning', 'SPEECH_NOT_IN_CUT', `話者の「${labelJa(p, ch)}」が、このカットに映っていません。`, [`「映る人物」に${labelJa(p, ch)}を加える`, '画面外の声なら「ナレーション」にする']);
    }
    // 時刻：カットの範囲＝採用区間
    if (t.inEnd <= t.inStart || t.inStart < -1e-9 || t.inEnd > tc.D + 1e-9)
      add('warning', 'SPEECH_RANGE', `発話の時刻（${t.inStart}〜${t.inEnd}秒）が、カットの範囲（0〜${tc.D}秒）${tc.method === 'video' ? `・生成クリップの採用区間（${tc.useIn}〜${tc.useOut}秒）` : ''}に収まっていません。`, ['発話の開始・終了を直す', 'カットの尺を延ばす']);
    else if (!t.auto) {
      const w = speechWindow(tl.cuts, i, tl.opening?.sec ?? 0, 0);
      if (t.inStart < w.lo - 1e-9 || t.inEnd > w.hi + 1e-9) add('warning', 'SPEECH_TRANSITION', `発話の時刻（${t.inStart}〜${t.inEnd}秒）が、転換やフェードに重なります（重ならないのは${w.lo}〜${w.hi}秒）。声が前後のカットと混ざったり、字幕が見えにくくなったりすることがあります。`, [`発話を${w.lo}〜${w.hi}秒の間にする`, '転換を「カット」にする']);
    }
    if (t.blocked) {
      const explicit = isSet(s.source);
      add(explicit ? 'warning' : 'info', 'SPEECH_BLOCKED', `${blockedJa(t)}、${k}は生成プロンプトに入れず、後編集で重ねる音声として扱います。`, t.blocked === 'method' ? ['制作方式を「動画生成」にする', '音声を別に用意する'] : ['音声を別に用意する', '音声生成に対応した出力先を選ぶ']);
    }
    if (t.source === 'generate' && tc.genAudio === 'remove') add('warning', 'SPEECH_MUTED', '「生成された音声」が「除去する」のため、生成したセリフの声が完成映像に残りません。', ['「生成された音声」をお任せか「そのまま使う」にする', '声を別に用意するなら「後編集で重ねる」にする']);
    if (t.source === 'generate' && tc.genAudio === 'replace') add('info', 'SPEECH_REPLACED', '生成したセリフの声は除去し、別の音源に差し替える設定です。口の動きだけを使って声を当てるときの設定です。', ['生成した声を使うなら「そのまま使う」にする']);
    if (t.source === 'post' && tc.method === 'video' && tc.genAudio === 'use') add('info', 'SPEECH_DOUBLE', `後編集で${k}を重ねますが、生成された音声も「そのまま使う」設定です。両方の音が聞こえます。`, ['「生成された音声」を「除去する」にする', '環境音として残すなら、このままでよい']);
    if (t.source === 'post' && s.kind === 'line' && tc.method === 'video') add('info', 'SPEECH_POST_LINE', 'セリフの声を後編集で重ねます。プロンプトでは話さない指示になるため、口の動きは合いません。', ['口の動きも合わせたいときは「動画と一緒に生成する」にする']);
    if (s.lang === 'ja' && t.inEnd > t.inStart) {
      const n = s.text.replace(/[\s、。，．,.!?！？「」『』（）()…・]/g, '').length;
      const sec = ms(t.inEnd - t.inStart);
      if (n / JA_CHARS_PER_SEC > sec + 1e-9) add('info', 'SPEECH_LONG', `発話の区間（${sec}秒）に対して、文面が${n}字あります。1秒${JA_CHARS_PER_SEC}字で読むと約${Math.ceil((n / JA_CHARS_PER_SEC) * 10) / 10}秒です。話す速さには個人差があるため、参考としての表示です。`, ['文を短くする', 'カットの尺を延ばす', '速く話す想定なら、このままでよい']);
    }
    const v = voiceOf(p, c);
    if ([s.deliveryEn, v.note.text].some((x) => x && JA.test(x))) add('warning', 'SPEECH_NOTE_JA', '話し方の補足か声の特徴に日本語が入っています。読み上げられる恐れがあるため、プロンプトには入れていません。', ['英語で書く', '「声の詳細」の選択肢を使う']);
    const conf = voiceConflicts(v);
    if (conf.length) add('info', 'VOICE_CONFLICT', `声の指定に、食い違いそうな組み合わせがあります：${conf.join('、')}。工房の判断による参考の表示で、出力はそのまま行います。`, ['どちらかを外す', '意図した組み合わせなら、このままでよい']);
    if (v.withheld.length) add('warning', 'VOICE_WITHHELD', `年齢感が「${v.items.age.words.map((x) => x.ja).join('・')}」のため、${v.withheld.map((x) => `「${x.ja}」`).join('')}は出力に入れていません。`, ['別の語を選ぶ', '年齢感を大人にする']);
    if (s.legacyNotes && t.source === 'generate' && (p.output.target === 'muse' || (s.kind === 'narration' && s.voiceEn && p.output.target !== 'pixai'))) add('info', 'VOICE_LEGACY_NOTE', 'v0.4.0 で書いた自由入力（声の特徴・話し方の補足）の一部は、以前と同じく、この出力先の文には入れていません。', ['このカットの声の設定を編集すると、入るようになる', '今までの出力を保つなら、このままでよい']);
    const text = s.text.trim();
    if (text.length >= 4 && [c.freeJa, c.freeEn, ...(c.beats ?? []).flatMap((b) => [b.textJa, b.textEn])].some((x) => x?.includes(text))) add('warning', 'SPEECH_DUP', `自由入力か時間の区切りにも、同じ${k}が書かれています。公式ガイド（Muse Video 2）は、同じセリフを1回だけ書くよう求めています。`, ['自由入力のほうを消す']);
    // 字幕：手で直した時間が発話とずれていないか
    const sub = subtitleOf(p, c.id);
    const r = sub && tl.telops[p.telops.indexOf(sub)];
    if (sub?.manual?.includes('time') && r && (Math.abs(r.start - t.start) > 0.5 || Math.abs(r.end - t.end) > 0.5)) add('info', 'SUBTITLE_OFFSET', `字幕の時間（${r.start}〜${r.end}秒）を手で変えてあり、発話の時刻（${t.start}〜${t.end}秒）と0.5秒以上ずれています。`, ['「セリフに合わせ直す」を押す', '意図したずれなら、このままでよい']);
  });
  return out;
}

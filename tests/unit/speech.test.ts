// セリフ・ナレーション、字幕の連動、時刻の整合、演出スタイルとの併用、ZIP（v0.4.0）
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { strFromU8 } from 'fflate';
import { set, isSet } from '../../src/model/defaults';
import { migrateProject } from '../../src/model/migrate';
import { computeTimeline, ms } from '../../src/model/timeline';
import { outputCut } from '../../src/engine/output';
import { allUnitPrompts, editSpec, productionDocs, studioPlan, consultText } from '../../src/engine/production';
import { checkProject } from '../../src/engine/checks';
import { applyPreset, duplicateCutAt, replaceLoss, fitToTotal } from '../../src/engine/compose';
import { overlayStyle, releaseStyle } from '../../src/engine/style';
import { DELIVERIES, duckRanges, editSpeech, editSubtitle, relinkSubtitle, setSpeechKind, setSpeechTiming, setSubtitle, subtitleOf } from '../../src/engine/speech';
import { exportProductionZip, exportProductionSplit } from '../../src/storage/production';
import { exportProjectZip, importProjectZip } from '../../src/storage/archive';
import { unpack } from '../../src/storage/bundle';
import type { Project, Speech } from '../../src/model/types';
import { duo } from './duo';
import { kb as loadKb } from './helpers';

const kb = loadKb();
const TARGETS = kb.services.map((s) => s.id);
const say = (p: Project, i: number, kind: Speech['kind'], text: string, more: Partial<Speech> = {}) => {
  setSpeechKind(p, p.cuts[i].id, kind);
  editSpeech(p, p.cuts[i].id, (s) => Object.assign(s, { text }, more));
};
const codes = (p: Project) => checkProject(p, kb).filter((i) => /^(SPEECH|SUBTITLE|TELOP)/.test(i.code)).map((i) => `${i.level}:${i.code}`);
const count = (s: string, x: string) => s.split(x).length - 1;
const promptOf = (p: Project, i: number, t: string) => {
  p.output.target = t;
  const o = outputCut(p, kb, i);
  return o.sections.find((s) => s.id === 'prompt' || s.id === 'brief')!.text;
};

describe('生成プロンプトへの反映', () => {
  it('原文は一字も変わらず、どの出力先のプロンプトにも1回だけ出る。音声なしとされるサービスには出ない', () => {
    for (const text of ['ただいま。', '「また明日」って、言ったのに…！', '一行目\n二行目', 'He said "go" — 行こう', '100%の力で、A&Bを🔥']) {
      const p = duo([{}]);
      say(p, 0, 'line', text, { delivery: ['quiet'] });
      for (const t of TARGETS) {
        const prompt = promptOf(p, 0, t);
        const n = kb.serviceById.get(t)!.speech!.value === false ? 0 : 1;
        expect(count(prompt, text), `${t}: ${text}`).toBe(n);
        if (n && t !== 'muse') expect(prompt, t).not.toMatch(/No speech|台詞なし/);
      }
    }
  });
  it('Muse Video 2 は公式ガイドの形（話者・引用符・1回）、PIXAI は公式の形（声の特徴、感情：セリフ）', () => {
    const p = duo([{}]);
    say(p, 0, 'line', 'ただいま。', { delivery: ['quiet'], voiceEn: 'a soft voice' });
    expect(promptOf(p, 0, 'muse_video_2_api')).toContain('Teo, with a soft voice, says quietly in Japanese, "ただいま。"');
    expect(promptOf(p, 0, 'muse_video_2_api')).toMatch(/\nNo music\.$/);
    expect(promptOf(p, 0, 'pixai')).toContain('Voice line, Teo, a soft voice, quiet: "ただいま。"');
    const brief = promptOf(p, 0, 'muse');
    expect(brief).toContain('セオが、小さな声で、日本語で「ただいま。」と話す');
    expect(brief).toContain('引用符の中は読み上げる内容です');
  });
  it('まとめて生成：該当するショットの中にだけ書き、ほかのショットには「話さない」と書く。時刻はクリップの先頭からの秒', () => {
    const p = duo([{ genUnitId: 'g', genSec: set(12), useIn: set(0.5) }, { genUnitId: 'g' }]);
    say(p, 1, 'line', '行こう。', { timing: { start: 1, end: 2 } });
    const en = allUnitPrompts(p, kb)[0].en;
    expect(en).toContain('Shot 1 (0.5-5.5 s)');
    expect(en).toContain('Shot 2 (5.5-10.5 s)');
    expect(en).toMatch(/Shot 1[^\n]*\nNo speech in this shot\.\nShot 2[^\n]*\nAround 6\.5 seconds, Teo says in Japanese, "行こう。"/);
    expect(count(en, '行こう。')).toBe(1);
  });
  it('時間の区切りと併用しても、秒の基準がそろう（どちらも生成クリップの先頭から）', () => {
    const p = duo([{ genSec: set(8), useIn: set(1), beats: [{ from: 0, to: 2, textJa: '振り向く', textEn: 'turns around' }] }]);
    say(p, 0, 'line', 'ただいま。', { timing: { start: 2, end: 3 } });
    expect(promptOf(p, 0, 'pixai')).toContain('[3s-4s]: Voice line, Teo: "ただいま。" [1s-3s]: turns around');
    expect(promptOf(p, 0, 'muse_video_2_api')).toMatch(/Around 1 seconds: turns around\nAround 3 seconds, Teo says/);
    const b = promptOf(p, 0, 'muse');
    expect(b).toContain('- 1-3秒：振り向く');
    expect(b).toContain('約3秒から、セオが');
  });
  it('字幕・テロップ・後編集のことは、生成プロンプトに書かない', () => {
    const p = duo([{}, {}]);
    say(p, 0, 'line', 'ただいま。');
    say(p, 1, 'narration', 'その日、空を見た。');
    for (const c of p.cuts) setSubtitle(p, kb, c.id, true);
    for (const t of TARGETS.filter((x) => x !== 'muse')) for (const i of [0, 1]) expect(promptOf(p, i, t), t).not.toMatch(/caption|subtitle|字幕|テロップ|編集/i);
  });
  it('話し方の補足や声の特徴に日本語があれば、読み上げを避けるためプロンプトに入れず、注意で知らせる', () => {
    const p = duo([{}]);
    say(p, 0, 'line', 'ただいま。', { deliveryEn: '少し笑って', voiceEn: '低い声' });
    expect(promptOf(p, 0, 'muse_video_2_api')).not.toMatch(/笑って|低い声/);
    expect(codes(p)).toContain('warning:SPEECH_NOTE_JA');
  });
  it('話し方の選択肢は日英がそろい、英語に日本語が混じらない', () => {
    for (const d of DELIVERIES) expect(d.adv + d.tone, d.id).toMatch(/^[a-z ]+$/);
  });
});

describe('ナレーションと後編集', () => {
  it('ナレーションは話者も映る人物も選ばずに使え、既定では後編集。プロンプトはセリフなしのときと同じ', () => {
    for (const subjects of [[], undefined]) {
      const p = duo([subjects ? { subjects } : {}]);
      const before = TARGETS.filter((t) => t !== 'muse').map((t) => promptOf(p, 0, t));
      say(p, 0, 'narration', 'その日、空を見た。');
      expect(TARGETS.filter((t) => t !== 'muse').map((t) => promptOf(p, 0, t))).toEqual(before);
      p.output.target = 'muse_video_2_api';
      expect(codes(p)).toEqual([]);
      const tl = computeTimeline(p, kb);
      expect(tl.speeches[0].source).toBe('post');
      expect(tl.cuts[0].genAudio).toBe('remove');
    }
  });
  it('動画と一緒に生成も選べる。画面外の語り手と書き、映る人物は口を閉じる', () => {
    const p = duo([{}]);
    say(p, 0, 'narration', 'その日、空を見た。', { source: set('generate') });
    expect(promptOf(p, 0, 'muse_video_2_api')).toContain('An off-screen narrator says in Japanese, "その日、空を見た。" Everyone on screen stays silent with a closed mouth.');
    expect(computeTimeline(p, kb).cuts[0].genAudio).toBe('use');
    p.cuts[0].subjects = [];
    expect(promptOf(p, 0, 'muse_video_2_api')).not.toMatch(/screen stays|character/);
    editSpeech(p, p.cuts[0].id, (s) => (s.speakerId = p.characters[1].id));
    expect(promptOf(p, 0, 'muse_video_2_api')).toContain("Mira's voice, off-screen, says");
    expect(codes(p)).toEqual([]);
  });
  it('後編集の声は、生成音声の設定を変えない。生成音声も使うときは、話し声を入れない指示と注意を出す', () => {
    const p = duo([{ genAudio: set('use') }]);
    say(p, 0, 'narration', 'その日、空を見た。');
    const tl = computeTimeline(p, kb);
    expect(tl.cuts[0].genAudio).toBe('use');
    expect(promptOf(p, 0, 'muse_video_2_api')).toMatch(/\nNo speech\.$/);
    expect(codes(p)).toEqual(['info:SPEECH_DOUBLE']);
    expect(editSpec(p, kb).md).toContain('とは別');
  });
  it('セリフのあるカットは「使う」がお任せになる。手で決めた除去・差し替えは変えず、知らせる', () => {
    const p = duo([{}]);
    say(p, 0, 'line', 'ただいま。');
    expect(computeTimeline(p, kb).cuts[0].genAudio).toBe('use');
    p.cuts[0].genAudio = set('remove');
    expect(computeTimeline(p, kb).cuts[0].genAudio).toBe('remove');
    expect(codes(p)).toEqual(['warning:SPEECH_MUTED']);
    p.cuts[0].genAudio = set('replace');
    expect(codes(p)).toEqual(['info:SPEECH_REPLACED']);
    // 発話内容が空なら、セリフなしと同じ
    p.cuts[0].genAudio = { m: 'auto' };
    editSpeech(p, p.cuts[0].id, (s) => (s.text = ' '));
    expect(computeTimeline(p, kb).cuts[0].genAudio).toBe('remove');
    expect(codes(p)).toEqual(['warning:SPEECH_EMPTY']);
  });
  it('静止画のカットと、音声を生成しないとされるサービスでは後編集に回る。出力先を戻せば元に戻る', () => {
    const p = duo([{ method: set('still') }, {}]);
    say(p, 0, 'line', 'ただいま。');
    say(p, 1, 'line', 'おかえり。', { source: set('generate') });
    p.output.target = 'runway';
    expect(computeTimeline(p, kb).speeches.map((x) => [x.source, x.blocked])).toEqual([['post', 'method'], ['post', 'service']]);
    expect(codes(p)).toContain('warning:SPEECH_BLOCKED');
    p.output.target = 'muse_video_2_api';
    expect(computeTimeline(p, kb).speeches.map((x) => x.source)).toEqual(['post', 'generate']);
    expect(isSet(p.cuts[1].speech!.source)).toBe(true);
  });
});

describe('PIXAI：モデルの対応と、音声設定の区別', () => {
  it('全モデルに対応状況と根拠があり、設定メモではモデルと Add Audio を別の行に書く', () => {
    const svc = kb.serviceById.get('pixai')!;
    const p = duo([{}]);
    say(p, 0, 'line', 'Hello.', { lang: 'en' });
    p.output.target = 'pixai';
    for (const m of svc.models!) {
      expect(m.speech, m.id).toMatchObject({ value: true, basis: 'official', langs: ['ja', 'en', 'zh', 'ko'] });
      p.output.pixaiModel = m.id;
      const o = outputCut(p, kb, 0);
      const memo = o.sections.find((s) => s.id === 'settings')!.text;
      expect(memo).toContain(`モデル：${m.nameJa}（`);
      expect(memo).toContain('\n音声設定（Add Audio）：英語（EN）を選ぶ');
      expect(o.notices.join('\n')).toContain(`${m.nameJa}　セリフの音声生成：対応（公式）`);
      expect(o.notices.join('\n')).toContain('未検証');
    }
    // 言語の記載があるのは V4.2 と Tsubaki 系だけ
    expect(svc.models!.filter((m) => m.speech!.noteJa!.includes('このモデル名での言語の記載はなく')).map((m) => m.id)).toEqual(['v42lite', 'v40', 'v40lite']);
    editSpeech(p, p.cuts[0].id, (s) => (s.lang = 'other'));
    expect(computeTimeline(p, kb).speeches[0]).toMatchObject({ source: 'post', blocked: 'lang' });
  });
});

describe('時刻の整合：発話・採用区間・完成映像・字幕', () => {
  it('採用開始・まとめて生成・ディゾルブ・冒頭のフェードを組み合わせても、4つの時刻がずれない', () => {
    for (const useIn of [0, 0.5, 2])
      for (const joined of [false, true])
        for (const dis of [0, 0.5, 1])
          for (const timing of [undefined, { start: 1.2, end: 2.9 }]) {
            const p = duo([
              { genSec: set(joined ? 12 : 8), useIn: set(useIn), genUnitId: joined ? 'g' : undefined },
              { genUnitId: joined ? 'g' : undefined, transitionOut: dis ? { kind: set('dissolve'), sec: dis } : { kind: { m: 'auto' }, sec: 0 } },
              {},
            ]);
            p.opening = { kind: 'fade_black', sec: 0.8 };
            p.cuts.forEach((c, i) => {
              say(p, i, i === 1 ? 'narration' : 'line', `文${i}です。`, { timing, source: set('generate') });
              setSubtitle(p, kb, c.id, true);
            });
            const tl = computeTimeline(p, kb);
            tl.speeches.forEach((s, i) => {
              const c = tl.cuts[i];
              expect(s.start).toBe(ms(c.start + s.inStart));
              expect(s.clipStart).toBe(ms(c.useIn! + s.inStart));
              expect(ms(s.end - s.start)).toBe(ms(s.clipEnd! - s.clipStart!));
              // 採用区間とカットの中
              expect(s.clipStart!).toBeGreaterThanOrEqual(c.useIn!);
              expect(s.clipEnd!).toBeLessThanOrEqual(c.useOut!);
              // 字幕は発話と同じ時刻
              const k = p.telops.findIndex((t) => t.speechOf === c.id);
              expect(tl.telops[k]).toMatchObject({ start: s.start, end: s.end, text: `文${i}です。` });
              if (!timing) {
                // お任せの区間は、前後のディゾルブと冒頭のフェードに重ならない
                if (i > 0) expect(s.start).toBeGreaterThanOrEqual(tl.cuts[i - 1].end - (tl.cuts[i - 1].overlap ? 0 : 1e9));
                expect(s.inEnd).toBeLessThanOrEqual(c.D - c.overlap);
                if (i === 0) expect(s.inStart).toBe(0.8);
              }
            });
            // 指示書・CSV も同じ値
            const e = editSpec(p, kb);
            for (const s of tl.speeches) expect(e.speechCsv).toContain(`,${s.start},${s.end},${timing ? 'specified' : 'estimate'},${s.clipStart},${s.clipEnd},`);
            expect(codes(p)).toEqual([]);
          }
  });
  it('範囲の外・転換との重なり・字幕だけのずれは、注意や参考として出る', () => {
    const p = duo([{ transitionOut: { kind: set('dissolve'), sec: 1 } }, {}]);
    say(p, 0, 'line', 'ただいま。', { timing: { start: 2, end: 6 } });
    expect(codes(p)).toEqual(['warning:SPEECH_RANGE']);
    editSpeech(p, p.cuts[0].id, (s) => (s.timing = { start: 2, end: 4.5 }));
    expect(codes(p)).toEqual(['warning:SPEECH_TRANSITION']);
    editSpeech(p, p.cuts[0].id, (s) => (s.timing = { start: 2, end: 3.5 }));
    setSubtitle(p, kb, p.cuts[0].id, true);
    expect(codes(p)).toEqual([]);
    editSubtitle(p, kb, p.telops[0].id, { end: 4.6 });
    expect(codes(p)).toEqual(['info:SUBTITLE_OFFSET']);
  });
  it('1秒5字は参考の表示だけ。日本語以外には出さない', () => {
    const p = duo([{}]);
    say(p, 0, 'line', 'あ'.repeat(40));
    expect(codes(p)).toEqual(['info:SPEECH_LONG']);
    expect(checkProject(p, kb).find((i) => i.code === 'SPEECH_LONG')!.msg).toContain('個人差');
    editSpeech(p, p.cuts[0].id, (s) => (s.lang = 'en'));
    expect(codes(p)).toEqual([]);
  });
  it('話者が映っていない・自由入力との重複を知らせる', () => {
    const p = duo([{ freeJa: 'セオが「ただいま。」と言う' }]);
    say(p, 0, 'line', 'ただいま。', { speakerId: undefined });
    expect(codes(p)).toEqual(['warning:SPEECH_DUP']);
    p.cuts[0].freeJa = '';
    editSpeech(p, p.cuts[0].id, (s) => (s.speakerId = p.characters[1].id));
    expect(codes(p)).toEqual(['warning:SPEECH_NOT_IN_CUT']);
    p.cuts[0].subjects = p.characters.map((c) => c.id);
    editSpeech(p, p.cuts[0].id, (s) => delete s.speakerId);
    expect(codes(p)).toEqual(['warning:SPEECH_NO_SPEAKER']);
  });
});

describe('字幕の自動連動と手動編集', () => {
  const make = () => {
    const p = duo([{}, {}]);
    say(p, 0, 'line', 'ただいま。');
    setSubtitle(p, kb, p.cuts[0].id, true);
    return p;
  };
  const telop = (p: Project) => computeTimeline(p, kb).telops[0];
  it('文面・時間・尺の変更に付いてくる。手で直した項目だけ残り、「合わせ直す」で戻る', () => {
    const p = make();
    const id = p.cuts[0].id;
    editSpeech(p, id, (s) => (s.text = 'おかえり。'));
    expect(telop(p)).toMatchObject({ text: 'おかえり。', start: 0.3, end: 4.7 });
    p.cuts[0].durationSec = 8;
    expect(telop(p).end).toBe(7.7);
    // 文面だけ手で直す → 時間は連動したまま
    editSubtitle(p, kb, p.telops[0].id, { text: 'おかえり' });
    editSpeech(p, id, (s) => Object.assign(s, { text: 'ただいま！', timing: { start: 1, end: 3 } }));
    expect(telop(p)).toMatchObject({ text: 'おかえり', start: 1, end: 3 });
    // 時間も手で直す → もう片方の端は、直す前の連動していた値から始まる
    editSubtitle(p, kb, p.telops[0].id, { end: 3.4 });
    expect(telop(p)).toMatchObject({ start: 1, end: 3.4 });
    editSpeech(p, id, (s) => (s.timing = { start: 2, end: 4 }));
    expect(telop(p)).toMatchObject({ start: 1, end: 3.4 });
    relinkSubtitle(p, p.telops[0].id);
    expect(telop(p)).toMatchObject({ text: 'ただいま！', start: 2, end: 4 });
  });
  it('位置とスタイルは手で決めた値が残る。セリフをなしにすると字幕も消え、普通のテロップは残る', () => {
    const p = make();
    p.telops[0].position = 'top_safe';
    p.telops.push({ id: 'tl_x', kind: 'title', text: '題', startSec: 0, endSec: 1, position: 'center', offsetPct: 0, styleId: set('title') });
    editSpeech(p, p.cuts[0].id, (s) => (s.text = '変えた'));
    expect(p.telops[0].position).toBe('top_safe');
    setSpeechKind(p, p.cuts[0].id, 'narration');
    expect(subtitleOf(p, p.cuts[0].id)).toBeTruthy();
    setSpeechKind(p, p.cuts[0].id, undefined);
    expect(p.telops.map((t) => t.id)).toEqual(['tl_x']);
    expect(p.cuts[0].speech).toBeUndefined();
  });
  it('カットの複製では、セリフと字幕も複製され、別々に編集できる。並べ替えても付いてくる', () => {
    const p = make();
    duplicateCutAt(p, 0);
    expect(p.cuts).toHaveLength(3);
    editSpeech(p, p.cuts[1].id, (s) => (s.text = '二つ目'));
    expect(computeTimeline(p, kb).telops.map((t) => [t.text, t.start])).toEqual([['ただいま。', 0.3], ['二つ目', 5.3]]);
    [p.cuts[0], p.cuts[2]] = [p.cuts[2], p.cuts[0]];
    expect(computeTimeline(p, kb).telops[0]).toMatchObject({ text: 'ただいま。', start: 10.3 });
  });
});

describe('演出スタイル・構成プリセットとの併用', () => {
  it('20種すべてで、重ねる・切り替える・解除しても、セリフの内容と字幕の文面・手動の項目は変わらない', () => {
    const p = duo([{}, {}, {}, {}, {}]);
    say(p, 1, 'line', 'ただいま。', { delivery: ['happy'], timing: { start: 1, end: 2 } });
    say(p, 3, 'narration', 'その日、空を見た。');
    setSubtitle(p, kb, p.cuts[1].id, true);
    setSubtitle(p, kb, p.cuts[3].id, true);
    editSubtitle(p, kb, p.telops[1].id, { text: '空を見た。' });
    const speeches = structuredClone(p.cuts.map((c) => c.speech));
    const content = () => p.telops.map(({ styleId, look, ...t }) => (void styleId, void look, t));
    const before = structuredClone(content());
    const looks = structuredClone(p.telops.map((t) => t.styleId));
    for (const st of kb.styles) {
      overlayStyle(p, kb, st.id);
      expect(p.cuts.map((c) => c.speech), st.id).toEqual(speeches);
      expect(content(), st.id).toEqual(before);
      const tl = computeTimeline(p, kb);
      // 時刻を指定した発話は、ディゾルブで尺が延びてもカット内の同じ位置にある
      expect(tl.speeches[0]).toMatchObject({ inStart: 1, inEnd: 2 });
      expect(tl.telops[0]).toMatchObject({ text: 'ただいま。', start: tl.speeches[0].start });
    }
    releaseStyle(p, kb);
    expect(p.cuts.map((c) => c.speech)).toEqual(speeches);
    expect(p.telops.map((t) => t.styleId)).toEqual(looks);
  });
  it('カットを作り直す前の確認に、消えるセリフと字幕の数が出る。尺を揃えても連動は続く', () => {
    const p = duo([{}, {}]);
    say(p, 0, 'line', 'ただいま。');
    setSubtitle(p, kb, p.cuts[0].id, true);
    expect(replaceLoss(p)).toEqual(expect.arrayContaining(['セリフ・ナレーション1件', 'テロップ1個（うちセリフ字幕1個）']));
    fitToTotal(p, kb, 6);
    expect(computeTimeline(p, kb).telops[0]).toMatchObject({ start: 0.3, end: 2.7 });
    applyPreset(p, kb, 'P01');
    expect(p.telops.some((t) => t.speechOf)).toBe(false);
    expect(p.telops.every((t) => t.kind === (isSet(t.styleId) && t.styleId.v === 'title' ? 'title' : 'effect'))).toBe(true);
  });
});

describe('編集指示・書き出し', () => {
  const full = () => {
    const p = duo([{}, { transitionOut: { kind: set('dissolve'), sec: 0.5 } }, {}]);
    say(p, 0, 'line', 'ただいま、"エマ"。\n遅くなった', { timing: { start: 1, end: 3 } });
    say(p, 1, 'narration', 'その日、空を見た。');
    p.cuts.slice(0, 2).forEach((c) => setSubtitle(p, kb, c.id, true));
    return p;
  };
  it('BGMを下げる区間は声の区間だけ。声が残らないカットは含めず、重なりはまとめる', () => {
    const p = full();
    p.assetRefs.push({ id: 'ast_bgm', kind: 'audio', name: 'bgm.mp3', mime: 'audio/mpeg', ext: 'mp3', bytes: 1, type: 'other', attrs: {}, usage: 'generation', addedAt: '' });
    p.audio = { assetId: 'ast_bgm', durationSec: 20, peaks: [], rms: [], useFrom: 0, useTo: 14.5, bgmAt: 0, fadeIn: { m: 'auto' }, fadeOut: { m: 'auto' }, beatOffset: 0, beatsPerBar: 4, loudness: { m: 'auto' }, markers: [], syncPoints: [] };
    const md = editSpec(p, kb).md;
    expect(md).toContain('BGMを8dB下げる区間：1〜3秒（カット1の声）');
    expect(md).toContain('BGMを8dB下げる区間：5.3〜9.5秒（カット2の声）');
    p.cuts[0].genAudio = set('remove');
    expect(duckRanges(computeTimeline(p, kb)).map((d) => d.cuts)).toEqual([[2]]);
    const two = duo([{}, {}]);
    say(two, 0, 'line', 'あ。', { timing: { start: 4, end: 5.5 } });
    say(two, 1, 'line', 'い。', { timing: { start: 0, end: 1 } });
    expect(duckRanges(computeTimeline(two, kb))).toEqual([{ start: 4, end: 6, cuts: [1, 2] }]);
  });
  it('指示書・Studio配置案・相談文にも、セリフと時刻が載る', () => {
    const p = full();
    const d = productionDocs(p, kb);
    expect(d.instruction).toContain('- セリフ（セオ）：「ただいま、"エマ"。（改行）遅くなった」');
    expect(d.instruction).toContain('別に用意した音声を編集で重ねる');
    expect(d.videoPrompts).toContain('どちらか一方だけを使って');
    expect(studioPlan(p, kb)).toContain('| 音声（声） | ナレーション「その日、空を見た。」（別に用意した音声） | 5.3 | 9.5 |');
    expect(consultText(p, kb, [], 'strict', { characters: true, cuts: true, materials: false, music: false, edit: true })).toContain('ナレーション（カット2・画面外の語り手）');
  });
  it('プロジェクトZIPの往復と、制作一式ZIP・分割ZIPで、セリフの原文と連動が残る', async () => {
    const p = full();
    editSubtitle(p, kb, p.telops[1].id, { text: '空を見た。' });
    const z = await exportProjectZip(p);
    const { project: q } = await importProjectZip(z.blob);
    expect(q.cuts).toEqual(JSON.parse(JSON.stringify(p.cuts)));
    expect(computeTimeline(q, kb).telops.map((t) => t.text)).toEqual(['ただいま、"エマ"。\n遅くなった', '空を見た。']);
    const one = await unpack((await exportProductionZip(p, kb, { includeAudio: true, onlyUsed: true })).blob);
    const csv = strFromU8(one['edit/speech.csv']);
    expect(csv).toContain('"ただいま、""エマ""。\n遅くなった"');
    expect(strFromU8(one['README.md'])).toContain('edit/speech.csv');
    const sp = await exportProductionSplit(p, kb, { includeAudio: true, onlyUsed: true });
    const part = await unpack(sp.parts[0].blob);
    expect(strFromU8(part['edit/speech.csv'])).toBe(csv);
    const none = await unpack((await exportProductionZip(duo([{}]), kb, { includeAudio: true, onlyUsed: true })).blob);
    expect(none['edit/speech.csv']).toBeUndefined();
  });
  it('JSON の読み込み：版3を保ち、見つからない話者は外し、連動先のない字幕は今の文面で残す。不正な値は拒否する', () => {
    const p = full();
    const raw: any = JSON.parse(JSON.stringify(p));
    expect(migrateProject(raw).project).toEqual(raw);
    raw.cuts[0].speech.speakerId = 'chara_gone';
    delete raw.cuts[1].speech;
    const r = migrateProject(raw);
    expect(r.warnings).toContain('見つからない話者を外しました');
    expect(r.project!.telops[1]).toMatchObject({ kind: 'subtitle', text: 'その日、空を見た。' });
    expect(r.project!.telops[1].speechOf).toBeUndefined();
    raw.cuts[0].speech.source = { m: 'set', v: 'auto-pay' };
    expect(migrateProject(raw).ok).toBe(false);
  });
  it('発話の時刻の指定は、つけたときお任せの区間から始まり、外すと戻る', () => {
    const p = duo([{}]);
    say(p, 0, 'line', 'ただいま。');
    setSpeechTiming(p, kb, p.cuts[0].id, true);
    expect(p.cuts[0].speech!.timing).toEqual({ start: 0.3, end: 4.7 });
    setSpeechTiming(p, kb, p.cuts[0].id, false);
    expect(computeTimeline(p, kb).speeches[0].auto).toBe(true);
  });
});

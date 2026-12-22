// 声の設定（v0.5.0）：辞書、引き継ぎ・上書き・解除、出力、矛盾の参考警告、保存・復元
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { strFromU8 } from 'fflate';
import { set } from '../../src/model/defaults';
import { migrateProject } from '../../src/model/migrate';
import { computeTimeline } from '../../src/model/timeline';
import { outputCut } from '../../src/engine/output';
import { editSpec } from '../../src/engine/production';
import { checkProject } from '../../src/engine/checks';
import { duplicateCutAt } from '../../src/engine/compose';
import { overlayStyle, releaseStyle } from '../../src/engine/style';
import { cutsWithSpeaker, editSpeech, setSpeechKind, setSubtitle, voiceOf } from '../../src/engine/speech';
import { GROUP_MAX, MODE_JA, resolveVoice, setCharacterVoice, setVoiceMode, setVoiceWords, VOICE_ITEMS, VOICE_WORDS, voiceMode, voicePhraseEn, voiceSummaryJa, wordsOf, type VoiceGroup } from '../../src/engine/voice';
import { exportProjectZip, importProjectZip } from '../../src/storage/archive';
import { exportProductionSplit, exportProductionZip } from '../../src/storage/production';
import { unpack } from '../../src/storage/bundle';
import type { Project, Speech, VoiceKey } from '../../src/model/types';
import { duo } from './duo';
import { OLD_DELIVERIES } from './golden4';
import { kb as loadKb } from './helpers';

const kb = loadKb();
const LINE = 'あなたの望みを聞かせてください。';
const make = (cuts: Parameters<typeof duo>[0] = [{}], text = LINE) => {
  const p = duo(cuts);
  p.cuts.forEach((c) => {
    setSpeechKind(p, c.id, 'line');
    editSpeech(p, c.id, (s) => void (s.text = text));
  });
  p.output.target = 'muse_video_2_api';
  return p;
};
const edit = (p: Project, i: number, fn: (s: Speech) => void) => editSpeech(p, p.cuts[i].id, fn);
const ch = (p: Project) => p.characters[0];
const prompt = (p: Project, i = 0, t = p.output.target) => {
  p.output.target = t;
  return outputCut(p, kb, i).sections.find((s) => s.id === 'prompt' || s.id === 'brief')!.text;
};
const says = (p: Project, i = 0) => prompt(p, i).split('\n').find((l) => l.includes(' says'))!;
const codes = (p: Project) => checkProject(p, kb).filter((i) => /^(VOICE|SPEECH)/.test(i.code)).map((i) => `${i.level}:${i.code}`);

describe('声の辞書', () => {
  it('53語。項目ごとの数、日英の対応、重複なし、英語に日本語が混じらない、すべて未検証', () => {
    const n = (g: VoiceGroup) => wordsOf(g).length;
    expect(Object.fromEntries((Object.keys(GROUP_MAX) as VoiceGroup[]).map((g) => [g, n(g)]))).toEqual({ pitch: 5, timbre: 10, age: 5, manner: 10, speed: 5, phonation: 6, emotion: 12 });
    expect(VOICE_WORDS).toHaveLength(53);
    for (const k of ['id', 'ja', 'en'] as const) expect(new Set(VOICE_WORDS.map((x) => x[k])).size, k).toBe(53);
    for (const x of VOICE_WORDS) {
      expect(x.en, x.id).toMatch(/^[a-z][a-z -]*$/);
      if (['manner', 'phonation', 'emotion'].includes(x.group)) expect(x.adv, x.id).toMatch(/^[a-z][a-z ]*$/);
      expect(x.ja).toMatch(/[\u3040-\u30ff\u4e00-\u9fff]/);
      expect(x.ai_verified).toBe(false);
    }
    // 友里の指定した11語
    for (const [ja, en] of [['艶のある', 'velvety'], ['中性的な', 'androgynous'], ['重厚で響きのある', 'resonant'], ['妖艶な', 'sultry'], ['威厳のある', 'authoritative'], ['冷淡な', 'aloof'], ['親しみやすい', 'friendly'], ['愛情深く', 'affectionate'], ['無感情に', 'emotionless'], ['切なげに', 'wistful'], ['やや速め', 'slightly fast']])
      expect(VOICE_WORDS.find((x) => x.ja === ja)?.en, ja).toBe(en);
    expect(OLD_DELIVERIES.every((id) => VOICE_WORDS.some((x) => x.id === id))).toBe(true);
  });
  it('53語のどれを選んでも、英語の語がPIXAIの文に、対応する形がMuseの文に入る。原文は変わらず1回だけ出る', () => {
    for (const x of VOICE_WORDS) {
      const p = make();
      edit(p, 0, (s) => {
        if (x.group !== 'phonation' && x.group !== 'emotion') setVoiceMode(s, ch(p), x.group, 'set');
        setVoiceWords(s, x.group, [x.id]);
      });
      const pix = prompt(p, 0, 'pixai');
      const mus = prompt(p, 0, 'muse_video_2_api');
      expect(pix, x.id).toContain(x.en);
      expect(mus, x.id).toContain(x.adv ?? x.en);
      const ja = prompt(p, 0, 'muse');
      expect(ja, x.id).toContain(x.jaIn ?? x.ja);
      for (const t of [pix, mus, ja, prompt(p, 0, 'generic_en')]) {
        expect(t.split(LINE).length, x.id).toBe(2);
        expect(t).not.toMatch(t === ja ? /undefined|、、/ : /undefined|null|, ,|  /);
      }
      expect(p.cuts[0].speech!.text).toBe(LINE);
      expect(pix.split('"' + LINE)[0], x.id).not.toMatch(/[\u3040-\u30ff\u4e00-\u9fff]/);
    }
  });
});

describe('出力の形', () => {
  const full = () => {
    const p = make();
    const c = ch(p);
    setCharacterVoice(c, 'pitch', ['p_slightly_low']);
    setCharacterVoice(c, 'timbre', ['t_soft']);
    setCharacterVoice(c, 'age', ['a_young_adult']);
    setCharacterVoice(c, 'manner', ['calm', 'gentle']);
    setCharacterVoice(c, 'speed', ['s_slow']);
    return p;
  };
  it('報告書の例のとおりになる（PIXAI は声の説明→話し方→セリフ、Muse は話者と声→話し方→セリフ）', () => {
    const p = full();
    expect(prompt(p, 0, 'pixai')).toContain(`Voice line, Teo, a slightly low, soft young adult voice, calm, gentle, slow pace: "${LINE}"`);
    expect(says(Object.assign(p, { output: { ...p.output, target: 'muse_video_2_api' } }))).toBe(`Teo, with a slightly low, soft young adult voice, says calmly and gently at a slow pace in Japanese, "${LINE}"`);
    expect(prompt(p, 0, 'muse')).toContain(`セオが、やや低い、やわらかい、若い大人の声で、落ち着いて、やさしく、ゆっくり、日本語で「${LINE}」と話す。`);
  });
  it('冠詞・3つ以上の並び・ナレーション・まとめて生成でも、文が崩れない', () => {
    const p = make([{ genUnitId: 'g' }, { genUnitId: 'g' }]);
    edit(p, 0, (s) => {
      setVoiceMode(s, undefined, 'age', 'set');
      setVoiceWords(s, 'age', ['a_elderly']);
      setVoiceMode(s, undefined, 'speed', 'set');
      setVoiceWords(s, 'speed', ['s_unhurried']);
      setVoiceWords(s, 'manner', ['calm']);
      setVoiceWords(s, 'phonation', ['whisper']);
      setVoiceWords(s, 'emotion', ['sad', 'e_wistful']);
    });
    setSpeechKind(p, p.cuts[1].id, 'narration');
    edit(p, 1, (s) => {
      s.source = set('generate');
      setVoiceMode(s, undefined, 'timbre', 'set');
      setVoiceWords(s, 'timbre', ['t_androgynous', 't_warm']);
    });
    const t = prompt(p, 1, 'muse_video_2_api');
    expect(t).toContain('Teo, with an elderly voice, says calmly, in a whisper, sadly and wistfully at an unhurried pace in Japanese, "');
    expect(t).toContain('An off-screen narrator, with an androgynous, warm voice, says in Japanese, "');
  });
  it('後編集の声：プロンプトには入れず、編集指示書と speech.csv に「声の希望」として載る', () => {
    const p = full();
    const plain = make();
    for (const q of [p, plain]) edit(q, 0, (s) => void (s.source = set('post')));
    for (const t of ['pixai', 'muse_video_2_api', 'generic_en', 'generic_ja']) expect(prompt(p, 0, t)).toBe(prompt(plain, 0, t));
    const e = editSpec(p, kb);
    expect(e.md).toContain('- 声の希望：声の高さ：やや低い、声質：やわらかい、年齢感：若い大人、発話速度：ゆっくり（録音や読み上げ音声を選ぶときの目安。同じ声になる保証はない）');
    expect(e.md).toContain('話し方：落ち着いて、やさしく');
    expect(e.speechCsv!.split('\r\n')[0]).toMatch(/,subtitle,voice$/);
    expect(editSpec(plain, kb).md).not.toContain('声の希望');
  });
  it('声を指定したときは、未検証と「同じ声は保証しない」ことが出力に付く', () => {
    const p = full();
    for (const t of ['pixai', 'muse_video_2_api', 'muse', 'generic_en']) {
      p.output.target = t;
      const o = outputCut(p, kb, 0);
      expect(o.notices.join('\n'), t).toContain('同じ声になることは保証できません');
    }
    p.output.target = 'pixai';
    expect(outputCut(p, kb, 0).sections.find((s) => s.id === 'settings')!.text).toContain('未検証。同じ声になる保証はない');
  });
  it('発話速度を選んでも、字幕の時間と、1秒5字の参考表示は変わらない', () => {
    const p = make([{}], 'あ'.repeat(40));
    setSubtitle(p, kb, p.cuts[0].id, true);
    const a = computeTimeline(p, kb);
    const before = checkProject(p, kb).find((i) => i.code === 'SPEECH_LONG')!.msg;
    setCharacterVoice(ch(p), 'speed', ['s_fast']);
    const b = computeTimeline(p, kb);
    expect([b.speeches, b.telops]).toEqual([a.speeches, a.telops]);
    expect(checkProject(p, kb).find((i) => i.code === 'SPEECH_LONG')!.msg).toBe(before);
  });
});

describe('引き継ぎ・上書き・解除', () => {
  it('表記は「キャラクター設定を引き継ぐ」「このカットだけ変更する」「指定しない（AIにお任せ）」', () => {
    expect(Object.values(MODE_JA)).toEqual(['キャラクター設定を引き継ぐ', 'このカットだけ変更する', '指定しない（AIにお任せ）']);
  });
  it('6項目それぞれ：引き継ぐ→このカットだけ変更→指定しない→引き継ぐ。ほかの項目とほかのカットは変わらない', () => {
    const reg = { pitch: 'p_low', timbre: 't_warm', age: 'a_mature', manner: 'm_polite', speed: 's_slow' } as const;
    const own = { pitch: 'p_high', timbre: 't_clear', age: 'a_teen', manner: 'm_casual', speed: 's_fast' } as const;
    const p = make([{}, {}]);
    for (const k of VOICE_ITEMS) setCharacterVoice(ch(p), k, [reg[k]]);
    setCharacterVoice(ch(p), 'noteEn', 'slightly nasal');
    edit(p, 0, (s) => setVoiceWords(s, 'emotion', ['happy']));
    const v = (i: number) => voiceOf(p, p.cuts[i]);
    const ids = (i: number) => ({ ...Object.fromEntries(VOICE_ITEMS.map((k) => [k, v(i).items[k].words.map((x) => x.id).join()])), note: v(i).note.text });
    const base = { ...reg, note: 'slightly nasal' };
    expect(ids(0)).toEqual(base);
    const text0 = prompt(p, 0);
    const text1 = prompt(p, 1);
    for (const k of [...VOICE_ITEMS, 'note'] as VoiceKey[]) {
      // 変更は、引き継いでいた値から始まる
      edit(p, 0, (s) => setVoiceMode(s, ch(p), k, 'set'));
      expect(voiceMode(p.cuts[0].speech!, k)).toBe('set');
      expect(ids(0), k).toEqual(base);
      if (k === 'note') edit(p, 0, (s) => void (s.voiceEn = 'very bright'));
      else edit(p, 0, (s) => setVoiceWords(s, k, [own[k]]));
      expect(ids(0), k).toEqual({ ...base, [k]: k === 'note' ? 'very bright' : own[k] });
      expect(prompt(p, 1)).toBe(text1);
      // 指定しない：登録があっても書かない
      edit(p, 0, (s) => setVoiceMode(s, ch(p), k, 'none'));
      expect(ids(0), k).toEqual({ ...base, [k]: '' });
      // 引き継ぐに戻すと、元の文に戻る（感情も残る）
      edit(p, 0, (s) => setVoiceMode(s, ch(p), k, 'inherit'));
      expect(prompt(p, 0), k).toBe(text0);
      expect(p.cuts[0].speech!.voice).toBeUndefined();
    }
  });
  it('登録を変えると、引き継ぐカットだけが変わる。まとめ表示に、どこから来た値かが出る', () => {
    const p = make([{}, {}]);
    setCharacterVoice(ch(p), 'pitch', ['p_low']);
    edit(p, 1, (s) => setVoiceMode(s, ch(p), 'pitch', 'set'));
    setCharacterVoice(ch(p), 'pitch', ['p_high']);
    expect(says(p, 0)).toContain('a high voice');
    expect(says(p, 1)).toContain('a low voice');
    expect(voiceSummaryJa(voiceOf(p, p.cuts[0]))).toBe('高い（キャラクター設定）');
    expect(voiceSummaryJa(voiceOf(p, p.cuts[1]))).toBe('低い（このカット）');
    expect(voiceSummaryJa(voiceOf(make(), make().cuts[0]))).toBe('指定なし（AIにお任せ）');
    expect(cutsWithSpeaker(p, ch(p).id)).toEqual([1, 2]);
  });
  it('登録も指定もなければ何も書かない。「変更する」だけ選んで未選択なら、指定しないのと同じ', () => {
    const p = make();
    const before = prompt(p, 0);
    edit(p, 0, (s) => VOICE_ITEMS.forEach((k) => setVoiceMode(s, ch(p), k, 'set')));
    expect(prompt(p, 0)).toBe(before);
    expect(before).toContain(`Teo says in Japanese, "${LINE}"`);
  });
  it('話者を替えると、その人の声に替わる。ナレーションは、声の主を選んだときだけ引き継ぐ。性別からは推測しない', () => {
    const p = make();
    const [a, b] = p.characters;
    setCharacterVoice(a, 'pitch', ['p_low']);
    setCharacterVoice(b, 'pitch', ['p_high']);
    p.cuts[0].subjects = [a.id, b.id];
    edit(p, 0, (s) => void (s.speakerId = b.id));
    expect(says(p)).toContain('Mira, with a high voice,');
    setSpeechKind(p, p.cuts[0].id, 'narration');
    edit(p, 0, (s) => {
      delete s.speakerId;
      s.source = set('generate');
    });
    expect(says(p)).toMatch(/^An off-screen narrator says in Japanese/);
    edit(p, 0, (s) => void (s.speakerId = a.id));
    expect(says(p)).toContain("Teo's voice, off-screen, with a low voice, says");
    expect(voicePhraseEn(resolveVoice(p.cuts[0].speech!, undefined))).toBe('');
  });
  it('登録した口調とカットの感情は両方出る。口調をカットで選ぶと、登録の口調と入れ替わる', () => {
    const p = make();
    setCharacterVoice(ch(p), 'manner', ['m_polite']);
    edit(p, 0, (s) => setVoiceWords(s, 'emotion', ['e_anxious']));
    expect(says(p)).toContain('says politely and anxiously');
    edit(p, 0, (s) => setVoiceMode(s, ch(p), 'manner', 'set'));
    expect(says(p)).toContain('says politely and anxiously');
    edit(p, 0, (s) => setVoiceWords(s, 'manner', ['m_curt']));
    expect(says(p)).toContain('says anxiously and curtly');
  });
});

describe('注意と安全', () => {
  it('食い違う組み合わせは参考（info）で知らせ、出力は止めない。引き継いだ値との食い違いも見る', () => {
    const p = make();
    setCharacterVoice(ch(p), 'manner', ['m_aloof']);
    edit(p, 0, (s) => setVoiceWords(s, 'emotion', ['e_affectionate']));
    expect(codes(p)).toEqual(['info:VOICE_CONFLICT']);
    expect(says(p)).toContain('in an aloof tone and affectionately');
    edit(p, 0, (s) => setVoiceWords(s, 'emotion', ['e_emotionless', 'happy']));
    expect(checkProject(p, kb).find((i) => i.code === 'VOICE_CONFLICT')!.msg).toContain('感情「無感情に」と感情「うれしそうに」');
    const q = make();
    setCharacterVoice(ch(q), 'pitch', ['p_low']);
    setCharacterVoice(ch(q), 'noteEn', 'a high-pitched voice');
    expect(codes(q)).toEqual(['info:VOICE_CONFLICT']);
    setCharacterVoice(ch(q), 'noteEn', '低い声');
    expect(codes(q)).toEqual(['warning:SPEECH_NOTE_JA']);
    expect(says(q)).not.toContain('低い声');
    const ok = make();
    setCharacterVoice(ch(ok), 'timbre', ['t_soft', 't_deep']);
    expect(codes(ok)).toEqual([]);
  });
  it('子ども・十代の声には「妖艶な」「艶のある」を入れず、理由を知らせる（引き継ぎ・上書きのどちらでも）', () => {
    for (const age of ['a_child', 'a_teen'])
      for (const via of ['character', 'cut']) {
        const p = make();
        setCharacterVoice(ch(p), 'age', [age]);
        if (via === 'character') {
          setCharacterVoice(ch(p), 'manner', ['m_sultry', 'calm']);
          setCharacterVoice(ch(p), 'timbre', ['t_velvety', 't_soft']);
        } else
          edit(p, 0, (s) => {
            setVoiceMode(s, undefined, 'timbre', 'set');
            setVoiceWords(s, 'timbre', ['t_velvety', 't_soft']);
            setVoiceWords(s, 'manner', ['m_sultry', 'calm']);
          });
        for (const t of ['pixai', 'muse_video_2_api', 'muse', 'generic_en']) expect(prompt(p, 0, t)).not.toMatch(/sultry|velvety|妖艶|艶のある/);
        expect(editSpec(p, kb).md).not.toMatch(/妖艶|艶のある/);
        p.output.target = 'pixai';
        expect(prompt(p, 0)).toContain('soft');
        expect(codes(p)).toContain('warning:VOICE_WITHHELD');
      }
    const adult = make();
    setCharacterVoice(ch(adult), 'age', ['a_mature']);
    setCharacterVoice(ch(adult), 'manner', ['m_sultry']);
    expect(prompt(adult, 0, 'pixai')).toContain('sultry');
  });
});

describe('ほかの機能との併用・保存', () => {
  const rich = () => {
    const p = make([{}, {}]);
    setCharacterVoice(ch(p), 'pitch', ['p_low']);
    setCharacterVoice(ch(p), 'noteEn', 'slightly nasal');
    edit(p, 0, (s) => {
      setVoiceMode(s, ch(p), 'pitch', 'none');
      setVoiceMode(s, ch(p), 'timbre', 'set');
      setVoiceWords(s, 'timbre', ['t_husky']);
      setVoiceWords(s, 'phonation', ['f_breathy']);
    });
    return p;
  };
  it('演出スタイル20種の適用・切り替え・解除で、声の設定が変わらない。カットの複製では一緒に複製される', () => {
    const p = rich();
    const snap = () => JSON.stringify([p.characters.map((c) => c.voice), p.cuts.map((c) => c.speech)]);
    const before = snap();
    for (const st of kb.styles) {
      overlayStyle(p, kb, st.id);
      expect(snap(), st.id).toBe(before);
    }
    releaseStyle(p, kb);
    expect(snap()).toBe(before);
    duplicateCutAt(p, 0);
    expect(p.cuts[1].speech).toEqual(p.cuts[0].speech);
    edit(p, 1, (s) => setVoiceMode(s, ch(p), 'timbre', 'inherit'));
    expect(p.cuts[0].speech!.voice!.timbre).toEqual({ m: 'set', v: ['t_husky'] });
  });
  it('JSON・プロジェクトZIP・制作一式ZIP・分割ZIPで残る。不正な値は拒否し、知らない語は出力しない', async () => {
    const p = rich();
    const raw = JSON.parse(JSON.stringify(p));
    expect(migrateProject(raw).project).toEqual(raw);
    const { project: q } = await importProjectZip((await exportProjectZip(p)).blob);
    expect(q.characters).toEqual(raw.characters);
    expect(q.cuts).toEqual(raw.cuts);
    for (const b of [(await exportProductionZip(p, kb, { includeAudio: true, onlyUsed: true })).blob, (await exportProductionSplit(p, kb, { includeAudio: true, onlyUsed: true })).parts[0].blob]) {
      const f = await unpack(b);
      expect(JSON.parse(strFromU8(f['project.json'])).characters[0].voice).toEqual(raw.characters[0].voice);
      expect(strFromU8(f['edit/speech.csv'])).toContain('声質：ハスキー');
    }
    const bad = structuredClone(raw);
    bad.cuts[0].speech.voice.pitch = { m: 'clone' };
    expect(migrateProject(bad).ok).toBe(false);
    const odd = structuredClone(raw);
    odd.characters[0].voice.pitch = ['p_unknown'];
    expect(prompt(migrateProject(odd).project!, 1)).not.toContain('unknown');
  });
  it('v0.4.0 の自由入力は出していた範囲のまま。声の設定を編集すると、ナレーションとMuseの依頼書にも入る', () => {
    const p = make();
    setSpeechKind(p, p.cuts[0].id, 'narration');
    edit(p, 0, (s) => Object.assign(s, { source: set('generate'), voiceEn: 'a deep voice', deliveryEn: 'slowly', legacyNotes: true }));
    expect(says(p)).not.toContain('a deep voice');
    expect(codes(p)).toEqual(['info:VOICE_LEGACY_NOTE']);
    edit(p, 0, (s) => setVoiceWords(s, 'emotion', ['sad']));
    expect(p.cuts[0].speech!.legacyNotes).toBeUndefined();
    expect(says(p)).toBe(`An off-screen narrator, with a deep voice, says sadly, slowly in Japanese, "${LINE}" Everyone on screen stays silent with a closed mouth.`);
    expect(prompt(p, 0, 'muse')).toContain('- 声と話し方の補足（英語のまま渡します）：a deep voice／slowly');
  });
});

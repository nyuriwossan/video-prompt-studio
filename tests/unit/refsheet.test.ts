import { describe, it, expect } from 'vitest';
import { set } from '../../src/model/defaults';
import { EXPRESSIONS, saveSheetToCharacter, sheetInputFrom, sheetPrompts, SHEETS } from '../../src/engine/refsheet';
import { imagePrompts } from '../../src/engine/materials';
import { duo } from './duo';
import { kb as loadKb } from './helpers';

const kb = loadKb();
const JA = /[\u3040-\u30ff\u3400-\u9fff]/;
describe('リファレンスシート', () => {
  const p = duo([{}]);
  p.plan.styleNote = set('clean line art, 水彩');
  const mira = p.characters[1];
  mira.descEn = 'long black hair, green eyes';
  mira.mustKeep.push({ text: '左耳のピアス', locked: false });
  it('4種類とも、登録済みの情報がタグ・日本語・英語に入る。日本語は英語側に混ぜず、入れなかった内容を示す', () => {
    for (const s of SHEETS) {
      const o = sheetPrompts(sheetInputFrom(p, mira, s.id));
      expect(o.tags, s.id).toMatch(/^1girl, solo, long black hair, green eyes, red ribbon, /);
      expect(o.tags).toContain('clean line art');
      expect(o.tags + o.en + o.negative).not.toMatch(JA);
      expect(o.ja).toContain('左耳のピアス');
      expect(o.ja).toContain('ミラ');
      expect(o.en).toContain('red ribbon');
      expect(o.omitted).toEqual(['左耳のピアス', '水彩']);
      expect(o.ja).toContain('文字、寸法線、ロゴ、透かしは入れない');
      const tags = o.tags.split(', ');
      expect(new Set(tags).size).toBe(tags.length);
      expect(o.ja + o.en).not.toMatch(/\n\n\n|undefined|null/);
    }
    const t = (id: any) => sheetPrompts(sheetInputFrom(p, mira, id));
    expect(t('turnaround').tags).toMatch(/turnaround, multiple views.*from side, from behind/);
    expect(t('full').ja).toContain('顔のアップ');
    expect(t('costume').ja).toContain('留め具');
  });
  it('何も登録していなくても作れる。選んだ表情は、日英とタグに同じ順で入る', () => {
    const x = sheetInputFrom(duo([{}]), undefined, 'expression');
    x.expressions = EXPRESSIONS.map((e) => e.id);
    const o = sheetPrompts(x);
    expect(o.ja).toContain(EXPRESSIONS.map((e) => e.ja).join('、'));
    expect(o.en).toContain(EXPRESSIONS.map((e) => e.en).join(', '));
    expect(o.tags).toContain(EXPRESSIONS.map((e) => e.tag).join(', '));
    expect(sheetPrompts({ ...x, attach: false }).ja).not.toContain('添付');
  });
  it('保存すると、特徴は固定の印を保ったまま更新され、日本語の外見は英語欄に入らない', () => {
    const ch = structuredClone(mira);
    const x = sheetInputFrom(p, ch, 'full');
    x.features = ['左耳のピアス', 'blue scarf', ''];
    x.looks = '長い黒髪';
    expect(saveSheetToCharacter(ch, x).looksSaved).toBe(false);
    expect(ch.descEn).toBe('long black hair, green eyes');
    expect(ch.mustKeep).toEqual([{ text: '左耳のピアス', locked: false }, { text: 'blue scarf', locked: true }]);
  });
  it('必要素材の三面図・表情差分も、同じプロンプトになる', () => {
    const item = (type: string) => ({ id: type, scope: 'shared', type, characterId: mira.id, attrs: {}, priority: 'optional', reasonJa: '', compositionJa: '', cutIds: [], ruleIds: [], status: 'make' }) as any;
    const [a, b] = imagePrompts(p, kb, [item('three_view'), item('expression')]);
    expect(a.tags).toBe(sheetPrompts(sheetInputFrom(p, mira, 'turnaround')).tags);
    expect(b.en).toContain('neutral, smiling, serious');
    expect(a.omitted).toContain('左耳のピアス');
  });
});

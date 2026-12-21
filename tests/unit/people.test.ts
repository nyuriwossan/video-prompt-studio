// Phase 2 追加：映る人数による出力の切り替えと、矛盾の検出・作り直しの説明
import { describe, it, expect } from 'vitest';
import { createProject, createCut, createCharacter, set } from '../../src/model/defaults';
import { buildElements } from '../../src/engine/elements';
import { checkProject } from '../../src/engine/checks';
import { outputCut } from '../../src/engine/output';
import { unitPrompt, productionDocs } from '../../src/engine/production';
import { unitsOf } from '../../src/engine/refs';
import { applyPreset, replaceLoss } from '../../src/engine/compose';
import { suggestMaterials } from '../../src/engine/materials';
import type { Cut, Project } from '../../src/model/types';
import { kb as loadKb } from './helpers';

const kb = loadKb();
/** 人物を指す語（英・日） */
const PERSON_EN = /\b(she|he|her|his|him|they|their|them|character|characters|face|hair|hairstyle|outfit|eyes|shoulder|hands?|breath)\b/i;
const PERSON_JA = /(顔|髪|衣装|瞳|肩|視線が窓|吐息|足元|呼吸|瞬き)/;
export function duo(cuts: Partial<Cut>[] = [{}]): Project {
  const p = createProject('pv', 'x');
  p.characters = [
    createCharacter({ name: 'セオ', nameEn: 'Teo', pronoun: 'he', mustKeep: [{ text: 'silver hair', locked: true }] }),
    createCharacter({ name: 'ミラ', nameEn: 'Mira', pronoun: 'she', mustKeep: [{ text: 'red ribbon', locked: true }] }),
  ];
  p.output.target = 'muse_video_2_api';
  p.cuts = cuts.map((c) => createCut({ durationSec: 5, subjects: [p.characters[0].id], ...c }));
  return p;
}
const enOf = (p: Project, i = 0) => buildElements(p, kb, i).map((e) => e.en).join(' ');
const jaOf = (p: Project, i = 0) => buildElements(p, kb, i).map((e) => e.ja).join('');
const codes = (p: Project) => checkProject(p, kb).filter((i) => i.code.startsWith('PEOPLE')).map((i) => `${i.level}:${i.code}`);

describe('人物なしのカット', () => {
  it('どのカメラ・演出を選んでも、人物を指す語が日英とも出ない。食い違う項目は出力に入れず、エラーで知らせる', () => {
    for (const d of kb.dict.filter((x) => x.kind !== 'motion')) {
      const p = duo([{ subjects: [], ...(d.kind === 'camera' ? { camera: set(d.id) } : { directions: set([d.id]) }) }]);
      expect(enOf(p), d.id).not.toMatch(PERSON_EN);
      expect(jaOf(p), d.id).not.toMatch(PERSON_JA);
      expect(codes(p), d.id).toEqual([]);
    }
    for (const d of kb.dict.filter((x) => x.kind === 'motion' && x.minPeople > 0)) {
      const p = duo([{ subjects: [], motions: set([d.id]) }]);
      expect(enOf(p), d.id).not.toMatch(PERSON_EN);
      expect(jaOf(p), d.id).not.toMatch(PERSON_JA);
      expect(codes(p), d.id).toEqual(['error:PEOPLE_NONE']);
    }
  });
  it('避けたいこと（人数・顔・衣装）も人物の文にしない。Muse指示書にもキャラクターの欄を作らない', () => {
    const p = duo([{ subjects: [], avoid: ['extra_people', 'face_change', 'outfit_change', 'camera_move'] }]);
    expect(enOf(p)).not.toMatch(PERSON_EN);
    p.output.target = 'muse';
    const t = outputCut(p, kb, 0).sections[0].text;
    expect(t).toContain('人物のいないカット');
    expect(t).not.toContain('許容できる変化');
  });
  it('全サービスの出力で同じ', () => {
    const p = duo([{ subjects: [], camera: set('dolly_in'), directions: set(['lighting_change']) }]);
    for (const s of kb.services) {
      p.output.target = s.id;
      const pr = outputCut(p, kb, 0).sections.find((x) => x.id === 'prompt');
      if (pr) expect(pr.text, s.id).not.toMatch(s.format === 'generic_ja' ? PERSON_JA : PERSON_EN);
    }
  });
});

describe('人数と動作の矛盾', () => {
  it('1人のカットに二人用・集団用の動作があればエラー。人数が足りれば消える', () => {
    const p = duo([{ motions: set(['two_people_interaction']) }]);
    expect(codes(p)).toEqual(['error:PEOPLE_FEW']);
    expect(enOf(p)).not.toContain('Two characters');
    p.cuts[0].subjects = p.characters.map((c) => c.id);
    expect(codes(p)).toEqual([]);
    expect(enOf(p)).toContain('Two characters');
    p.cuts[0].motions = set(['group_scene']);
    expect(codes(p)).toEqual(['error:PEOPLE_FEW']);
  });
  it('人物なしに人物の参照資料が付いていれば注意', () => {
    const p = duo([{ subjects: [] }]);
    p.cuts[0].refs = [{ assetId: 'a', role: 'identity' }];
    expect(codes(p)).toEqual(['warning:PEOPLE_NONE_REF']);
  });
});

describe('2人以上のカット', () => {
  const two = () => {
    const p = duo([{ motions: set(['gaze_shift', 'blink_breathing']), camera: set('dolly_out') }]);
    p.cuts[0].subjects = p.characters.map((c) => c.id);
    return p;
  };
  it('人数・名前・全員分の変えない特徴が入り、動作は全員のものとして書く', () => {
    const p = two();
    const en = enOf(p);
    expect(en).toContain('Exactly 2 characters appear: Teo and Mira.');
    expect(en).toContain('Keep these unchanged for Teo: silver hair.');
    expect(en).toContain('Keep these unchanged for Mira: red ribbon.');
    expect(en).toContain("Each character's gaze shifts");
    expect(en).toContain('Each character blinks');
    expect(en).toContain('around them');
    expect(en).not.toMatch(/\b(His|He|She|Her)\b/);
    const ja = jaOf(p);
    expect(ja).toContain('登場するのはセオとミラの2人だけ。');
    expect(ja).toContain('セオとミラそれぞれの視線が');
    expect(ja).toContain('セオの次の要素を変えない：silver hair。');
    expect(ja).toContain('ミラの次の要素を変えない：red ribbon。');
  });
  it('だれの動作かを指定できる', () => {
    const p = two();
    p.cuts[0].actors = { gaze_shift: p.characters[1].id };
    expect(enOf(p)).toContain("Mira's gaze shifts");
    expect(enOf(p)).toContain('Each character blinks');
    expect(jaOf(p)).toContain('ミラの視線が');
    expect(jaOf(p)).toContain('セオとミラがそれぞれ、ゆっくり瞬き');
  });
  it('英語名がないときも、2人を区別できる呼び名にする', () => {
    const p = two();
    p.characters.forEach((c) => (c.nameEn = undefined));
    expect(enOf(p)).toContain('the man and the woman');
    p.characters[1].pronoun = 'he';
    expect(enOf(p)).toContain('character 1 and character 2');
    p.assetRefs.push({ id: 'r', kind: 'image', name: 'r', mime: 'image/png', ext: 'png', bytes: 1, type: 'three_view', attrs: {}, usage: 'generation', addedAt: '' });
    p.characters[1].refAssetIds = ['r'];
    expect(unitPrompt(p, kb, unitsOf(p, kb)[0], 1).en).toContain('character 2 looks like the character in @Image1');
  });
  it('Muse指示書に2人分のキャラクター欄が入る', () => {
    const p = two();
    p.output.target = 'muse';
    const t = outputCut(p, kb, 0).sections[0].text;
    expect(t).toContain('## キャラクター：セオ');
    expect(t).toContain('## キャラクター：ミラ');
    expect(t).toContain('red ribbon');
  });
});

describe('構成プリセット', () => {
  it('風景・物だけのカットには人物を割り当てない（P05は人物が小さく映る1カットだけ1人）', () => {
    const p = duo();
    applyPreset(p, kb, 'P05');
    expect(p.cuts.map((c) => c.subjects.length)).toEqual([0, 0, 0, 1, 0, 0]);
    expect(enOf(p, 0)).not.toMatch(PERSON_EN);
    p.characters.push(createCharacter({ name: 'ユキ', nameEn: 'Yuki' }));
    for (const x of kb.presets) {
      applyPreset(p, kb, x.id);
      expect(checkProject(p, kb).filter((i) => i.code.startsWith('PEOPLE')), x.id).toEqual([]);
    }
  });
  it('二人の動作があるカットには2人を割り当て、登録が1人なら足りないことを知らせる', () => {
    const p = duo();
    applyPreset(p, kb, 'P02');
    expect(p.cuts.some((c) => c.subjects.length === 2)).toBe(true);
    p.characters.pop();
    applyPreset(p, kb, 'P02');
    expect(codes(p)).toEqual(['error:PEOPLE_FEW']);
  });
  it('作り直しで消えるものを数えて示し、必要素材に古いカットの参照を残さない', () => {
    const p = duo();
    applyPreset(p, kb, 'P01');
    p.materialPlan = suggestMaterials(p, kb);
    p.cuts[0].startFrame = { assetId: 'a' };
    p.cuts[1].endFrame = { assetId: 'b' };
    p.cuts[0].freeJa = 'x';
    p.cuts[0].results = [{ at: '', serviceId: 'muse', method: 'video', attempt: 1, outcome: 'adopted', issues: [], source: 'manual' }];
    const loss = replaceLoss(p).join('\n');
    expect(loss).toContain('カット7個');
    expect(loss).toContain('開始・終了フレームの割り当て2か所');
    expect(loss).toContain('結果の記録1件');
    expect(loss).toContain('自由入力');
    applyPreset(p, kb, 'P02');
    const ids = new Set(p.cuts.map((c) => c.id));
    for (const m of p.materialPlan) for (const id of [m.cutId, ...m.cutIds].filter(Boolean)) expect(ids.has(id!)).toBe(true);
    expect(productionDocs(p, kb).instruction).toContain('第2部');
  });
});

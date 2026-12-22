// 登場人物が2人いるテスト用プロジェクト
import { createProject, createCut, createCharacter } from '../../src/model/defaults';
import type { Cut, Project } from '../../src/model/types';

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

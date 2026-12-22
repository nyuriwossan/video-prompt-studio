// セリフなしの出力が変わっていないことを確かめるための、比較用プロジェクトと出力の一覧
import type { KB } from '../../src/data/kb';
import { createProject, createCut, createCharacter, set } from '../../src/model/defaults';
import { applyPreset } from '../../src/engine/compose';
import { overlayStyle, buildFromStyle } from '../../src/engine/style';
import { outputCut } from '../../src/engine/output';
import { productionDocs } from '../../src/engine/production';
import { suggestMaterials } from '../../src/engine/materials';
import type { Project } from '../../src/model/types';

export function fixIds(p: Project): Project {
  let s = JSON.stringify(p);
  const ids = [...new Set(s.match(/"(?:cut|tl|chara|p|gu|sp)_[a-z0-9]{6,}"/g) ?? [])];
  ids.forEach((x, i) => (s = s.split(x).join(`"${x.slice(1).split('_')[0]}_fix${String(i).padStart(5, '0')}"`)));
  return { ...JSON.parse(s), createdAt: 'T', updatedAt: 'T' };
}
export function goldenProjects(kb: KB): Record<string, Project> {
  const base = (mode: 'image' | 'pv') => {
    const p = createProject(mode, 'golden');
    p.characters = [createCharacter({ name: 'セオ', nameEn: 'Teo', pronoun: 'he', mustKeep: [{ text: 'silver hair', locked: true }, { text: '青いマント', locked: false }] }), createCharacter({ name: 'ミラ', nameEn: 'Mira', pronoun: 'she', mustKeep: [{ text: 'red ribbon', locked: true }] })];
    p.cuts[0].subjects = [p.characters[0].id];
    return p;
  };
  const a = base('image');
  a.cuts[0].motions = set(['blink_breath']);
  a.cuts[0].camera = set('locked');
  const use = base('image');
  use.cuts[0].genAudio = set('use');
  use.cuts[0].freeEn = 'A quiet morning.';
  const joined = base('pv');
  joined.cuts = [0, 1, 2].map((i) => createCut({ durationSec: 3, subjects: [joined.characters[i % 2].id], genUnitId: i < 2 ? 'gu_joined' : undefined, beats: [{ from: 1, to: 2, textJa: '振り向く', textEn: 'turns around' }] }));
  joined.telops = [{ id: 'tl_aaaaaaaa', text: '第1章', anchorCutId: joined.cuts[0].id, startSec: 0.3, endSec: 2, position: 'lower_safe', offsetPct: 0, styleId: { m: 'auto' } } as any];
  const styled = base('pv');
  applyPreset(styled, kb, 'P01');
  overlayStyle(styled, kb, 'SP03');
  const fromStyle = base('pv');
  buildFromStyle(fromStyle, kb, 'SP10');
  const p02 = base('pv');
  applyPreset(p02, kb, 'P02');
  p02.materialPlan = suggestMaterials(p02, kb);
  return Object.fromEntries(Object.entries({ a, use, joined, styled, fromStyle, p02 }).map(([k, v]) => [k, fixIds(v)]));
}
const TARGETS = ['muse', 'muse_video_2_api', 'pixai', 'pixai_studio', 'generic_en', 'generic_ja', 'kling', 'runway', 'luma'];
const clean = (s: string) => s.replace(/生成日時：[^　]*　動画プロンプト工房 [\d.]+/g, '生成日時：T　工房 V');
export function goldenOutputs(kb: KB, projects: Record<string, Project>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, src] of Object.entries(projects))
    for (const t of TARGETS) {
      const p: Project = structuredClone(src);
      p.output.target = t;
      out[`${name}/${t}/cuts`] = p.cuts.map((_, i) => outputCut(p, kb, i).sections.map((s) => `${s.id}|${s.label}|${clean(s.text)}`));
      const d = productionDocs(p, kb);
      out[`${name}/${t}/docs`] = [d.instruction, d.videoPrompts, d.editPlan, d.cutsCsv, d.syncCsv, d.imagePromptsMd, d.telopsCsv].map(clean);
    }
  return out;
}

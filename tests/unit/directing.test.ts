// Phase 1 修正（2026-12-21）：主動作・補助動作・時間の指定、動作数の目安、演出プリセット、日英の整合
import { describe, it, expect } from 'vitest';
import { createProject, set } from '../../src/model/defaults';
import { outputCut } from '../../src/engine/output';
import { checkProject, motionBudgetFor } from '../../src/engine/checks';
import { buildElements } from '../../src/engine/elements';
import type { Project } from '../../src/model/types';
import { kb as loadKb } from './helpers';

const kb = loadKb();
function proj(target: string, D: number, motions: string[], camera?: string): Project {
  const p = createProject('image', 'テスト');
  p.output.target = target;
  p.cuts[0].durationSec = D;
  p.cuts[0].motions = set(motions);
  if (camera) p.cuts[0].camera = set(camera);
  p.characters[0].name = 'テオ';
  p.characters[0].pronoun = 'he';
  return p;
}
const termsOk = (ja: string, en: string) =>
  kb.termPairs.filter((t) => new RegExp(t.ja).test(ja) !== new RegExp(t.en, 'i').test(en) && (new RegExp(t.ja).test(ja) || t.both)).map((t) => t.id);

describe('辞書の役割と日英の整合', () => {
  it('動きはすべて main・aux・timing のどれかに分類されている', () => {
    for (const d of kb.dict.filter((x) => x.kind === 'motion')) expect(['main', 'aux', 'timing']).toContain(d.role);
    expect(kb.dict.filter((x) => x.role === 'aux').map((x) => x.id).sort()).toEqual(['blink_breathing', 'cloth_sway', 'hair_sway']);
  });
  it('「瞬き・呼吸」の日本語にカメラの指示が混ざっていない', () => {
    expect(kb.byId.get('blink_breathing')!.ja).not.toMatch(/カメラ/);
  });
  it('辞書の全項目で、片方の言語にだけある指示がない', () => {
    for (const d of kb.dict) expect(termsOk(d.ja, d.en), d.id).toEqual([]);
  });
  it('出力の各要素でも日英が揃っている（全項目を1つずつ出力して確認）', () => {
    for (const d of kb.dict) {
      const p = proj('generic_en', 5, d.kind === 'motion' ? [d.id] : [], d.kind === 'camera' ? d.id : undefined);
      if (d.kind === 'direction') p.cuts[0].directions = set([d.id]);
      for (const e of buildElements(p, kb, 0)) if (!e.untranslated) expect(termsOk(e.ja, e.en), `${d.id}/${e.key}`).toEqual([]);
    }
  });
  it('固定カメラと「カメラが動く」を両方選んでも、静止の指示は日英とも1回だけ', () => {
    const p = proj('pixai', 4, ['blink_breathing', 'hair_sway'], 'locked');
    p.cuts[0].avoid = ['camera_move'];
    const o = outputCut(p, kb, 0);
    const en = o.sections.find((s) => s.id === 'prompt')?.text ?? o.sections[0].text;
    const ja = o.sections.find((s) => s.label === '日本語の意味')!.text;
    expect(en.match(/completely still/g)).toHaveLength(1);
    expect(en.match(/camera/gi)).toHaveLength(1);
    expect(ja.match(/静止/g)).toHaveLength(1);
    expect(ja.match(/カメラ/g)).toHaveLength(1);
    expect(ja).toMatch(/カメラは固定し、完全に静止させる/);
  });
});

describe('主動作の順序', () => {
  it('主動作が2つなら First/Then・まず/次に、補助動作は後ろ', () => {
    const p = proj('generic_en', 8, ['hair_sway', 'turn_around', 'hand_reach']);
    const els = buildElements(p, kb, 0).filter((e) => e.key.startsWith('motion:'));
    expect(els.map((e) => e.key)).toEqual(['motion:turn_around', 'motion:hand_reach', 'motion:hair_sway']);
    expect(els[0].en).toMatch(/^First, he /);
    expect(els[1].en).toMatch(/^Then, he /);
    expect(els[0].ja).toMatch(/^まず、テオが/);
    expect(els[1].ja).toMatch(/^次に、/);
  });
  it('主動作が1つなら順序の言葉は付けない', () => {
    const els = buildElements(proj('generic_en', 4, ['turn_around', 'hair_sway']), kb, 0);
    expect(els.find((e) => e.key === 'motion:turn_around')!.en).toMatch(/^He /);
  });
});

describe('動作数の目安（工房独自の設計上の目安）', () => {
  it('段階：5秒以下 主1・補2、10秒以下 主2・補3、それより長い 主3・補3', () => {
    expect(motionBudgetFor(kb, 5)).toMatchObject({ main: 1, aux: 2 });
    expect(motionBudgetFor(kb, 6)).toMatchObject({ main: 2, aux: 3 });
    expect(motionBudgetFor(kb, 15)).toMatchObject({ main: 3, aux: 3 });
  });
  it('5秒に主動作2つ：理由と改善案を示し、生成AIの制約ではなく目安と明記する', () => {
    const w = checkProject(proj('muse', 4, ['turn_around', 'hand_reach'], 'dolly_in'), kb).find((i) => i.code === 'MOTION_MAIN_OVER')!;
    expect(w.level).toBe('warning');
    expect(w.msg).toMatch(/「振り返り」「手を伸ばす」/);
    expect(w.msg).toMatch(/約2\.5秒/);
    expect(w.msg).toMatch(/生成AIの確定的な制約ではなく、工房独自の設計上の目安です/);
    expect(w.options!.join('\n')).toMatch(/生成尺を6秒以上/);
    expect(w.options!.join('\n')).toMatch(/カットを分け/);
    expect(w.options!.join('\n')).toMatch(/固定カメラ/);
  });
  it('10秒なら主動作2つは警告しない', () => {
    const p = proj('generic_en', 10, ['turn_around', 'hand_reach']);
    expect(checkProject(p, kb).some((i) => i.code === 'MOTION_MAIN_OVER')).toBe(false);
  });
  it('補助動作の数も目安で警告し、時間の指定は数えない', () => {
    const p = proj('generic_en', 4, ['blink_breathing', 'hair_sway', 'cloth_sway', 'loop']);
    const is = checkProject(p, kb);
    expect(is.find((i) => i.code === 'MOTION_AUX_OVER')!.msg).toMatch(/3つ/);
    expect(is.some((i) => i.code === 'MOTION_MAIN_OVER')).toBe(false);
  });
});

describe('演出プリセット', () => {
  it('6種があり、4秒のカットに適用しても動作数・矛盾の警告が出ない', () => {
    expect(kb.directionPresets).toHaveLength(6);
    for (const x of kb.directionPresets) {
      const p = proj('generic_en', 4, x.motions, x.camera);
      p.cuts[0].directions = set(x.directions);
      const is = checkProject(p, kb).filter((i) => /^MOTION_|^CONFLICT_|^TOO_MANY/.test(i.code));
      expect(is, x.id).toEqual([]);
    }
  });
});

describe('三面図・設定画', () => {
  it('Muse指示書に外見の参照資料として使用目的を載せ、結果を保証する言い方をしない', () => {
    const p = proj('muse', 4, ['turn_around']);
    p.assetRefs.push({ id: 'a_sheet_0123456789abcdef', kind: 'image', name: 'theo_sheet.png', mime: 'image/png', bytes: 10, width: 1600, height: 900, type: 'three_view', usage: 'design_only', characterId: p.characters[0].id, attrs: {} } as any);
    p.cuts[0].refs.push({ assetId: 'a_sheet_0123456789abcdef', role: 'identity', characterId: p.characters[0].id });
    const t = outputCut(p, kb, 0).sections[0].text;
    expect(t).toMatch(/外見の参照資料（三面図・設定画）（対象：テオ）/);
    expect(t).toMatch(/顔・髪型・衣装を伝えるために添付します/);
    expect(t).toMatch(/動画の1コマ目として使う素材ではありません/);
    expect(t).not.toMatch(/保証|必ず|確実/);
  });
  it('三面図を開始フレームにしたときの注意は、素材の使用目的として説明する', () => {
    const p = proj('muse', 4, ['turn_around']);
    p.assetRefs.push({ id: 'a_sheet_0123456789abcdef', kind: 'image', name: 's.png', mime: 'image/png', bytes: 10, width: 1080, height: 1920, type: 'three_view', usage: 'design_only', attrs: {} } as any);
    p.cuts[0].startFrame = { assetId: 'a_sheet_0123456789abcdef' };
    const w = checkProject(p, kb).find((i) => i.code === 'THREE_VIEW_AS_START')!;
    expect(w.msg).toMatch(/見た目を伝える資料として使うことを想定/);
    expect(w.msg).toMatch(/未検証/);
    expect(w.msg).not.toMatch(/保証|必ず|確実/);
  });
});

describe('Muse指示書：解像度とfps（v0.2.2補足）', () => {
  it('生成はネイティブ出力、中間素材は実測、納品は完成品の形式に変換、アップスケールは区別', () => {
    const p = proj('muse', 4, ['gaze_shift']);
    const t = outputCut(p, kb, 0).sections[0].text;
    expect(t).toMatch(/ネイティブ出力を超える解像度を、生成時に要求しない/);
    expect(t).toMatch(/解像度とfpsを実測し、結果に記録/);
    expect(t).toMatch(/完成品を 1080×1920・30fps に変換して納品/);
    expect(t).toMatch(/「アップスケール」と明記/);
    expect(t).toMatch(/アップスケールした映像を、高解像度で生成したと報告しない/);
    expect(t).toMatch(/"upscaled": false/);
    expect(t).not.toMatch(/読み込めます/);
  });
});

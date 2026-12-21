import fs from 'node:fs';
import { describe, it, expect } from 'vitest';
import { kb as loadKB } from './helpers';
import { createProject, createCut, set } from '../../src/model/defaults';
import { computeTimeline, defaultGenSec } from '../../src/model/timeline';
import { buildElements, fitElements, fillEn, pronounsFor } from '../../src/engine/elements';
import { outputCut } from '../../src/engine/output';
import { checkProject } from '../../src/engine/checks';
import { migrateProject } from '../../src/model/migrate';
import { namesFor } from '../../src/env';
import type { Project } from '../../src/model/types';

const kb = loadKB();

function project(target = 'muse', D = 4): Project {
  const p = createProject('image', 'テスト');
  p.output.target = target;
  p.cuts[0].durationSec = D;
  p.cuts[0].motions = set(['turn_around']);
  p.cuts[0].camera = set('dolly_in');
  p.characters[0].name = 'テオ';
  p.characters[0].pronoun = 'he';
  return p;
}

describe('データ', () => {
  it('辞書61項目・プリセット12・サービス15が読める', () => {
    expect(kb.dict.length).toBe(61);
    expect(kb.presets.length).toBe(12);
    expect(kb.services.length).toBe(15);
  });
  it('英文の主語を差し込める（she 固定が残らない）', () => {
    const t = kb.byId.get('turn_around')!.en;
    expect(fillEn(t, pronounsFor({ pronoun: 'he' } as any))).toBe('He slowly turns around over his shoulder to face the camera, hair swaying.');
    const n = fillEn(kb.byId.get('orbit')!.en, pronounsFor({ pronoun: 'name', nameEn: 'Teo' } as any));
    expect(n).toContain("Teo's profile");
    for (const d of kb.dict) expect(d.en).not.toMatch(/\b(She|she|Her|her)\b/);
  });
  it('Museの本数上限はデータから読み、未確認の上限は null', () => {
    const m = kb.serviceById.get('muse')!;
    expect(m.limits!.videoClipsPerRequest.value).toBe(6);
    expect(m.limits!.imagesPerRequest.value).toBe(4);
    expect(m.duration!.value).toBeNull();
    expect(m.duration!.basis).toBe('unknown');
  });
});

describe('生成尺の初期値（v0.2.1 補足1）', () => {
  it('Muse：完成尺以上の最小の観察値（5・6・10秒）', () => {
    expect(defaultGenSec(4, project('muse', 4), kb).G).toBe(5);
    expect(defaultGenSec(5.5, project('muse', 5.5), kb).G).toBe(6);
    expect(defaultGenSec(7, project('muse', 7), kb).G).toBe(10);
  });
  it('どのDでも生成尺が完成尺を下回らない', () => {
    for (const target of ['muse', 'pixai', 'generic_en', 'runway', 'veo', 'kling', 'luma']) {
      for (let D = 0.5; D <= 40; D += 0.5) {
        const p = project(target, D);
        expect(defaultGenSec(D, p, kb).G).toBeGreaterThanOrEqual(D - 1e-9);
      }
    }
  });
  it('Muse で10秒を超えると「未確認」の警告と分割案。10秒を上限としては扱わない', () => {
    const r = defaultGenSec(12, project('muse', 12), kb);
    expect(r.G).toBe(12);
    const w = r.issues.find((i) => i.code === 'MUSE_LONG_UNVERIFIED')!;
    expect(w.level).toBe('warning');
    expect(w.msg).toContain('上限ではなく');
    expect(w.options!.join()).toContain('2つ');
  });
  it('PIXAI Tsubaki Flash は 5/10/15 秒から選ぶ', () => {
    const p = project('pixai', 4);
    p.output.pixaiModel = 'tsubaki_flash';
    expect(defaultGenSec(4, p, kb).G).toBe(5);
    expect(defaultGenSec(12, p, kb).G).toBe(15);
  });
});

describe('開始・終了フレーム（v0.2.1 補足2）', () => {
  it('両方指定で G≠D なら片方が切れる警告と、尺を揃える案・速度調整案を出す', () => {
    const p = project('muse', 4);
    p.assetRefs.push({ id: 'img_a', kind: 'image', name: 'a.png', mime: 'image/png', ext: 'png', bytes: 1, width: 720, height: 1280, type: 'start_frame', attrs: {}, usage: 'generation', addedAt: '' });
    p.assetRefs.push({ id: 'img_b', kind: 'image', name: 'b.png', mime: 'image/png', ext: 'png', bytes: 1, width: 720, height: 1280, type: 'end_frame', attrs: {}, usage: 'generation', addedAt: '' });
    p.cuts[0].startFrame = { assetId: 'img_a' };
    p.cuts[0].endFrame = { assetId: 'img_b' };
    const tl = computeTimeline(p, kb);
    const w = tl.issues.find((i) => i.code === 'START_END_TRIMMED')!;
    expect(w).toBeTruthy();
    expect(w.msg).toContain('終了フレームが映りません');
    expect(w.options!.some((o) => o.includes('倍速'))).toBe(true);
    expect(w.options!.some((o) => o.includes('4秒'))).toBe(true);
  });
  it('生成尺を完成尺と同じにすれば警告は消える', () => {
    const p = project('generic_en', 4);
    p.cuts[0].startFrame = { assetId: 'x' };
    p.cuts[0].endFrame = { assetId: 'y' };
    expect(computeTimeline(p, kb).issues.some((i) => i.code === 'START_END_TRIMMED')).toBe(false);
  });
});

describe('時間軸', () => {
  it('全体の尺＝ΣD−Σ重なり（最後のカットの重なりは数えない）', () => {
    const p = project('generic_en', 4);
    p.cuts = [
      createCut({ durationSec: 4, transitionOut: { kind: set('dissolve'), sec: 1 } }),
      createCut({ durationSec: 5 }),
      createCut({ durationSec: 4, transitionOut: { kind: set('fade_black'), sec: 0.5 } }),
    ];
    const tl = computeTimeline(p, kb);
    expect(tl.total).toBe(12);
    expect(tl.cuts.map((c) => c.start)).toEqual([0, 3, 8]);
  });
  it('重なりが尺の半分を超えるとエラー', () => {
    const p = project('generic_en', 4);
    p.cuts = [createCut({ durationSec: 2, transitionOut: { kind: set('dissolve'), sec: 1.5 } }), createCut({ durationSec: 4 })];
    expect(computeTimeline(p, kb).issues.some((i) => i.code === 'OVERLAP_TOO_LONG')).toBe(true);
  });
  it('採用区間が生成尺に収まらないとエラー', () => {
    const p = project('muse', 4);
    p.cuts[0].useIn = set(2);
    expect(computeTimeline(p, kb).issues.some((i) => i.code === 'USE_RANGE_OVER')).toBe(true);
  });
});

describe('固定要素の保持（v0.2 C-C）', () => {
  const words = (n: number) => Array.from({ length: n }, (_, i) => `detail${i}`).join(' ');
  it('どんな上限でも鍵付きの固定要素とP0は残る', () => {
    const p = project('pixai', 4);
    p.characters[0].mustKeep = [{ text: 'silver long hair', locked: true }, { text: 'blue brooch', locked: true }, { text: 'red ribbon', locked: false }];
    p.cuts[0].directions = set(['petals', 'light_particles']);
    p.cuts[0].freeEn = words(30);
    const els = buildElements(p, kb, 0);
    for (let limit = 50; limit < 1200; limit += 37) {
      const fit = fitElements(els, limit, (xs) => xs.map((x) => x.en).join(' ').length);
      const keys = fit.kept.map((k) => k.key);
      expect(keys).toContain('keep_locked');
      expect(keys).toContain('motion:turn_around');
      expect(keys).toContain('people');
      if (fit.overLimit) expect(fit.dropped).toHaveLength(0);
    }
  });
  it('P3→P2→P1 の順に削る', () => {
    const p = project('pixai', 4);
    p.plan.moods = set(['nostalgic', 'warm']);
    p.cuts[0].directions = set(['petals']);
    const els = buildElements(p, kb, 0);
    const full = els.map((x) => x.en).join(' ').length;
    const fit = fitElements(els, full - 5, (xs) => xs.map((x) => x.en).join(' ').length);
    expect(fit.dropped[0].pri).toBe('P3');
  });
});

describe('出力', () => {
  it('Muse指示書：試行回数は上限で自動再生成の許可ではないこと、有料生成は別承認であることを書く（v0.2.1 補足3）', () => {
    const o = outputCut(project('muse', 4), kb, 0);
    const t = o.sections[0].text;
    expect(t).toContain('自動で再生成してよいという許可ではありません');
    expect(t).toContain('別に利用者の承認が必要');
    expect(t).toContain('生成尺：5秒');
    expect(t).toContain('video-prompt-studio/result-log');
  });
  it('PIXAI：5000文字上限、無音の指定、送信前チェック', () => {
    const o = outputCut(project('pixai', 4), kb, 0);
    expect(o.limit).toBe(5000);
    expect(o.sections.find((s) => s.id === 'settings')!.text).toContain('無音');
    expect(o.sections.some((s) => s.id === 'precheck')).toBe(true);
    expect(o.sections[0].text).toContain('He slowly turns around');
  });
  it('汎用日本語：日本語の指示文', () => {
    const o = outputCut(project('generic_ja', 4), kb, 0);
    expect(o.sections[0].text).toContain('テオが');
  });
  it('UIと出力に断定語を使わない', () => {
    const banned = /(保証します|必ず(成功|一致|同期)|確実に(一致|同期|成功))/;
    for (const t of ['muse', 'pixai', 'generic_en', 'generic_ja']) {
      const o = outputCut(project(t, 4), kb, 0);
      for (const s of o.sections) expect(s.text).not.toMatch(banned);
    }
    for (const f of fs.readdirSync('src/ui')) expect(fs.readFileSync(`src/ui/${f}`, 'utf8'), f).not.toMatch(banned);
  });
});

describe('警告', () => {
  it('動きの詰め込みすぎを警告し、意図的に採用すると消える（エラーは消えない）', () => {
    const p = project('generic_en', 4);
    p.cuts[0].motions = set(['turn_around', 'walking', 'hair_sway']);
    let is = checkProject(p, kb);
    const w = is.find((i) => i.code === 'MOTION_MAIN_OVER')!;
    expect(w).toBeTruthy();
    p.acks.push(`MOTION_MAIN_OVER:${p.cuts[0].id}`);
    is = checkProject(p, kb);
    expect(is.some((i) => i.code === 'MOTION_MAIN_OVER')).toBe(false);
  });
  it('固定カメラと移動カメラの矛盾は辞書から判定', () => {
    const p = project('generic_en', 4);
    p.cuts[0].motions = set(['hold_pose', 'walking']);
    expect(checkProject(p, kb).some((i) => i.code.startsWith('CONFLICT_'))).toBe(true);
  });
  it('Museで4:5は未検証の警告', () => {
    const p = project('muse', 4);
    p.plan.aspect = set('4:5');
    expect(checkProject(p, kb).some((i) => i.code === 'MUSE_ASPECT_UNVERIFIED')).toBe(true);
  });
});

describe('読み込みの検査', () => {
  it('正しいプロジェクトは通る', () => {
    const p = project();
    expect(migrateProject(JSON.parse(JSON.stringify(p))).ok).toBe(true);
  });
  it('新しい版・別の形式・壊れた内容は拒否', () => {
    const p: any = JSON.parse(JSON.stringify(project()));
    expect(migrateProject({ ...p, version: 99 }).ok).toBe(false);
    expect(migrateProject({ ...p, format: 'music-prompt-studio/project' }).ok).toBe(false);
    expect(migrateProject({ ...p, cuts: [] }).ok).toBe(false);
    expect(migrateProject({ ...p, cuts: [{ ...p.cuts[0], durationSec: -1 }] }).ok).toBe(false);
  });
  it('存在しない素材への参照は外して知らせる', () => {
    const p: any = JSON.parse(JSON.stringify(project()));
    p.cuts[0].startFrame = { assetId: 'img_nothing' };
    const r = migrateProject(p);
    expect(r.ok).toBe(true);
    expect(r.project!.cuts[0].startFrame!.assetId).toBeUndefined();
    expect(r.warnings.length).toBeGreaterThan(0);
  });
});

describe('環境の分離（名前）', () => {
  it('本番・検証・開発で保存領域の名前がすべて違い、接頭辞が工房固有', () => {
    const all = (['prod', 'staging', 'dev'] as const).map(namesFor);
    expect(new Set(all.map((n) => n.db)).size).toBe(3);
    expect(new Set(all.map((n) => n.lsPrefix)).size).toBe(3);
    expect(new Set(all.map((n) => n.cachePrefix)).size).toBe(3);
    for (const n of all) {
      expect(n.db.startsWith('video-prompt-studio:')).toBe(true);
      expect(n.lsPrefix.startsWith('vps:')).toBe(true);
      expect(n.cachePrefix.startsWith('vps-')).toBe(true);
    }
  });
});

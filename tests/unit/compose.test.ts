// Phase 2：構成（プリセット展開・伸縮・生成単位・テロップ・同期点・マーカーからのカット割り）
import { describe, it, expect } from 'vitest';
import { createProject, createCut, set } from '../../src/model/defaults';
import { computeTimeline } from '../../src/model/timeline';
import { applyPreset, scaleDurations, fitToTotal, alignToSyncPoints, cutsFromMarkers, syncIssues, songToVideo } from '../../src/engine/compose';
import type { Project } from '../../src/model/types';
import { kb as loadKb } from './helpers';

const kb = loadKb();
const pv = (target = 'muse') => {
  const p = createProject('pv', 'PV');
  p.output.target = target;
  return p;
};
const withAudio = (p: Project, dur = 60) => {
  p.audio = { assetId: 'a_x', durationSec: dur, peaks: [], rms: [], useFrom: 0, useTo: dur, bgmAt: 0, fadeIn: { m: 'auto' }, fadeOut: { m: 'auto' }, beatOffset: 0, beatsPerBar: 4, loudness: { m: 'auto' }, markers: [], syncPoints: [] };
  return p;
};

describe('尺の配分', () => {
  it('比例で配分し、0.5秒刻みで合計を保つ', () => {
    const d = scaleDurations([3, 4, 2, 2, 4, 3, 2], 30);
    expect(d.reduce((a, b) => a + b, 0)).toBe(30);
    for (const x of d) expect((x * 2) % 1).toBe(0);
    expect(Math.min(...d)).toBeGreaterThanOrEqual(1);
  });
});

describe('プリセットの展開', () => {
  it('P01（20秒）：完成尺20秒、制作方式・優先度・試行回数が役割から自動で入る', () => {
    const p = pv();
    p.plan.durationSec = set(20);
    applyPreset(p, kb, 'P01');
    const tl = computeTimeline(p, kb);
    expect(tl.total).toBe(20);
    expect(p.cuts).toHaveLength(7);
    const hook = tl.cuts[0];
    expect(hook.priority).toBe('required');
    expect(hook.maxAttempts).toBe(3);
    expect(tl.cuts[1].priority).toBe('optional');
    expect(tl.cuts[1].maxAttempts).toBe(2);
    expect(tl.cuts.every((c) => c.method === 'video')).toBe(true);
    expect(p.telops.length).toBeGreaterThan(0);
    expect(tl.telops.every((t) => t.end <= tl.total)).toBe(true);
  });
  it('30秒に変えると比例して伸びる', () => {
    const p = pv();
    p.plan.durationSec = set(20);
    applyPreset(p, kb, 'P01');
    const before = p.cuts.map((c) => c.durationSec);
    p.plan.durationSec = set(30);
    fitToTotal(p, kb);
    const tl = computeTimeline(p, kb);
    expect(tl.total).toBe(30);
    const ratio = p.cuts.map((c, i) => c.durationSec / before[i]);
    for (const r of ratio) expect(r).toBeGreaterThan(1.2);
  });
  it('P12（スライドショー）は静止画演出、タイトルの役割はタイトルカード', () => {
    const p = pv();
    applyPreset(p, kb, 'P12');
    const tl = computeTimeline(p, kb);
    expect(tl.cuts.every((c) => c.method === 'still' || c.method === 'title')).toBe(true);
    expect(tl.genCount).toBe(0);
  });
});

describe('まとめて生成', () => {
  it('隣り合う同じ単位のカットは1回の生成で、採用区間を順に割り当てる', () => {
    const p = pv('muse');
    p.cuts = [createCut({ durationSec: 2, genUnitId: 'u1' }), createCut({ durationSec: 3, genUnitId: 'u1' }), createCut({ durationSec: 4 })];
    const tl = computeTimeline(p, kb);
    expect(tl.genCount).toBe(2);
    expect(tl.cuts[0].G).toBe(5);
    expect(tl.cuts[1].G).toBe(5);
    expect([tl.cuts[0].useIn, tl.cuts[0].useOut]).toEqual([0, 2]);
    expect([tl.cuts[1].useIn, tl.cuts[1].useOut]).toEqual([2, 5]);
    expect(tl.cuts[0].unitHead).toBe(true);
    expect(tl.cuts[1].unitHead).toBe(false);
  });
  it('生成尺が単位の合計より短いとエラー', () => {
    const p = pv('muse');
    p.cuts = [createCut({ durationSec: 2, genUnitId: 'u1', genSec: set(3) }), createCut({ durationSec: 3, genUnitId: 'u1' })];
    expect(computeTimeline(p, kb).issues.some((i) => i.code === 'GEN_SHORTER_THAN_CUT')).toBe(true);
  });
});

describe('テロップ', () => {
  it('カットに付けたテロップは、カットが動くと一緒に動く', () => {
    const p = pv();
    const a = createCut({ durationSec: 3 });
    const b = createCut({ durationSec: 4 });
    p.cuts = [a, b];
    p.telops = [{ id: 't1', kind: 'effect', text: '名前', anchorCutId: b.id, startSec: 0.3, endSec: 3.7, position: 'lower_safe', offsetPct: 0, styleId: { m: 'auto' } }];
    expect(computeTimeline(p, kb).telops[0]).toEqual({ id: 't1', start: 3.3, end: 6.7, text: '名前' });
    a.durationSec = 5;
    expect(computeTimeline(p, kb).telops[0]).toEqual({ id: 't1', start: 5.3, end: 8.7, text: '名前' });
  });
  it('映像の外に出るテロップはエラー', () => {
    const p = pv();
    p.cuts = [createCut({ durationSec: 3 })];
    p.telops = [{ id: 't1', kind: 'effect', text: 'x', startSec: 2, endSec: 5, position: 'lower_safe', offsetPct: 0, styleId: { m: 'auto' } }];
    expect(computeTimeline(p, kb).issues.some((i) => i.code === 'TELOP_RANGE')).toBe(true);
  });
});

describe('同期点', () => {
  it('確定したマーカーにカットの開始を合わせる（直前のカットを伸縮）', () => {
    const p = withAudio(pv());
    p.audio!.useFrom = 2;
    p.cuts = [createCut({ durationSec: 4 }), createCut({ durationSec: 4 }), createCut({ durationSec: 4 })];
    p.audio!.markers = [{ id: 'm1', t: 7.5, label: 'サビ', kind: 'section', status: 'confirmed', source: 'user' }];
    p.audio!.syncPoints = [{ id: 's1', markerId: 'm1', cutId: p.cuts[2].id }];
    expect(songToVideo(p, 7.5)).toBe(5.5);
    expect(syncIssues(p, kb)).toHaveLength(1);
    alignToSyncPoints(p, kb);
    expect(computeTimeline(p, kb).cuts[2].start).toBe(5.5);
    expect(syncIssues(p, kb)).toHaveLength(0);
  });
  it('候補のままのマーカーには合わせない', () => {
    const p = withAudio(pv());
    p.cuts = [createCut({ durationSec: 4 }), createCut({ durationSec: 4 })];
    p.audio!.markers = [{ id: 'm1', t: 6, label: 'サビ', kind: 'section', status: 'candidate', source: 'music_studio' }];
    p.audio!.syncPoints = [{ id: 's1', markerId: 'm1', cutId: p.cuts[1].id }];
    const msgs = alignToSyncPoints(p, kb);
    expect(msgs[0]).toMatch(/候補/);
    expect(p.cuts[0].durationSec).toBe(4);
  });
  it('マーカーでカットを割り、境に同期点を付ける（モードC）', () => {
    const p = withAudio(createProject('music', '楽曲'), 30);
    p.audio!.markers = [
      { id: 'm1', t: 8, label: 'Aメロ', kind: 'section', status: 'confirmed', source: 'user' },
      { id: 'm2', t: 20, label: 'サビ', kind: 'section', status: 'confirmed', source: 'user' },
      { id: 'm3', t: 25, label: '候補', kind: 'section', status: 'candidate', source: 'music_studio' },
    ];
    cutsFromMarkers(p, kb);
    expect(p.cuts.map((c) => c.durationSec)).toEqual([8, 12, 10]);
    expect(p.audio!.syncPoints).toHaveLength(2);
    expect(computeTimeline(p, kb).total).toBe(30);
  });
});

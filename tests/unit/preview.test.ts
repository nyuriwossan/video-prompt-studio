// Phase 2：簡易プレビューの見た目・BGM音量、まとめて生成の付け外し
import { describe, it, expect } from 'vitest';
import { createProject, createCut, set } from '../../src/model/defaults';
import { computeTimeline } from '../../src/model/timeline';
import { frameAt, bgmGain, safeZone } from '../../src/engine/preview';
import { setJoinPrev } from '../../src/engine/compose';
import { kb as loadKb } from './helpers';

const kb = loadKb();
function proj(durs: number[]) {
  const p = createProject('pv', 'PV');
  p.cuts = durs.map((d) => createCut({ durationSec: d }));
  return p;
}

describe('プレビューの見た目', () => {
  it('時刻からカットを選び、カット内の経過を出す', () => {
    const p = proj([3, 4, 2]);
    const tl = computeTimeline(p, kb);
    expect(frameAt(tl, 0).cur?.index).toBe(0);
    expect(frameAt(tl, 3.5).cur?.index).toBe(1);
    expect(frameAt(tl, 3.5).prog).toBeCloseTo(0.5 / 4);
    expect(frameAt(tl, 99).cur?.index).toBe(2);
  });
  it('ディゾルブの重なりでは次のカットを徐々に重ねる', () => {
    const p = proj([3, 3]);
    p.cuts[0].transitionOut = { kind: set('dissolve'), sec: 1 };
    const tl = computeTimeline(p, kb);
    const c0 = tl.cuts[0];
    expect(c0.overlap).toBeGreaterThan(0);
    const mid = tl.cuts[1].start + c0.overlap / 2;
    const f = frameAt(tl, mid);
    expect(f.cur?.index).toBe(0);
    expect(f.mix).toBeGreaterThan(0.3);
    expect(f.mix).toBeLessThan(0.7);
  });
  it('黒へのフェードはカットの終わりで暗くなり、次のカットの頭で明ける', () => {
    const p = proj([3, 3]);
    p.cuts[0].transitionOut = { kind: set('fade_black'), sec: 1 };
    const tl = computeTimeline(p, kb);
    const end = tl.cuts[0].end;
    expect(frameAt(tl, end - 0.01).cover?.a).toBeGreaterThan(0.9);
    expect(frameAt(tl, end - 0.01).cover?.color).toBe('#000');
    expect(frameAt(tl, end + 0.25).cover?.a).toBeCloseTo(0.5, 1);
    expect(frameAt(tl, 1).cover).toBeNull();
  });
  it('BGMの音量はフェードイン・アウトし、使用区間の外は0', () => {
    const p = proj([10]);
    p.audio = { assetId: 'a', durationSec: 30, peaks: [], rms: [], useFrom: 5, useTo: 15, bgmAt: 0, fadeIn: { m: 'auto' }, fadeOut: { m: 'auto' }, beatOffset: 0, beatsPerBar: 4, loudness: { m: 'auto' }, markers: [], syncPoints: [] };
    expect(bgmGain(p, 0, 1, 2)).toBe(0);
    expect(bgmGain(p, 0.5, 1, 2)).toBeCloseTo(0.5);
    expect(bgmGain(p, 5, 1, 2)).toBe(1);
    expect(bgmGain(p, 9, 1, 2)).toBeCloseTo(0.5);
    expect(bgmGain(p, 11, 1, 2)).toBe(0);
  });
  it('セーフゾーン：縦型は第三者解説の目安、それ以外は工房独自の目安と明記する', () => {
    expect(safeZone('9:16')).toMatchObject({ top: 12.5, bottom: 22.5 });
    expect(safeZone('9:16').basisJa).toContain('第三者');
    expect(safeZone('16:9').basisJa).toContain('工房独自');
  });
});

describe('前のカットとまとめて生成', () => {
  it('付けると同じ単位になり、生成回数が減る。外すと元に戻る', () => {
    const p = proj([3, 3, 3]);
    const n0 = computeTimeline(p, kb).genCount;
    setJoinPrev(p, 1, true);
    expect(p.cuts[0].genUnitId).toBeTruthy();
    expect(p.cuts[1].genUnitId).toBe(p.cuts[0].genUnitId);
    expect(computeTimeline(p, kb).genCount).toBe(n0 - 1);
    setJoinPrev(p, 2, true);
    expect(computeTimeline(p, kb).genCount).toBe(n0 - 2);
    // 真ん中で外すと、前後に分かれ、1カットだけの単位は解除される
    setJoinPrev(p, 1, false);
    expect(p.cuts[0].genUnitId).toBeUndefined();
    expect(p.cuts[1].genUnitId).toBeTruthy();
    expect(p.cuts[2].genUnitId).toBe(p.cuts[1].genUnitId);
    expect(computeTimeline(p, kb).genCount).toBe(n0 - 1);
    setJoinPrev(p, 2, false);
    expect(p.cuts.every((c) => !c.genUnitId)).toBe(true);
    expect(computeTimeline(p, kb).genCount).toBe(n0);
  });
});

import { telopsAt } from '../../src/engine/preview';
import { editSpec, studioPlan } from '../../src/engine/production';

describe('時刻の整合（ランダムなカット列）', () => {
  const kinds = ['cut', 'dissolve', 'fade_black', 'fade_white'] as const;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  it('全体の尺＝ΣD−Σ重なり、採用区間が生成尺に収まり、重なりはDの半分以下。CSV・Studio配置案・プレビューで開始時刻が一致', () => {
    for (let run = 0; run < 40; run++) {
      const n = 2 + Math.floor(rnd() * 8);
      const p = proj(Array.from({ length: n }, () => 1 + Math.round(rnd() * 16) / 2));
      p.cuts.forEach((c, i) => {
        const room = Math.min(c.durationSec, p.cuts[i + 1]?.durationSec ?? c.durationSec) / 2;
        c.transitionOut = { kind: set(kinds[Math.floor(rnd() * 4)]), sec: Math.max(0.1, Math.floor(rnd() * room * 10) / 10) };
      });
      if (rnd() < 0.5 && n > 2) setJoinPrev(p, 1, true);
      p.telops.push({ id: 't1', kind: 'effect', text: 'あ', anchorCutId: p.cuts[n - 1].id, startSec: 0.2, endSec: 0.8, position: 'lower_safe', offsetPct: 0, styleId: { m: 'auto' } });
      const tl = computeTimeline(p, kb);
      const sumD = tl.cuts.reduce((a, c) => a + c.D, 0);
      const sumO = tl.cuts.reduce((a, c) => a + c.overlap, 0);
      expect(tl.total).toBeCloseTo(sumD - sumO, 6);
      expect(tl.issues.filter((x) => x.code === 'OVERLAP_TOO_LONG')).toEqual([]);
      for (const c of tl.cuts) {
        expect(c.overlap).toBeLessThanOrEqual(c.D / 2 + 1e-9);
        if (c.method === 'video' && c.unitHead && c.unitSize === 1) expect(c.useOut!).toBeLessThanOrEqual(c.G! + 1e-9);
      }
      expect(tl.telops[0].end).toBeLessThanOrEqual(tl.total + 1e-9);
      const csv = editSpec(p, kb, tl).cutsCsv.replace(/^\uFEFF/, '').trim().split('\r\n').slice(1).map((r) => r.split(','));
      csv.forEach((r, i) => expect(Number(r[5])).toBeCloseTo(tl.cuts[i].start, 6));
      const plan = studioPlan(p, kb, tl);
      tl.cuts.forEach((c) => expect(plan).toContain(`| ${c.start} | ${c.end} |`));
      // カットの境界の前後1ms：ディゾルブでなければ、境界の1ms後は次のカット
      tl.cuts.forEach((c, i) => {
        if (i === 0) return;
        const prev = tl.cuts[i - 1];
        if (prev.overlap > 0) return;
        expect(frameAt(tl, c.start - 0.001).cur?.index).toBe(i - 1);
        expect(frameAt(tl, c.start + 0.001).cur?.index).toBe(i);
      });
      // テロップは表示区間の中だけ
      const tt = tl.telops[0];
      expect(telopsAt(tl, ['あ'], tt.start - 0.001)).toEqual([]);
      expect(telopsAt(tl, ['あ'], tt.start + 0.001)).toEqual([0]);
      expect(telopsAt(tl, ['あ'], tt.end)).toEqual([]);
    }
  });
  it('重なりが尺の半分を超える転換は、削らずにエラーとして示す', () => {
    const p = proj([1.5, 4]);
    p.cuts[0].transitionOut = { kind: set('dissolve'), sec: 1 };
    expect(computeTimeline(p, kb).issues.some((x) => x.code === 'OVERLAP_TOO_LONG' && x.level === 'error')).toBe(true);
  });
  it('BGMが映像より短いとき、曲の終わり以降は音量0', () => {
    const p = proj([10, 10]);
    p.audio = { assetId: 'a', durationSec: 8, peaks: [], rms: [], useFrom: 0, useTo: 8, bgmAt: 2, fadeIn: { m: 'auto' }, fadeOut: { m: 'auto' }, beatOffset: 0, beatsPerBar: 4, loudness: { m: 'auto' }, markers: [], syncPoints: [] };
    expect(bgmGain(p, 5, 0, 0)).toBe(1);
    expect(bgmGain(p, 10.001, 0, 0)).toBe(0);
    expect(bgmGain(p, 19, 0, 0)).toBe(0);
  });
});

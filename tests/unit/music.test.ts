// Phase 2：楽曲（波形・音量の山・タップBPM・拍グリッド・音楽工房JSON）
import { describe, it, expect } from 'vitest';
import { analyzeChannels, loudnessPeaks, bpmFromTaps, beatGrid, snapToBeat, readMusicStudio, musicImportMarkers } from '../../src/engine/music';

const sf = (m: string, v?: unknown) => ({ m, v });
function musicProject(sections: any[], global: any = {}) {
  return JSON.stringify({
    format: 'music-prompt-studio/project',
    version: 1,
    name: 'テスト曲',
    global: { title: '星の歌', duration: sf('auto'), bpm: sf('auto'), meter: sf('auto'), tempoFeel: sf('auto'), ...global },
    sections,
  });
}
const sec = (name: string, mode: string, value?: number, s: any = {}) => ({ id: name, name, length: { mode, value }, s: { bpm: sf('auto'), tempoFeel: sf('auto'), meter: sf('auto'), ...s }, transition: sf('auto') });

describe('波形', () => {
  it('最大振幅と0.1秒ごとのRMSを作る', () => {
    const sr = 1000;
    const a = new Float32Array(sr * 3);
    for (let i = sr; i < sr * 2; i++) a[i] = 0.5;
    const r = analyzeChannels([a], sr);
    expect(r.durationSec).toBe(3);
    expect(r.rms).toHaveLength(30);
    expect(r.rms[15]).toBeCloseTo(0.5, 2);
    expect(r.rms[5]).toBe(0);
    expect(Math.max(...r.peaks)).toBeCloseTo(0.5, 2);
  });
  it('音量の山の候補は目立つ極大を4秒以上離して返す', () => {
    const rms = new Array(300).fill(0.1);
    for (let i = 95; i < 106; i++) rms[i] = 0.9;
    for (let i = 225; i < 236; i++) rms[i] = 0.8;
    const t = loudnessPeaks(rms);
    expect(t).toHaveLength(2);
    expect(t[0]).toBeCloseTo(10, 0);
    expect(t[1]).toBeCloseTo(23, 0);
  });
});

describe('BPMと拍グリッド', () => {
  it('タップの間隔の平均（直近8回）でBPMを出す。3回未満は出さない', () => {
    expect(bpmFromTaps([0, 500, 1000])).toBeNull();
    expect(bpmFromTaps([0, 500, 1000, 1500, 2000])).toBe(120);
    expect(bpmFromTaps([0, 500, 4000, 4600, 5200, 5800])).toBe(100);
  });
  it('起点と拍子から拍を並べ、小節の頭を区別する。吸着は最寄りの拍', () => {
    const a = { bpm: { value: 120, source: 'manual' as const, confirmed: true }, beatOffset: 0.25, beatsPerBar: 4 };
    const g = beatGrid(a, 0, 2.3);
    expect(g.map((x) => x.t)).toEqual([0.25, 0.75, 1.25, 1.75, 2.25]);
    expect(g.map((x) => x.downbeat)).toEqual([true, false, false, false, true]);
    expect(snapToBeat(a, 1.1)).toBe(1.25);
  });
});

describe('音楽プロンプト工房のJSON', () => {
  it('秒・小節・割合・おまかせを音楽工房と同じ計算で換算し、区間の頭を候補にする', () => {
    const mi = readMusicStudio(
      musicProject(
        [sec('イントロ', 'sec', 8), sec('Aメロ', 'bars', 8), sec('サビ', 'ratio', 25), sec('アウトロ', 'auto')],
        { duration: sf('set', 80), bpm: sf('set', 120), meter: sf('set', '4/4') },
      ),
    );
    expect(mi.sections.map((s) => s.sec)).toEqual([8, 16, 20, 36]);
    expect(mi.starts.map((s) => s.t)).toEqual([0, 8, 24, 44]);
    expect(mi.bpm).toBe(120);
    expect(mi.beatsPerBar).toBe(4);
    const mk = musicImportMarkers(mi, 70);
    expect(mk.every((m) => m.status === 'candidate' && m.source === 'music_studio')).toBe(true);
    expect(mk.map((m) => m.label)).toEqual(['イントロ', 'Aメロ', 'サビ', 'アウトロ']);
  });
  it('時間が求まらない区間以降は「時間不明」に入れる', () => {
    const mi = readMusicStudio(musicProject([sec('A', 'sec', 10), sec('B', 'auto'), sec('C', 'sec', 5)]));
    expect(mi.starts.map((s) => s.name)).toEqual(['A']);
    expect(mi.unknown).toEqual(['B', 'C']);
  });
  it('形式・版が違えば拒否する', () => {
    expect(() => readMusicStudio('{"format":"x"}')).toThrow(/音楽プロンプト工房/);
    expect(() => readMusicStudio(JSON.stringify({ format: 'music-prompt-studio/project', version: 2, sections: [] }))).toThrow(/版/);
  });
});

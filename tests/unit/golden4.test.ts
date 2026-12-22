// v0.4.0（保存形式 版3）のセリフ入りプロジェクトを開いて、出力が変わらないことを確かめる
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { migrateProject } from '../../src/model/migrate';
import { golden4Outputs } from './golden4';
import { kb as loadKb } from './helpers';
const kb = loadKb();
const v3 = JSON.parse(readFileSync(new URL('./fixtures/v3_projects.json', import.meta.url), 'utf8'));
const old = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/v040_outputs.json.gz', import.meta.url))).toString('utf8'));
describe('版3（v0.4.0）からの移行', () => {
  const opened = Object.fromEntries(Object.entries(v3).map(([k, raw]) => [k, migrateProject(raw)]));
  it('版4になり、話し方の語と順番・自由入力・話者・字幕が変わらない。自由入力のあるセリフにだけ、出力を保つ印が付く', () => {
    for (const [k, r] of Object.entries(opened)) {
      expect(r.ok, r.error).toBe(true);
      const p = structuredClone(r.project!);
      expect(p.version).toBe(4);
      expect(p.characters.every((c) => !c.voice)).toBe(true);
      for (const c of p.cuts) {
        if (!c.speech) continue;
        expect(!!c.speech.legacyNotes).toBe(!!(c.speech.voiceEn || c.speech.deliveryEn));
        expect(c.speech.voice).toBeUndefined();
        delete c.speech.legacyNotes;
      }
      expect({ ...p, version: 3 }).toEqual(v3[k]);
    }
  });
  it('4構成×8出力先の、プロンプト・設定メモ・確認項目・指示書・編集指示書・CSV・時刻が、v0.4.0と一字も違わない（speech.csv は末尾に1列増えるだけ）', () => {
    const now = golden4Outputs(kb, Object.fromEntries(Object.entries(opened).map(([k, r]) => [k, r.project!])));
    expect(Object.keys(now)).toEqual(Object.keys(old));
    for (const k of Object.keys(old))
      for (const f of Object.keys(old[k])) {
        const a = JSON.parse(JSON.stringify(now[k][f]));
        if (f === 'speechCsv') expect((a as string).replace(/,voice\r\n/, '\r\n').replace(/,(yes|no),(?=\r\n|$)/g, ',$1'), `${k} ${f}`).toBe(old[k][f]);
        else expect(a, `${k} ${f}`).toEqual(old[k][f]);
      }
  });
});

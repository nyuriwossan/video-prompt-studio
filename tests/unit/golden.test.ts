// v0.3.0（保存形式 版2）で作ったプロジェクトを開いて、出力が変わらないことを確かめる
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { migrateProject } from '../../src/model/migrate';
import { PROJECT_VERSION } from '../../src/model/defaults';
import { goldenOutputs } from './golden';
import { kb as loadKb } from './helpers';

const kb = loadKb();
const v2 = JSON.parse(readFileSync(new URL('./fixtures/v2_projects.json', import.meta.url), 'utf8'));
const old = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/v030_outputs.json.gz', import.meta.url))).toString('utf8'));

describe('旧形式のプロジェクトと、セリフなしの出力', () => {
  const opened = Object.fromEntries(
    Object.entries(v2).map(([k, raw]) => {
      const r = migrateProject(raw);
      expect(r.ok, `${k}: ${r.error}`).toBe(true);
      return [k, r.project!];
    }),
  );
  it('最新の版になり、セリフはなし、テロップには種類が付く。ほかの内容は変わらない', () => {
    for (const [k, p] of Object.entries(opened)) {
      const src = v2[k];
      expect(p.version).toBe(PROJECT_VERSION);
      expect(p.cuts.every((c) => !c.speech)).toBe(true);
      p.telops.forEach((t, i) => expect(t.kind).toBe(src.telops[i].styleId.v === 'title' ? 'title' : 'effect'));
      expect({ ...p, version: 2, telops: p.telops.map(({ kind, ...t }) => (void kind, t)) }).toEqual(src);
    }
  });
  it('6構成×9サービスの生成プロンプト・指示書・編集指示書・CSVが、v0.3.0と一字も違わない（telops.csv は末尾に2列増えるだけ）', () => {
    const now = goldenOutputs(kb, opened);
    expect(Object.keys(now)).toEqual(Object.keys(old));
    for (const k of Object.keys(old)) {
      if (k.endsWith('/docs')) {
        const [a, b] = [now[k] as string[], old[k] as string[]];
        // 意図した変更：生成音声を使うカットがあれば、BGMがなくても「音量」を出す（v0.4.0）
        if (k.startsWith('use/')) {
          expect(a[2], k).toContain('\n\n## 音量\n- 全体：-14 LUFS');
          a[2] = a[2].replace(/\n\n## 音量\n- 全体：[^\n]*/, '');
        }
        expect(a.slice(0, 6), k).toEqual(b.slice(0, 6));
        const strip = (s: string) => s.split('\r\n').map((l) => l.replace(/,(kind|title|effect),(speech_cut_no)?$/, '')).join('\r\n');
        expect(strip(a[6]), k).toBe(b[6]);
      } else expect(now[k], k).toEqual(old[k]);
    }
  });
});

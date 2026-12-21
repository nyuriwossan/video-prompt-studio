// data/source（原本・無改変）と data/overlay（追記）を結合し、public/data に実行時データを書き出す。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const read = (p) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf8'));
const out = (name, obj) => writeFileSync(new URL('../public/data/' + name, import.meta.url), JSON.stringify(obj));
mkdirSync(new URL('../public/data/', import.meta.url), { recursive: true });

const overlay = read('data/overlay/dictionary_overlay.json').items;
const kinds = [
  ['motion', 'data/source/04_video_prompt_dictionary.json'],
  ['camera', 'data/source/05_camera_dictionary.json'],
  ['direction', 'data/source/06_direction_dictionary.json'],
];
const items = [];
for (const [kind, file] of kinds) {
  for (const it of read(file).items) {
    const o = overlay[it.id] || {};
    items.push({
      id: it.id,
      kind,
      nameJa: it.name_ja,
      category: it.category.split('/').at(-1),
      en: o.en ?? it.example_en,
      ja: o.ja ?? it.example_ja,
      tipJa: it.effective_description,
      failureJa: it.failure_patterns,
      scope: it.scope,
      group: o.group ?? kind,
      role: o.role ?? null,
      jaSubject: o.jaSubject ?? 'ga',
      needs: o.needs ?? [],
      conflicts: o.conflicts ?? [],
      // 必要な人数。英文に人物の差し込みがあれば1人以上
      minPeople: o.minPeople ?? (/\{[SsPpo]\}/.test(o.en ?? it.example_en) || o.none ? 1 : 0),
      ...(o.none ? { none: o.none } : {}),
      ...(o.multi ? { multi: o.multi } : {}),
      requires: o.requires ?? null,
      status: o.status ?? 'unverified',
      evidenceJa: o.evidence ?? it.evidence_note,
    });
  }
}
out('dictionary.json', { version: read('data/overlay/dictionary_overlay.json').version, items });
for (const n of ['presets', 'timing', 'services', 'defaults', 'telop_styles', 'material_rules', 'direction_presets', 'term_pairs']) out(n + '.json', read(`data/overlay/${n}.json`));
out('data_meta.json', {
  builtAt: new Date().toISOString(),
  dictionary: items.length,
  presets: read('data/overlay/presets.json').presets.length,
  services: read('data/overlay/services.json').services.length,
  researchDate: '2026-12-20',
  museSupplementDate: '2026-12-21',
});
console.log(`build-data: dictionary ${items.length} items`);

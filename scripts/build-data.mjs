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
// 演出スタイル用に足した語彙（辞書61項目とは別枠）
const phrases = read('data/overlay/style_phrases.json');
out('style_phrases.json', {
  version: phrases.version,
  ai_verified: phrases.ai_verified,
  items: phrases.items.map((x) => ({
    id: x.id, kind: x.kind, nameJa: x.nameJa, category: x.category, en: x.en, ja: x.ja,
    tipJa: '特定の場所や季節を含まない言い回しです。', failureJa: '開始フレームにない物や場所を前提にすると、指示と絵が食い違います。',
    scope: 'common', group: x.kind === 'motion' ? (x.role === 'aux' ? 'motion_minor' : ['turn_around', 'st_turn_smile', 'st_turn_sharp', 'st_ready', 'st_pose'].includes(x.id) ? 'motion_major' : 'motion_minor') : x.kind,
    role: x.role, jaSubject: x.jaSubject, minPeople: x.minPeople, ...(x.none ? { none: x.none } : {}),
    needs: { st_turn_smile: ['side', 'back', 'face'], st_turn_sharp: ['side', 'back'], st_pose: ['full_body'], st_ready: ['full_body'], st_smile: ['face'], st_eyes_open_smile: ['face'], st_smile_to_serious: ['face', 'end_frame'], st_orbit: ['side'] }[x.id] ?? [],
    conflicts: [], requires: null, status: 'unverified', evidenceJa: `演出スタイル資料の「${x.sourceJa}」をもとに工房で言い回しを作成（未検証）`, pack: 'style',
  })),
});
for (const n of ['style_presets', 'presets', 'timing', 'services', 'defaults', 'telop_styles', 'material_rules', 'direction_presets', 'term_pairs']) out(n + '.json', read(`data/overlay/${n}.json`));
out('data_meta.json', {
  builtAt: new Date().toISOString(),
  dictionary: items.length,
  presets: read('data/overlay/presets.json').presets.length,
  services: read('data/overlay/services.json').services.length,
  styles: read('data/overlay/style_presets.json').styles.length,
  stylePhrases: phrases.items.length,
  researchDate: '2026-12-20',
  museSupplementDate: '2026-12-21',
});
console.log(`build-data: dictionary ${items.length} items`);

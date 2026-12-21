import { readFileSync } from 'node:fs';
import { makeKB, type KB } from '../../src/data/kb';
const read = (n: string) => JSON.parse(readFileSync(new URL(`../../public/data/${n}.json`, import.meta.url), 'utf8'));
export function kb(): KB {
  return makeKB({
    dictionary: read('dictionary'), presets: read('presets'), services: read('services'), defaults: read('defaults'),
    telop_styles: read('telop_styles'), timing: read('timing'), material_rules: read('material_rules'), data_meta: read('data_meta'),
    direction_presets: read('direction_presets'), term_pairs: read('term_pairs'), style_phrases: read('style_phrases'), style_presets: read('style_presets'),
  });
}

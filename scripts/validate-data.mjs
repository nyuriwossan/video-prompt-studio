// 実行時データの検査。エラーがあればビルドを止める。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const read = (p) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf8'));
const errors = [];
const warns = [];
const base = read('public/data/dictionary.json').items;
const phrases = read('public/data/style_phrases.json');
if (base.length !== 61) errors.push(`辞書の件数が61ではない: ${base.length}`);
// 辞書61項目と、演出スタイル用に足した語彙を同じ規則で検査する
const dict = [...base, ...phrases.items];
const ids = new Set();
for (const it of dict) {
  if (ids.has(it.id)) errors.push(`辞書ID重複: ${it.id}`);
  ids.add(it.id);
  const tokens = it.en.match(/\{[^}]*\}/g) || [];
  for (const t of tokens) if (!['{S}', '{s}', '{P}', '{p}', '{o}'].includes(t)) errors.push(`${it.id}: 英文に未知の差し込み ${t}`);
  for (const t of it.ja.match(/\{[^}]*\}/g) || []) if (t !== '{名}') errors.push(`${it.id}: 日本語に未知の差し込み ${t}`);
  if (/\b(She|she|Her|her|He|he|His|his|him)\b/.test(it.en)) warns.push(`${it.id}: 英文に代名詞が残っている（${it.en}）`);
  if (/彼女|彼/.test(it.ja)) warns.push(`${it.id}: 日本語に代名詞が残っている`);
}
for (const it of dict) for (const c of it.conflicts) if (!ids.has(c)) errors.push(`${it.id}: conflicts に存在しないID ${c}`);
const overlay = read('data/overlay/dictionary_overlay.json').items;
for (const k of Object.keys(overlay)) if (!ids.has(k)) errors.push(`追記ファイルに原本にないID: ${k}`);
const presets = read('public/data/presets.json').presets;
const pids = new Set();
for (const p of presets) {
  if (pids.has(p.id)) errors.push(`プリセットID重複: ${p.id}`);
  pids.add(p.id);
  const sum = p.cuts.reduce((a, c) => a + c.sec, 0);
  if (Math.abs(sum - p.baseDurationSec) > 1e-6) errors.push(`${p.id}: カット秒数の合計 ${sum} が ${p.baseDurationSec} と違う`);
  for (const c of p.cuts) {
    for (const m of c.motions) if (dict.find((d) => d.id === m)?.kind !== 'motion') errors.push(`${p.id}: 動きIDが不正 ${m}`);
    for (const d of c.directions) if (dict.find((x) => x.id === d)?.kind !== 'direction') errors.push(`${p.id}: 演出IDが不正 ${d}`);
    if (c.camera && dict.find((x) => x.id === c.camera)?.kind !== 'camera') errors.push(`${p.id}: カメラIDが不正 ${c.camera}`);
  }
}
// 日英の整合（片方の言語にだけある指示を検出）
const terms = read('public/data/term_pairs.json').pairs;
for (const it of dict) {
  for (const t of terms) {
    const ja = new RegExp(t.ja).test(it.ja);
    const en = new RegExp(t.en, 'i').test(it.en);
    if (ja && !en) errors.push(`${it.id}: 日本語に「${t.id}」の指示があるが英文にない（${it.ja}｜${it.en}）`);
    if (t.both && en && !ja) errors.push(`${it.id}: 英文に「${t.id}」の指示があるが日本語にない（${it.en}｜${it.ja}）`);
  }
}
// 人物なし・複数人の言い回し：日英の整合と、人物の語が残っていないこと
for (const it of dict)
  for (const v of ['none', 'multi']) {
    const x = it[v];
    if (!x) continue;
    if (!x.en || !x.ja) errors.push(`${it.id}.${v}: 日英がそろっていない`);
    for (const t of terms) {
      const ja = new RegExp(t.ja).test(x.ja);
      const en = new RegExp(t.en, 'i').test(x.en);
      if ((ja && !en) || (t.both && en && !ja)) errors.push(`${it.id}.${v}: 「${t.id}」が片方の言語にしかない（${x.ja}｜${x.en}）`);
    }
    if (v === 'none' && (/\{/.test(x.en + x.ja) || /\b(face|hair|eyes|hands?|character)\b/i.test(x.en) || /顔|髪|瞳|衣装|人物/.test(x.ja))) errors.push(`${it.id}.none: 人物の語が入っている（${x.ja}｜${x.en}）`);
  }
for (const it of dict) {
  if (/[\u3040-\u30ff\u3400-\u9fff]/.test(it.en)) errors.push(`${it.id}: 英文に日本語が混じっている`);
  if (it.kind !== 'motion' && it.minPeople > 0 && !it.none) errors.push(`${it.id}: 人物なしのカットで使う言い回しがない`);
}
// 日本語の主語：「名が」を付ける項目は、本文の先頭に別の主語（〜が）がない
for (const it of dict) {
  if (it.kind !== 'motion' || it.role === 'timing') continue;
  if (it.jaSubject === 'ga' && /^(視線|瞳|目|顔|表情|髪|長い髪|前髪|衣装|服|スカート|リボン|二人|学生|人々|カメラ|背景)が/.test(it.ja)) errors.push(`${it.id}: 日本語の先頭に主語があるのに「名が」を付ける設定（主語が重なる）：${it.ja}`);
}
// 同じ指示の繰り返し（1項目の中で同じ意味の文が2回）
for (const it of dict) {
  const s = it.en.split(/(?<=\.)\s+/);
  if (s.length > 1 && s.filter((x) => /camera/i.test(x)).length > 1 && it.kind === 'camera' && /still|locked/i.test(it.en)) errors.push(`${it.id}: カメラ静止の指示が1項目の中で繰り返されている`);
}
// 動きの役割
for (const it of dict) if (it.kind === 'motion' && !['main', 'aux', 'timing'].includes(it.role)) errors.push(`${it.id}: 動きの役割（main/aux/timing）がない`);
// 演出プリセット
const dps = read('public/data/direction_presets.json').presets;
const budget = read('public/data/defaults.json').motionBudget.tiers[0];
for (const p of dps) {
  const items = p.motions.map((m) => dict.find((d) => d.id === m));
  if (items.some((x) => x?.kind !== 'motion')) errors.push(`演出プリセット ${p.id}: 動きIDが不正`);
  if (items.filter((x) => x?.role === 'main').length > budget.main) errors.push(`演出プリセット ${p.id}: 主動作が多い`);
  if (items.filter((x) => x?.role === 'aux').length > 3) errors.push(`演出プリセット ${p.id}: 補助動作が多い`);
  if (items.some((x) => x?.role === 'timing')) errors.push(`演出プリセット ${p.id}: 時間の指定は入れない`);
  if (p.camera && dict.find((x) => x.id === p.camera)?.kind !== 'camera') errors.push(`演出プリセット ${p.id}: カメラIDが不正`);
  for (const d of p.directions) if (dict.find((x) => x.id === d)?.kind !== 'direction') errors.push(`演出プリセット ${p.id}: 演出IDが不正 ${d}`);
  const all = [...p.motions, p.camera, ...p.directions].filter(Boolean);
  for (const a of all) for (const c of dict.find((x) => x.id === a)?.conflicts ?? []) if (all.includes(c)) errors.push(`演出プリセット ${p.id}: ${a} と ${c} が矛盾`);
}
// 演出スタイル
const st = read('public/data/style_presets.json');
const src = JSON.parse(readFileSync(new URL('../data/source/style_presets_sp01_sp20.json', import.meta.url), 'utf8')).items;
const roles = ['hook', 'intro', 'develop', 'climax', 'afterglow'];
const cats = new Set(st.categories.map((c) => c.id));
const telopIds = new Set(read('public/data/telop_styles.json').styles.map((x) => x.id));
if (st.ai_verified !== false || phrases.ai_verified !== false) errors.push('演出スタイル: ai_verified は false のままにする');
if (st.styles.length !== 20) errors.push(`演出スタイルが20種ではない: ${st.styles.length}`);
st.styles.forEach((x, k) => {
  const e = (m) => errors.push(`${x.id}: ${m}`);
  const o = src[k];
  if (x.id !== o.id || x.nameJa !== o.name_ja) e('原本と並びが違う');
  if (x.ai_verified !== false) e('ai_verified が false ではない');
  if (x.recommendedSec !== o.recommended_duration_sec || x.minSec !== o.min_duration_sec) e('尺が原本と違う');
  if (x.cuts.reduce((a, c) => a + c.ratioPct, 0) !== 100) e('尺比率の合計が100ではない');
  if (!cats.has(x.category)) e(`分類が不正 ${x.category}`);
  if (!telopIds.has(x.telopStyle)) e(`テロップのスタイルが不正 ${x.telopStyle}`);
  x.cuts.forEach((c, i) => {
    if (c.ratioPct !== o.cuts[i].ratio_pct || (c.people > 0) !== o.cuts[i].has_person) e(`カット${i + 1}の尺比率か人物の有無が原本と違う`);
    if (!roles.includes(c.role)) e(`カット${i + 1}の役割が不正 ${c.role}`);
    const pick = (ids, kind) => ids.map((id) => { const d = dict.find((y) => y.id === id); if (d?.kind !== kind) e(`カット${i + 1}のIDが不正 ${id}`); return d; }).filter(Boolean);
    const ms = pick([...c.main, ...c.aux], 'motion');
    const others = [...pick(c.directions, 'direction'), ...(c.camera ? pick([c.camera], 'camera') : [])];
    if (c.aux.some((id) => dict.find((y) => y.id === id)?.role !== 'aux')) e(`カット${i + 1}の補助動作に補助でない動きがある`);
    if (c.method === 'video' && !c.camera) e(`カット${i + 1}にカメラがない`);
    if (c.directions.length > 2) e(`カット${i + 1}の演出が多い`);
    for (const d of [...ms, ...others]) if (c.people < d.minPeople && !(c.people === 0 && d.none)) e(`カット${i + 1}：${c.people}人なのに「${d.nameJa}」がある`);
    if (c.method === 'video' && !ms.length) e(`カット${i + 1}に動きがない`);
  });
});
const sv = read('public/data/services.json');
const basisOk = new Set(sv.basisValues);
const walk = (path, v) => {
  if (v && typeof v === 'object' && !Array.isArray(v) && 'basis' in v && 'value' in v) {
    if (!basisOk.has(v.basis)) errors.push(`${path}: 不明な basis ${v.basis}`);
    if (v.value === null && v.basis !== 'unknown') errors.push(`${path}: 値が null なのに basis が ${v.basis}`);
    if (v.value !== null && v.basis === 'unknown') errors.push(`${path}: basis が unknown なのに値がある`);
    if (!v.checkedAt) errors.push(`${path}: 確認日がない`);
    return;
  }
  if (Array.isArray(v)) v.forEach((x, i) => walk(`${path}[${i}]`, x));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(`${path}.${k}`, x);
};
const sids = new Set();
for (const s of sv.services) {
  if (sids.has(s.id)) errors.push(`サービスID重複: ${s.id}`);
  sids.add(s.id);
  walk(s.id, s);
  // セリフの音声生成：全サービスで「対応・非対応・未確認」と根拠を区別する
  for (const x of [s, ...(s.id === 'pixai' ? s.models : [])]) {
    const sp = x.speech;
    if (!sp || ![true, false, null].includes(sp.value) || !sp.noteJa) errors.push(`${s.id}/${x.id}: セリフへの対応（speech）が書かれていない`);
    if (sp?.langs && !sp.langs.every((l) => ['ja', 'en', 'zh', 'ko'].includes(l))) errors.push(`${s.id}/${x.id}: speech.langs が不正`);
  }
}
mkdirSync(new URL('../reports/', import.meta.url), { recursive: true });
const md = `# データ検証\n\n- 実行: ${new Date().toISOString()}\n- 辞書 ${base.length}件・追加の語彙 ${phrases.items.length}件・演出スタイル ${st.styles.length}件・プリセット ${presets.length}件・サービス ${sv.services.length}件\n- 結果: ${errors.length ? 'FAIL' : 'PASS'}（エラー ${errors.length}・警告 ${warns.length}）\n\n${errors.map((e) => '- エラー: ' + e).join('\n')}\n${warns.map((e) => '- 警告: ' + e).join('\n')}\n`;
writeFileSync(new URL('../reports/data-validation.md', import.meta.url), md);
console.log(`validate-data: errors ${errors.length}, warnings ${warns.length}`);
for (const e of [...errors, ...warns]) console.log(' ', e);
if (errors.length) process.exit(1);

// 演出スタイル SP01〜SP20：適用・併用・尺・日英・人数・手動編集の保護・解除・切り替え・保存
import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { createCharacter, createCut, createProject, isSet, set } from '../../src/model/defaults';
import { computeTimeline } from '../../src/model/timeline';
import { applyPreset, fitToTotal } from '../../src/engine/compose';
import { buildFromStyle, isManual, overlayStyle, previewOverlay, previewRelease, releaseStyle, styleBaseBlocked, styleEditNotes, LOOK_KEYS } from '../../src/engine/style';
import { checkProject } from '../../src/engine/checks';
import { buildElements, cutContext } from '../../src/engine/elements';
import { outputCut } from '../../src/engine/output';
import { allUnitPrompts, editSpec, productionDocs } from '../../src/engine/production';
import { frameAt } from '../../src/engine/preview';
import { migrateProject } from '../../src/model/migrate';
import { exportProjectZip, importProjectZip } from '../../src/storage/archive';
import { exportProductionSplit, exportProductionZip } from '../../src/storage/production';
import { unzipSync, strFromU8 } from 'fflate';
import type { Cut, Project } from '../../src/model/types';
import { kb as loadKb } from './helpers';

const kb = loadKb();
const SP = kb.styles.map((s) => s.id);
const PERSON_EN = /\b(she|he|her|his|him|they|their|them|character|characters|face|hair|hairstyle|outfit|eyes|shoulder|hands?)\b/i;
const JA = /[\u3040-\u30ff\u3400-\u9fff]/;
function base(chars = 2): Project {
  const p = createProject('pv', 'x');
  p.characters = [createCharacter({ name: 'セオ', nameEn: 'Teo', pronoun: 'he' }), createCharacter({ name: 'ミラ', nameEn: 'Mira', pronoun: 'she' }), createCharacter({ name: 'ユキ', nameEn: 'Yuki' })].slice(0, chars);
  p.cuts[0].subjects = [p.characters[0].id];
  p.plan.title = '星の歌';
  p.output.target = 'muse';
  return p;
}
const clone = <T,>(x: T): T => structuredClone(x);
/** 演出スタイルが触ってはいけない部分 */
const skeleton = (p: Project, kbx = kb) =>
  p.cuts.map((c, i) => ({
    id: c.id, label: c.label, role: c.role, subjects: c.subjects, shot: c.shotSize, start: c.startFrame, end: c.endFrame, refs: c.refs, method: c.method, results: c.results,
    main: cutContext(p, kbx, i).motions.filter((m) => m.role !== 'aux').map((m) => m.id),
  }));
const starts = (p: Project) => computeTimeline(p, kb).cuts.map((c) => c.start);
const errors = (p: Project) => checkProject(p, kb).filter((i) => i.level === 'error').map((i) => `${i.code}:${i.msg}`);

describe('データ', () => {
  it('20種すべて ai_verified:false。語彙は日英がそろい、辞書61項目とは別枠', () => {
    expect(kb.styles).toHaveLength(20);
    for (const s of kb.styles) expect(s.ai_verified).toBe(false);
    expect(kb.dict).toHaveLength(61);
    expect(kb.presets.map((p) => p.id)).toEqual(['P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08', 'P09', 'P10', 'P11', 'P12']);
    for (const w of kb.phrases) {
      expect(w.status).toBe('unverified');
      expect(w.en, w.id).not.toMatch(JA);
      expect(w.ja, w.id).toMatch(JA);
      expect(kb.dict.some((d) => d.id === w.id)).toBe(false);
    }
  });
});

describe('スタイルだけで作る', () => {
  it('全20種 × 最低尺・推奨尺・60秒 × 出力先3つ：5カット、完成尺ちょうど、採用区間が生成尺に収まる、エラーなし', () => {
    for (const s of kb.styles)
      for (const total of [s.minSec, s.recommendedSec, 60])
        for (const target of ['muse', 'muse_video_2_api', 'pixai']) {
          const p = base();
          p.output.target = target;
          buildFromStyle(p, kb, s.id, total);
          const at = `${s.id} ${total}秒 ${target}`;
          const tl = computeTimeline(p, kb);
          expect(p.cuts, at).toHaveLength(5);
          expect(tl.total, at).toBeCloseTo(total, 6);
          for (const c of tl.cuts) if (c.method === 'video') expect(c.useOut!, at).toBeLessThanOrEqual(c.G! + 1e-9);
          // 開始フレーム未登録と、サービスが公式に示す最長（PIXAI）以外のエラーは出ない
          const e = errors(p).filter((x) => !x.startsWith('NO_START_FRAME') && !x.startsWith('OVER_SERVICE_MAX'));
          expect(e, at).toEqual([]);
        }
  });
  it('60秒にすると10秒を超えるカットには注意と分割案が出るが、止めない（エラーにしない）', () => {
    for (const id of SP.filter((x) => x !== 'SP20')) {
      const p = base();
      buildFromStyle(p, kb, id, 60);
      const long = checkProject(p, kb).filter((i) => i.code === 'MUSE_LONG_UNVERIFIED');
      expect(long.length, id).toBeGreaterThan(0);
      for (const i of long) {
        expect(i.level).toBe('warning');
        expect(i.msg).toContain('公式の上限ではなく');
        expect(i.options!.join()).toMatch(/分ける/);
      }
      expect(allUnitPrompts(p, kb).length, id).toBeGreaterThan(0);
    }
  });
  it('最低の目安より短いと注意（適用は止めない）。作ったあとはカットを増減できる', () => {
    const p = base();
    buildFromStyle(p, kb, 'SP01', 10);
    expect(checkProject(p, kb).find((i) => i.code === 'STYLE_TOO_SHORT')?.level).toBe('warning');
    p.cuts.splice(1, 1);
    p.cuts.push(createCut({ durationSec: 3 }));
    p.cuts.push(createCut({ durationSec: 3 }));
    expect(computeTimeline(p, kb).cuts).toHaveLength(6);
    expect(errors(p).filter((x) => !x.startsWith('NO_START'))).toEqual([]);
  });
  it('SP15は2人必要。1人なら理由を返して作らない。SP20は全カットが静止画演出', () => {
    const p = base(1);
    expect(styleBaseBlocked(p, kb.styleById.get('SP15')!)).toContain('2人');
    expect(() => buildFromStyle(p, kb, 'SP15')).toThrow(/2人/);
    const q = base();
    buildFromStyle(q, kb, 'SP15');
    expect(q.cuts.map((c) => c.subjects.length)).toEqual([2, 1, 1, 2, 2]);
    expect(q.cuts[1].subjects).not.toEqual(q.cuts[2].subjects);
    buildFromStyle(q, kb, 'SP20', 30);
    expect(computeTimeline(q, kb).genCount).toBe(0);
  });
});

describe('構成プリセットとの併用', () => {
  it('12種 × 20種の240通り：カット数・順番・主動作・画像・映る人物、各カットの開始時刻と完成尺が変わらず、新しいエラーが出ない', () => {
    for (const pr of kb.presets) {
      const p0 = base(3);
      applyPreset(p0, kb, pr.id);
      p0.cuts.forEach((c, i) => (c.startFrame = { assetId: `a${i}` }));
      const sk = JSON.stringify(skeleton(p0));
      const st = starts(p0);
      const total = computeTimeline(p0, kb).total;
      const e0 = errors(p0);
      let differs = 0;
      for (const id of SP) {
        const p = clone(p0);
        const rep = overlayStyle(p, kb, id);
        const at = `${pr.id}+${id}`;
        expect(JSON.stringify(skeleton(p)), at).toBe(sk);
        expect(starts(p), at).toEqual(st);
        expect(computeTimeline(p, kb).total, at).toBeCloseTo(total, 6);
        expect(errors(p).filter((x) => !e0.includes(x)), at).toEqual([]);
        expect(rep.kept, at).toEqual([]);
        if (JSON.stringify(p.cuts) !== JSON.stringify(p0.cuts)) differs++;
      }
      expect(differs, pr.id).toBe(20);
    }
  });
  it('補助動作そのものが見せ場のカット（髪・衣装の揺れの寄り）では、その動作を差し替えない', () => {
    const p = base();
    applyPreset(p, kb, 'P01');
    const m = clone(p.cuts[5].motions);
    expect(m).toEqual(set(['hair_sway', 'cloth_sway']));
    for (const id of SP) {
      overlayStyle(p, kb, id);
      expect(p.cuts[5].motions, id).toEqual(m);
    }
    const q = base();
    buildFromStyle(q, kb, 'SP09');
    overlayStyle(q, kb, 'SP12');
    releaseStyle(q, kb);
    expect(isSet(q.cuts[1].motions) && q.cuts[1].motions.v).toEqual(['blink_breathing', 'st_hair']);
  });
  it('選んだあとに構成プリセットを変えると、新しいカットに重ね直す', () => {
    const p = base();
    applyPreset(p, kb, 'P01');
    overlayStyle(p, kb, 'SP10');
    applyPreset(p, kb, 'P11');
    expect(p.plan.style?.id).toBe('SP10');
    expect(p.cuts.some((c) => isSet(c.directions) && c.directions.v.includes('st_low_key'))).toBe(true);
    expect(computeTimeline(p, kb).total).toBeCloseTo(20, 6);
  });
  it('同期点はずれない。短いカット・手で決めた生成尺・まとめて生成では、ディゾルブを入れずに理由を返す', () => {
    const p = base();
    p.cuts = [2, 4, 0.5, 4, 4].map((d) => createCut({ durationSec: d, subjects: [p.characters[0].id] }));
    p.cuts[3].genSec = set(4);
    const s0 = starts(p);
    const rep = overlayStyle(p, kb, 'SP13');
    expect(starts(p)).toEqual(s0);
    expect(rep.skipped.map((x) => x.reason).join()).toMatch(/カットが短い/);
    const q = base();
    q.cuts = [4, 4, 4, 4, 4].map((d) => createCut({ durationSec: d, subjects: [q.characters[0].id], genUnitId: 'g' }));
    expect(overlayStyle(q, kb, 'SP13').skipped.map((x) => x.reason).join()).toMatch(/まとめて生成/);
  });
});

describe('生成と後編集の分離・日英', () => {
  it('全20種の生成プロンプトに、転換・テロップ・フェード・拍合わせの語が入らない。英文に日本語が混じらず、@Image は添付があるときだけ', () => {
    for (const s of kb.styles) {
      const p = base();
      buildFromStyle(p, kb, s.id);
      p.output.target = 'muse_video_2_api';
      for (const u of allUnitPrompts(p, kb)) {
        expect(u.en, s.id).not.toMatch(JA);
        expect(u.en + u.ja, s.id).not.toMatch(/fade|flash|dissolve|caption|subtitle|beat|フェード|フラッシュ|ディゾルブ|テロップ|拍/i);
        expect(u.en, s.id).not.toContain('@Image');
      }
      const spec = editSpec(p, kb);
      expect(spec.md, s.id).toContain('後編集で実現する演出');
      if (s.opening) {
        expect(spec.md, s.id).toContain('黒からフェードインする');
        expect(spec.cutsCsv.split('\r\n')[1], s.id).toMatch(/fade_black,0\.5$/);
      }
      expect(productionDocs(p, kb).instruction).toContain('未検証の設計提案');
    }
    const p = base();
    buildFromStyle(p, kb, 'SP01');
    expect(styleEditNotes(p, kb).join()).toContain('白フラッシュは生成せず');
  });
  it('振り返りの文に含まれる髪の揺れを、補助動作で繰り返さない', () => {
    const p = base();
    buildFromStyle(p, kb, 'SP05');
    const els = buildElements(p, kb, 0);
    expect(els.map((e) => e.en).join(' ').match(/hair sway/g)).toHaveLength(1);
    expect(els.map((e) => e.ja).join('').match(/髪が/g)).toHaveLength(1);
  });
  it('参照タグは添付順から振る（スタイルでは固定しない）', () => {
    const p = base();
    buildFromStyle(p, kb, 'SP01');
    p.output.target = 'muse_video_2_api';
    p.assetRefs = ['s', 'r'].map((id) => ({ id, kind: 'image', name: id, mime: 'image/png', ext: 'png', bytes: 1, type: 'other', attrs: {}, usage: 'generation', addedAt: '' }));
    p.characters[0].refAssetIds = ['r'];
    p.cuts[0].startFrame = { assetId: 's' };
    const u = allUnitPrompts(p, kb);
    expect(u[0].en).toContain('@Image1 is the opening frame');
    expect(u[0].en).toContain('in @Image2');
    expect(u[2].en).toContain('in @Image1'); // 開始フレームのないカットでは参照資料が1番
    expect(u[1].en).not.toContain('@Image'); // 人物なしのカットには外見の参照資料を付けない
  });
  it('映る人数が0・1・2・3人のどれでも、人物の文と人数が食い違わない', () => {
    for (const id of SP)
      for (const n of [0, 1, 2, 3]) {
        const p = base(3);
        p.cuts = Array.from({ length: 6 }, () => createCut({ durationSec: 4, subjects: p.characters.slice(0, n).map((c) => c.id) }));
        overlayStyle(p, kb, id);
        expect(checkProject(p, kb).filter((i) => i.code.startsWith('PEOPLE')), `${id} ${n}人`).toEqual([]);
        p.cuts.forEach((_, i) => {
          const en = buildElements(p, kb, i).map((e) => e.en).join(' ');
          if (n === 0) expect(en, `${id} 0人`).not.toMatch(PERSON_EN);
          if (n === 1) expect(en, `${id} 1人`).toContain('Only one character appears.');
          if (n >= 2) expect(en, `${id} ${n}人`).toContain(`Exactly ${n} characters appear`);
          if (n >= 2) expect(en, `${id} ${n}人`).not.toMatch(/\b(She|He) /);
        });
      }
  });
  it('スタイルで作ったカットの人物を外すと、矛盾を知らせる', () => {
    const p = base();
    buildFromStyle(p, kb, 'SP02');
    p.cuts[1].subjects = [];
    expect(checkProject(p, kb).filter((i) => i.code === 'PEOPLE_NONE')).toHaveLength(1);
    expect(outputCut(p, kb, 1).sections[0].text).not.toContain('肩越し');
  });
});

describe('手動編集の保護（項目ごと）', () => {
  const prep = () => {
    const p = base();
    applyPreset(p, kb, 'P01');
    p.cuts[0].camera = set('orbit'); // カメラだけ手で変える
    p.cuts[1].transitionOut = { kind: set('cut'), sec: 0 }; // 「カット」を明示
    p.telops[0].styleId = set('band');
    return p;
  };
  it('手で変えた項目だけが残り、同じカットの他の項目は変わる。確認画面にも同じ内容が出る', () => {
    const p = prep();
    expect(isManual(p.cuts[0], 'camera', kb)).toBe(true);
    expect(isManual(p.cuts[0], 'aux', kb)).toBe(false);
    const before = JSON.stringify(p);
    const rep = previewOverlay(p, kb, 'SP09');
    expect(JSON.stringify(p)).toBe(before); // 確認では何も変えない
    expect(rep.kept.some((x) => x.cut === 0 && x.key === 'camera')).toBe(true);
    expect(rep.changes.some((x) => x.cut === 0 && x.key === 'camera')).toBe(false);
    expect(rep.changes.some((x) => x.cut === 0 && x.key === 'directions')).toBe(true);
    expect(rep.telopsKept).toBe(1);
    overlayStyle(p, kb, 'SP09');
    expect(p.cuts[0].camera).toEqual(set('orbit'));
    expect(p.cuts[1].transitionOut.kind).toEqual(set('cut'));
    expect(p.telops[0].styleId).toEqual(set('band'));
    expect(isSet(p.cuts[0].directions) && p.cuts[0].directions.v).toContain('st_warm_light');
  });
  it('スタイルを重ねたあとに手で変えた項目も、再適用・切り替え・解除で残る（消した項目は消えたまま）', () => {
    const p = prep();
    overlayStyle(p, kb, 'SP09');
    p.cuts[2].directions = { m: 'unset' }; // スタイルが入れた光を手で消す
    p.cuts[3].speed = set('fast');
    for (const id of ['SP09', 'SP10', 'SP01']) {
      overlayStyle(p, kb, id);
      expect(p.cuts[0].camera, id).toEqual(set('orbit'));
      expect(p.cuts[2].directions.m, id).toBe('unset');
      expect(p.cuts[3].speed, id).toEqual(set('fast'));
    }
    releaseStyle(p, kb);
    expect(p.cuts[0].camera).toEqual(set('orbit'));
    expect(p.cuts[3].speed).toEqual(set('fast'));
    expect(p.plan.style).toBeUndefined();
  });
  it('「手で変えた項目も置き換える」を選ぶと置き換わり、解除すると手で変えた値に戻る', () => {
    const p = prep();
    overlayStyle(p, kb, 'SP09', { overwriteManual: true });
    expect(p.cuts[0].camera).not.toEqual(set('orbit'));
    releaseStyle(p, kb);
    expect(p.cuts[0].camera).toEqual(set('orbit'));
    expect(p.telops[0].styleId).toEqual(set('band'));
  });
  it('記録のない（この機能より前の）カットは、値が入っている項目をすべて手動とみなす', () => {
    const p = base();
    applyPreset(p, kb, 'P01');
    p.cuts.forEach((c) => delete c.look);
    const cam = p.cuts.map((c) => c.camera);
    const rep = overlayStyle(p, kb, 'SP10');
    expect(p.cuts.map((c) => c.camera)).toEqual(cam);
    expect(rep.kept.length).toBeGreaterThan(0);
  });
});

describe('再適用・切り替え・解除', () => {
  const strip = (p: Project) => JSON.stringify({ cuts: p.cuts.map((c: Cut) => ({ ...c, look: undefined })), telops: p.telops.map((t) => ({ ...t, look: undefined })), opening: p.opening ?? null });
  it('全20種：重ねて解除すると元どおり。同じスタイルの再適用で何も変わらない。切り替えの結果は、直接重ねたときと同じ', () => {
    for (const pr of ['P01', 'P05', 'P07', 'P12']) {
      const p0 = base();
      applyPreset(p0, kb, pr);
      SP.forEach((id, k) => {
        const p = clone(p0);
        overlayStyle(p, kb, id);
        const once = strip(p);
        expect(previewOverlay(p, kb, id).changes, `${pr}+${id}`).toEqual([]);
        overlayStyle(p, kb, id);
        expect(strip(p), `${pr}+${id} 再適用`).toBe(once);
        const next = SP[(k + 7) % 20];
        overlayStyle(p, kb, next);
        const direct = clone(p0);
        overlayStyle(direct, kb, next);
        expect(strip(p), `${pr} ${id}→${next}`).toBe(strip(direct));
        expect(previewRelease(p, kb).kept).toEqual([]);
        releaseStyle(p, kb);
        expect(strip(p), `${pr} 解除`).toBe(strip(p0));
      });
    }
  });
  it('スタイルだけで作ったカットも再適用で変わらず、解除すると見せ方だけが外れて、カット・尺・主動作は残る', () => {
    for (const id of SP) {
      const p = base();
      buildFromStyle(p, kb, id);
      const once = strip(p);
      overlayStyle(p, kb, id);
      expect(strip(p), id).toBe(once);
      expect(p.plan.style?.mode).toBe('base');
      const sk = JSON.stringify(skeleton(p));
      const st = starts(p);
      const total = computeTimeline(p, kb).total;
      releaseStyle(p, kb);
      expect(JSON.stringify(skeleton(p)), id).toBe(sk);
      expect(starts(p), id).toEqual(st);
      expect(computeTimeline(p, kb).total, id).toBeCloseTo(total, 6);
      for (const c of p.cuts) for (const k of LOOK_KEYS) expect(isManual(c, k, kb), `${id} ${k}`).toBe(false);
    }
  });
  it('重ねたあとに尺を比例で変えても、完成尺は合う', () => {
    const p = base();
    applyPreset(p, kb, 'P01');
    overlayStyle(p, kb, 'SP13');
    fitToTotal(p, kb, 30);
    expect(computeTimeline(p, kb).total).toBeCloseTo(30, 6);
  });
});

describe('冒頭のフェードイン', () => {
  it('プレビューで黒から明け、スタイルを外すと消える。手で決めた値は残る', () => {
    const p = base();
    applyPreset(p, kb, 'P01');
    overlayStyle(p, kb, 'SP01');
    const tl = computeTimeline(p, kb);
    expect(frameAt(tl, 0).cover).toEqual({ color: '#000', a: 1 });
    expect(frameAt(tl, 0.25).cover!.a).toBeCloseTo(0.5);
    expect(frameAt(tl, 0.6).cover).toBeNull();
    p.opening = { kind: 'fade_white', sec: 1 };
    overlayStyle(p, kb, 'SP10');
    expect(p.opening).toEqual({ kind: 'fade_white', sec: 1 });
    releaseStyle(p, kb);
    expect(p.opening).toEqual({ kind: 'fade_white', sec: 1 });
  });
});

describe('保存・復元', () => {
  it('版1のプロジェクトを移行でき、スタイルと記録が JSON・プロジェクトZIP・制作一式ZIP・分割ZIP で残る。復元後も手動の保護と解除が働く', async () => {
    const p = base();
    applyPreset(p, kb, 'P01');
    overlayStyle(p, kb, 'SP09');
    p.cuts[0].camera = set('orbit');
    p.cuts[1].actors = { turn_around: p.characters[0].id };
    const old: any = clone(p);
    old.version = 1;
    expect(migrateProject(old)).toMatchObject({ ok: true, project: { version: 2 } });
    const again = migrateProject(JSON.parse(JSON.stringify(p)));
    expect(again.project).toEqual(JSON.parse(JSON.stringify(p)));
    const { blob } = await exportProjectZip(p);
    const { project: q } = await importProjectZip(blob);
    expect(q.plan.style).toEqual(p.plan.style);
    expect(q.cuts).toEqual(JSON.parse(JSON.stringify(p.cuts)));
    expect(q.opening).toEqual(p.opening);
    overlayStyle(q, kb, 'SP10');
    expect(q.cuts[0].camera).toEqual(set('orbit'));
    for (const b of [(await exportProductionZip(p, kb, { includeAudio: true, onlyUsed: true })).blob, (await exportProductionSplit(p, kb, { includeAudio: true, onlyUsed: true })).parts[0].blob]) {
      const f = unzipSync(new Uint8Array(await b.arrayBuffer()));
      expect(JSON.parse(strFromU8(f['project.json'])).plan.style.id).toBe('SP09');
      expect(strFromU8(f['edit/edit_plan.md'])).toContain('後編集で実現する演出');
    }
  });
});

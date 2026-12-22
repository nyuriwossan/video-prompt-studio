// 演出スタイル（SP01〜SP20）の適用・解除・切り替え。
// 役割分担：構成プリセット＝何を、何秒、どの順で見せるか。演出スタイル＝それをどう見せるか。
// 優先順位：手動の編集 ＞ 演出スタイル ＞ 構成プリセット ＞ お任せ。手動かどうかは項目ごとに判定する。
// どれも Project を直接書き換える関数（store.update() の中で呼ぶ。1回の Undo で適用前に戻る）。
import type { KB, StyleCut, StylePreset } from '../data/kb';
import type { Cut, Field, LookKey, LookValues, Project, Telop, TransitionKind } from '../model/types';
import { auto, createCut, isSet, set, uid, unset } from '../model/defaults';
import { computeTimeline, ms, resolveCut, type Issue } from '../model/timeline';
import { fitsPeople } from './elements';
import { afterReplaceCuts, scaleDurations, telopText } from './compose';

export const LOOK_KEYS: LookKey[] = ['camera', 'aux', 'directions', 'speed', 'transition', 'stillMotion'];
export const LOOK_JA: Record<LookKey, string> = {
  camera: 'カメラ',
  aux: '補助動作',
  directions: '光・粒子・空気',
  speed: '動きの速さ',
  transition: '次への転換',
  stillMotion: '静止画の動かし方',
};
const SPEED_JA = { slow: 'ゆっくり', normal: 'ふつう', fast: '速い' } as const;
const TRANS_JA: Record<TransitionKind, string> = { cut: 'カット', dissolve: 'ディゾルブ', fade_black: '黒へフェード', fade_white: '白へフェード' };
const STILL_JA = { none: '動かさない', zoom_in: 'ゆっくり寄る', zoom_out: 'ゆっくり引く', pan_left: '左へ流す', pan_right: '右へ流す' } as const;
export const TELOP_STYLE_JA = { standard: '標準', band: '帯', title: 'タイトル', subtle: '控えめ' } as const;

// ---------------- 値の読み書きと、手動かどうかの判定 ----------------

function auxOf(c: Cut, kb: KB): string[] {
  return isSet(c.motions) ? c.motions.v.filter((id) => kb.byId.get(id)?.role === 'aux') : [];
}
/** 動きの並びを 主動作→補助動作→時間の指定 に揃える（カット画面で選んだときと同じ並び） */
export function orderMotions(ids: string[], kb: KB): string[] {
  const rank = (id: string) => ({ main: 0, aux: 1, timing: 2 })[kb.byId.get(id)?.role ?? 'main'];
  return ids.map((id, i) => ({ id, i })).sort((a, b) => rank(a.id) - rank(b.id) || a.i - b.i).map((x) => x.id);
}
function readLook(c: Cut, key: LookKey, kb: KB): LookValues {
  switch (key) {
    case 'aux':
      return { aux: auxOf(c, kb) };
    case 'transition':
      return { transition: structuredClone(c.transitionOut) };
    default:
      return { [key]: structuredClone(c[key]) } as LookValues;
  }
}
function writeLook(c: Cut, key: LookKey, v: LookValues, kb: KB): void {
  if (key === 'aux') {
    const cur = isSet(c.motions) ? c.motions.v : [];
    const next = orderMotions([...cur.filter((id) => kb.byId.get(id)?.role !== 'aux'), ...(v.aux ?? [])], kb);
    c.motions = next.length ? set(next) : unset();
  } else if (key === 'transition') c.transitionOut = structuredClone(v.transition!);
  else (c as any)[key] = structuredClone(v[key]);
}
const canonField = (f?: Field<unknown>): string => (!f || ((f.m === 'auto' || f.m === 'unset') && !f.off) ? 'empty' : JSON.stringify([f.m, f.off ? 'off' : '', f.v ?? null]));
/** 値の比較用の表現。何も指定していない状態は 'empty' */
function canon(key: LookKey, v: LookValues): string {
  if (key === 'aux') return v.aux?.length ? JSON.stringify([...v.aux].sort()) : 'empty';
  if (key === 'transition') {
    const t = v.transition;
    if (!t || canonField(t.kind) === 'empty') return 'empty';
    return `${canonField(t.kind)}:${isSet(t.kind) && t.kind.v === 'cut' ? 0 : ms(t.sec)}`;
  }
  return canonField(v[key] as Field<unknown>);
}

/** その項目を手で変えているか（プリセットやスタイルが入れた値と違うか） */
export function isManual(c: Cut, key: LookKey, kb: KB): boolean {
  if (c.look?.manual?.includes(key)) return true;
  const cur = canon(key, readLook(c, key, kb));
  for (const from of [c.look?.applied, c.look?.preset]) if (from && key in from) return cur !== canon(key, from);
  return cur !== 'empty';
}

/** 構成プリセットが入れた値として記録する（カットを作った直後に呼ぶ） */
export function recordPresetLook(c: Cut, kb: KB): void {
  c.look = { preset: Object.assign({}, ...LOOK_KEYS.map((k) => readLook(c, k, kb))) };
}

/** 表示用の値 */
export function lookValueJa(key: LookKey, v: LookValues, kb: KB): string {
  const name = (id: string) => kb.byId.get(id)?.nameJa ?? id;
  if (canon(key, v) === 'empty') return key === 'transition' ? 'カット' : '指定なし';
  switch (key) {
    case 'aux':
      return v.aux!.map(name).join('・');
    case 'camera':
      return isSet(v.camera) ? name(v.camera.v) : '指定なし';
    case 'directions':
      return isSet(v.directions) ? v.directions.v.map(name).join('・') : '指定なし';
    case 'speed':
      return isSet(v.speed) ? SPEED_JA[v.speed.v] : '指定なし';
    case 'transition': {
      const t = v.transition!;
      return isSet(t.kind) ? `${TRANS_JA[t.kind.v]}${t.kind.v === 'cut' ? '' : ` ${ms(t.sec)}秒`}` : 'カット';
    }
    case 'stillMotion':
      return isSet(v.stillMotion) ? STILL_JA[v.stillMotion.v] : '指定なし';
  }
}

// ---------------- スタイルのどのカットを、どのカットに当てるか ----------------

type Role = 'hook' | 'intro' | 'develop' | 'climax' | 'afterglow';
const ROLES: Role[] = ['hook', 'intro', 'develop', 'climax', 'afterglow'];
const NEAR: Record<Role, Role[]> = {
  hook: ['hook', 'intro'],
  intro: ['intro', 'develop', 'hook'],
  develop: ['develop', 'intro', 'climax'],
  climax: ['climax', 'develop'],
  afterglow: ['afterglow', 'climax', 'develop'],
};

/** カットの役割。役割のないカット（手で足した・マーカーで割った）は位置から決める */
export function rolesOf(p: Project): Role[] {
  const n = p.cuts.length;
  const peak = Math.min(n - 2, Math.round((n - 1) * 0.7));
  return p.cuts.map((c, i) => {
    if (c.role === 'title') return 'afterglow';
    if (ROLES.includes(c.role as Role)) return c.role as Role;
    if (i === 0) return 'hook';
    if (i === n - 1) return 'afterglow';
    return i === peak ? 'climax' : i === 1 ? 'intro' : 'develop';
  });
}

/** 同じ役割のカットを順に当てる（足りなければ繰り返す）。人物の有無が同じカットを優先する */
export function matchStyleCuts(p: Project, st: StylePreset): StyleCut[] {
  const roles = rolesOf(p);
  const used = new Map<string, number>();
  return p.cuts.map((c, i) => {
    const has = c.subjects.length > 0;
    const role = NEAR[roles[i]].find((r) => st.cuts.some((x) => x.role === r)) ?? 'develop';
    const sameRole = st.cuts.filter((x) => x.role === role);
    const fit = sameRole.filter((x) => x.people > 0 === has);
    const any = st.cuts.filter((x) => x.people > 0 === has);
    const list = fit.length ? fit : any.length ? any : sameRole.length ? sameRole : st.cuts;
    const k = `${role}:${has}`;
    const n = used.get(k) ?? 0;
    used.set(k, n + 1);
    return list[n % list.length];
  });
}

/** 生成のカメラを、静止画演出の動かし方に置き換える（対応するものがなければ変えない） */
const CAMERA_TO_STILL: Record<string, 'none' | 'zoom_in' | 'zoom_out' | 'pan_left'> = {
  locked: 'none', dolly_in: 'zoom_in', st_zoom_slight: 'zoom_in', st_dolly_out: 'zoom_out', st_pan: 'pan_left',
};

// ---------------- 適用・解除 ----------------

export interface StyleReport {
  styleId: string;
  mode: 'overlay' | 'base';
  /** 変わる項目 */
  changes: { cut: number; key: LookKey; from: string; to: string }[];
  /** 手で変えてあるため残す項目 */
  kept: { cut: number; key: LookKey; value: string; styleValue: string }[];
  /** 条件が合わず、入れなかった項目 */
  skipped: { cut: number; key: LookKey; reason: string }[];
  telopsChanged: number;
  telopsKept: number;
  openingJa?: string;
  /** ディゾルブの重なり分だけ尺を足したカット */
  extended: { cut: number; sec: number }[];
  /** 全体への知らせ */
  notes: string[];
}

const sameOpening = (a?: { kind: string; sec: number }, b?: { kind: string; sec: number }) => (a?.kind ?? '') === (b?.kind ?? '') && (a?.sec ?? 0) === (b?.sec ?? 0);

/**
 * 演出スタイルを解除する。スタイルが入れた値だけを適用前の値に戻し、手で変えた項目はそのまま残す。
 * カット数・主動作・画像・テロップの文面は変えない。
 */
export function releaseStyle(p: Project, kb: KB): void {
  const cur = p.plan.style;
  for (const c of p.cuts) {
    const l = c.look;
    if (!l?.applied) continue;
    const manual = new Set(l.manual ?? []);
    for (const key of LOOK_KEYS) {
      if (!(key in l.applied)) continue;
      if (canon(key, readLook(c, key, kb)) !== canon(key, l.applied)) manual.add(key);
      else {
        writeLook(c, key, (l.base && key in l.base ? l.base : { aux: [], camera: unset(), directions: unset(), speed: auto(), transition: { kind: auto(), sec: 0 }, stillMotion: auto() }) as LookValues, kb);
        // 重なり分として足した秒数を戻す（ディゾルブがなくなるので、次のカットの開始は変わらない）
        if (key === 'transition' && l.addedSec && c.durationSec - l.addedSec >= 0.5) c.durationSec = ms(c.durationSec - l.addedSec);
      }
    }
    c.look = { ...(l.preset ? { preset: l.preset } : {}), ...(manual.size ? { manual: [...manual] } : {}) };
    if (!c.look.preset && !c.look.manual) delete c.look;
  }
  for (const t of p.telops) {
    if (!t.look?.applied) continue;
    if (canonField(t.styleId) === canonField(t.look.applied)) {
      t.styleId = t.look.base ?? auto();
      delete t.look;
    } else t.look = { manual: true };
  }
  if (cur?.openingApplied && sameOpening(p.opening, cur.openingApplied)) delete p.opening;
  delete p.plan.style;
}

interface Target {
  value: LookValues;
  /** 入れられない理由 */
  skip?: string;
}

/** スタイルの1カット分を、そのカットに入れる値にする。言うことがない項目は返さない */
function targetsFor(p: Project, kb: KB, st: StylePreset, i: number, picks: StyleCut[]): Partial<Record<LookKey, Target>> {
  const c = p.cuts[i];
  const sc = picks[i];
  const people = c.subjects.length;
  const { r } = resolveCut(c, i, p, kb);
  const out: Partial<Record<LookKey, Target>> = {};
  const ok = (id: string) => {
    const d = kb.byId.get(id);
    return !!d && fitsPeople(d, people);
  };
  if (r.method === 'video' && sc.method === 'video') {
    if (sc.camera && ok(sc.camera)) out.camera = { value: { camera: set(sc.camera) } };
    // 主動作がなく補助動作だけのカット（例：髪や衣装の揺れの寄り）は、それが見せる内容なので差し替えない
    const cur = isSet(c.motions) ? c.motions.v : [];
    const auxIsContent = cur.length > 0 && cur.every((id) => kb.byId.get(id)?.role === 'aux');
    const aux = sc.aux.filter(ok);
    if (aux.length && !auxIsContent) out.aux = { value: { aux } };
    const dir = sc.directions.filter(ok);
    if (dir.length) out.directions = { value: { directions: set(dir) } };
    if (st.speed !== 'normal') out.speed = { value: { speed: set(st.speed) } };
  }
  if (r.method === 'still') {
    const m = sc.stillMotion ?? (sc.camera ? CAMERA_TO_STILL[sc.camera] : undefined);
    if (m) out.stillMotion = { value: { stillMotion: set(m) } };
  }
  // 転換：最後のカットは「終わり方」、それ以外は次のカットへの転換
  const last = i === p.cuts.length - 1;
  const lastSc = st.cuts[st.cuts.length - 1];
  let kind: TransitionKind = last ? lastSc.transition : sc.transition;
  const sec = (last ? lastSc.transitionSec : sc.transitionSec) ?? 0.5;
  if (last && kind === 'dissolve') kind = 'cut';
  if (!last && sc === lastSc && kind !== 'dissolve') kind = 'cut'; // 終わりのフェードを途中では使わない
  if (!last && kind === 'fade_white' && picks.lastIndexOf(sc) !== i) kind = 'cut'; // 白フラッシュは1回だけ
  if (kind !== 'cut') {
    let skip: string | undefined;
    if (kind === 'dissolve') {
      const next = p.cuts[i + 1];
      const D = ms(c.durationSec + sec);
      if (c.genUnitId && next.genUnitId === c.genUnitId) skip = '次のカットとまとめて生成するため、ディゾルブは入れません';
      else if (sec > D / 2 || sec > next.durationSec / 2) skip = 'カットが短いため、ディゾルブは入れません';
      else if (r.method === 'video' && isSet(c.genSec) && c.genSec.v < D + (isSet(c.useIn) ? c.useIn.v : 0) - 1e-9) skip = `手で決めた生成尺（${c.genSec.v}秒）では、重なりに使う${sec}秒が足りないため、ディゾルブは入れません`;
    }
    out.transition = { value: { transition: { kind: set(kind), sec } }, skip };
  }
  return out;
}

/** 演出スタイルを今のカットに重ねる。切り替え・再適用も同じ関数で、先に今のスタイルを解除してから重ねる */
export function overlayStyle(p: Project, kb: KB, id: string, opt: { overwriteManual?: boolean } = {}): StyleReport {
  const st = kb.styleById.get(id);
  if (!st) throw new Error(`演出スタイル ${id} がありません`);
  const rep: StyleReport = { styleId: id, mode: 'overlay', changes: [], kept: [], skipped: [], telopsChanged: 0, telopsKept: 0, extended: [], notes: [] };
  const mode = p.plan.style?.mode === 'base' && p.plan.style.id === id ? 'base' : 'overlay';
  releaseStyle(p, kb);
  const picks = matchStyleCuts(p, st);
  const targets = p.cuts.map((_, i) => targetsFor(p, kb, st, i, picks));
  if (st.cuts.every((c) => c.method === 'still') && computeTimeline(p, kb).cuts.some((c) => c.method === 'video'))
    rep.notes.push('静止画のためのスタイルです。動画生成のカットには、カメラ・動き・光を入れません（転換とテロップだけ変わります）。');
  p.cuts.forEach((c, i) => {
    const applied: LookValues = {};
    const base: LookValues = {};
    for (const key of LOOK_KEYS) {
      const t = targets[i][key];
      if (!t) continue;
      const cur = readLook(c, key, kb);
      if (isManual(c, key, kb) && !opt.overwriteManual) {
        c.look = { ...c.look, manual: [...new Set([...(c.look?.manual ?? []), key])] };
        if (canon(key, cur) !== canon(key, t.value)) rep.kept.push({ cut: i, key, value: lookValueJa(key, cur, kb), styleValue: lookValueJa(key, t.value, kb) });
        continue;
      }
      if (t.skip) {
        rep.skipped.push({ cut: i, key, reason: t.skip });
        continue;
      }
      Object.assign(base, cur);
      Object.assign(applied, t.value);
      writeLook(c, key, t.value, kb);
      if (key === 'transition' && isSet(t.value.transition!.kind) && t.value.transition!.kind.v === 'dissolve') {
        // 重なる分だけ手前のカットを長くする。次のカットの開始・同期点・完成尺は変わらない。
        // もとから（手で付けた）ディゾルブがあれば、足すのは差の分だけ
        const had = cur.transition && isSet(cur.transition.kind) && cur.transition.kind.v === 'dissolve' ? cur.transition.sec || 0.5 : 0;
        const add = ms(t.value.transition!.sec - had);
        if (add > 0) {
          c.durationSec = ms(c.durationSec + add);
          rep.extended.push({ cut: i, sec: add });
        }
      }
    }
    const manual = opt.overwriteManual ? (c.look?.manual ?? []).filter((k) => !(k in applied)) : c.look?.manual ?? [];
    if (Object.keys(applied).length || manual.length || c.look?.preset) {
      const added = rep.extended.find((x) => x.cut === i)?.sec;
      c.look = {
        ...(c.look?.preset ? { preset: c.look.preset } : {}),
        ...(Object.keys(applied).length ? { applied: structuredClone(applied), base } : {}),
        ...(manual.length ? { manual: [...manual] } : {}),
        ...(added ? { addedSec: added } : {}),
      };
    }
  });
  overlayTelops(p, st, rep, !!opt.overwriteManual);
  const choice: Project['plan']['style'] = { id, mode };
  if (st.opening) {
    if (!p.opening || opt.overwriteManual) {
      p.opening = { ...st.opening };
      choice.openingApplied = { ...st.opening };
    }
  }
  p.plan.style = choice;
  return rep;
}

function overlayTelops(p: Project, st: StylePreset, rep: StyleReport, force: boolean) {
  const v = set(st.telopStyle);
  for (const t of p.telops) {
    // タイトル用の見た目は、スタイルでは変えない
    if (isSet(t.styleId) && t.styleId.v === 'title' && !t.look?.applied) continue;
    const manual = t.look?.manual || canonField(t.styleId) !== 'empty';
    if (manual && !force) {
      if (canonField(t.styleId) !== canonField(v)) rep.telopsKept++;
      continue;
    }
    if (canonField(t.styleId) !== canonField(v)) rep.telopsChanged++;
    t.look = { applied: { ...v }, base: { ...t.styleId } };
    t.styleId = { ...v };
  }
}

/** スタイルだけで作れるか。作れないときは理由を返す */
export function styleBaseBlocked(p: Project, st: StylePreset): string | null {
  return p.characters.length < st.needPeople ? `このスタイルには${st.needPeople}人の登場人物が必要です。「素材」でキャラクターを追加してください（今は${p.characters.length}人）。` : null;
}

/** スタイルの5カットを初期構成として、カットを作り直す（構成プリセットは外れる）。作ったあとは普通のカットとして編集できる */
export function buildFromStyle(p: Project, kb: KB, id: string, totalSec?: number): void {
  const st = kb.styleById.get(id);
  if (!st) throw new Error(`演出スタイル ${id} がありません`);
  const why = styleBaseBlocked(p, st);
  if (why) throw new Error(why);
  releaseStyle(p, kb);
  const total = totalSec ?? (isSet(p.plan.durationSec) ? p.plan.durationSec.v : st.recommendedSec);
  const durs = scaleDurations(st.cuts.map((c) => c.ratioPct), total);
  const two = p.characters.slice(0, 2).map((c) => c.id);
  p.cuts = st.cuts.map((sc, i) => {
    let kind = sc.transition;
    const sec = sc.transitionSec ?? 0;
    // 短くしたときに重なりが尺の半分を超えるなら、ディゾルブは入れない
    if (kind === 'dissolve' && (i === durs.length - 1 || sec > durs[i + 1] / 2)) kind = 'cut';
    const add = kind === 'dissolve' ? sec : 0;
    const motions = orderMotions([...sc.main, ...sc.aux], kb);
    const c = createCut({
      role: sc.role,
      label: sc.labelJa,
      durationSec: ms(durs[i] + add),
      subjects: sc.people === 0 ? [] : sc.people >= 2 ? two : [p.characters[sc.who ?? 0].id],
      shotSize: set(sc.shot as any),
      motions: motions.length ? set(motions) : unset(),
      camera: sc.camera ? set(sc.camera) : unset(),
      directions: sc.directions.length ? set([...sc.directions]) : unset(),
      speed: st.speed !== 'normal' && sc.method === 'video' ? set(st.speed) : auto(),
      transitionOut: kind === 'cut' ? { kind: auto(), sec: 0 } : { kind: set(kind), sec },
    });
    if (sc.method === 'still') {
      c.method = set('still');
      if (sc.stillMotion) c.stillMotion = set(sc.stillMotion);
    }
    const blank: LookValues = { camera: unset(), aux: [], directions: unset(), speed: auto(), transition: { kind: auto(), sec: 0 }, stillMotion: auto() };
    const applied: LookValues = {};
    const base: LookValues = {};
    // 主動作のないカットの補助動作は、見せる内容そのもの。解除しても残す
    const content: LookValues = sc.main.length || !sc.aux.length ? {} : readLook(c, 'aux', kb);
    for (const k of LOOK_KEYS) {
      const v = readLook(c, k, kb);
      if (canon(k, v) === 'empty' || k in content) continue;
      Object.assign(applied, v);
      Object.assign(base, { [k]: blank[k] });
    }
    c.look = { ...('aux' in content ? { preset: content } : {}), applied, base, ...(add ? { addedSec: add } : {}) };
    return c;
  });
  const inset = kb.defaults.telop?.insetSec ?? 0.3;
  p.telops = st.telops.map((t): Telop => {
    const c = p.cuts[t.cut];
    const title = t.text === 'タイトル';
    const text = t.text === '二人の名前' ? p.characters.slice(0, 2).map((x) => x.name.trim() || '（名前）').join('・') : /^第\d章$/.test(t.text) ? t.text : telopText(t.text, p);
    const v = set(title ? ('title' as const) : st.telopStyle);
    return {
      id: uid('tl'),
      kind: title ? 'title' : 'effect',
      text,
      anchorCutId: c.id,
      startSec: inset,
      endSec: ms(Math.max(inset + 0.5, durs[t.cut] - inset)),
      position: title ? 'center' : 'lower_safe',
      offsetPct: 0,
      styleId: v,
      ...(title ? {} : { look: { applied: { ...v }, base: auto() } }),
    };
  });
  p.plan.presetId = auto();
  p.plan.durationSec = set(total);
  if (p.audio) p.audio.syncPoints = [];
  p.production.trialCutIds = auto();
  if (st.opening) p.opening = { ...st.opening };
  else delete p.opening;
  p.plan.style = { id, mode: 'base', ...(st.opening ? { openingApplied: { ...st.opening } } : {}) };
  afterReplaceCuts(p, kb);
}

/** 適用前の確認用：実際には変えずに、変わる項目と残る項目を数える */
export function previewOverlay(p: Project, kb: KB, id: string, opt: { overwriteManual?: boolean } = {}): StyleReport {
  const d = structuredClone(p);
  const rep = overlayStyle(d, kb, id, opt);
  rep.changes = diffLook(p, d, kb);
  rep.telopsChanged = p.telops.filter((t, k) => canonField(t.styleId) !== canonField(d.telops[k].styleId)).length;
  rep.extended = p.cuts.map((c, i) => ({ cut: i, sec: ms(d.cuts[i].durationSec - c.durationSec) })).filter((x) => x.sec !== 0);
  if (!sameOpening(p.opening, d.opening)) rep.openingJa = d.opening ? `${d.opening.sec}秒かけて${d.opening.kind === 'fade_white' ? '白' : '黒'}から明ける` : 'フェードインなし';
  return rep;
}
export function previewRelease(p: Project, kb: KB): StyleReport {
  const d = structuredClone(p);
  releaseStyle(d, kb);
  const kept: StyleReport['kept'] = [];
  d.cuts.forEach((c, i) => {
    const l = p.cuts[i].look?.applied;
    for (const key of c.look?.manual ?? []) kept.push({ cut: i, key, value: lookValueJa(key, readLook(c, key, kb), kb), styleValue: l && key in l ? lookValueJa(key, l, kb) : '' });
  });
  return {
    styleId: p.plan.style?.id ?? '', mode: 'overlay', changes: diffLook(p, d, kb), kept, skipped: [],
    telopsChanged: p.telops.filter((t, k) => canonField(t.styleId) !== canonField(d.telops[k].styleId)).length, telopsKept: 0,
    extended: p.cuts.map((c, i) => ({ cut: i, sec: ms(d.cuts[i].durationSec - c.durationSec) })).filter((x) => x.sec !== 0),
    openingJa: sameOpening(p.opening, d.opening) ? undefined : 'フェードインなし', notes: [],
  };
}
function diffLook(a: Project, b: Project, kb: KB): StyleReport['changes'] {
  const out: StyleReport['changes'] = [];
  a.cuts.forEach((c, i) => {
    for (const key of LOOK_KEYS) {
      const from = readLook(c, key, kb);
      const to = readLook(b.cuts[i], key, kb);
      if (canon(key, from) !== canon(key, to)) out.push({ cut: i, key, from: lookValueJa(key, from, kb), to: lookValueJa(key, to, kb) });
    }
  });
  return out;
}

// ---------------- 検査と、後編集のメモ ----------------

/** スタイルに関する注意。どれも適用や出力を止めない */
export function styleIssues(p: Project, kb: KB): Issue[] {
  const s = p.plan.style;
  const st = s ? kb.styleById.get(s.id) : undefined;
  if (!s || !st) return [];
  const out: Issue[] = [];
  const total = computeTimeline(p, kb).total;
  if (s.mode === 'base' && total < st.minSec - 0.05)
    out.push({
      level: 'warning',
      code: 'STYLE_TOO_SHORT',
      msg: `完成尺（${total}秒）が、演出スタイル「${st.nameJa}」の最低の目安（${st.minSec}秒）より短くなっています。見せ場が伝わりにくくなる可能性があります（資料の設計提案で、未検証の目安です）。`,
      options: [`完成尺を${st.minSec}秒以上にする`, 'カットの数を減らす', 'このまま使う'],
    });
  return out;
}

/** 後編集で実現する演出（編集指示書に載せる。生成プロンプトには入れない） */
export function styleEditNotes(p: Project, kb: KB): string[] {
  const st = p.plan.style ? kb.styleById.get(p.plan.style.id) : undefined;
  if (!st) return [];
  return [`テロップの方針：${st.edit.telopJa}`, ...(p.audio ? [`楽曲との合わせ方：${st.edit.musicSyncJa}`] : []), ...st.edit.notesJa];
}

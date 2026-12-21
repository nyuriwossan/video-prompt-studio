// 「お任せ」の解決と時間軸モデル（設計書v0.2 6章、v0.2.1 補足1・2）。
// 時刻を計算するのはこのファイルの computeTimeline() だけ。出力はすべてこの結果を使う。
import type { KB, Service, DurationSpec } from '../data/kb';
import type { Aspect, Cut, CutMethod, Project, TransitionKind } from './types';
import { isSet, SNS_ASPECT, valueOr } from './defaults';

export const ms = (x: number) => Math.round(x * 1000) / 1000;

export interface Issue {
  level: 'error' | 'warning' | 'info';
  code: string;
  cutId?: string;
  msg: string;
  /** 解決案（利用者に示す選択肢） */
  options?: string[];
}

export interface ResolvedCut {
  id: string;
  index: number;
  method: CutMethod;
  D: number;
  /** 生成尺。動画生成以外は null */
  G: number | null;
  useIn: number | null;
  useOut: number | null;
  transition: TransitionKind;
  transitionSec: number;
  priority: 'required' | 'optional';
  maxAttempts: number;
  fallback: 'still' | 'drop' | 'none';
  genAudio: 'remove' | 'use' | 'replace';
  auto: Record<string, boolean>;
  /** まとめて生成する単位のID（1カットだけなら自分のID）と、その単位の先頭か */
  unitId: string;
  unitHead: boolean;
  /** 単位内のカット数と、単位の完成尺の合計 */
  unitSize: number;
}

/** 出力先のサービスと、そのサービスで尺を決めるモデル */
export function targetService(p: Project, kb: KB): Service | undefined {
  return kb.serviceById.get(p.output.target);
}

export function durationSpecFor(p: Project, kb: KB): { spec: DurationSpec | null; basis: string; modelJa?: string; observed?: number[] } {
  const s = targetService(p, kb);
  if (!s) return { spec: null, basis: 'unknown' };
  if (s.models?.length) {
    const m = s.models.find((x) => x.id === (p.output.pixaiModel || s.defaultModel)) ?? s.models[0];
    return { spec: m.duration.value, basis: m.duration.basis, modelJa: m.nameJa };
  }
  if (s.duration) return { spec: s.duration.value, basis: s.duration.basis, observed: s.duration.observed };
  return { spec: null, basis: 'unknown' };
}

export function resolveAspect(p: Project): Aspect {
  if (isSet(p.plan.aspect)) return p.plan.aspect.v;
  if (p.mode === 'image') {
    const id = p.cuts[0]?.startFrame?.assetId;
    const a = p.assetRefs.find((x) => x.id === id);
    if (a?.width && a.height) return nearestAspect(a.width / a.height);
  }
  return SNS_ASPECT[valueOr(p.plan.sns, 'vertical_short')] ?? '9:16';
}

export function nearestAspect(r: number): Aspect {
  const list: [Aspect, number][] = [['9:16', 9 / 16], ['4:5', 4 / 5], ['1:1', 1], ['16:9', 16 / 9]];
  return list.reduce((best, cur) => (Math.abs(Math.log(cur[1] / r)) < Math.abs(Math.log(best[1] / r)) ? cur : best))[0];
}

export function aspectValue(a: Aspect): number {
  const [w, h] = a.split(':').map(Number);
  return w / h;
}

function methodOf(c: Cut, p: Project, kb: KB): CutMethod {
  if (isSet(c.method)) return c.method.v;
  const d = kb.defaults.method ?? {};
  if (c.role && d.byRole?.[c.role]) return d.byRole[c.role];
  const preset = valueOr(p.plan.presetId, '');
  if (preset && d.byPreset?.[preset]) return d.byPreset[preset];
  return 'video';
}

/**
 * 生成尺の初期値（v0.2.1 補足1）。完成尺 D を下回る値は返さない。
 * Muse：実験で生成できた長さのうち D 以上の最小値。D が観察の最大を超えたら D を返し、「未確認」の警告と分割案を出す。
 * 上限が公式に確認できているサービスで D が上限を超える場合も D を返し、エラーとして分割を求める。
 */
export function defaultGenSec(D: number, p: Project, kb: KB): { G: number; issues: Omit<Issue, 'cutId'>[] } {
  const issues: Omit<Issue, 'cutId'>[] = [];
  const target = p.output.target;
  const { spec, basis, modelJa, observed } = durationSpecFor(p, kb);
  const up = (x: number) => Math.ceil(x - 1e-9);
  if (target === 'muse') {
    const obs = (observed ?? kb.defaults.genSec?.muse?.observed ?? [5, 6, 10]).slice().sort((a, b) => a - b);
    const hit = obs.find((x) => x >= D - 1e-9);
    if (hit !== undefined) return { G: hit, issues };
    const maxObs = obs[obs.length - 1];
    const parts = Math.ceil(D / maxObs);
    issues.push({
      level: 'warning',
      code: 'MUSE_LONG_UNVERIFIED',
      msg: `生成尺が${ms(D)}秒です。Museでの生成を工房の実践検証で確認できているのは${maxObs}秒までです（公式の上限ではなく、確認済みの範囲です）。このまま依頼することも、カットを分けることもできます。`,
      options: [`このカットを${parts}つ（約${ms(D / parts)}秒ずつ）に分ける`, `${ms(D)}秒のまま依頼し、生成できなかった場合に分ける`],
    });
    return { G: ms(D), issues };
  }
  if (spec?.options?.length) {
    const opts = spec.options.slice().sort((a, b) => a - b);
    const hit = opts.find((x) => x >= D - 1e-9);
    if (hit !== undefined) return { G: hit, issues };
    issues.push({
      level: basis === 'official' ? 'error' : 'warning',
      code: 'OVER_SERVICE_MAX',
      msg: `${modelJa ?? '選んだサービス'}の生成尺の選択肢（${opts.join('／')}秒）を超えています。`,
      options: [`このカットを${Math.ceil(D / opts[opts.length - 1])}つに分ける`],
    });
    return { G: ms(D), issues };
  }
  if (spec && (spec.min !== undefined || spec.max !== undefined)) {
    const min = spec.min ?? 0;
    const step = spec.step ?? 1;
    let g = Math.max(min, step >= 1 ? up(D) : D);
    if (spec.max !== undefined && g > spec.max) {
      issues.push({
        level: basis === 'official' ? 'error' : 'warning',
        code: 'OVER_SERVICE_MAX',
        msg: `${modelJa ?? '選んだサービス'}の生成尺の上限（${spec.max}秒）を超えています。`,
        options: [`このカットを${Math.ceil(D / spec.max)}つに分ける`],
      });
      g = ms(D);
    }
    return { G: g, issues };
  }
  return { G: ms(D), issues };
}

const OVERLAPPING: TransitionKind[] = ['dissolve'];

export function resolveCut(c: Cut, index: number, p: Project, kb: KB, unit?: { head: boolean; id: string; size: number; D: number }): { r: ResolvedCut; issues: Issue[] } {
  const issues: Issue[] = [];
  const method = methodOf(c, p, kb);
  const D = ms(c.durationSec);
  const reqRoles: string[] = kb.defaults.priority?.required ?? ['hook', 'climax', 'title'];
  const priority = valueOr(c.priority, c.role && reqRoles.includes(c.role) ? 'required' : p.cuts.length === 1 ? 'required' : 'optional');
  const ma = kb.defaults.maxAttempts ?? { required: 3, optional: 2 };
  const maxAttempts = valueOr(c.maxAttempts, priority === 'required' ? ma.required : ma.optional);
  const transition = valueOr(c.transitionOut.kind, 'cut');
  const transitionSec = transition === 'cut' ? 0 : c.transitionOut.sec || (kb.defaults.transition?.[transition] ?? 0.5);
  let G: number | null = null;
  let useIn: number | null = null;
  const auto: Record<string, boolean> = {
    method: !isSet(c.method),
    priority: !isSet(c.priority),
    maxAttempts: !isSet(c.maxAttempts),
    genSec: !isSet(c.genSec),
    useIn: !isSet(c.useIn),
    genAudio: !isSet(c.genAudio),
    fallback: !isSet(c.fallback),
  };
  // まとめて生成する単位の2つ目以降は、先頭のカットの生成尺を共有する（computeTimeline で割り当てる）
  const member = !!unit && !unit.head;
  const unitD = unit ? unit.D : D;
  if (method === 'video' && !member) {
    if (isSet(c.genSec)) G = ms(c.genSec.v);
    else {
      const d = defaultGenSec(unitD, p, kb);
      G = d.G;
      for (const i of d.issues) issues.push({ ...i, cutId: c.id });
    }
    const hasStart = !!(c.startFrame?.assetId || c.startFrame?.materialId);
    const hasEnd = !!(c.endFrame?.assetId || c.endFrame?.materialId);
    if (isSet(c.useIn)) useIn = ms(c.useIn.v);
    else useIn = hasEnd && !hasStart && !unit ? ms(G - D) : 0;
    if (G + 1e-9 < unitD) {
      issues.push({
        level: 'error',
        code: 'GEN_SHORTER_THAN_CUT',
        cutId: c.id,
        msg: unit
          ? `生成尺（${G}秒）が、まとめて生成するカット${unit.size}つの完成尺の合計（${ms(unitD)}秒）より短く、尺を満たせません。`
          : `生成尺（${G}秒）が完成尺（${D}秒）より短く、カットの尺を満たせません。`,
        options: unit ? [`生成尺を${ms(unitD)}秒以上にする`, 'まとめて生成するカットを減らす'] : [`生成尺を${D}秒以上にする`, `完成尺を${G}秒以下にする`],
      });
    } else if (!unit && useIn + D > G + 1e-9) {
      issues.push({
        level: 'error',
        code: 'USE_RANGE_OVER',
        cutId: c.id,
        msg: `採用区間（${useIn}〜${ms(useIn + D)}秒）が生成尺（${G}秒）を超えています。`,
        options: [`採用開始を${ms(G - D)}秒以下にする`],
      });
    }
    // v0.2.1 補足2：開始・終了の両方を指定し、G≠D なら片方が採用区間から外れる
    if (!unit && hasStart && hasEnd && G - D > 1e-9) {
      const lost = useIn > 1e-9 && useIn + D < G - 1e-9 ? '開始と終了の両方' : useIn > 1e-9 ? '開始フレーム' : '終了フレーム';
      const sameAvailable = canGenerateExactly(D, p, kb);
      issues.push({
        level: 'warning',
        code: 'START_END_TRIMMED',
        cutId: c.id,
        msg: `開始・終了フレームの両方を指定していますが、生成尺（${G}秒）が完成尺（${D}秒）より長いため、採用区間（${useIn}〜${ms(useIn + D)}秒）では${lost}が映りません。`,
        options: [
          sameAvailable ? `生成尺を完成尺と同じ${D}秒にする` : `生成尺を${D}秒にする案は、選んだサービスで${D}秒を指定できるか確認できていません`,
          `編集で速度を調整し、${G}秒のクリップ全体を${D}秒に収める（${ms(G / D)}倍速。両端が残る）`,
          `完成尺を${G}秒に延ばす`,
        ],
      });
    }
  }
  const r: ResolvedCut = {
    id: c.id,
    index,
    method,
    D,
    G,
    useIn,
    useOut: G === null || useIn === null ? null : ms(useIn + D),
    transition,
    transitionSec: ms(transitionSec),
    priority,
    maxAttempts,
    fallback: valueOr(c.fallback, 'still'),
    genAudio: valueOr(c.genAudio, 'remove'),
    auto,
    unitId: unit?.id ?? c.id,
    unitHead: !member,
    unitSize: unit?.size ?? 1,
  };
  return { r, issues };
}

/** 選んだサービスで、完成尺と同じ生成尺を公式・報告ベースで指定できるか */
export function canGenerateExactly(D: number, p: Project, kb: KB): boolean {
  const { spec } = durationSpecFor(p, kb);
  if (p.output.target === 'generic_en' || p.output.target === 'generic_ja') return true;
  if (!spec) return false;
  if (spec.options) return spec.options.some((x) => Math.abs(x - D) < 1e-9);
  if (spec.min !== undefined && spec.max !== undefined) {
    const step = spec.step ?? 1;
    return D >= spec.min && D <= spec.max && Math.abs((D - spec.min) / step - Math.round((D - spec.min) / step)) < 1e-9;
  }
  return false;
}

export interface TimelineCut extends ResolvedCut {
  start: number;
  end: number;
  /** 次のカットと重なる長さ（ディゾルブ）。最後のカットは0 */
  overlap: number;
}

export interface Timeline {
  cuts: TimelineCut[];
  total: number;
  /** テロップの絶対秒（p.telops と同じ順） */
  telops: { id: string; start: number; end: number }[];
  /** 生成単位の数（動画生成の回数の目安） */
  genCount: number;
  bgm?: { at: number; from: number; len: number };
  /** 冒頭のフェードイン */
  opening?: { kind: 'fade_black' | 'fade_white'; sec: number };
  issues: Issue[];
}

/**
 * まとめて生成する単位を求める。genUnitId が同じで、隣り合っていて、制作方式が動画生成のカットを1単位にする。
 * 1カットだけの単位は返さない（単独の生成として扱う）。
 */
export function genUnits(p: Project, kb: KB): Map<string, { head: boolean; id: string; size: number; D: number }> {
  const out = new Map<string, { head: boolean; id: string; size: number; D: number }>();
  let i = 0;
  while (i < p.cuts.length) {
    const c = p.cuts[i];
    const gid = c.genUnitId;
    if (!gid || methodOf(c, p, kb) !== 'video') {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < p.cuts.length && p.cuts[j].genUnitId === gid && methodOf(p.cuts[j], p, kb) === 'video') j++;
    const group = p.cuts.slice(i, j);
    if (group.length > 1) {
      const D = ms(group.reduce((a, x) => a + x.durationSec, 0));
      group.forEach((x, k) => out.set(x.id, { head: k === 0, id: gid, size: group.length, D }));
    }
    i = j;
  }
  return out;
}

function groupBy(cuts: TimelineCut[]): Map<string, TimelineCut[]> {
  const m = new Map<string, TimelineCut[]>();
  for (const c of cuts) {
    const arr = m.get(c.unitId) ?? [];
    arr.push(c);
    m.set(c.unitId, arr);
  }
  return m;
}

/** テロップの完成映像上の絶対秒。カットに付けたテロップはそのカットの開始からの相対秒 */
export function telopTimes(p: Project, cuts: TimelineCut[]): { id: string; start: number; end: number }[] {
  return p.telops.map((t) => {
    const c = t.anchorCutId ? cuts.find((x) => x.id === t.anchorCutId) : undefined;
    const base = c ? c.start : 0;
    return { id: t.id, start: ms(base + t.startSec), end: ms(base + t.endSec) };
  });
}

/** 時刻を計算する唯一の関数 */
export function computeTimeline(p: Project, kb: KB): Timeline {
  const issues: Issue[] = [];
  const cuts: TimelineCut[] = [];
  const units = genUnits(p, kb);
  let t = 0;
  p.cuts.forEach((c, i) => {
    const u = units.get(c.id);
    const { r, issues: is } = resolveCut(c, i, p, kb, u);
    issues.push(...is);
    const last = i === p.cuts.length - 1;
    const overlap = !last && OVERLAPPING.includes(r.transition) ? r.transitionSec : 0;
    const start = ms(t);
    const end = ms(t + r.D);
    cuts.push({ ...r, start, end, overlap });
    t = t + r.D - overlap;
  });
  // まとめて生成する単位：先頭の生成尺を共有し、採用区間を単位のクリップ内で順に割り当てる
  for (const [headId, members] of groupBy(cuts)) {
    if (members.length < 2) continue;
    const head = members[0];
    let off = head.useIn ?? 0;
    for (const m of members) {
      m.G = head.G;
      m.useIn = ms(off);
      m.useOut = ms(off + m.D);
      off += m.D;
    }
    void headId;
  }
  // 重なりは前後どちらのカットの半分も超えない
  cuts.forEach((c, i) => {
    if (c.overlap > 0) {
      const next = cuts[i + 1];
      if (c.overlap > c.D / 2 + 1e-9 || (next && c.overlap > next.D / 2 + 1e-9)) {
        issues.push({ level: 'error', code: 'OVERLAP_TOO_LONG', cutId: c.id, msg: `カット${i + 1}のトランジション（${c.overlap}秒）が、前後どちらかのカットの尺の半分を超えています。` });
      }
    }
  });
  const total = ms(cuts.length ? cuts[cuts.length - 1].end : 0);
  const planned = isSet(p.plan.durationSec) ? p.plan.durationSec.v : null;
  if (planned !== null && Math.abs(planned - total) > 0.05 && p.cuts.length > 1) {
    issues.push({ level: 'warning', code: 'TOTAL_MISMATCH', msg: `カットの合計（${total}秒）が企画の尺（${planned}秒）と違います。`, options: ['「比例で揃える」で各カットの尺を調整する'] });
  }
  const telops = telopTimes(p, cuts);
  p.telops.forEach((tl, k) => {
    const r = telops[k];
    if (tl.anchorCutId && !cuts.some((c) => c.id === tl.anchorCutId)) {
      issues.push({ level: 'error', code: 'TELOP_ANCHOR', msg: `テロップ「${tl.text}」を付けたカットが見つかりません。` });
    } else if (r.start < -1e-9 || r.end > total + 1e-9 || r.end <= r.start) {
      issues.push({ level: 'error', code: 'TELOP_RANGE', msg: `テロップ「${tl.text}」の表示区間（${r.start}〜${r.end}秒）が完成映像（0〜${total}秒）の外にあるか、終了が開始より前です。` });
    }
  });
  let bgm: Timeline['bgm'];
  if (p.audio) {
    const a = p.audio;
    const len = ms(Math.max(0, Math.min(a.useTo - a.useFrom, total - a.bgmAt)));
    bgm = { at: a.bgmAt, from: a.useFrom, len };
    if (a.bgmAt + (a.useTo - a.useFrom) < total - 0.05) {
      issues.push({ level: 'warning', code: 'BGM_SHORT', msg: `BGMの使用区間（${ms(a.useTo - a.useFrom)}秒）が映像より短く、${ms(a.bgmAt + a.useTo - a.useFrom)}秒以降は無音になります。` });
    }
  }
  const genCount = new Set(cuts.filter((c) => c.method === 'video').map((c) => c.unitId)).size;
  const opening = p.opening && p.opening.sec > 0 && cuts.length ? { kind: p.opening.kind, sec: ms(Math.min(p.opening.sec, cuts[0].D)) } : undefined;
  return { cuts, total, telops, genCount, bgm, opening, issues };
}

/** 秒を「0:12.500」の形にする */
export function fmtTime(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${m}:${rest.toFixed(3).padStart(6, '0')}`;
}

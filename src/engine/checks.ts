// 警告とエラー（設計書v0.1 12章・v0.2）。警告は禁止ではなく「理由＋代替案」を示し、「意図的に採用」で一覧から外せる。
import type { KB, MotionBudgetTier } from '../data/kb';
import type { Project } from '../model/types';
import { computeTimeline, resolveAspect, aspectValue, type Issue } from '../model/timeline';
import { cutContext } from './elements';
import { styleIssues } from './style';
import { speechIssues } from './speech';

export function ackKey(i: Issue): string {
  return `${i.code}:${i.cutId ?? '-'}`;
}

/** 生成尺に対する動作数の目安（工房独自の設計上の目安。生成AIの確定的な制約ではない） */
export function motionBudgetFor(kb: KB, sec: number): MotionBudgetTier {
  const tiers: MotionBudgetTier[] = kb.defaults.motionBudget.tiers;
  return tiers.find((t) => t.maxSec === null || sec <= t.maxSec + 1e-9) ?? tiers[tiers.length - 1];
}

const BUDGET_NOTE = 'これは生成AIの確定的な制約ではなく、工房独自の設計上の目安です。';

export function motionBudgetIssues(p: Project, kb: KB, index: number, sec: number): Issue[] {
  const ctx = cutContext(p, kb, index);
  const cut = p.cuts[index];
  const out: Issue[] = [];
  const t = motionBudgetFor(kb, sec);
  const mains = ctx.motions.filter((m) => m.role === 'main');
  const auxs = ctx.motions.filter((m) => m.role === 'aux');
  const names = (xs: { nameJa: string }[]) => xs.map((x) => `「${x.nameJa}」`).join('');
  const n = (k: string) => `カット${index + 1}：${k}`;
  const range = t.maxSec === null ? '10秒を超える尺' : t.maxSec === 5 ? '5秒以下' : `${t.maxSec}秒以下`;
  if (mains.length > t.main) {
    const per = Math.round((sec / mains.length) * 10) / 10;
    const longer = motionBudgetNeed(kb, mains.length);
    const options = [
      longer !== null ? `生成尺を${longer}秒以上にする（使えるかはサービスとモデルによります）` : null,
      'カットを分けて、1カットに主動作を1つずつにする',
      '主動作を1つに絞り、もう片方は外すか、静かな補助動作に置き換える',
      ctx.camera && ctx.camera.id !== 'locked' ? 'カメラを「固定カメラ」にして、人物の動きを主役にする' : null,
    ].filter(Boolean) as string[];
    out.push({
      level: 'warning',
      code: 'MOTION_MAIN_OVER',
      cutId: cut.id,
      msg: n(
        `生成尺${sec}秒に主動作が${mains.length}つ（${names(mains)}）あります。工房の目安は${range}で主動作${t.main}つまでです。1つあたり約${per}秒になり、動作が途中で終わる・順番が入れ替わる・動作どうしが混ざる、といったことが起きやすくなると考えています。${BUDGET_NOTE}`,
      ),
      options,
    });
  }
  if (auxs.length > t.aux)
    out.push({
      level: 'warning',
      code: 'MOTION_AUX_OVER',
      cutId: cut.id,
      msg: n(
        `補助動作が${auxs.length}つ（${names(auxs)}）あります。工房の目安は${range}で${t.aux}つまでです。小さな動きでも数が多いと、指示が分散してどれも弱くなりやすいと考えています。${BUDGET_NOTE}`,
      ),
      options: [`補助動作を${t.aux}つまでに絞る`, '目立たせたい動きを主動作にする'],
    });
  return out;
}

/** 主動作の数に対して、目安を満たす最小の生成尺（なければ null） */
function motionBudgetNeed(kb: KB, mains: number): number | null {
  const tiers: MotionBudgetTier[] = kb.defaults.motionBudget.tiers;
  const t = tiers.find((x) => x.main >= mains);
  if (!t) return null;
  const i = tiers.indexOf(t);
  return i === 0 ? null : (tiers[i - 1].maxSec ?? 0) + 1;
}

/**
 * 映る人数と、動作・カメラ・演出の食い違い。選んだ項目だけを調べる（自由入力の文章は判定できない）。
 * 人数が合わない項目は出力に入れず、ここでエラーとして知らせる。
 */
export function peopleIssues(p: Project, kb: KB, index: number): Issue[] {
  const ctx = cutContext(p, kb, index);
  const cut = p.cuts[index];
  const out: Issue[] = [];
  const n = (k: string) => `カット${index + 1}：${k}`;
  const names = (xs: { nameJa: string }[]) => xs.map((x) => `「${x.nameJa}」`).join('');
  if (ctx.people === 0) {
    if (ctx.blocked.length)
      out.push({
        level: 'error',
        code: 'PEOPLE_NONE',
        cutId: cut.id,
        msg: n(`映る人物がいないのに、人物の動作${names(ctx.blocked)}が選ばれています。食い違う指示になるため、出力には入れていません。`),
        options: ['「映る人物」でキャラクターを選ぶ', `${names(ctx.blocked)}を外す`],
      });
    const who = cut.refs.filter((r) => ['identity', 'outfit', 'expression'].includes(r.role));
    if (who.length) out.push({ level: 'warning', code: 'PEOPLE_NONE_REF', cutId: cut.id, msg: n('映る人物がいないのに、人物の参照資料が付いています。人物が描かれる原因になることがあります。'), options: ['参照資料を外す', '「映る人物」でキャラクターを選ぶ'] });
  } else if (ctx.blocked.length) {
    const need = Math.max(...ctx.blocked.map((d) => d.minPeople));
    out.push({
      level: 'error',
      code: 'PEOPLE_FEW',
      cutId: cut.id,
      msg: n(`映る人物が${ctx.people}人なのに、${need}人以上の動作${names(ctx.blocked)}が選ばれています。食い違う指示になるため、出力には入れていません。`),
      options: [`「映る人物」で${need}人以上を選ぶ（足りない場合は「素材」で人物を追加する）`, `${names(ctx.blocked)}を外す`],
    });
  }
  return out;
}

export function checkProject(p: Project, kb: KB): Issue[] {
  const tl = computeTimeline(p, kb);
  const issues: Issue[] = [...tl.issues];
  const svc = kb.serviceById.get(p.output.target);
  const aspect = resolveAspect(p);
  p.cuts.forEach((cut, i) => {
    const ctx = cutContext(p, kb, i);
    const rc = tl.cuts[i];
    const n = (k: string) => `カット${i + 1}：${k}`;
    const major = ctx.motions.filter((m) => m.group === 'motion_major');
    issues.push(...motionBudgetIssues(p, kb, i, rc?.method === 'video' && rc.G !== null ? rc.G : cut.durationSec));
    if (rc?.method === 'video') issues.push(...peopleIssues(p, kb, i));
    if (ctx.directions.length > 2)
      issues.push({ level: 'warning', code: 'TOO_MANY_DIRECTIONS', cutId: cut.id, msg: n(`演出が${ctx.directions.length}つあります。2つまでが目安です（設計上の目安）。`), options: ['演出を2つまでに絞る'] });
    if (ctx.camera && major.length && ctx.camera.id !== 'locked')
      issues.push({ level: 'info', code: 'CAMERA_AND_MAJOR', cutId: cut.id, msg: n('カメラを動かすときは、被写体の動きを1つに絞ると指示が伝わりやすいとされます（PIXAI公式ガイドの助言）。') });
    // 辞書の矛盾
    const chosen = [...ctx.motions, ...(ctx.camera ? [ctx.camera] : []), ...ctx.directions];
    const ids = new Set(chosen.map((c) => c.id));
    for (const c of chosen)
      for (const x of c.conflicts)
        if (ids.has(x) && c.id < x)
          issues.push({ level: 'warning', code: `CONFLICT_${c.id}_${x}`, cutId: cut.id, msg: n(`「${c.nameJa}」と「${kb.byId.get(x)?.nameJa}」は矛盾しやすい組み合わせです。`), options: ['どちらかを外す'] });
    // サービスで確認できていない記述方式
    for (const c of chosen) {
      if (!c.requires || !svc) continue;
      const ok =
        c.requires === 'time_segments' ? svc.timeSegments?.value != null : c.requires === 'multi_cut' ? svc.id === 'muse' : false;
      if (!ok && svc.kind !== 'format')
        issues.push({ level: 'warning', code: `UNSUPPORTED_${c.id}`, cutId: cut.id, msg: n(`「${c.nameJa}」は${svc.nameJa}で使えるか確認できていません。出力からは外さず、注意として示します。`) });
    }
    // 開始フレーム
    if (rc?.method === 'video') {
      const startId = cut.startFrame?.assetId;
      const start = p.assetRefs.find((a) => a.id === startId);
      if (!startId && !cut.startFrame?.materialId)
        issues.push({
          level: p.output.target === 'pixai' || p.output.target === 'pixai_studio' ? 'error' : 'warning',
          code: 'NO_START_FRAME',
          cutId: cut.id,
          msg: n('開始フレーム（動かしたい構図の絵）が登録されていません。画像から動画を作るサービスでは必須です。'),
          options: ['素材から開始フレームを選ぶ'],
        });
      if (start?.type === 'three_view')
        issues.push({
          level: 'warning',
          code: 'THREE_VIEW_AS_START',
          cutId: cut.id,
          msg: n('三面図・設定画は、キャラクターの見た目を伝える資料として使うことを想定した素材です。開始フレームは動画の1コマ目として使う素材なので、複数の向きが並んだ配置がそのまま出発点になります。調査資料では、複数の人物が並んだ絵と誤認される懸念が挙げられています（未検証）。'),
          options: ['動画の1コマ目にしたい構図の絵を、開始フレームとして別に用意する', '三面図・設定画は外見の参照資料として添付する（Muse）', 'このまま使う場合は「意図的に採用」を押す'],
        });
      if (start?.width && start.height) {
        const r = start.width / start.height;
        const a = aspectValue(aspect);
        if (Math.abs(r / a - 1) > 0.1)
          issues.push({ level: 'warning', code: 'ASPECT_MISMATCH', cutId: cut.id, msg: n(`開始フレームの比率（${start.width}×${start.height}）が出力の比率（${aspect}）と違います。切り抜くと顔や手が切れることがあります。`), options: [`出力の比率を画像に合わせる`, '比率の合った画像を用意する'] });
        if (Math.min(start.width, start.height) < 720)
          issues.push({ level: 'info', code: 'LOW_RES', cutId: cut.id, msg: n(`開始フレームの短辺が${Math.min(start.width, start.height)}pxです。720px未満は粗くなる可能性があります（目安）。`) });
      }
    }
    // 英語の出力に日本語が混じる（Muse・日本語出力では警告しない：v0.2 M推1）
    const enTarget = !['muse', 'generic_ja'].includes(p.output.target);
    if (enTarget) {
      const ja = /[\u3040-\u30ff\u3400-\u9fff]/;
      const jaKeep = ctx.chars.some((c) => c.mustKeep.some((k) => ja.test(k.text)));
      if (cut.freeJa?.trim() || jaKeep || (cut.freeEn && ja.test(cut.freeEn)))
        issues.push({ level: 'warning', code: 'JA_IN_EN', cutId: cut.id, msg: n('英語のプロンプトに日本語（自由入力・固定要素）が入ります。工房は翻訳できないため、英語で書き直すか、AI相談で英訳を頼んでください。') });
    }
  });
  issues.push(...speechIssues(p, kb, tl));
  issues.push(...styleIssues(p, kb));
  // 出力先ごとの注意
  if (p.output.target === 'muse' && (aspect === '4:5' || aspect === '1:1'))
    issues.push({ level: 'warning', code: 'MUSE_ASPECT_UNVERIFIED', msg: `Museで${aspect}の生成は未検証です（実績は16:9と9:16）。生成後に編集で整形する前提になります。` });
  if (svc?.aspects?.value && !svc.aspects.value.includes(aspect) && !svc.aspects.value.includes('auto'))
    issues.push({ level: 'warning', code: 'SERVICE_ASPECT', msg: `${svc.nameJa}の対応比率（${svc.aspects.value.join('／')}）に${aspect}が見当たりません（${svc.aspects.basis === 'official' ? '公式' : '第三者情報'}）。` });
  return issues.filter((i) => !(i.level !== 'error' && p.acks.includes(ackKey(i))));
}

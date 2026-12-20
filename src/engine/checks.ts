// 警告とエラー（設計書v0.1 12章・v0.2）。警告は禁止ではなく「理由＋代替案」を示し、「意図的に採用」で一覧から外せる。
import type { KB } from '../data/kb';
import type { Project } from '../model/types';
import { computeTimeline, resolveAspect, aspectValue, type Issue } from '../model/timeline';
import { cutContext } from './elements';

export function ackKey(i: Issue): string {
  return `${i.code}:${i.cutId ?? '-'}`;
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
    const movesOnly = ctx.motions.filter((m) => m.group !== 'timing');
    if (movesOnly.length > 2)
      issues.push({ level: 'warning', code: 'TOO_MANY_MOTIONS', cutId: cut.id, msg: n(`動きが${movesOnly.length}つあります。1カットに詰め込むと場面が跳んだり別人になったりしやすいとされます（経験則・未検証）。`), options: ['動きを2つまでに絞る', 'カットを分ける'] });
    else if (major.length > 1)
      issues.push({ level: 'warning', code: 'TOO_MANY_MAJOR', cutId: cut.id, msg: n('大きな動きが2つ以上あります。5秒程度なら明確な動作は1つが目安です（PIXAI公式ガイドの助言）。'), options: ['大きな動きを1つにする', 'カットを分ける'] });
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
        issues.push({ level: 'warning', code: 'THREE_VIEW_AS_START', cutId: cut.id, msg: n('三面図を開始フレームにすると、3人が同時に動く絵になる場合があります。方向別の個別画像を使うのが安全です。'), options: ['正面・側面・背面の個別画像を用意する'] });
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
      const chara = ctx.chara;
      const jaKeep = chara?.mustKeep.some((k) => ja.test(k.text));
      if (cut.freeJa?.trim() || jaKeep || (cut.freeEn && ja.test(cut.freeEn)))
        issues.push({ level: 'warning', code: 'JA_IN_EN', cutId: cut.id, msg: n('英語のプロンプトに日本語（自由入力・固定要素）が入ります。工房は翻訳できないため、英語で書き直すか、AI相談で英訳を頼んでください。') });
    }
  });
  // 出力先ごとの注意
  if (p.output.target === 'muse' && (aspect === '4:5' || aspect === '1:1'))
    issues.push({ level: 'warning', code: 'MUSE_ASPECT_UNVERIFIED', msg: `Museで${aspect}の生成は未検証です（実績は16:9と9:16）。生成後に編集で整形する前提になります。` });
  if (svc?.aspects?.value && !svc.aspects.value.includes(aspect) && !svc.aspects.value.includes('auto'))
    issues.push({ level: 'warning', code: 'SERVICE_ASPECT', msg: `${svc.nameJa}の対応比率（${svc.aspects.value.join('／')}）に${aspect}が見当たりません（${svc.aspects.basis === 'official' ? '公式' : '第三者情報'}）。` });
  return issues.filter((i) => !(i.level !== 'error' && p.acks.includes(ackKey(i))));
}

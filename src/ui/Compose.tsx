// 構成画面（モードB・C）：カット一覧、時間軸、まとめて生成、トランジション、テロップ、楽曲、簡易プレビュー。
import { useMemo, useState } from 'react';
import { useStore, update, openCut, toast, setScreen } from '../store';
import { computeTimeline, ms } from '../model/timeline';
import { checkProject } from '../engine/checks';
import { strategyIssues, trialCutIds } from '../engine/production';
import { duplicateCut, syncIssues, setJoinPrev } from '../engine/compose';
import { createCut, uid, set } from '../model/defaults';
import type { Cut, CutMethod, Project, Telop, TransitionKind } from '../model/types';
import { Fold, Thumb, ask } from './common';
import { IssueList } from './CutEditor';
import { MusicPanel } from './Music';
import { Preview } from './Preview';

const METHOD_JA: Record<CutMethod, string> = { video: '動画生成', still: '静止画演出', title: 'タイトルカード' };
const TRANS: { v: TransitionKind; label: string }[] = [
  { v: 'cut', label: 'カット' },
  { v: 'dissolve', label: 'ディゾルブ' },
  { v: 'fade_black', label: '黒へフェード' },
  { v: 'fade_white', label: '白へフェード' },
];
const STYLE_JA: Record<string, string> = { standard: '標準', band: '帯', title: 'タイトル', subtle: '控えめ' };
const POS_JA = { top_safe: '上', center: '中央', lower_safe: '下' } as const;

export function ComposeScreen() {
  const p = useStore((s) => s.project)!;
  const kb = useStore((s) => s.kb)!;
  const [preview, setPreview] = useState(false);
  const tl = useMemo(() => computeTimeline(p, kb), [p, kb]);
  const issues = useMemo(() => [...checkProject(p, kb), ...strategyIssues(p, kb)], [p, kb]);
  const sync = useMemo(() => syncIssues(p, kb), [p, kb]);
  const trial = trialCutIds(p, kb, tl);
  const planned = p.plan.durationSec.m === 'set' ? p.plan.durationSec.v! : null;
  const globalIssues = issues.filter((i) => !i.cutId);
  const cutIssueCount = (id: string) => issues.filter((i) => i.cutId === id && i.level !== 'info').length;

  const move = (i: number, dir: -1 | 1) =>
    update((d) => {
      const j = i + dir;
      if (j < 0 || j >= d.cuts.length) return;
      [d.cuts[i], d.cuts[j]] = [d.cuts[j], d.cuts[i]];
      // 並べ替えたらまとめて生成は解除する（隣り合わなくなるため）
      d.cuts[i].genUnitId = undefined;
      d.cuts[j].genUnitId = undefined;
    });

  return (
    <div>
      <h1>構成</h1>
      <section className="card stack">
        <div className="row">
          <div className="grow">
            <b style={{ fontSize: '1.3rem' }}>{tl.total}秒</b>
            {planned !== null && <span className="sub">／企画 {planned}秒</span>}
            <div className="sub">
              カット{tl.cuts.length}・動画の生成{tl.genCount}回・静止画演出{tl.cuts.filter((c) => c.method === 'still').length}・タイトル{tl.cuts.filter((c) => c.method === 'title').length}
            </div>
          </div>
          <button className="btn primary" onClick={() => setPreview(true)}>
            ▶ プレビュー
          </button>
        </div>
        <TimelineStrip p={p} tl={tl} trial={trial} />
        <div className="row">
          <label className="field mini">
            <span className="lbl">冒頭の入り方（編集で付ける）</span>
            <select
              aria-label="冒頭の入り方"
              value={p.opening?.kind ?? ''}
              onChange={(e) => update((d) => void (e.target.value ? (d.opening = { kind: e.target.value as 'fade_black', sec: d.opening?.sec ?? 0.5 }) : delete d.opening))}
            >
              <option value="">そのまま始める</option>
              <option value="fade_black">黒からフェードイン</option>
              <option value="fade_white">白からフェードイン</option>
            </select>
          </label>
          {p.opening && (
            <label className="field mini">
              <span className="lbl">秒数</span>
              <input type="number" aria-label="フェードインの秒数" min={0.1} max={5} step={0.1} value={p.opening.sec} onChange={(e) => update((d) => void (d.opening!.sec = Math.max(0.1, Math.min(5, Number(e.target.value) || 0.5))), { coalesce: 'opening' })} />
            </label>
          )}
        </div>
        {p.cuts.length > 1 && (
          <div className="row">
            <span className="sub grow">
              演出スタイル：{p.plan.style && kb.styleById.has(p.plan.style.id) ? `${kb.styleById.get(p.plan.style.id)!.nameJa}（未検証の設計提案）` : 'なし'}
            </span>
            <button className="btn small" onClick={() => setScreen('plan')}>
              {p.plan.style ? '変更・解除' : '選ぶ'}
            </button>
          </div>
        )}
        {p.cuts.length <= 1 && p.mode === 'pv' && (
          <p className="sub">
            「企画」で構成プリセットか演出スタイルを選ぶと、カット割りをまとめて作れます。{' '}
            <button className="btn small" onClick={() => setScreen('plan')}>
              企画へ
            </button>
          </p>
        )}
      </section>

      {sync.length > 0 && (
        <section className="card">
          {sync.map((s) => (
            <div key={s.cutId} className="issue" role="status">
              <b>注意</b>：同期点「{s.label}」とカット{tl.cuts.findIndex((c) => c.id === s.cutId) + 1}の開始が{Math.abs(s.diff)}秒ずれています。楽曲の欄の「同期点に合わせる」で直せます。
            </div>
          ))}
        </section>
      )}
      {globalIssues.length > 0 && (
        <section className="card">
          <Fold title={`全体の注意（${globalIssues.length}件）`} open={globalIssues.some((i) => i.level === 'error')}>
            <IssueList issues={globalIssues} />
          </Fold>
        </section>
      )}

      <section className="card stack">
        <h2>カット</h2>
        {tl.cuts.map((rc, i) => (
          <CutRow
            key={rc.id}
            p={p}
            i={i}
            rc={rc}
            trial={trial.includes(rc.id)}
            issueCount={cutIssueCount(rc.id)}
            onMove={move}
          />
        ))}
        <div className="row actions">
          <button
            className="btn"
            onClick={() =>
              update((d) => {
                d.cuts.push(createCut({ subjects: d.characters[0] ? [d.characters[0].id] : [], durationSec: 3 }));
              })
            }
          >
            ＋ カットを追加
          </button>
          <label className="field" style={{ minWidth: 200 }}>
            <span className="lbl">試作カット（最初に1本だけ試す）</span>
            <select
              value={p.production.trialCutIds.m === 'set' ? p.production.trialCutIds.v?.[0] ?? '' : ''}
              onChange={(e) => update((d) => void (d.production.trialCutIds = e.target.value ? set([e.target.value]) : { m: 'auto' }))}
            >
              <option value="">お任せ（{trial.length ? `カット${tl.cuts.findIndex((c) => c.id === trial[0]) + 1}` : 'なし'}）</option>
              {tl.cuts
                .filter((c) => c.method === 'video')
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    カット{c.index + 1}
                  </option>
                ))}
            </select>
          </label>
        </div>
      </section>

      <TelopEditor p={p} />
      <MusicPanel />
      {preview && <Preview onClose={() => setPreview(false)} />}
    </div>
  );
}

function TimelineStrip({ p, tl, trial }: { p: Project; tl: ReturnType<typeof computeTimeline>; trial: string[] }) {
  const total = Math.max(0.1, tl.total);
  const pct = (t: number) => `${(t / total) * 100}%`;
  return (
    <div className="tl" aria-label="時間軸">
      <div className="tl-cuts">
        {tl.cuts.map((c, i) => (
          <button
            key={c.id}
            className={`tl-cut m-${c.method}${c.unitHead ? '' : ' joined'}`}
            style={{ left: pct(c.start), width: pct(c.D) }}
            title={`カット${i + 1}：${c.start}〜${c.end}秒`}
            onClick={() => openCut(i)}
            aria-label={`カット${i + 1}を編集（${c.D}秒）`}
          >
            {i + 1}
            {trial.includes(c.id) ? '★' : ''}
          </button>
        ))}
      </div>
      <div className="tl-telops">
        {tl.telops.map((t, k) => (
          <span key={t.id} className="tl-telop" style={{ left: pct(t.start), width: pct(Math.max(0, t.end - t.start)) }} title={p.telops[k]?.text} />
        ))}
      </div>
      {p.audio && (
        <div className="tl-sync">
          {p.audio.syncPoints.map((sp) => {
            const m = p.audio!.markers.find((x) => x.id === sp.markerId);
            if (!m) return null;
            const t = p.audio!.bgmAt + (m.t - p.audio!.useFrom);
            return <span key={sp.id} className="tl-mark" style={{ left: pct(t) }} title={`同期点：${m.label}`} />;
          })}
        </div>
      )}
      <div className="tl-scale sub">
        <span>0秒</span>
        <span>{ms(total)}秒</span>
      </div>
    </div>
  );
}

function CutRow({ p, i, rc, trial, issueCount, onMove }: { p: Project; i: number; rc: ReturnType<typeof computeTimeline>['cuts'][number]; trial: boolean; issueCount: number; onMove: (i: number, d: -1 | 1) => void }) {
  const c = p.cuts[i];
  const prev = p.cuts[i - 1];
  const setC = (fn: (x: Cut) => void, coalesce?: string) =>
    update((d) => {
      const x = d.cuts.find((y) => y.id === c.id);
      if (x) fn(x);
    }, { coalesce: coalesce ? `${coalesce}:${c.id}` : undefined });
  const joined = !!c.genUnitId && !!prev && prev.genUnitId === c.genUnitId;
  return (
    <div className="cut-row">
      <button className="cut-thumb" onClick={() => openCut(i)} aria-label={`カット${i + 1}を編集`}>
        <Thumb id={c.startFrame?.assetId} alt={`カット${i + 1}`} />
      </button>
      <div className="grow stack">
        <div className="row">
          <b>カット{i + 1}</b>
          <span className="sub">
            {rc.start}〜{rc.end}秒{c.look?.addedSec && rc.transition === 'dissolve' ? `（ディゾルブの重なり${rc.overlap}秒を含む）` : ''}
          </span>
          {trial && <span className="badge lock">試作</span>}
          {rc.priority === 'required' && <span className="badge">必須</span>}
          {issueCount > 0 && <span className="badge basis-unknown">注意{issueCount}</span>}
          <span className="grow" />
          <button className="btn small" onClick={() => openCut(i)}>
            編集
          </button>
        </div>
        <input type="text" aria-label={`カット${i + 1}の見出し`} value={c.label ?? ''} placeholder="見出し（例：振り返る）" onChange={(e) => setC((x) => void (x.label = e.target.value.slice(0, 200)), 'label')} />
        <div className="row">
          <label className="field mini">
            <span className="lbl">尺（秒）</span>
            <input
              type="number"
              aria-label={`カット${i + 1}の尺`}
              min={0.5}
              max={600}
              step={0.5}
              value={c.durationSec}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 0.5) setC((x) => void (x.durationSec = Math.min(600, Math.round(v * 2) / 2)), 'dur');
              }}
            />
          </label>
          <label className="field mini">
            <span className="lbl">制作方式</span>
            <select aria-label={`カット${i + 1}の制作方式`} value={c.method.m === 'set' ? c.method.v : ''} onChange={(e) => setC((x) => void (x.method = e.target.value ? set(e.target.value as CutMethod) : { m: 'auto' }))}>
              <option value="">お任せ（{METHOD_JA[rc.method]}）</option>
              <option value="video">動画生成</option>
              <option value="still">静止画演出</option>
              <option value="title">タイトルカード</option>
            </select>
          </label>
          <label className="field mini">
            <span className="lbl">{i === p.cuts.length - 1 ? "終わり方" : "次への転換"}</span>
            <select aria-label={`カット${i + 1}の次への転換`} value={c.transitionOut.kind.m === 'set' ? c.transitionOut.kind.v : ''} onChange={(e) => setC((x) => void (x.transitionOut = { kind: e.target.value ? set(e.target.value as TransitionKind) : { m: 'auto' }, sec: x.transitionOut.sec }))}>
              <option value="">お任せ（カット）</option>
              {TRANS.map((t) => (
                <option key={t.v} value={t.v}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          {rc.transition !== 'cut' && (
            <label className="field mini">
              <span className="lbl">転換の秒数</span>
              <input type="number" min={0.1} max={5} step={0.1} value={rc.transitionSec} onChange={(e) => setC((x) => void (x.transitionOut = { ...x.transitionOut, sec: Math.max(0.1, Math.min(5, Number(e.target.value) || 0.5)) }), 'tsec')} />
            </label>
          )}
        </div>
        <div className="row">
          {i > 0 && rc.method === 'video' && (
            <label className="row" title="前のカットと1回の生成にまとめ、編集で切り分けます">
              <input type="checkbox" checked={joined} onChange={(e) => update((d) => setJoinPrev(d, i, e.target.checked))} />
              <span className="sub">前のカットとまとめて生成</span>
            </label>
          )}
          {rc.method === 'video' && rc.G !== null && (
            <span className="sub">
              生成{rc.unitHead ? '' : '（まとめて）'} {rc.G}秒・採用 {rc.useIn}〜{rc.useOut}秒
            </span>
          )}
          <span className="grow" />
          <button className="btn small" aria-label="上へ" disabled={i === 0} onClick={() => onMove(i, -1)}>
            ↑
          </button>
          <button className="btn small" aria-label="下へ" disabled={i === p.cuts.length - 1} onClick={() => onMove(i, 1)}>
            ↓
          </button>
          <button className="btn small" onClick={() => update((d) => void d.cuts.splice(i + 1, 0, duplicateCut(d.cuts[i])))}>
            複製
          </button>
          <button
            className="btn small danger"
            disabled={p.cuts.length <= 1}
            onClick={async () => {
              if (!(await ask(`カット${i + 1}を削除しますか？（元に戻すで戻せます）`, '削除'))) return;
              update((d) => {
                const id = d.cuts[i].id;
                d.cuts.splice(i, 1);
                d.telops = d.telops.filter((t) => t.anchorCutId !== id);
                if (d.audio) d.audio.syncPoints = d.audio.syncPoints.filter((s) => s.cutId !== id);
              });
              toast('カットを削除しました');
            }}
          >
            削除
          </button>
        </div>
      </div>
    </div>
  );
}

function TelopEditor({ p }: { p: Project }) {
  const kb = useStore((s) => s.kb)!;
  const tl = computeTimeline(p, kb);
  const setT = (id: string, fn: (t: Telop) => void, coalesce?: string) =>
    update((d) => {
      const t = d.telops.find((x) => x.id === id);
      if (t) fn(t);
    }, { coalesce: coalesce ? `${coalesce}:${id}` : undefined });
  const inset = kb.defaults.telop?.insetSec ?? 0.3;
  return (
    <section className="card stack">
      <h2>テロップ</h2>
      <p className="sub">テロップは生成動画の中に描かせず、編集で載せます。カットに付けると、カットが動いても一緒に動きます。</p>
      {p.telops.map((t, k) => {
        const abs = tl.telops[k];
        return (
          <div key={t.id} className="card soft stack" style={{ margin: 0 }}>
            <div className="row">
              <input type="text" className="grow" aria-label="テロップの文面" value={t.text} onChange={(e) => setT(t.id, (x) => void (x.text = e.target.value.slice(0, 500)), 'text')} />
              <button className="btn small danger" onClick={() => update((d) => void (d.telops = d.telops.filter((x) => x.id !== t.id)))}>
                削除
              </button>
            </div>
            <div className="row">
              <label className="field mini">
                <span className="lbl">付ける先</span>
                <select
                  aria-label="テロップを付ける先"
                  value={t.anchorCutId ?? ''}
                  onChange={(e) =>
                    setT(t.id, (x) => {
                      const now = abs;
                      const cut = tl.cuts.find((c) => c.id === e.target.value);
                      x.anchorCutId = e.target.value || undefined;
                      x.startSec = cut ? ms(Math.max(0, now.start - cut.start)) : now.start;
                      x.endSec = cut ? ms(Math.max(x.startSec + 0.5, now.end - cut.start)) : now.end;
                    })
                  }
                >
                  <option value="">完成映像の時刻で固定</option>
                  {tl.cuts.map((c) => (
                    <option key={c.id} value={c.id}>
                      カット{c.index + 1}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field mini">
                <span className="lbl">{t.anchorCutId ? '開始（カット内の秒）' : '開始（秒）'}</span>
                <input type="number" step={0.1} min={0} value={t.startSec} onChange={(e) => setT(t.id, (x) => void (x.startSec = ms(Number(e.target.value) || 0)), 'st')} />
              </label>
              <label className="field mini">
                <span className="lbl">{t.anchorCutId ? '終了（カット内の秒）' : '終了（秒）'}</span>
                <input type="number" step={0.1} min={0} value={t.endSec} onChange={(e) => setT(t.id, (x) => void (x.endSec = ms(Number(e.target.value) || 0)), 'en')} />
              </label>
            </div>
            <div className="row">
              <label className="field mini">
                <span className="lbl">位置</span>
                <select value={t.position} onChange={(e) => setT(t.id, (x) => void (x.position = e.target.value as Telop['position']))}>
                  {Object.entries(POS_JA).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field mini">
                <span className="lbl">上下のずらし（%）</span>
                <input type="number" step={1} min={-50} max={50} value={t.offsetPct} onChange={(e) => setT(t.id, (x) => void (x.offsetPct = Math.max(-50, Math.min(50, Number(e.target.value) || 0))), 'off')} />
              </label>
              <label className="field mini">
                <span className="lbl">スタイル</span>
                <select value={t.styleId.m === 'set' ? t.styleId.v : ''} onChange={(e) => setT(t.id, (x) => void (x.styleId = e.target.value ? set(e.target.value as any) : { m: 'auto' }))}>
                  <option value="">お任せ（標準）</option>
                  {kb.telopStyles.map((s) => (
                    <option key={s.id} value={s.id}>
                      {STYLE_JA[s.id] ?? s.nameJa}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <small>
              完成映像上：{abs.start}〜{abs.end}秒
            </small>
          </div>
        );
      })}
      <button
        className="btn"
        onClick={() =>
          update((d) => {
            const c = d.cuts[0];
            d.telops.push({ id: uid('tl'), text: '', anchorCutId: c.id, startSec: inset, endSec: ms(Math.max(inset + 0.5, c.durationSec - inset)), position: 'lower_safe', offsetPct: 0, styleId: { m: 'auto' } });
          })
        }
      >
        ＋ テロップを追加
      </button>
    </section>
  );
}

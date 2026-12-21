// 結果の記録：カットごとの試行の記録（手入力）と、制作担当から返ってきた結果JSONの読み込み。
import { useRef, useState } from 'react';
import { useStore, update, toast } from '../store';
import { computeTimeline } from '../model/timeline';
import { planResultImport, applyResultImport, type ResultImportPlan } from '../engine/results';
import type { ResultLog } from '../model/types';
import { Dialog, Fold, ask } from './common';

const OUTCOME_JA: Record<ResultLog['outcome'], string> = { adopted: '採用', rejected: '不採用', retry: '撮り直す', replaced: '差し替えた' };

function fmtMeasured(m?: { width?: number; height?: number; fps?: number }) {
  if (!m) return '未記録';
  const wh = m.width && m.height ? `${m.width}×${m.height}` : '解像度 未記録';
  return `${wh}・${m.fps ? `${m.fps}fps` : 'fps 未記録'}`;
}

export function ResultsPanel() {
  const p = useStore((s) => s.project)!;
  const kb = useStore((s) => s.kb)!;
  const tl = computeTimeline(p, kb);
  const video = tl.cuts.filter((c) => c.method === 'video');
  const total = p.cuts.reduce((a, c) => a + c.results.length, 0);
  return (
    <section className="card stack">
      <h2>結果の記録</h2>
      <p className="sub">生成した結果を記録しておくと、試行回数の上限との照合や、次の指示書の改善に使えます。解像度とfpsは、生成クリップ（中間素材）と納品物を分けて実測値を書きます。</p>
      {video.map((rc) => (
        <CutResults key={rc.id} index={rc.index} max={rc.maxAttempts} />
      ))}
      {!video.length && <p className="sub">動画生成のカットがありません。</p>}
      <ResultImportButton />
      {total > 0 && <small>記録 {total}件</small>}
    </section>
  );
}

function CutResults({ index, max }: { index: number; max: number }) {
  const p = useStore((s) => s.project)!;
  const c = p.cuts[index];
  const [adding, setAdding] = useState(false);
  const used = c.results.length;
  return (
    <Fold title={`カット${index + 1}：${used}／上限${max}回${c.results.some((r) => r.outcome === 'adopted') ? '・採用あり' : ''}`} open={adding}>
      <div className="stack">
        {c.results.map((r, k) => (
          <div key={k} className="card soft" style={{ margin: 0, padding: 10 }}>
            <div className="row">
              <b className="grow">
                {r.attempt}回目：{OUTCOME_JA[r.outcome]}
              </b>
              <span className="badge">{r.source === 'import' ? '読み込み' : '手入力'}</span>
              <button
                className="btn small danger"
                onClick={async () => {
                  if (await ask(`${r.attempt}回目の記録を削除しますか？`, '削除')) update((d) => void d.cuts[index].results.splice(k, 1));
                }}
              >
                削除
              </button>
            </div>
            <small style={{ display: 'block' }}>
              {r.serviceId}
              {r.model ? `・${r.model}` : ''}・{new Date(r.at).toLocaleString('ja-JP')}
            </small>
            <small style={{ display: 'block' }}>生成クリップ：{fmtMeasured(r.generated)}</small>
            <small style={{ display: 'block' }}>
              納品物：{fmtMeasured(r.delivered)}
              {r.delivered?.upscaled ? `（アップスケール${r.delivered.upscaleMethod ? `：${r.delivered.upscaleMethod}` : ''}）` : ''}
            </small>
            {r.reason && <small style={{ display: 'block' }}>理由：{r.reason}</small>}
            {r.issues.length > 0 && <small style={{ display: 'block' }}>気づいた点：{r.issues.join('、')}</small>}
            {r.note && <small style={{ display: 'block' }}>メモ：{r.note}</small>}
          </div>
        ))}
        {used >= max && <div className="issue">試行回数の上限（{max}回）に達しています。続ける場合は、カットの「最大試行回数」を見直してから、改めて判断してください。</div>}
        {adding ? <ResultForm index={index} onDone={() => setAdding(false)} /> : (
          <button className="btn small" onClick={() => setAdding(true)}>
            ＋ 結果を記録
          </button>
        )}
      </div>
    </Fold>
  );
}

function num(v: string): number | undefined {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function ResultForm({ index, onDone }: { index: number; onDone: () => void }) {
  const p = useStore((s) => s.project)!;
  const c = p.cuts[index];
  const [f, setF] = useState({ outcome: 'adopted' as ResultLog['outcome'], model: '', reason: '', note: '', fileName: '', gw: '', gh: '', gf: '', dw: '', dh: '', df: '', up: false, upm: '' });
  const s = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((v) => ({ ...v, [k]: e.target.value.slice(0, 300) }));
  const box = (k: keyof typeof f, label: string) => (
    <label className="field mini">
      <span className="lbl">{label}</span>
      <input type="number" min={0} value={f[k] as string} onChange={s(k)} />
    </label>
  );
  return (
    <div className="card soft stack" style={{ margin: 0 }}>
      <div className="row">
        <label className="field mini">
          <span className="lbl">結果</span>
          <select value={f.outcome} onChange={(e) => setF((v) => ({ ...v, outcome: e.target.value as ResultLog['outcome'] }))}>
            {Object.entries(OUTCOME_JA).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className="field mini">
          <span className="lbl">モデル（任意）</span>
          <input type="text" value={f.model} onChange={s('model')} />
        </label>
      </div>
      <div className="sub">生成クリップ（中間素材）の実測値</div>
      <div className="row">
        {box('gw', '幅')}
        {box('gh', '高さ')}
        {box('gf', 'fps')}
      </div>
      <div className="sub">納品物の値</div>
      <div className="row">
        {box('dw', '幅')}
        {box('dh', '高さ')}
        {box('df', 'fps')}
      </div>
      <label className="row">
        <input type="checkbox" checked={f.up} onChange={(e) => setF((v) => ({ ...v, up: e.target.checked }))} />
        <span>納品物はアップスケール（拡大）したもの</span>
      </label>
      {f.up && (
        <label className="field">
          <span className="lbl">アップスケールの方法（任意）</span>
          <input type="text" value={f.upm} onChange={s('upm')} />
        </label>
      )}
      <label className="field">
        <span className="lbl">理由・気づいた点（任意）</span>
        <input type="text" value={f.reason} onChange={s('reason')} />
      </label>
      <label className="field">
        <span className="lbl">ファイル名（任意）</span>
        <input type="text" value={f.fileName} onChange={s('fileName')} />
      </label>
      <label className="field">
        <span className="lbl">メモ（任意）</span>
        <input type="text" value={f.note} onChange={s('note')} />
      </label>
      <small>空欄は「未記録」として残します。0は入れないでください。</small>
      <div className="row actions">
        <button className="btn ghost" onClick={onDone}>
          やめる
        </button>
        <button
          className="btn primary"
          onClick={() => {
            const gen = { width: num(f.gw), height: num(f.gh), fps: num(f.gf) };
            const del = { width: num(f.dw), height: num(f.dh), fps: num(f.df) };
            const clean = <T extends object>(o: T) => (Object.values(o).some((v) => v !== undefined) ? (JSON.parse(JSON.stringify(o)) as T) : undefined);
            const log: ResultLog = {
              at: new Date().toISOString(),
              serviceId: p.output.target,
              model: f.model.trim() || undefined,
              method: 'video',
              attempt: Math.max(0, ...c.results.map((r) => r.attempt)) + 1,
              outcome: f.outcome,
              reason: f.reason.trim() || undefined,
              issues: [],
              fileName: f.fileName.trim() || undefined,
              note: f.note.trim() || undefined,
              source: 'manual',
              generated: clean(gen),
              delivered: f.up || clean(del) ? { ...(clean(del) ?? {}), upscaled: f.up || undefined, upscaleMethod: f.up ? f.upm.trim() || undefined : undefined } : undefined,
            };
            update((d) => void d.cuts[index].results.push(JSON.parse(JSON.stringify(log))));
            toast('結果を記録しました');
            onDone();
          }}
        >
          記録する
        </button>
      </div>
    </div>
  );
}

/** 結果JSON（video-prompt-studio/result-log 版1）を読み込む。プロジェクト違い・古い版は確認してから取り込む */
export function ResultImportButton() {
  const p = useStore((s) => s.project);
  const ref = useRef<HTMLInputElement>(null);
  const [plan, setPlan] = useState<ResultImportPlan | null>(null);
  if (!p) return null;
  async function onFile(f?: File) {
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) return toast('ファイルが大きすぎます（2MBまで）');
    const pl = planResultImport(p!, await f.text());
    if (!pl.ok) return toast(pl.error ?? '読み込めませんでした');
    setPlan(pl);
  }
  return (
    <>
      <button className="btn" onClick={() => ref.current?.click()}>
        結果JSONを読み込む
      </button>
      <input ref={ref} type="file" accept=".json,application/json" hidden onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
      {plan && (
        <Dialog title="結果を取り込む" onClose={() => setPlan(null)}>
          <div className="stack">
            {plan.confirm.map((c) => (
              <div key={c} className="issue" role="alert">
                {c}
              </div>
            ))}
            <p>{plan.add.length}件の結果を、カットの記録に追加します。既存の記録は上書きしません。</p>
            {plan.notes.length > 0 && (
              <ul className="sub" style={{ margin: 0, paddingLeft: 18 }}>
                {plan.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
            <div className="row actions">
              <button className="btn ghost" onClick={() => setPlan(null)}>
                やめる
              </button>
              <button
                className="btn primary"
                disabled={!plan.add.length}
                onClick={() => {
                  let n = 0;
                  update((d) => void (n = applyResultImport(d, plan)));
                  toast(`${n}件を取り込みました`);
                  setPlan(null);
                }}
              >
                {plan.confirm.length ? '確認して取り込む' : '取り込む'}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}

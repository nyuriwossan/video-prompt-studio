import { useMemo, useState } from 'react';
import { useStore, update, setScreen, openCut } from '../store';
import { outputCut } from '../engine/output';
import { checkProject } from '../engine/checks';
import { computeTimeline } from '../model/timeline';
import { ProductionPanel, SingleEditPlan } from './Production';
import { ResultsPanel } from './Results';
import { BASIS_JA, type Service, type Spec } from '../data/kb';
import { getAsset } from '../storage/db';
import { materialPath } from '../storage/archive';
import { CopyBox, Fold, saveFile } from './common';
import { IssueList } from './CutEditor';
import { ModeASteps } from './App';

const MAIN = ['muse', 'muse_video_2_api', 'pixai', 'pixai_studio', 'generic_en', 'generic_ja'];

function basisBadge(s?: Spec) {
  if (!s) return null;
  return <span className={'badge' + (s.basis === 'unknown' ? ' basis-unknown' : '')}>{BASIS_JA[s.basis]}</span>;
}

function fmtDuration(v: any): string {
  if (!v) return '未確認';
  if (v.options) return v.options.join('／') + '秒';
  return `${v.min ?? '?'}〜${v.max ?? '?'}秒${v.step ? `（${v.step}秒刻み）` : ''}`;
}

function SpecTable({ s, modelId }: { s: Service; modelId?: string }) {
  if (s.kind === 'format') return <p className="sub">{s.descJa}</p>;
  const model = s.models?.find((m) => m.id === (modelId || s.defaultModel));
  const dur = model?.duration ?? s.duration;
  const rows: [string, string, Spec | undefined][] = [
    ['生成尺', dur?.value ? fmtDuration(dur.value) : dur?.observed ? `未確認（実験で ${dur.observed.join('・')}秒を生成）` : '未確認', dur],
    ['比率', s.aspects?.value ? s.aspects.value.join('／') : s.aspects?.observed ? `未確認（実績 ${s.aspects.observed.join('・')}）` : '未確認', s.aspects],
    ['開始フレーム', s.startFrame?.value === true ? '使える' : s.startFrame?.value === false ? '使えない' : '未確認', s.startFrame],
    ['終了フレーム', s.endFrame?.value === true ? '使える' : s.endFrame?.value === false ? '使えない' : '未確認', s.endFrame],
    ['ネガティブ欄', s.negativeField?.value === true ? 'ある' : s.negativeField?.value === false ? 'ない' : '未確認', s.negativeField],
    ['文字数の上限', s.promptLimit?.value ? `${s.promptLimit.value.value.toLocaleString()}${s.promptLimit.value.unit === 'tokens' ? 'トークン' : '文字'}` : '未確認', s.promptLimit],
  ];
  const sp = model?.speech ?? s.speech;
  if (sp) rows.push([`セリフの音声生成${model?.speech ? '（モデル）' : ''}`, sp.value === true ? `対応${sp.langs ? `（${sp.langs.map((l) => ({ ja: '日', en: '英', zh: '中', ko: '韓' })[l] ?? l).join('・')}）` : ''}` : sp.value === false ? '非対応とされる' : '未確認', sp]);
  if (model?.speech && s.speech) rows.push(['音声設定（送信時に選ぶ）', 'Add Audio：なし／SEのみ／日本語・英語・中国語・韓国語', s.speech]);
  if (s.deliveredResolution) rows.push(['納品された解像度', s.deliveredResolution.value ? String(s.deliveredResolution.value) : `未確認（観察：${(s.deliveredResolution.observed ?? []).join('、')}）`, s.deliveredResolution]);
  if (s.limits?.videoClipsPerRequest?.value) rows.push(['動画の本数上限', `1${s.limits.videoClipsPerRequest.unit === 'message' ? 'メッセージ' : '依頼'}あたり${s.limits.videoClipsPerRequest.value}クリップ`, s.limits.videoClipsPerRequest]);
  if (s.limits?.attachmentBytes) rows.push(['添付できる容量', s.limits.attachmentBytes.value ? `${Math.round(s.limits.attachmentBytes.value / 1024 / 1024)}MB` : `未確認（観察：${(s.limits.attachmentBytes.observed ?? []).join('、')}）`, s.limits.attachmentBytes]);
  if (s.limits?.imagesPerRequest?.value) rows.push(['画像の本数上限', `1依頼あたり${s.limits.imagesPerRequest.value}枚`, s.limits.imagesPerRequest]);
  return (
    <table className="spec">
      <tbody>
        {rows.map(([k, v, spec]) => (
          <tr key={k}>
            <th>{k}</th>
            <td>
              {v} {basisBadge(spec)}
              {spec?.noteJa && <div className="sub">{spec.noteJa}</div>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function OutputScreen() {
  const p = useStore((s) => s.project)!;
  const kb = useStore((s) => s.kb)!;
  const issues = useMemo(() => checkProject(p, kb), [p, kb]);
  const tl = useMemo(() => computeTimeline(p, kb), [p, kb]);
  const svc = kb.serviceById.get(p.output.target)!;
  const others = kb.services.filter((s) => !MAIN.includes(s.id));
  const multi = p.mode !== 'image';
  const [open, setOpen] = useState(0);
  const out0 = useMemo(() => outputCut(p, kb, 0), [p, kb]);

  return (
    <div>
      <ModeASteps />
      <h1>出力</h1>
      <section className="card stack">
        <h2>出力先</h2>
        <div className="chips" role="radiogroup" aria-label="出力先">
          {MAIN.map((id) => {
            const s = kb.serviceById.get(id);
            if (!s) return null;
            return (
              <button key={id} className="chip" role="radio" aria-checked={p.output.target === id} aria-pressed={p.output.target === id} onClick={() => update((d) => void (d.output.target = id))}>
                {s.nameJa}
              </button>
            );
          })}
        </div>
        <label className="field">
          <span className="lbl">その他のサービス（汎用の英語書式＋制約の注意）</span>
          <select value={others.some((s) => s.id === p.output.target) ? p.output.target : ''} onChange={(e) => e.target.value && update((d) => void (d.output.target = e.target.value))}>
            <option value="">選ぶ…</option>
            {others.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nameJa}（{s.model}）
              </option>
            ))}
          </select>
        </label>
        {svc.models && (
          <label className="field">
            <span className="lbl">モデル</span>
            <select value={p.output.pixaiModel || svc.defaultModel} onChange={(e) => update((d) => void (d.output.pixaiModel = e.target.value))}>
              {svc.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.nameJa}（{fmtDuration(m.duration.value)}）
                </option>
              ))}
            </select>
          </label>
        )}
        {p.output.target === 'muse' && (
          <label className="row">
            <input type="checkbox" checked={p.output.museEnglishReference} onChange={(e) => update((d) => void (d.output.museEnglishReference = e.target.checked))} />
            <span>英語の指示を参考として併記する</span>
          </label>
        )}
        <Fold title={`${svc.nameJa}の仕様と根拠`}>
          <SpecTable s={svc} modelId={p.output.pixaiModel} />
          {svc.basisNoteJa && <p className="sub" style={{ marginTop: 8 }}>{svc.basisNoteJa}</p>}
          {svc.researchDate && <p className="sub">調査日：{svc.researchDate}。仕様は変わるため、利用前に公式で確認してください。</p>}
        </Fold>
      </section>

      {out0.notices.length > 0 && !multi && (
        <section className="card soft">
          <h3>このサービスでの注意</h3>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {out0.notices.map((n) => (
              <li key={n} className="sub">
                {n}
              </li>
            ))}
          </ul>
        </section>
      )}

      {!multi ? (
        <>
          <IssueList issues={issues} />
          <CutOutputCard index={0} />
          <SingleEditPlan />
        </>
      ) : (
        <>
          <section className="card stack">
            <h2>カットごとのプロンプト</h2>
            <IssueList issues={issues.filter((i) => !i.cutId)} />
            {tl.cuts.map((c, i) => (
              <Fold key={c.id} title={`カット${i + 1}（${c.start}〜${c.end}秒・${c.method === 'video' ? `動画生成${c.unitHead ? '' : '・まとめて'}` : c.method === 'still' ? '静止画演出' : 'タイトルカード'}）${p.cuts[i].label ? `　${p.cuts[i].label}` : ''}`} open={open === i}>
                {c.method === 'video' ? (
                  <div onFocus={() => setOpen(i)}>
                    <IssueList issues={issues.filter((x) => x.cutId === c.id)} />
                    <CutOutputCard index={i} />
                  </div>
                ) : (
                  <p className="sub">
                    {c.method === 'still' ? '生成しません。選んだ画像を、編集でゆっくり動かして使います（編集指示書に載ります）。' : '生成しません。背景の画像に、編集でタイトルの文字を載せます（編集指示書に載ります）。'}
                  </p>
                )}
              </Fold>
            ))}
          </section>
          <ProductionPanel />
          <ResultsPanel />
        </>
      )}
      {!multi && <ResultsPanel />}
      <p className="sub">
        出力は外部の生成AIの結果を保証するものではありません。初めは短い尺・低コストの設定で1本だけ試し、結果を見てから広げてください。
      </p>
    </div>
  );
}

function CutOutputCard({ index }: { index: number }) {
  const p = useStore((s) => s.project)!;
  const kb = useStore((s) => s.kb)!;
  const out = useMemo(() => outputCut(p, kb, index), [p, kb, index]);
  const svc = kb.serviceById.get(p.output.target)!;
  const cut = p.cuts[index];
  const accepted = p.output.allowOverLimit.includes(cut.id);
  const multi = p.mode !== 'image';

  async function saveFrame(id?: string) {
    const ref = p.assetRefs.find((a) => a.id === id);
    const a = id ? await getAsset(id) : undefined;
    if (ref && a) await saveFile(a.blob, materialPath(ref).replace('materials/', ''));
  }

  return (
    <>
      {out.overLimit && !accepted && (
        <div className="issue error" role="alert">
          <b>文字数の上限（{out.limit?.toLocaleString()}文字）を超えています</b>（現在 {out.length.toLocaleString()}文字）。固定した要素と主な動きだけで上限を超えるため、自動では何も削っていません。次のどれかを選んでください。
          <div className="row" style={{ marginTop: 6 }}>
            <button className="btn small" onClick={() => (multi ? openCut(index) : setScreen('cut'))}>
              他の要素を手で削る
            </button>
            <button className="btn small" onClick={() => setScreen('assets')}>
              固定要素の文言を短くする
            </button>
            <button className="btn small" onClick={() => (multi ? setScreen('compose') : setScreen('cut'))}>
              カットを分ける（尺を短くする）
            </button>
            <button className="btn small" onClick={() => update((d) => void d.output.allowOverLimit.push(cut.id))}>
              上限を超えたまま出力する
            </button>
          </div>
        </div>
      )}
      {multi && out.notices.length > 0 && (
        <ul style={{ margin: '0 0 8px', paddingLeft: 18 }}>
          {out.notices.map((n) => (
            <li key={n} className="sub">
              {n}
            </li>
          ))}
        </ul>
      )}
      <section className={multi ? '' : 'card'}>
        <div className="row" style={{ marginBottom: 8 }}>
          <h2 className="grow" style={{ margin: 0 }}>
            {svc.nameJa}向け
          </h2>
          {out.limit && (
            <span className={'badge' + (out.length > out.limit ? ' basis-unknown' : '')}>
              {out.length.toLocaleString()}／{out.limit.toLocaleString()}文字
            </span>
          )}
        </div>
        {out.issues.some((i) => i.level === 'error') && <p className="sub">エラーがあります。このまま使うと意図どおりにならない可能性があります。</p>}
        {out.sections.map((s) => (
          <CopyBox key={s.id} label={s.label} text={s.text} copy={s.copy} />
        ))}
        {out.log.length > 0 && (
          <Fold title="変換ログ（省略・言い換え・未翻訳）">
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {out.log.map((l) => (
                <li key={l} className="sub">
                  {l}
                </li>
              ))}
            </ul>
          </Fold>
        )}
        {(cut.startFrame?.assetId || cut.endFrame?.assetId) && (
          <div className="row actions">
            {cut.startFrame?.assetId && (
              <button className="btn small" onClick={() => saveFrame(cut.startFrame?.assetId)}>
                開始フレームを保存（指示書と同じ名前）
              </button>
            )}
            {cut.endFrame?.assetId && (
              <button className="btn small" onClick={() => saveFrame(cut.endFrame?.assetId)}>
                終了フレームを保存
              </button>
            )}
          </div>
        )}
      </section>
    </>
  );
}

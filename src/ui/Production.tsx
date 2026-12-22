// 制作一式（モードB・C）：バッチ計画・制作指示書・生成プロンプト・画像プロンプト・編集指示書・ZIP・公開前の確認・AI相談。
import { useMemo, useState } from 'react';
import { useStore, update, toast } from '../store';
import { productionDocs, editSpec, consultText, CONSULT_PURPOSES, CONSULT_SCOPES } from '../engine/production';
import { MATERIAL_JA } from '../engine/materials';
import { estimateProduction, exportProductionZip, studioPlanWithPrompts, exportProductionSplit, oversizeAssets, splitHandoffText, SPLIT_MAX_BYTES, type SplitPart } from '../storage/production';
import type { ZipSettings } from '../model/types';
import { CopyBox, Fold, fmtBytes, saveFile } from './common';

const ZIP_WARN = 100 * 1024 * 1024;

function safeName(s: string) {
  return (s || 'project').replace(/[\\/:*?"<>|#&'%]/g, '_').slice(0, 60);
}

export function ProductionPanel() {
  const p = useStore((s) => s.project)!;
  const kb = useStore((s) => s.kb)!;
  const docs = useMemo(() => productionDocs(p, kb), [p, kb]);
  const plan = docs.plan;
  const zip: ZipSettings = p.output.zip ?? { includeAudio: true, onlyUsed: true };
  const est = estimateProduction(p, zip);
  const [busy, setBusy] = useState(false);
  const [parts, setParts] = useState<SplitPart[] | null>(null);
  const over = oversizeAssets(p, zip);
  const forMuse = p.output.target === 'muse';
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const base = safeName(p.name);
  const txt = (s: string, name: string, type = 'text/markdown') => saveFile(new Blob([s], { type: `${type};charset=utf-8` }), name);
  const setZip = (patch: Partial<ZipSettings>) => {
    setParts(null);
    update((d) => void (d.output.zip = { ...zip, ...patch }));
  };

  return (
    <>
      <section className="card stack">
        <h2>制作一式</h2>
        <p className="sub">
          動画の生成 {plan.genUnits}回（まとめて生成を含む）・作る画像 {plan.imagesToMake}枚。{plan.limitBasisJa}
        </p>
        <Fold title={`生成バッチ計画（${plan.batches.length}段階）`} open>
          <ol className="stack" style={{ paddingLeft: 18, margin: 0 }}>
            {plan.batches.map((b) => (
              <li key={b.no}>
                <b>{b.titleJa}</b>
                {b.units && (
                  <div className="sub">
                    {b.units.map((u) => (u.length > 1 ? `カット${u.map((c) => c.index + 1).join('＋')}（まとめて${u[0].G}秒）` : `カット${u[0].index + 1}（${u[0].G}秒）`)).join('、')}
                  </div>
                )}
                {b.materials && <div className="sub">{b.materials.map((m) => MATERIAL_JA[m.type]).join('、')}</div>}
                {b.noteJa && <div className="sub">{b.noteJa}</div>}
                {b.gateAfter && (
                  <div className="issue info" style={{ marginTop: 4 }}>
                    <b>{b.gateAfter.titleJa}</b>（ここで止めて確認）
                    <ul style={{ margin: '2px 0 0', paddingLeft: 18 }}>
                      {b.gateAfter.checksJa.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            ))}
          </ol>
          {plan.issues.map((i, k) => (
            <div key={k} className={'issue ' + i.level}>
              {i.msg}
            </div>
          ))}
          <small>試行回数は上限であって、自動で再生成してよいという許可ではありません。有料生成やクレジットの消費は、別に承認が必要です。</small>
        </Fold>
        <Fold title="制作指示書（第1部：指示／第2部：生成プロンプト）">
          <CopyBox label="制作指示書" text={docs.instruction} />
          <button className="btn small" onClick={() => txt(docs.instruction, `${base}_instruction.md`)}>
            Markdownで保存
          </button>
        </Fold>
        <Fold title="動画の生成プロンプト（生成単位ごと）">
          <CopyBox label="生成プロンプト" text={docs.videoPrompts} />
        </Fold>
        {p.output.target === 'pixai_studio' && (
          <Fold title="PIXAI Studio：ショット表とシーケンス配置案">
            <CopyBox label="ショット表と配置案" text={studioPlanWithPrompts(p, kb)} />
          </Fold>
        )}
        <Fold title="画像の生成プロンプト（作る素材）">
          {plan.imagesToMake ? <CopyBox label="画像生成プロンプト" text={docs.imagePromptsMd} /> : <p className="sub">作る素材がありません。「素材」の必要素材で「作る」にしたものがここに並びます。</p>}
        </Fold>
        <Fold title="編集指示書（数値と表）">
          <p className="sub">尺・採用区間・転換・テロップ・同期点・音量・解像度とfpsを数値で渡します。CSVはExcelやNumbersで開けます。</p>
          <div className="row actions">
            <button className="btn small" onClick={() => txt(docs.editPlan, `${base}_edit_plan.md`)}>
              編集指示書（MD）
            </button>
            <button className="btn small" onClick={() => txt(docs.cutsCsv, `${base}_cuts.csv`, 'text/csv')}>
              cuts.csv
            </button>
            <button className="btn small" onClick={() => txt(docs.telopsCsv, `${base}_telops.csv`, 'text/csv')}>
              telops.csv
            </button>
            {docs.speechCsv && (
              <button className="btn small" onClick={() => txt(docs.speechCsv!, `${base}_speech.csv`, 'text/csv')}>
                speech.csv
              </button>
            )}
            <button className="btn small" onClick={() => txt(docs.syncCsv, `${base}_sync.csv`, 'text/csv')}>
              sync.csv
            </button>
          </div>
        </Fold>
      </section>

      <section className="card stack">
        <h2>制作一式をZIPで書き出す</h2>
        <label className="row">
          <input type="checkbox" checked={zip.onlyUsed} onChange={(e) => setZip({ onlyUsed: e.target.checked })} />
          <span>カットで使う素材だけを入れる</span>
        </label>
        <label className="row">
          <input type="checkbox" checked={zip.includeAudio} onChange={(e) => setZip({ includeAudio: e.target.checked })} />
          <span>楽曲を入れる</span>
        </label>
        <div className="sub">
          およそ {fmtBytes(est.total)}（画像 {fmtBytes(est.images)}・楽曲 {fmtBytes(est.audio)}・文書 約{fmtBytes(est.docs)}・素材 {est.files}点）
        </div>
        {forMuse && est.total > SPLIT_MAX_BYTES && (
          <div className="issue" role="alert">
            <b>注意</b>：Museへの添付で、25MBの制限が観察されています（実践検証 FT-04。公式の上限は未確認で、1ファイルあたりか合計かも未確認）。この一式は約{fmtBytes(est.total)}あるため、「分割ZIP」を使ってください。
          </div>
        )}
        {over.length > 0 && (
          <div className="issue" role="alert">
            <b>注意</b>：単独で分割の目安（{Math.round(SPLIT_MAX_BYTES / 1024 / 1024)}MB）を超える素材があります。分割しても、その素材の入るZIPは目安を超えます。工房では画質・音質を変えずにそのまま入れます。
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              {over.map((a) => (
                <li key={a.id}>
                  {a.name}（{fmtBytes(a.bytes)}）
                </li>
              ))}
            </ul>
            渡し方を変えるか、素材を差し替えるかを決めてから受け渡してください。
          </div>
        )}
        {est.total > ZIP_WARN && (
          <div className="issue" role="alert">
            <b>注意</b>：100MBを超えます。端末によっては書き出しに時間がかかったり、失敗したりします。「カットで使う素材だけ」や「楽曲を入れない」で小さくできます。
          </div>
        )}
        <div className="row actions">
          <button
            className="btn primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await exportProductionZip(p, kb, zip);
                await saveFile(r.blob, `${base}_production.zip`, true);
                toast(r.missing.length ? `書き出しました（見つからない素材 ${r.missing.length}点は含めていません）` : `書き出しました（${fmtBytes(r.bytes)}）`);
              } catch (e: any) {
                toast(`書き出せませんでした：${e?.message ?? ''}`);
              }
              setBusy(false);
            }}
          >
            {busy ? '書き出し中…' : '制作一式ZIPを書き出す'}
          </button>
          <button
            className="btn"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await exportProductionSplit(p, kb, zip);
                setParts(r.parts);
                toast(`${r.parts.length}個のZIPに分けました。1つずつ保存してください`);
              } catch (e: any) {
                toast(`分割できませんでした：${e?.message ?? ''}`);
              }
              setBusy(false);
            }}
          >
            分割ZIPを作る
          </button>
        </div>
        <small>分割ZIPは1ファイル{Math.round(SPLIT_MAX_BYTES / 1024 / 1024)}MB以下が目安です。Museで観察された25MBの制限に余裕を持たせた値で、公式の上限ではありません。素材の画質・音質は変えません。</small>
        {parts && (
          <div className="card soft stack" style={{ margin: 0 }}>
            <b>分割ZIP（{parts.length}個）</b>
            {parts.map((x) => (
              <div key={x.no} className="row">
                <span className="grow" style={{ wordBreak: 'break-all' }}>
                  {x.no}/{parts.length}：{x.fileName}（{fmtBytes(x.bytes)}）{x.overLimit && <span className="badge basis-unknown">目安超え</span>}
                </span>
                <button className="btn small" aria-label={`分割${x.no}を保存`} onClick={() => saveFile(x.blob, x.fileName, true)}>
                  保存
                </button>
              </div>
            ))}
            <small>どのZIPにも同じ manifest.json が入っていて、全素材と分割先を記録しています。すべてを同じフォルダに展開すると、一括ZIPと同じ制作一式に戻ります。分割ZIPは工房には読み込み直せません（一括ZIPかプロジェクトZIPを使ってください）。</small>
            <CopyBox label="受け渡しの案内文（最初のZIPと一緒にMuseへ送る）" text={splitHandoffText(p, parts)} />
          </div>
        )}
        <small>ZIPは端末内で作ります。外部には送信しません。</small>
      </section>

      <section className="card stack">
        <h2>SNS公開前の確認</h2>
        {docs.checklist.map((c, i) => (
          <label key={i} className="row">
            <input
              type="checkbox"
              checked={checked.has(i)}
              onChange={() =>
                setChecked((s) => {
                  const n = new Set(s);
                  if (n.has(i)) n.delete(i);
                  else n.add(i);
                  return n;
                })
              }
            />
            <span>{c}</span>
          </label>
        ))}
        <small>確認の有無で出力は止まりません。チェックはこの画面を閉じると消えます。</small>
      </section>

      <ConsultPanel />
    </>
  );
}

/** モードA（1カット）の編集指示書。セリフ・字幕があるときだけ出す */
export function SingleEditPlan() {
  const p = useStore((s) => s.project)!;
  const kb = useStore((s) => s.kb)!;
  const spec = useMemo(() => editSpec(p, kb), [p, kb]);
  if (!spec.speechCsv && !p.telops.length) return null;
  const base = safeName(p.name);
  const txt = (s: string, name: string, type = 'text/markdown') => saveFile(new Blob([s], { type: `${type};charset=utf-8` }), name);
  return (
    <section className="card stack" aria-label="編集指示書">
      <h2>編集指示書（セリフ・字幕）</h2>
      <p className="sub">字幕と、後編集で重ねる声は、動画の生成プロンプトには入れず、編集で付けます。時刻は目安なので、できた動画の実際の発話に合わせて直してください。</p>
      <CopyBox label="編集指示書" text={spec.md} />
      <div className="row actions">
        <button className="btn small" onClick={() => txt(spec.md, `${base}_edit_plan.md`)}>
          編集指示書（MD）
        </button>
        {p.telops.length > 0 && (
          <button className="btn small" onClick={() => txt(spec.telopsCsv, `${base}_telops.csv`, 'text/csv')}>
            telops.csv
          </button>
        )}
        {spec.speechCsv && (
          <button className="btn small" onClick={() => txt(spec.speechCsv!, `${base}_speech.csv`, 'text/csv')}>
            speech.csv
          </button>
        )}
      </div>
    </section>
  );
}

function ConsultPanel() {
  const p = useStore((s) => s.project)!;
  const kb = useStore((s) => s.kb)!;
  const [purposes, setPurposes] = useState<string[]>(['structure']);
  const [scope, setScope] = useState<'strict' | 'adjust' | 'bold'>('adjust');
  const [inc, setInc] = useState({ characters: true, cuts: true, materials: false, music: !!p.audio, edit: false });
  const [extra, setExtra] = useState('');
  const text = useMemo(() => consultText(p, kb, purposes, scope, inc, extra), [p, kb, purposes, scope, inc, extra]);
  const INC_JA: Record<keyof typeof inc, string> = { characters: 'キャラクター', cuts: 'カット構成', materials: '素材', music: '楽曲', edit: 'テロップ' };
  return (
    <section className="card stack">
      <h2>AIに相談する文を作る</h2>
      <p className="sub">ChatGPT・Claudeなどに貼り付けて相談するための文です。画像は含めません。貼り付けた先のサービスに内容が送られます。</p>
      <div>
        <div className="sub">相談したいこと</div>
        <div className="chips">
          {CONSULT_PURPOSES.map((x) => (
            <button key={x.id} className="chip" aria-pressed={purposes.includes(x.id)} onClick={() => setPurposes((v) => (v.includes(x.id) ? v.filter((y) => y !== x.id) : [...v, x.id]))}>
              {x.ja}
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="sub">変えてよい範囲</div>
        <div className="chips" role="radiogroup" aria-label="変えてよい範囲">
          {CONSULT_SCOPES.map((x) => (
            <button key={x.id} className="chip" role="radio" aria-checked={scope === x.id} aria-pressed={scope === x.id} onClick={() => setScope(x.id)}>
              {x.ja}
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="sub">含める情報</div>
        <div className="chips">
          {(Object.keys(inc) as (keyof typeof inc)[]).map((k) => (
            <button key={k} className="chip" aria-pressed={inc[k]} disabled={k === 'music' && !p.audio} onClick={() => setInc((v) => ({ ...v, [k]: !v[k] }))}>
              {INC_JA[k]}
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        <span className="lbl">補足（任意）</span>
        <textarea value={extra} onChange={(e) => setExtra(e.target.value.slice(0, 2000))} />
      </label>
      <CopyBox label="相談文" text={text} />
    </section>
  );
}

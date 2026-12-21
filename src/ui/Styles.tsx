// 演出スタイルの選択（企画画面・モードB／C）。選ばなくても従来どおり作れる。
// 選ぶ → 詳細を見る → 変わる項目と残る項目を確かめる → 適用（1回の「元に戻す」で戻せる）
import { useMemo, useState } from 'react';
import { useStore, update, toast, setScreen } from '../store';
import type { StylePreset } from '../data/kb';
import type { Project } from '../model/types';
import { buildFromStyle, LOOK_JA, LOOK_KEYS, overlayStyle, previewOverlay, previewRelease, releaseStyle, styleBaseBlocked, TELOP_STYLE_JA, type StyleReport } from '../engine/style';
import { replaceLoss } from '../engine/compose';
import { computeTimeline } from '../model/timeline';
import { Dialog, Fold } from './common';

const SHOT_JA: Record<string, string> = { wide: '引き', full: '全身', upper: '上半身', closeup: '顔アップ', detail: '細部' };
const TRANS_JA = { cut: '', dissolve: '次へディゾルブ', fade_black: '黒へフェード', fade_white: '白フラッシュ' } as const;
const PURPOSE_CAT: Record<string, string> = { character_pv: 'intro', story_pv: 'story', world: 'mood', mv: 'music', game_op: 'intro', trailer: 'story', daily: 'mood', slideshow: 'sns' };
export const UNVERIFIED = '未検証の設計提案';

export function StyleSection() {
  const p = useStore((s) => s.project)!;
  const kb = useStore((s) => s.kb)!;
  const active = p.plan.style ? kb.styleById.get(p.plan.style.id) : undefined;
  const [cat, setCat] = useState(active?.category ?? PURPOSE_CAT[p.plan.purpose.m === 'set' ? p.plan.purpose.v! : ''] ?? 'intro');
  const [open, setOpen] = useState<string | null>(null);
  const [step, setStep] = useState<'detail' | 'overlay' | 'release'>('detail');
  const show = (id: string, s: typeof step = 'detail') => {
    setStep(s);
    setOpen(id);
  };
  const st = open ? kb.styleById.get(open) : undefined;
  return (
    <section className="card stack" aria-label="演出スタイル">
      <div className="row">
        <h2 className="grow" style={{ margin: 0 }}>
          演出スタイル（任意）
        </h2>
        <span className="badge basis-unknown">{UNVERIFIED}</span>
      </div>
      <p className="sub">
        構成プリセットは「何を見せるか」、演出スタイルは「どう見せるか」（カメラ・補助動作・光・速さ・転換・テロップの見た目）を決めます。選ばなくても作れます。全20種とも生成での効果は確かめていません。
      </p>
      {active && (
        <div className="card soft stack" style={{ margin: 0 }}>
          <div>
            適用中：<b>{active.nameJa}</b>
          </div>
          <div className="row actions">
            <button className="btn small" onClick={() => show(active.id, 'overlay')}>
              重ね直す
            </button>
            <button className="btn small" onClick={() => show(active.id, 'release')}>
              解除する
            </button>
          </div>
        </div>
      )}
      <div className="chips" role="group" aria-label="演出スタイルの分類">
        {kb.styleCategories.map((c) => (
          <button key={c.id} type="button" className="chip" aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>
            {c.nameJa}
          </button>
        ))}
      </div>
      <div className="style-list">
        {kb.styles
          .filter((x) => x.category === cat)
          .map((x) => (
            <button key={x.id} type="button" className={'style-card' + (active?.id === x.id ? ' sel' : '')} onClick={() => show(x.id)} aria-label={`${x.nameJa}の詳細を見る`}>
              <span className="row">
                <b className="grow">{x.nameJa}</b>
                <small>
                  {x.recommendedSec}秒・{x.aspect}
                </small>
              </span>
              <span className="sub">{x.conceptJa}</span>
              <Flow st={x} />
            </button>
          ))}
      </div>
      {st && <StyleDialog key={`${st.id}-${step}`} st={st} first={step} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** カットの流れを尺の比率で並べた帯 */
function Flow({ st }: { st: StylePreset }) {
  return (
    <span className="style-flow" aria-hidden>
      {st.cuts.map((c, i) => (
        <span key={i} className={c.role === 'climax' ? 'peak' : c.people === 0 ? 'scene' : ''} style={{ flexGrow: c.ratioPct }}>
          {c.labelJa}
        </span>
      ))}
    </span>
  );
}

function StyleDialog({ st, first, onClose }: { st: StylePreset; first: 'detail' | 'overlay' | 'release'; onClose: () => void }) {
  const [step, setStep] = useState<'detail' | 'overlay' | 'base' | 'release'>(first);
  return (
    <Dialog title={step === 'release' ? '演出スタイルを解除する' : st.nameJa} onClose={onClose}>
      {step === 'detail' && <Detail st={st} go={setStep} />}
      {step === 'overlay' && <ConfirmOverlay st={st} onClose={onClose} />}
      {step === 'base' && <ConfirmBase st={st} onClose={onClose} />}
      {step === 'release' && <ConfirmRelease st={st} onClose={onClose} />}
    </Dialog>
  );
}

function Detail({ st, go }: { st: StylePreset; go: (s: 'overlay' | 'base') => void }) {
  const p = useStore((s) => s.project)!;
  const kb = useStore((s) => s.kb)!;
  const name = (id?: string) => (id ? kb.byId.get(id)?.nameJa ?? id : '');
  const blocked = styleBaseBlocked(p, st);
  const hasCuts = p.cuts.length > 1;
  return (
    <div className="stack">
      <p className="issue info" style={{ margin: 0 }}>
        {UNVERIFIED}です。生成での効果は確かめていません。
      </p>
      <p>{st.conceptJa}</p>
      <table className="spec">
        <tbody>
          <tr>
            <th>向いている作品</th>
            <td>{st.suitableJa}</td>
          </tr>
          <tr>
            <th>伝わる感情</th>
            <td>{st.emotionsJa}</td>
          </tr>
          <tr>
            <th>完成尺の目安</th>
            <td>
              推奨{st.recommendedSec}秒・最低{st.minSec}秒・{st.aspect}
            </td>
          </tr>
          {st.needPeople > 1 && (
            <tr>
              <th>登場人物</th>
              <td>{st.needPeople}人</td>
            </tr>
          )}
          <tr>
            <th>用意したい素材</th>
            <td>{st.materialsJa}</td>
          </tr>
          <tr>
            <th>気をつける点</th>
            <td>
              {st.cautionJa}
              {st.differenceJa ? `。${st.differenceJa}` : ''}
            </td>
          </tr>
        </tbody>
      </table>
      <Fold title="5カットの流れ" open>
        <ol className="style-steps">
          {st.cuts.map((c, i) => (
            <li key={i}>
              <b>{c.labelJa}</b>
              <span className="sub">
                {' '}
                {c.ratioPct}%・{SHOT_JA[c.shot]}
                {c.people === 0 ? '・人物なし' : c.people > 1 ? `・${c.people}人` : ''}
              </span>
              <br />
              <small>
                {c.method === 'still' ? '静止画（生成しない）' : [[...c.main, ...c.aux].map(name).join('＋'), name(c.camera), c.directions.map(name).join('・')].filter(Boolean).join('／')}
                {TRANS_JA[c.transition] ? `　編集：${TRANS_JA[c.transition]}` : ''}
              </small>
            </li>
          ))}
        </ol>
      </Fold>
      <Fold title="編集で付ける演出（動画生成では作らない）">
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {st.opening && <li>冒頭：{st.opening.sec}秒で黒からフェードイン</li>}
          <li>テロップ：{st.edit.telopJa}（見た目は「{TELOP_STYLE_JA[st.telopStyle]}」に置き換え）</li>
          <li>楽曲：{st.edit.musicSyncJa}</li>
          {st.edit.notesJa.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </Fold>
      <Fold title="崩れやすい点と代わりの方法">
        <p className="sub">{st.failureJa}</p>
      </Fold>
      <div className="stack">
        <button className={'btn block' + (hasCuts ? ' primary' : '')} onClick={() => go('overlay')}>
          今のカットに重ねる
        </button>
        <small>カットの数・順番・尺・主動作・画像はそのままで、見せ方だけを変えます。次の画面で、変わる項目を確かめられます。</small>
        <button className={'btn block' + (hasCuts ? '' : ' primary')} disabled={!!blocked} onClick={() => go('base')}>
          このスタイルの5カットから作る
        </button>
        <small>{blocked ?? '今のカットを作り直します。作ったあとは、カットを増やす・減らす・変えるのも自由です。'}</small>
      </div>
    </div>
  );
}

function ReportView({ rep, keptJa }: { rep: StyleReport; keptJa: string }) {
  const byCut = <T extends { cut: number }>(xs: T[]) => [...new Set(xs.map((x) => x.cut))].sort((a, b) => a - b).map((c) => ({ c, xs: xs.filter((x) => x.cut === c) }));
  const nothing = !rep.changes.length && !rep.telopsChanged && !rep.openingJa;
  return (
    <>
      {rep.notes.map((n) => (
        <p key={n} className="issue info" style={{ margin: 0 }}>
          {n}
        </p>
      ))}
      {(rep.kept.length > 0 || rep.telopsKept > 0) && (
        <div className="card soft" style={{ margin: 0 }}>
          <b>
            {keptJa}：{rep.kept.length + rep.telopsKept}件
          </b>
          <ul className="style-diff">
            {rep.kept.map((x) => (
              <li key={`${x.cut}${x.key}`}>
                カット{x.cut + 1}の{LOOK_JA[x.key]}：{x.value}
              </li>
            ))}
            {rep.telopsKept > 0 && <li>テロップの見た目：{rep.telopsKept}個</li>}
          </ul>
        </div>
      )}
      {nothing ? (
        <p>変わる項目はありません。</p>
      ) : (
        <div>
          <b>変わる項目：{rep.changes.length + (rep.telopsChanged ? 1 : 0) + (rep.openingJa ? 1 : 0)}件</b>
          <table className="spec">
            <tbody>
              {rep.openingJa && (
                <tr>
                  <th>冒頭</th>
                  <td>{rep.openingJa}</td>
                </tr>
              )}
              {LOOK_KEYS.map((k) => {
                const xs = rep.changes.filter((x) => x.key === k);
                const tos = [...new Set(xs.map((x) => x.to))];
                return xs.length ? (
                  <tr key={k}>
                    <th>{LOOK_JA[k]}</th>
                    <td>
                      {tos.map((to) => (
                        <div key={to}>
                          {to}
                          <small>（カット{xs.filter((x) => x.to === to).map((x) => x.cut + 1).join('・')}）</small>
                        </div>
                      ))}
                    </td>
                  </tr>
                ) : null;
              })}
              {rep.telopsChanged > 0 && (
                <tr>
                  <th>テロップの見た目</th>
                  <td>{rep.telopsChanged}個</td>
                </tr>
              )}
            </tbody>
          </table>
          <Fold title="今の値と比べる（カットごと）">
            <ul className="style-diff">
              {byCut(rep.changes).map(({ c, xs }) => (
                <li key={c}>
                  <b>カット{c + 1}</b>
                  {xs.map((x) => (
                    <div key={x.key}>
                      {LOOK_JA[x.key]}：<span className="sub">{x.from}</span> → {x.to}
                    </div>
                  ))}
                </li>
              ))}
            </ul>
          </Fold>
        </div>
      )}
      {rep.skipped.length > 0 && (
        <Fold title={`入れない項目：${rep.skipped.length}件`}>
          <ul className="style-diff">
            {rep.skipped.map((x) => (
              <li key={`${x.cut}${x.key}`}>
                カット{x.cut + 1}：{x.reason}
              </li>
            ))}
          </ul>
        </Fold>
      )}
    </>
  );
}

function longCuts(p: Project, kb: any): number[] {
  return computeTimeline(p, kb)
    .issues.filter((i) => i.code === 'MUSE_LONG_UNVERIFIED')
    .map((i) => p.cuts.findIndex((c) => c.id === i.cutId) + 1);
}
function LongNote({ cuts }: { cuts: number[] }) {
  if (!cuts.length) return null;
  return (
    <p className="issue" style={{ margin: 0 }}>
      <b>注意</b>：カット{cuts.join('・')}の生成尺が10秒を超えます。10秒はMuseの実践検証で確認済みの範囲で、公式の上限ではありません。このまま作れますが、「構成」でカットを分けるか、構成プリセットと組み合わせる方法もあります。
    </p>
  );
}

function ConfirmOverlay({ st, onClose }: { st: StylePreset; onClose: () => void }) {
  const p = useStore((s) => s.project)!;
  const kb = useStore((s) => s.kb)!;
  const [force, setForce] = useState(false);
  const plain = useMemo(() => previewOverlay(p, kb, st.id), [p, kb, st.id]);
  const rep = useMemo(() => (force ? previewOverlay(p, kb, st.id, { overwriteManual: true }) : plain), [p, kb, st.id, force, plain]);
  const long = useMemo(() => {
    const d = structuredClone(p);
    overlayStyle(d, kb, st.id, { overwriteManual: force });
    return longCuts(d, kb);
  }, [p, kb, st.id, force]);
  const hasManual = plain.kept.length + plain.telopsKept > 0;
  return (
    <div className="stack">
      <p>「{st.nameJa}」を今の{p.cuts.length}カットに重ねます。</p>
      <ReportView rep={rep} keptJa="手で変えてあるので残す項目" />
      <p className="sub">
        変わらないもの：カットの数・順番・開始時刻、完成尺、主動作、映る人物、画像、テロップの文面、結果の記録。
        {rep.extended.some((x) => x.sec > 0) && <>ディゾルブで重なる分だけ、カット{rep.extended.filter((x) => x.sec > 0).map((x) => x.cut + 1).join('・')}の尺を0.5秒長くします（次のカットの始まりと完成尺は同じです）。</>}
      </p>
      <LongNote cuts={long} />
      {hasManual && (
        <label className="row">
          <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
          <span className="grow">手で変えた項目も、スタイルの値に置き換える</span>
        </label>
      )}
      <button
        className="btn primary block"
        onClick={() => {
          update((d) => void overlayStyle(d, kb, st.id, { overwriteManual: force }));
          toast(`「${st.nameJa}」を重ねました。「元に戻す（↶）」1回で戻せます`);
          onClose();
          setScreen('compose');
        }}
      >
        この内容で重ねる
      </button>
    </div>
  );
}

function ConfirmBase({ st, onClose }: { st: StylePreset; onClose: () => void }) {
  const p = useStore((s) => s.project)!;
  const kb = useStore((s) => s.kb)!;
  const planned = p.plan.durationSec.m === 'set' ? p.plan.durationSec.v! : null;
  const [total, setTotal] = useState(planned ?? st.recommendedSec);
  const long = useMemo(() => {
    const d = structuredClone(p);
    buildFromStyle(d, kb, st.id, total);
    return longCuts(d, kb);
  }, [p, kb, st.id, total]);
  const options = [...new Set([planned, st.recommendedSec].filter((x): x is number => x !== null))];
  const preset = p.plan.presetId.m === 'set' ? kb.presets.find((x) => x.id === p.plan.presetId.v) : undefined;
  return (
    <div className="stack">
      <p>「{st.nameJa}」の5カットを出発点にして、カットを作り直します。</p>
      <div>
        <div className="sub">完成尺</div>
        <div className="chips" role="radiogroup" aria-label="完成尺">
          {options.map((x) => (
            <button key={x} type="button" className="chip" role="radio" aria-checked={total === x} aria-pressed={total === x} onClick={() => setTotal(x)}>
              {x}秒（{[x === planned ? '今の企画' : '', x === st.recommendedSec ? 'このスタイルの推奨' : ''].filter(Boolean).join('・')}）
            </button>
          ))}
        </div>
      </div>
      {total < st.minSec && (
        <p className="issue" style={{ margin: 0 }}>
          <b>注意</b>：このスタイルの最低の目安（{st.minSec}秒）より短くなります。見せ場が伝わりにくくなる可能性があります（未検証の目安です）。
        </p>
      )}
      <LongNote cuts={long} />
      <div>
        <b>消えるもの</b>
        <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
          {replaceLoss(p).map((x) => (
            <li key={x}>{x}</li>
          ))}
          {preset && <li>構成プリセット「{preset.nameJa}」の選択</li>}
        </ul>
      </div>
      <p className="sub">画像・楽曲・キャラクターは残ります。1回の「元に戻す」で、消えたものも含めて元どおりに戻せます。</p>
      <button
        className="btn primary block"
        onClick={() => {
          update((d) => buildFromStyle(d, kb, st.id, total));
          toast(`「${st.nameJa}」で5カットを作りました。カットは自由に増減できます`);
          onClose();
          setScreen('compose');
        }}
      >
        5カットで作り直す
      </button>
    </div>
  );
}

function ConfirmRelease({ st, onClose }: { st: StylePreset; onClose: () => void }) {
  const p = useStore((s) => s.project)!;
  const kb = useStore((s) => s.kb)!;
  const rep = useMemo(() => previewRelease(p, kb), [p, kb]);
  return (
    <div className="stack">
      <p>「{st.nameJa}」が入れた見せ方だけを、適用する前の値に戻します。カット・尺・主動作・画像・テロップの文面は残ります。</p>
      <ReportView rep={rep} keptJa="手で変えてあるので残す項目" />
      <button
        className="btn primary block"
        onClick={() => {
          update((d) => releaseStyle(d, kb));
          toast('演出スタイルを解除しました。「元に戻す（↶）」1回で戻せます');
          onClose();
        }}
      >
        解除する
      </button>
    </div>
  );
}

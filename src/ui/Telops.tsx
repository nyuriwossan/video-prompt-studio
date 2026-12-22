// テロップの編集。「構成」の一覧と、カット画面のセリフ字幕（簡易設定）で同じ部品を使う。
import { useStore, update } from '../store';
import { computeTimeline, ms, type Timeline } from '../model/timeline';
import { editSubtitle, relinkSubtitle } from '../engine/speech';
import { set, uid } from '../model/defaults';
import type { Project, Telop, TelopKind } from '../model/types';

const STYLE_JA: Record<string, string> = { standard: '標準', band: '帯', title: 'タイトル', subtle: '控えめ' };
const POS_JA = { top_safe: '上', center: '中央', lower_safe: '下' } as const;
export const TELOP_KIND_JA: Record<TelopKind, string> = { title: 'タイトル', effect: '演出テロップ', subtitle: 'セリフ字幕' };

/** テロップ1つ分。inCut=カット画面での簡易設定（見出しと削除を出さない） */
export function TelopRow({ p, tl, t, inCut }: { p: Project; tl: Timeline; t: Telop; inCut?: boolean }) {
  const kb = useStore((s) => s.kb)!;
  const k = p.telops.indexOf(t);
  const abs = tl.telops[k];
  const linkNo = t.speechOf ? tl.cuts.findIndex((c) => c.id === t.speechOf) + 1 : 0;
  const cut = t.anchorCutId ? tl.cuts.find((c) => c.id === t.anchorCutId) : undefined;
  const base = cut?.start ?? 0;
  const setT = (fn: (t: Telop) => void, coalesce?: string) =>
    update((d) => {
      const x = d.telops.find((y) => y.id === t.id);
      if (x) fn(x);
    }, { coalesce: coalesce ? `${coalesce}:${t.id}` : undefined });
  const setText = (v: string) => (linkNo ? update((d) => editSubtitle(d, kb, t.id, { text: v.slice(0, 500) }), { coalesce: `text:${t.id}` }) : setT((x) => void (x.text = v.slice(0, 500)), 'text'));
  const setTime = (key: 'start' | 'end', v: number) =>
    linkNo ? update((d) => editSubtitle(d, kb, t.id, { [key]: v }), { coalesce: `${key}:${t.id}` }) : setT((x) => void (key === 'start' ? (x.startSec = ms(v)) : (x.endSec = ms(v))), key);
  const manual = t.manual ?? [];
  const name = inCut ? '字幕' : 'テロップ';
  return (
    <div className="card soft stack" style={{ margin: 0 }} data-telop={t.kind}>
      {!inCut && (
        <div className="row">
          {linkNo ? (
            <span className="badge auto">セリフ字幕・カット{linkNo}のセリフと連動</span>
          ) : (
            <label className="field mini">
              <span className="lbl">種類</span>
              <select aria-label="テロップの種類" value={t.kind} onChange={(e) => setT((x) => void (x.kind = e.target.value as TelopKind))}>
                {Object.entries(TELOP_KIND_JA).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          )}
          <span className="grow" />
          <button className="btn small danger" onClick={() => update((d) => void (d.telops = d.telops.filter((x) => x.id !== t.id)))}>
            削除
          </button>
        </div>
      )}
      <textarea aria-label={`${name}の文面`} rows={2} style={{ minHeight: 56 }} value={abs.text} onChange={(e) => setText(e.target.value)} />
      {linkNo > 0 && (
        <div className="row">
          <small className="grow">
            {manual.length ? `${manual.map((m) => (m === 'text' ? '文面' : '時間')).join('と')}は手で変えてあります（セリフを変えても残ります）。` : '文面と時間は、セリフに合わせて自動で変わります。'}
          </small>
          {manual.length > 0 && (
            <button className="btn small" onClick={() => update((d) => relinkSubtitle(d, t.id))}>
              セリフに合わせ直す
            </button>
          )}
        </div>
      )}
      <div className="row">
        {!linkNo && (
          <label className="field mini">
            <span className="lbl">付ける先</span>
            <select
              aria-label="テロップを付ける先"
              value={t.anchorCutId ?? ''}
              onChange={(e) =>
                setT((x) => {
                  const to = tl.cuts.find((c) => c.id === e.target.value);
                  x.anchorCutId = e.target.value || undefined;
                  x.startSec = to ? ms(Math.max(0, abs.start - to.start)) : abs.start;
                  x.endSec = to ? ms(Math.max(x.startSec + 0.5, abs.end - to.start)) : abs.end;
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
        )}
        <label className="field mini">
          <span className="lbl">{t.anchorCutId ? '開始（カット内の秒）' : '開始（秒）'}</span>
          <input type="number" aria-label={`${name}の開始`} step={0.1} min={0} value={ms(abs.start - base)} onChange={(e) => setTime('start', Number(e.target.value) || 0)} />
        </label>
        <label className="field mini">
          <span className="lbl">{t.anchorCutId ? '終了（カット内の秒）' : '終了（秒）'}</span>
          <input type="number" aria-label={`${name}の終了`} step={0.1} min={0} value={ms(abs.end - base)} onChange={(e) => setTime('end', Number(e.target.value) || 0)} />
        </label>
      </div>
      <div className="row">
        <label className="field mini">
          <span className="lbl">位置</span>
          <select aria-label={`${name}の位置`} value={t.position} onChange={(e) => setT((x) => void (x.position = e.target.value as Telop['position']))}>
            {Object.entries(POS_JA).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="field mini">
          <span className="lbl">上下のずらし（%）</span>
          <input type="number" aria-label={`${name}の上下のずらし`} step={1} min={-50} max={50} value={t.offsetPct} onChange={(e) => setT((x) => void (x.offsetPct = Math.max(-50, Math.min(50, Number(e.target.value) || 0))), 'off')} />
        </label>
        <label className="field mini">
          <span className="lbl">スタイル</span>
          <select aria-label={`${name}のスタイル`} value={t.styleId.m === 'set' ? t.styleId.v : ''} onChange={(e) => setT((x) => void (x.styleId = e.target.value ? set(e.target.value as any) : { m: 'auto' }))}>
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
}

export function TelopEditor({ p }: { p: Project }) {
  const kb = useStore((s) => s.kb)!;
  const tl = computeTimeline(p, kb);
  const inset = kb.defaults.telop?.insetSec ?? 0.3;
  return (
    <section className="card stack">
      <h2>テロップ</h2>
      <p className="sub">テロップは生成動画の中に描かせず、編集で載せます。カットに付けると、カットが動いても一緒に動きます。セリフ字幕は、カットの編集画面の「セリフ・ナレーション」で「字幕に入れる」を選ぶと自動で作れます。</p>
      {p.telops.map((t) => (
        <TelopRow key={t.id} p={p} tl={tl} t={t} />
      ))}
      <button
        className="btn"
        onClick={() =>
          update((d) => {
            const c = d.cuts[0];
            d.telops.push({ id: uid('tl'), kind: 'effect', text: '', anchorCutId: c.id, startSec: inset, endSec: ms(Math.max(inset + 0.5, c.durationSec - inset)), position: 'lower_safe', offsetPct: 0, styleId: { m: 'auto' } });
          })
        }
      >
        ＋ テロップを追加
      </button>
    </section>
  );
}

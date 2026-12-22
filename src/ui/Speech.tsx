// カット画面の「セリフ・ナレーション」。字幕は構成画面のテロップと同じデータ・同じ部品を使う。
import { useState } from 'react';
import { useStore, update } from '../store';
import { hasSpeech, speechSupport, type Timeline } from '../model/timeline';
import { labelJa } from '../engine/elements';
import { blockedJa, DELIVERIES, editSpeech, LANGS, MAX_DELIVERY, setSpeechKind, setSpeechTiming, setSubtitle, SOURCE_JA, SPEECH_KIND_JA, speechSupportJa, speechTimeOf, subtitleOf } from '../engine/speech';
import type { Cut, Project, Speech, SpeechLang, SpeechSource } from '../model/types';
import { Chips, Fold, TextField } from './common';
import { TelopRow } from './Telops';
import { Preview } from './Preview';

const GEN_JA = { remove: '除去する', use: 'そのまま使う', replace: '別の音源に差し替える' } as const;

export function SpeechSection({ p, cut, tl, index }: { p: Project; cut: Cut; tl: Timeline; index: number }) {
  const kb = useStore((s) => s.kb)!;
  const [preview, setPreview] = useState(false);
  const s = cut.speech;
  const rc = tl.cuts[index];
  const t = speechTimeOf(tl, cut.id);
  const sub = subtitleOf(p, cut.id);
  const edit = (fn: (x: Speech) => void, coalesce?: string) => update((d) => editSpeech(d, cut.id, fn), { coalesce: coalesce ? `${coalesce}:${cut.id}` : undefined });
  const cast = p.characters.filter((c) => cut.subjects.includes(c.id));
  const only = cast.length === 1 ? cast[0] : undefined;
  const support = speechSupport(p, kb);
  const autoSource: SpeechSource = t?.sourceAuto ? t.source : s?.kind === 'narration' ? 'post' : 'generate';
  return (
    <section className="card stack" aria-label="セリフ・ナレーション">
      <h2>セリフ・ナレーション（任意）</h2>
      <div className="chips" role="group" aria-label="セリフの種類">
        {([undefined, 'line', 'narration'] as const).map((k) => (
          <button key={k ?? 'none'} type="button" className="chip" aria-pressed={s?.kind === k} onClick={() => s?.kind !== k && update((d) => setSpeechKind(d, cut.id, k))}>
            {k === 'line' ? 'キャラクターのセリフ' : k === 'narration' ? 'ナレーション' : 'なし'}
          </button>
        ))}
      </div>
      {!s && <small>映っている人物が話すなら「キャラクターのセリフ」、画面の外の声なら「ナレーション」を選びます。</small>}
      {s && (
        <>
          <label className="field">
            <span className="lbl">{s.kind === 'line' ? '話者（このカットに映る人物）' : '声の主（任意）'}</span>
            <select aria-label={s.kind === 'line' ? '話者' : '声の主'} value={s.speakerId ?? ''} onChange={(e) => edit((x) => void (e.target.value ? (x.speakerId = e.target.value) : delete x.speakerId))}>
              <option value="">{s.kind === 'narration' ? '画面外の語り手' : only ? `お任せ（${labelJa(p, only)}）` : cast.length ? '選んでください' : '映る人物がいません'}</option>
              {(s.kind === 'line' ? p.characters.filter((c) => cut.subjects.includes(c.id) || c.id === s.speakerId) : p.characters).map((c) => (
                <option key={c.id} value={c.id}>
                  {labelJa(p, c)}
                  {s.kind === 'line' && !cut.subjects.includes(c.id) ? '（映っていません）' : ''}
                </option>
              ))}
            </select>
            {s.kind === 'narration' && <small>画面の外から聞こえる声です。映っている人物を選ぶ必要はありません。登場人物の心の声にするときだけ選びます。</small>}
          </label>
          <TextField label="発話内容（この文面のまま出力します）" multiline value={s.text} placeholder={s.kind === 'line' ? '例：ただいま。' : '例：その日、彼は初めて空を見た。'} onChange={(v) => edit((x) => void (x.text = v.slice(0, 500)), 'speech')} />
          <div className="grid2">
            <label className="field">
              <span className="lbl">言語</span>
              <select aria-label="発話の言語" value={s.lang} onChange={(e) => edit((x) => void (x.lang = e.target.value as SpeechLang))}>
                {LANGS.map((l) => (
                  <option key={l.v} value={l.v}>
                    {l.ja}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="lbl">声の用意のしかた</span>
              <select aria-label="声の用意のしかた" value={s.source.m === 'set' ? s.source.v : ''} onChange={(e) => edit((x) => void (x.source = e.target.value ? { m: 'set', v: e.target.value as SpeechSource } : { m: 'auto' }))}>
                <option value="">お任せ（{autoSource === 'post' ? '後編集で重ねる' : '動画と一緒に生成'}）</option>
                <option value="generate">{SOURCE_JA.generate}</option>
                <option value="post">{SOURCE_JA.post}</option>
              </select>
            </label>
          </div>
          <div>
            <div className="sub" style={{ marginBottom: 4 }}>
              話し方・感情（{MAX_DELIVERY}つまで・任意）
            </div>
            <Chips label="話し方・感情" multi max={MAX_DELIVERY} value={s.delivery} options={DELIVERIES.map((d) => ({ id: d.id, label: d.ja }))} onChange={(v) => edit((x) => void (x.delivery = v))} />
          </div>

          <div className="issue info" role="status" aria-label="このカットの音の扱い">
            {t?.source === 'post' || (!t && autoSource === 'post') ? (
              <>
                <b>声は後編集で重ねます</b>
                {t?.blocked ? `（${blockedJa(t)}）` : ''}。生成プロンプトには入れません。音声ファイルは別に用意してください。
                {rc.method === 'video' && (
                  <div>
                    動画に付いてくる音声の扱いは別の設定です（今は「{GEN_JA[rc.genAudio]}」。下の「制作の条件」→「生成された音声」）。
                  </div>
                )}
              </>
            ) : (
              <>
                <b>声は動画と一緒に生成します</b>。動画に付いてくる音声は「{GEN_JA[rc.genAudio]}」設定です。
                <div>{speechSupportJa(p, kb)}セリフ付きの生成は、工房ではまだ検証していません。</div>
                {support.supported === null && <div>出力先で音声を生成できるか、先に確かめてください。</div>}
              </>
            )}
            {t && (
              <div>
                発話：完成映像の{t.start}〜{t.end}秒
                {t.source === 'generate' && t.clipStart !== null && `／生成クリップの${t.clipStart}〜${t.clipEnd}秒`}
                {t.auto && '（時刻の指定なし。カット全体の目安）'}
              </div>
            )}
          </div>

          <label className="row">
            <input type="checkbox" checked={!!sub} onChange={(e) => update((d) => setSubtitle(d, kb, cut.id, e.target.checked))} />
            <span>字幕に入れる（編集で載せる）</span>
          </label>
          {sub && (
            <>
              <TelopRow p={p} tl={tl} t={sub} inCut />
              <button className="btn small" onClick={() => setPreview(true)}>
                ▶ 字幕の位置と時間を確かめる
              </button>
            </>
          )}

          <Fold title="発話タイミング・声の補足（詳細）" open={!!s.timing || !!s.deliveryEn || !!s.voiceEn} badge={s.timing ? <span className="badge">時刻の指定あり</span> : undefined}>
            <div className="stack">
              <label className="row">
                <input type="checkbox" checked={!!s.timing} onChange={(e) => update((d) => setSpeechTiming(d, kb, cut.id, e.target.checked))} />
                <span>発話の時刻を指定する</span>
              </label>
              {s.timing && (
                <div className="row">
                  {(['start', 'end'] as const).map((k) => (
                    <label key={k} className="field mini">
                      <span className="lbl">{k === 'start' ? '開始' : '終了'}（カット内の秒）</span>
                      <input type="number" aria-label={`発話の${k === 'start' ? '開始' : '終了'}`} min={0} step={0.1} value={s.timing![k]} onChange={(e) => edit((x) => void (x.timing![k] = Math.max(0, Math.round((Number(e.target.value) || 0) * 1000) / 1000)), `sp${k}`)} />
                    </label>
                  ))}
                </div>
              )}
              <small>
                カットの開始を0秒とした時刻です（このカットは0〜{rc.D}秒）。{rc.method === 'video' && rc.useIn !== null && `生成クリップでは採用開始の${rc.useIn}秒を足した時刻になります。`}時刻は目安で、生成結果がぴったり合うとは限りません。
              </small>
              <TextField label="話し方の補足（英語・任意）" value={s.deliveryEn ?? ''} placeholder="例：with a small laugh" onChange={(v) => edit((x) => void (x.deliveryEn = v.slice(0, 200) || undefined), 'dEn')} />
              <TextField label="声の特徴（英語・任意）" value={s.voiceEn ?? ''} placeholder="例：a soft, low voice" onChange={(v) => edit((x) => void (x.voiceEn = v.slice(0, 200) || undefined), 'vEn')} hint="PIXAIの公式ガイドは、声の特徴を最初に書くよう勧めています。声を毎回同じにできるとは限りません。" />
            </div>
          </Fold>
          {hasSpeech(cut) && s.kind === 'line' && <small>{SPEECH_KIND_JA.line}を変えたら、字幕と編集指示書も一緒に変わります。</small>}
        </>
      )}
      {preview && <Preview onClose={() => setPreview(false)} />}
    </section>
  );
}

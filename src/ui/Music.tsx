// 楽曲パネル：波形・使用区間・マーカー・BPMと拍グリッド・同期点・音楽工房JSON読み込み・マーカーでカット割り。
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, update, toast, setScreen } from '../store';
import { getAsset } from '../storage/db';
import { analyzeAudioBlob, beatGrid, bpmFromTaps, loudnessPeaks, readMusicStudio, musicImportMarkers, snapToBeat, type MusicImport } from '../engine/music';
import { alignToSyncPoints, cutsFromMarkers, replaceLoss, songToVideo } from '../engine/compose';
import { computeTimeline, ms } from '../model/timeline';
import { uid, set } from '../model/defaults';
import type { AudioTrack, Marker, Project } from '../model/types';
import { Dialog, Fold, ask, useAssetUrl } from './common';

const KIND_JA: Record<Marker['kind'], string> = { section: '区間の頭', peak: '山場', afterglow: '余韻', other: 'その他' };
const SRC_JA: Record<Marker['source'], string> = { user: '手入力', music_studio: '音楽工房', rms: '音量の山' };

/** 楽曲の波形と解析値がまだなければ、端末内で解析して入れる（外部送信なし） */
export async function ensureAnalyzed(p: Project): Promise<boolean> {
  const a = p.audio;
  if (!a || a.peaks.length) return false;
  const rec = await getAsset(a.assetId);
  if (!rec) return false;
  const r = await analyzeAudioBlob(rec.blob);
  update((d) => {
    if (!d.audio || d.audio.assetId !== a.assetId) return;
    d.audio.peaks = r.peaks;
    d.audio.rms = r.rms;
    if (!d.audio.durationSec) {
      d.audio.durationSec = r.durationSec;
      d.audio.useTo = r.durationSec;
    }
  });
  return true;
}

export function MusicPanel() {
  const p = useStore((s) => s.project)!;
  const kb = useStore((s) => s.kb)!;
  const a = p.audio;
  const url = useAssetUrl(a?.assetId, true);
  const audioEl = useRef<HTMLAudioElement>(null);
  const [now, setNow] = useState(0);
  const [busy, setBusy] = useState(false);
  const [imp, setImp] = useState<MusicImport | null>(null);
  const [taps, setTaps] = useState<number[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (a && !a.peaks.length && !busy) {
      setBusy(true);
      ensureAnalyzed(p)
        .catch((e) => toast(`波形を解析できませんでした：${e?.message ?? ''}`))
        .finally(() => setBusy(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a?.assetId]);

  if (!a)
    return (
      <section className="card stack">
        <h2>楽曲</h2>
        <p className="sub">{p.mode === 'music' ? '楽曲に合わせて作るモードです。まず「素材」で楽曲を登録してください。' : '楽曲は使わなくても作れます。BGMに合わせたいときは「素材」で登録してください。'}</p>
        <button className="btn" onClick={() => setScreen('assets')}>
          素材へ
        </button>
      </section>
    );

  const setA = (fn: (x: AudioTrack) => void, coalesce?: string) =>
    update((d) => {
      if (d.audio) fn(d.audio);
    }, { coalesce });
  const seek = (t: number) => {
    const el = audioEl.current;
    if (el) el.currentTime = Math.max(0, Math.min(a.durationSec, t));
    setNow(t);
  };
  const addMarker = (t: number, label = `マーカー${a.markers.length + 1}`, kind: Marker['kind'] = 'other') =>
    setA((x) => {
      x.markers.push({ id: uid('mk'), t: ms(t), label, kind, status: 'confirmed', source: 'user' });
      x.markers.sort((m, n) => m.t - n.t);
    });
  const fadeIn = a.fadeIn.m === 'set' ? a.fadeIn.v! : kb.defaults.fade.in;
  const fadeOut = a.fadeOut.m === 'set' ? a.fadeOut.v! : kb.defaults.fade.out;

  async function onImport(f: File | undefined) {
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) return toast('ファイルが大きすぎます（5MBまで）');
    try {
      setImp(readMusicStudio(await f.text()));
    } catch (e: any) {
      toast(e?.message ?? '読み込めませんでした');
    }
  }

  return (
    <section className="card stack">
      <h2>楽曲</h2>
      <Waveform a={a} now={now} onSeek={seek} />
      {busy && <small>波形を解析しています（端末内で処理）…</small>}
      {url && (
        <audio
          ref={audioEl}
          controls
          preload="metadata"
          src={url}
          onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
          aria-label="楽曲を再生"
        />
      )}
      <div className="row">
        <b>{now.toFixed(1)}秒</b>
        <button className="btn small primary" onClick={() => addMarker(audioEl.current?.currentTime ?? now)}>
          ＋ 今の位置にマーカー
        </button>
        <button
          className="btn small"
          onClick={() => {
            const t = loudnessPeaks(a.rms);
            if (!t.length) return toast('音量の山を見つけられませんでした');
            setA((x) => {
              for (const v of t) if (!x.markers.some((m) => Math.abs(m.t - v) < 1)) x.markers.push({ id: uid('mk'), t: v, label: `音量の山 ${v.toFixed(1)}秒`, kind: 'peak', status: 'candidate', source: 'rms' });
              x.markers.sort((m, n) => m.t - n.t);
            });
            toast(`候補を${t.length}つ加えました。曲を聴いて確かめてから確定してください`);
          }}
        >
          音量の山を候補に加える
        </button>
      </div>

      <Fold title="使用区間・BGMの開始位置・フェード" open>
        <div className="row">
          <Num label="使う範囲の開始（曲の秒）" v={a.useFrom} min={0} max={a.useTo - 0.5} onChange={(v) => setA((x) => void (x.useFrom = v), 'useFrom')} />
          <Num label="使う範囲の終了（曲の秒）" v={a.useTo} min={a.useFrom + 0.5} max={a.durationSec} onChange={(v) => setA((x) => void (x.useTo = v), 'useTo')} />
          <Num label="映像のどこから鳴らすか（秒）" v={a.bgmAt} min={0} max={600} onChange={(v) => setA((x) => void (x.bgmAt = v), 'bgmAt')} />
        </div>
        <div className="row">
          <Num label={`フェードイン（秒）${a.fadeIn.m === 'set' ? '' : '・お任せ'}`} v={fadeIn} min={0} max={10} onChange={(v) => setA((x) => void (x.fadeIn = set(v)), 'fi')} />
          <Num label={`フェードアウト（秒）${a.fadeOut.m === 'set' ? '' : '・お任せ'}`} v={fadeOut} min={0} max={10} onChange={(v) => setA((x) => void (x.fadeOut = set(v)), 'fo')} />
        </div>
        <small>使う長さ：{ms(a.useTo - a.useFrom)}秒（曲全体 {a.durationSec.toFixed(1)}秒）</small>
      </Fold>

      <Fold title={`音量の目安（編集指示書に書く値）${a.loudness.m === 'set' ? '' : '・お任せ'}`}>
        {(() => {
          const L = a.loudness.m === 'set' ? a.loudness.v! : kb.defaults.loudness;
          const setL = (k: 'lufs' | 'truePeak' | 'sfxDb' | 'underVoiceDb', v: number) =>
            setA((x) => void (x.loudness = set({ lufs: L.lufs, truePeak: L.truePeak, sfxDb: L.sfxDb, underVoiceDb: L.underVoiceDb, [k]: v })), `loud:${k}`);
          return (
            <div className="stack">
              <div className="row">
                <Num label="全体の音量（LUFS）" v={L.lufs} min={-30} max={-6} step={0.5} onChange={(v) => setL('lufs', v)} />
                <Num label="トゥルーピーク（dBTP）" v={L.truePeak} min={-6} max={0} step={0.1} onChange={(v) => setL('truePeak', v)} />
              </div>
              <div className="row">
                <Num label="効果音（BGMとの差 dB）" v={L.sfxDb} min={-30} max={0} step={1} onChange={(v) => setL('sfxDb', v)} />
                <Num label="声（セリフ・ナレーション）の区間でBGMを下げる（dB）" v={L.underVoiceDb} min={-30} max={0} step={1} onChange={(v) => setL('underVoiceDb', v)} />
              </div>
              <small>{kb.defaults.loudness.basisJa}。工房では音量を測りません。編集で合わせる目標値です。</small>
              {a.loudness.m === 'set' && (
                <button className="btn small" onClick={() => setA((x) => void (x.loudness = { m: 'auto' }))}>
                  お任せに戻す
                </button>
              )}
            </div>
          );
        })()}
      </Fold>

      <Fold title={`テンポと拍${a.bpm ? `（${a.bpm.value} BPM${a.bpm.confirmed ? '' : '・未確定'}）` : ''}`}>
        <p className="sub">拍に合わせたいときだけ使います。テンポは自動では推定しません。曲に合わせてタップするか、分かっていれば入力してください。</p>
        <div className="row">
          <Num label="BPM" v={a.bpm?.value ?? 0} min={0} max={300} step={0.1} onChange={(v) => setA((x) => void (x.bpm = v > 0 ? { value: v, source: 'manual', confirmed: true } : undefined), 'bpm')} />
          <button
            className="btn"
            onClick={() => {
              const t = performance.now() / 1000;
              const next = taps.length && t - taps[taps.length - 1] > 2 ? [t] : [...taps, t].slice(-9);
              setTaps(next);
              const b = bpmFromTaps(next);
              if (b) setA((x) => void (x.bpm = { value: b, source: 'tap', confirmed: false }), 'tap');
            }}
          >
            タップ（{taps.length}）
          </button>
          {a.bpm && !a.bpm.confirmed && (
            <button className="btn small" onClick={() => setA((x) => void (x.bpm = { ...x.bpm!, confirmed: true }))}>
              このテンポで確定
            </button>
          )}
        </div>
        <div className="row">
          <Num label="1拍目の位置（曲の秒）" v={a.beatOffset} min={0} max={a.durationSec} step={0.01} onChange={(v) => setA((x) => void (x.beatOffset = v), 'bo')} />
          <button className="btn small" onClick={() => setA((x) => void (x.beatOffset = ms(audioEl.current?.currentTime ?? now)))}>
            今の位置を1拍目に
          </button>
          <Num label="1小節の拍数" v={a.beatsPerBar} min={1} max={12} step={1} onChange={(v) => setA((x) => void (x.beatsPerBar = Math.round(v) || 4), 'bpb')} />
        </div>
        {a.bpm && <small>拍の線は波形に表示します。拍に吸着できるのは「確定」したテンポのときだけです。</small>}
      </Fold>

      <Fold title={`マーカーと同期点（${a.markers.length}）`} open>
        {a.markers.length === 0 && <p className="sub">サビの頭など、映像を合わせたい位置にマーカーを置きます。</p>}
        {a.markers.map((m) => (
          <MarkerRow key={m.id} a={a} m={m} p={p} onSeek={seek} />
        ))}
        <div className="row actions">
          <button
            className="btn"
            disabled={!a.syncPoints.length}
            onClick={() => {
              let msgs: string[] = [];
              update((d) => void (msgs = alignToSyncPoints(d, kb)));
              msgs.forEach((m) => toast(m));
              if (!msgs.length) toast('同期点に合わせてカットの尺を調整しました（元に戻すで戻せます）');
            }}
          >
            同期点に合わせる
          </button>
          {p.mode === 'music' && (
            <button
              className="btn"
              onClick={async () => {
                const n = a.markers.filter((m) => m.status === 'confirmed').length;
                if (!(await ask(`確定したマーカー${n}個の位置でカットを割り直します。次のものは消えます。\n\n${replaceLoss(p).filter((x) => !x.startsWith('楽曲の同期点')).map((x) => `・${x}`).join('\n')}\n\n同期点は新しいカットに付け直します。画像と楽曲そのものは「素材」に残ります。1回の「元に戻す」で元どおりに戻せます。`, 'カットを割る'))) return;
                update((d) => cutsFromMarkers(d, kb));
                toast('マーカーでカットを割りました');
              }}
            >
              マーカーでカットを割る
            </button>
          )}
        </div>
      </Fold>

      <Fold title="音楽プロンプト工房のプロジェクトを読み込む">
        <p className="sub">
          音楽プロンプト工房で保存したプロジェクトJSONから、区間の頭をマーカーの<b>候補</b>として加えます。秒数は設計上の概算で、実際の曲とはずれます。曲を聴いて確かめてから確定してください。
        </p>
        <button className="btn" onClick={() => fileRef.current?.click()}>
          JSONを選ぶ
        </button>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => { onImport(e.target.files?.[0]); e.target.value = ''; }} />
      </Fold>

      {imp && (
        <Dialog title="音楽工房から読み込む" onClose={() => setImp(null)}>
          <div className="stack">
            <p>
              <b>{imp.title || '（題名なし）'}</b>
              {imp.total ? `・全体 ${imp.total}秒（指定）` : ''}
              {imp.bpm ? `・${imp.bpm} BPM` : ''}
            </p>
            <table className="spec">
              <tbody>
                {imp.sections.map((s, i) => (
                  <tr key={i}>
                    <th>{s.name}</th>
                    <td>{s.sec === null ? '不明' : `約${s.sec}秒`}</td>
                    <td className="sub">{s.basis}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {imp.unknown.length > 0 && <p className="issue">頭の時刻を出せない区間があります：{imp.unknown.join('、')}（これより後は候補にしません）</p>}
            <p className="sub">マーカーの候補 {musicImportMarkers(imp, a.durationSec).length}個を加えます。{imp.bpm && !a.bpm ? 'テンポも未確定として入れます。' : ''}</p>
            <div className="row actions">
              <button className="btn ghost" onClick={() => setImp(null)}>
                やめる
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  const mk = musicImportMarkers(imp, a.durationSec);
                  setA((x) => {
                    x.markers.push(...mk);
                    x.markers.sort((m, n) => m.t - n.t);
                    if (imp.bpm && !x.bpm) x.bpm = { value: imp.bpm, source: 'music_studio', confirmed: false };
                    if (imp.beatsPerBar) x.beatsPerBar = imp.beatsPerBar;
                  });
                  setImp(null);
                  toast(`候補を${mk.length}個加えました`);
                }}
              >
                候補として加える
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}

function Num({ label, v, onChange, min, max, step = 0.1 }: { label: string; v: number; onChange: (v: number) => void; min?: number; max?: number; step?: number }) {
  return (
    <label className="field mini">
      <span className="lbl">{label}</span>
      <input
        type="number"
        aria-label={label}
        value={Number.isFinite(v) ? v : 0}
        step={step}
        min={min}
        max={max}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (!Number.isFinite(n)) return;
          onChange(ms(Math.max(min ?? -Infinity, Math.min(max ?? Infinity, n))));
        }}
      />
    </label>
  );
}

function MarkerRow({ a, m, p, onSeek }: { a: AudioTrack; m: Marker; p: Project; onSeek: (t: number) => void }) {
  const kb = useStore((s) => s.kb)!;
  const tl = useMemo(() => computeTimeline(p, kb), [p, kb]);
  const sp = a.syncPoints.find((s) => s.markerId === m.id);
  const setM = (fn: (x: Marker) => void, coalesce?: string) =>
    update((d) => {
      const x = d.audio?.markers.find((y) => y.id === m.id);
      if (x) fn(x);
    }, { coalesce: coalesce ? `${coalesce}:${m.id}` : undefined });
  const canSnap = !!a.bpm?.confirmed;
  return (
    <div className="card soft stack" style={{ margin: 0 }}>
      <div className="row">
        <button className="btn small" onClick={() => onSeek(m.t)} aria-label={`${m.label}へ移動`}>
          ▶ {m.t.toFixed(2)}秒
        </button>
        <input type="text" className="grow" aria-label="マーカーの名前" value={m.label} onChange={(e) => setM((x) => void (x.label = e.target.value.slice(0, 60)), 'lb')} />
        {m.status === 'candidate' ? (
          <button className="btn small primary" onClick={() => setM((x) => void (x.status = 'confirmed'))}>
            確定
          </button>
        ) : (
          <span className="badge">確定</span>
        )}
      </div>
      <div className="row">
        <span className="sub">
          {SRC_JA[m.source]}
          {m.status === 'candidate' ? '・候補' : ''}
          {m.t >= a.useFrom && m.t <= a.useTo ? `・映像の${songToVideo(p, m.t)}秒` : '・使用区間の外'}
        </span>
        <select aria-label="マーカーの種類" value={m.kind} onChange={(e) => setM((x) => void (x.kind = e.target.value as Marker['kind']))}>
          {Object.entries(KIND_JA).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <button className="btn small" onClick={() => setM((x) => void (x.t = ms(Math.max(0, x.t - 0.1))))} aria-label="0.1秒前へ">
          −0.1
        </button>
        <button className="btn small" onClick={() => setM((x) => void (x.t = ms(Math.min(a.durationSec, x.t + 0.1))))} aria-label="0.1秒後へ">
          ＋0.1
        </button>
        {canSnap && (
          <button className="btn small" onClick={() => setM((x) => void (x.t = snapToBeat(a, x.t)))}>
            拍に合わせる
          </button>
        )}
        <button
          className="btn small danger"
          onClick={() =>
            update((d) => {
              if (!d.audio) return;
              d.audio.markers = d.audio.markers.filter((x) => x.id !== m.id);
              d.audio.syncPoints = d.audio.syncPoints.filter((x) => x.markerId !== m.id);
            })
          }
        >
          削除
        </button>
      </div>
      <label className="field mini">
        <span className="lbl">同期点：このマーカーで始めるカット</span>
        <select
          aria-label={`${m.label}で始めるカット`}
          value={sp?.cutId ?? ''}
          onChange={(e) =>
            update((d) => {
              if (!d.audio) return;
              d.audio.syncPoints = d.audio.syncPoints.filter((x) => x.markerId !== m.id && (!e.target.value || x.cutId !== e.target.value));
              if (e.target.value) d.audio.syncPoints.push({ id: uid('sp'), markerId: m.id, cutId: e.target.value });
            })
          }
        >
          <option value="">なし</option>
          {tl.cuts.map((c) => (
            <option key={c.id} value={c.id}>
              カット{c.index + 1}（今は{c.start}秒から）
            </option>
          ))}
        </select>
      </label>
      {sp && m.status === 'candidate' && <small>候補のままでは「同期点に合わせる」に使いません。確定してください。</small>}
    </div>
  );
}

/** 波形（peaks）・使用区間・拍・マーカー・再生位置を描く。タップでその位置へ移動 */
function Waveform({ a, now, onSeek }: { a: AudioTrack; now: number; onSeek: (t: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = cv.clientWidth || 600;
    const H = 96;
    cv.width = W * dpr;
    cv.height = H * dpr;
    const g = cv.getContext('2d');
    if (!g) return;
    g.scale(dpr, dpr);
    const css = getComputedStyle(cv);
    const fg = css.getPropertyValue('--accent').trim() || '#4a6';
    const sub = css.getPropertyValue('--sub').trim() || '#888';
    g.clearRect(0, 0, W, H);
    const D = Math.max(0.1, a.durationSec);
    const x = (t: number) => (t / D) * W;
    g.fillStyle = 'rgba(128,128,128,0.12)';
    g.fillRect(x(a.useFrom), 0, x(a.useTo) - x(a.useFrom), H);
    if (a.bpm) {
      for (const b of beatGrid(a, 0, D)) {
        g.strokeStyle = b.downbeat ? 'rgba(128,128,128,0.45)' : 'rgba(128,128,128,0.18)';
        g.beginPath();
        g.moveTo(x(b.t) + 0.5, 0);
        g.lineTo(x(b.t) + 0.5, H);
        g.stroke();
      }
    }
    g.fillStyle = fg;
    const n = a.peaks.length;
    for (let i = 0; i < n; i++) {
      const h = Math.max(1, a.peaks[i] * (H - 8));
      g.fillRect((i / n) * W, (H - h) / 2, Math.max(1, W / n), h);
    }
    for (const m of a.markers) {
      g.strokeStyle = m.status === 'confirmed' ? '#d33' : sub;
      g.setLineDash(m.status === 'confirmed' ? [] : [4, 3]);
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x(m.t), 0);
      g.lineTo(x(m.t), H);
      g.stroke();
    }
    g.setLineDash([]);
    g.strokeStyle = '#06c';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x(now), 0);
    g.lineTo(x(now), H);
    g.stroke();
  }, [a, now]);
  return (
    <canvas
      ref={ref}
      className="wave"
      style={{ width: '100%', height: 96, touchAction: 'manipulation' }}
      role="img"
      aria-label={`波形（${a.durationSec.toFixed(1)}秒、マーカー${a.markers.length}個）。タップでその位置へ移動`}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onSeek(ms(((e.clientX - r.left) / r.width) * a.durationSec));
      }}
    />
  );
}


// 簡易プレビュー：カットの画像・尺・転換・テロップ・BGMを合わせて流す。生成前の確認用で、完成映像の再現ではない。
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { computeTimeline, resolveAspect, aspectValue, ms, type TimelineCut } from '../model/timeline';
import type { Project } from '../model/types';
import { safeZone, canSetVolume, frameAt, bgmGain, telopsAt } from '../engine/preview';
import type { TelopStyle } from '../data/kb';
import { useAssetUrl } from './common';

function Layer({ p, c, prog, opacity }: { p: Project; c: TimelineCut; prog: number; opacity: number }) {
  const cut = p.cuts.find((x) => x.id === c.id);
  const id = cut?.startFrame?.assetId;
  const url = useAssetUrl(id, true);
  const mo = cut?.stillMotion.m === 'set' ? cut.stillMotion.v : c.method === 'still' ? 'zoom_in' : 'none';
  const k = 0.08 * prog;
  const tf =
    c.method === 'video'
      ? 'none'
      : mo === 'zoom_in'
        ? `scale(${1 + k})`
        : mo === 'zoom_out'
          ? `scale(${1.08 - k})`
          : mo === 'pan_left'
            ? `scale(1.08) translateX(${4 - 8 * prog}%)`
            : mo === 'pan_right'
              ? `scale(1.08) translateX(${-4 + 8 * prog}%)`
              : 'none';
  return (
    <div className="pv-layer" style={{ opacity }}>
      {url ? (
        <img src={url} alt="" style={{ transform: tf }} />
      ) : (
        <div className="pv-empty">
          カット{c.index + 1}
          <br />
          <small>{cut?.label || (c.method === 'title' ? 'タイトル' : '画像なし')}</small>
        </div>
      )}
      {c.method === 'video' && <span className="pv-tag">動画生成（静止画で代用）</span>}
    </div>
  );
}

export function Preview({ onClose }: { onClose: () => void }) {
  const p = useStore((s) => s.project)!;
  const kb = useStore((s) => s.kb)!;
  const tl = useMemo(() => computeTimeline(p, kb), [p, kb]);
  const aspect = resolveAspect(p);
  const ratio = aspectValue(aspect);
  const sz = safeZone(aspect);
  const audioUrl = useAssetUrl(p.audio?.assetId, true);
  const audio = useRef<HTMLAudioElement>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [showSafe, setShowSafe] = useState(true);
  const [useBgm, setUseBgm] = useState(true);
  const wrap = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const fit = () => {
      const W = el.clientWidth - 12;
      const H = el.clientHeight - 12;
      const w = Math.min(W, H * ratio);
      setBox({ w, h: w / ratio });
    };
    fit();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    window.addEventListener('resize', fit);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, [ratio]);
  const volOk = useMemo(() => canSetVolume(), []);
  const clock = useRef({ base: 0, at: 0 });
  const toggleRef = useRef<() => void>(() => {});
  const a = p.audio;
  const fadeIn = a?.fadeIn.m === 'set' ? a.fadeIn.v! : kb.defaults.fade.in;
  const fadeOut = a?.fadeOut.m === 'set' ? a.fadeOut.v! : kb.defaults.fade.out;
  const bgmOn = !!(a && audioUrl && useBgm);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === ' ') {
        e.preventDefault();
        toggleRef.current();
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  // 再生ループ：BGMが鳴っている間は曲の時刻を基準に、それ以外は端末の時計で進める
  useEffect(() => {
    if (!playing) {
      audio.current?.pause();
      return;
    }
    clock.current = { base: t >= tl.total ? 0 : t, at: performance.now() };
    let raf = 0;
    const tick = () => {
      let now = clock.current.base + (performance.now() - clock.current.at) / 1000;
      const el = audio.current;
      if (bgmOn && el && a) {
        const inSong = now >= a.bgmAt && now < a.bgmAt + (a.useTo - a.useFrom);
        if (inSong) {
          const want = a.useFrom + (now - a.bgmAt);
          if (el.paused) {
            el.currentTime = want;
            el.play().catch(() => setUseBgm(false));
          } else if (!el.seeking) {
            const vt = a.bgmAt + (el.currentTime - a.useFrom);
            if (Math.abs(vt - now) > 0.25) el.currentTime = want;
            else {
              now = vt;
              clock.current = { base: vt, at: performance.now() };
            }
          }
          if (volOk) el.volume = bgmGain(p, now, fadeIn, fadeOut);
        } else if (!el.paused) el.pause();
      }
      if (now >= tl.total) {
        setT(tl.total);
        setPlaying(false);
        return;
      }
      setT(ms(now));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, bgmOn, tl]);

  const jump = (to: number) => {
    const v = Math.max(0, Math.min(tl.total, to));
    clock.current = { base: v, at: performance.now() };
    if (audio.current && a) {
      const inSong = v >= a.bgmAt && v < a.bgmAt + (a.useTo - a.useFrom);
      if (inSong) audio.current.currentTime = a.useFrom + (v - a.bgmAt);
      else audio.current.pause();
    }
    setT(ms(v));
  };
  /** 再生・一時停止。iPhoneでは利用者の操作の中で play() を呼ばないと音が出ないため、ここで一度鳴らしておく */
  const toggle = () => {
    if (playing) return setPlaying(false);
    const el = audio.current;
    if (bgmOn && el && a) {
      const from = t >= tl.total ? 0 : t;
      const inSong = from >= a.bgmAt && from < a.bgmAt + (a.useTo - a.useFrom);
      el.currentTime = inSong ? a.useFrom + (from - a.bgmAt) : a.useFrom;
      el.play()
        .then(() => {
          if (!inSong) el.pause();
        })
        .catch(() => setUseBgm(false));
    }
    setPlaying(true);
  };
  toggleRef.current = toggle;
  const f = frameAt(tl, t);
  const idx = f.cur ? f.cur.index : 0;
  const telops = telopsAt(tl, tl.telops.map((x) => x.text), t).map((k) => ({ x: p.telops[k], text: tl.telops[k].text }));
  const styles = new Map(kb.telopStyles.map((s) => [s.id, s]));

  return (
    <div className="pv-back" role="dialog" aria-modal="true" aria-label="簡易プレビュー">
      <div className="pv-top row">
        <b className="grow">簡易プレビュー</b>
        <button className="btn small ghost" onClick={onClose} aria-label="閉じる">
          ✕
        </button>
      </div>
      <div className="pv-stage-wrap" ref={wrap}>
        <div className="pv-stage" data-t={t} data-cut={idx} style={{ width: box.w, height: box.h }} onClick={toggle}>
          {f.cur && <Layer key={`c-${f.cur.id}`} p={p} c={f.cur} prog={f.prog} opacity={1} />}
          {f.next && f.mix > 0 && <Layer key={`n-${f.next.id}`} p={p} c={f.next} prog={0} opacity={f.mix} />}
          {f.cover && <div className="pv-cover" style={{ background: f.cover.color, opacity: f.cover.a }} />}
          {showSafe && (
            <>
              <div className="pv-safe top" style={{ height: `${sz.top}%` }} />
              <div className="pv-safe bottom" style={{ height: `${sz.bottom}%` }} />
            </>
          )}
          {telops.map(({ x, text }) => (
            <TelopView key={x.id} text={text} pos={x.position} off={x.offsetPct} st={styles.get(x.styleId.m === 'set' ? x.styleId.v! : 'standard') ?? kb.telopStyles[0]} sz={sz} />
          ))}
        </div>
      </div>
      <div className="pv-bar">
        <div className="pv-seek">
          <input type="range" min={0} max={tl.total} step={0.05} value={t} aria-label="再生位置" onChange={(e) => jump(Number(e.target.value))} />
          <div className="pv-ticks" aria-hidden>
            {tl.cuts.slice(1).map((c) => (
              <span key={c.id} style={{ left: `${(c.start / tl.total) * 100}%` }} />
            ))}
            {a?.syncPoints.map((s) => {
              const m = a.markers.find((x) => x.id === s.markerId);
              return m ? <span key={s.id} className="sync" style={{ left: `${((a.bgmAt + m.t - a.useFrom) / tl.total) * 100}%` }} /> : null;
            })}
          </div>
        </div>
        <div className="row">
          <button className="btn small" aria-label="前のカット" onClick={() => jump(tl.cuts[Math.max(0, t - (f.cur?.start ?? 0) > 0.3 ? idx : idx - 1)]?.start ?? 0)}>
            ⏮
          </button>
          <button className="btn small" aria-label="1秒戻る" onClick={() => jump(t - 1)}>
            −1秒
          </button>
          <button className="btn primary" aria-label={playing ? '一時停止' : '再生'} onClick={toggle}>
            {playing ? '❚❚' : '▶'}
          </button>
          <button className="btn small" aria-label="次のカット" onClick={() => jump(tl.cuts[idx + 1]?.start ?? tl.total)}>
            ⏭
          </button>
          <span className="grow" />
          <b aria-live="off">
            カット{idx + 1}/{tl.cuts.length}　{t.toFixed(1)}／{tl.total}秒
          </b>
        </div>
        <div className="row">
          <label className="row">
            <input type="checkbox" checked={showSafe} onChange={(e) => setShowSafe(e.target.checked)} />
            <span className="sub">セーフゾーンを表示</span>
          </label>
          {a && (
            <label className="row">
              <input type="checkbox" checked={useBgm} onChange={(e) => setUseBgm(e.target.checked)} />
              <span className="sub">BGMを鳴らす</span>
            </label>
          )}
        </div>
        <small>
          画像と尺で流れを確かめるための簡易表示です。動画生成のカットは静止画で代用しています。セーフゾーンは{sz.basisJa}。
          {a && !volOk && <> この端末ではBGMの音量を変えられないため、<b>音のフェードは編集で反映</b>されます（プレビューでは一定の音量で鳴ります）。</>}
          {a && !audioUrl && <> 楽曲を読み込めないため、BGMなしで流しています。</>}
        </small>
      </div>
      {a && audioUrl && <audio ref={audio} src={audioUrl} preload="auto" />}
    </div>
  );
}

function TelopView({ text, pos, off, st, sz }: { text: string; pos: 'top_safe' | 'center' | 'lower_safe'; off: number; st: TelopStyle; sz: { top: number; bottom: number } }) {
  const base: React.CSSProperties = {
    fontSize: `${st.heightPct}cqh`,
    color: st.color,
    fontWeight: st.weight,
    fontFamily: st.font === 'mincho' ? '"Noto Serif JP", "Hiragino Mincho ProN", serif' : '"Noto Sans JP", "Hiragino Sans", sans-serif',
    WebkitTextStroke: st.strokeColor && st.strokePx ? `${Math.max(1, st.strokePx / 3)}px ${st.strokeColor}` : undefined,
    paintOrder: 'stroke fill',
    background: st.band ? hexA(st.band.color, st.band.opacity) : undefined,
    padding: st.band ? `${st.band.padPct}% 3%` : undefined,
  };
  const place: React.CSSProperties =
    pos === 'top_safe' ? { top: `${sz.top + off}%` } : pos === 'center' ? { top: `${50 + off}%`, transform: 'translateY(-50%)' } : { bottom: `${sz.bottom - off}%` };
  return (
    <div className="pv-telop" style={{ ...place }}>
      <span style={base}>{text}</span>
    </div>
  );
}

function hexA(hex: string, a: number): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return hex;
  return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})`;
}

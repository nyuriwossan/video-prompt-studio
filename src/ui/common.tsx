import { useEffect, useState, type ReactNode } from 'react';
import type { Field } from '../model/types';
import { getAsset } from '../storage/db';
import { toast } from '../store';

export function Fold({ title, children, open, badge }: { title: ReactNode; children: ReactNode; open?: boolean; badge?: ReactNode }) {
  // open は初期状態だけに使う（利用者が開閉した状態を再描画で上書きしない）
  const [initial] = useState(open);
  return (
    <details className="fold" open={initial}>
      <summary>
        <span className="grow">{title}</span>
        {badge}
      </summary>
      <div className="body">{children}</div>
    </details>
  );
}

export function Chips<T extends string>({
  options,
  value,
  onChange,
  multi,
  label,
  max,
}: {
  options: { id: T; label: ReactNode; title?: string }[];
  value: T[];
  onChange: (v: T[]) => void;
  multi?: boolean;
  label?: string;
  max?: number;
}) {
  return (
    <div className="chips" role="group" aria-label={label}>
      {options.map((o) => {
        const on = value.includes(o.id);
        return (
          <button
            key={o.id}
            type="button"
            className="chip"
            aria-pressed={on}
            title={o.title}
            onClick={() => {
              if (multi) {
                if (on) onChange(value.filter((x) => x !== o.id));
                else if (!max || value.length < max) onChange([...value, o.id]);
                else toast(`${max}つまで選べます`);
              } else onChange(on ? [] : [o.id]);
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** 「お任せ」付きの値。お任せのときは解決後の値を表示する */
export function AutoSelect<T extends string | number>({
  label,
  field,
  options,
  autoLabel,
  onChange,
  hint,
}: {
  label: string;
  field: Field<T>;
  options: { v: T; label: string }[];
  autoLabel: string;
  onChange: (f: Field<T>) => void;
  hint?: ReactNode;
}) {
  const cur = field.m === 'set' ? String(field.v) : '__auto';
  return (
    <label className="field">
      <span className="lbl">
        {label} {field.m !== 'set' && <span className="badge auto">お任せ：{autoLabel}</span>}
      </span>
      <select
        value={cur}
        onChange={(e) => {
          const x = e.target.value;
          if (x === '__auto') onChange({ m: 'auto' });
          else {
            const o = options.find((o) => String(o.v) === x);
            if (o) onChange({ m: 'set', v: o.v });
          }
        }}
      >
        <option value="__auto">お任せ（{autoLabel}）</option>
        {options.map((o) => (
          <option key={String(o.v)} value={String(o.v)}>
            {o.label}
          </option>
        ))}
      </select>
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function AutoNumber({
  label,
  field,
  autoValue,
  unit,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  field: Field<number>;
  autoValue: number | null;
  unit: string;
  min: number;
  max: number;
  step: number;
  onChange: (f: Field<number>) => void;
}) {
  const isAuto = field.m !== 'set';
  return (
    <div className="field">
      <span className="lbl" style={{ display: 'block', fontSize: '0.88rem', color: 'var(--sub)', marginBottom: 4 }}>
        {label} {isAuto && <span className="badge auto">お任せ：{autoValue ?? '—'}{unit}</span>}
      </span>
      <div className="row">
        <button type="button" className="chip" aria-pressed={isAuto} onClick={() => onChange(isAuto ? { m: 'set', v: autoValue ?? min } : { m: 'auto' })}>
          お任せ
        </button>
        <input
          type="number"
          aria-label={label}
          disabled={isAuto}
          min={min}
          max={max}
          step={step}
          value={isAuto ? (autoValue ?? '') : (field.v ?? '')}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v)) onChange({ m: 'set', v: Math.min(max, Math.max(min, v)) });
          }}
        />
        <span className="sub">{unit}</span>
      </div>
    </div>
  );
}

export function TextField({ label, value, onChange, placeholder, multiline, hint }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; multiline?: boolean; hint?: ReactNode }) {
  return (
    <label className="field">
      <span className="lbl">{label}</span>
      {multiline ? (
        <textarea value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input type="text" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
      {hint && <small>{hint}</small>}
    </label>
  );
}

/** クリップボードへのコピー。タップの処理の中で同期的に書き込み、失敗したら全文選択で示す */
export function copyText(text: string, onFail?: () => void) {
  const fallback = () => {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (ok) toast('コピーしました');
      else onFail?.();
    } catch {
      onFail?.();
    }
  };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => toast('コピーしました'), fallback);
  else fallback();
}

export function CopyBox({ label, text, copy = true }: { label: string; text: string; copy?: boolean }) {
  const [sel, setSel] = useState(false);
  return (
    <div className="stack" style={{ marginBottom: 12 }}>
      <div className="row">
        <h3 className="grow" style={{ margin: 0 }}>
          {label}
        </h3>
        {copy && (
          <button className="btn small" type="button" onClick={() => copyText(text, () => setSel(true))}>
            コピー
          </button>
        )}
      </div>
      {sel ? (
        <textarea readOnly value={text} autoFocus onFocus={(e) => e.target.select()} style={{ minHeight: 200 }} aria-label={`${label}（全文選択）`} />
      ) : (
        <div className="out" data-testid={`out-${label}`}>
          {text}
        </div>
      )}
      {sel && <small>コピーできなかったため、全文を選択した状態で表示しています。長押しでコピーしてください。</small>}
    </div>
  );
}

/** 素材のサムネイル（表示中だけ URL を作り、閉じたら解放する） */
export function useAssetUrl(id: string | undefined, full = false): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let u: string | undefined;
    let alive = true;
    if (id)
      getAsset(id).then((a) => {
        if (!alive || !a) return;
        const b = !full && a.thumb ? a.thumb : a.blob;
        u = URL.createObjectURL(b);
        setUrl(u);
      });
    else setUrl(undefined);
    return () => {
      alive = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [id, full]);
  return url;
}

export function Thumb({ id, alt }: { id?: string; alt: string }) {
  const url = useAssetUrl(id);
  return url ? <img src={url} alt={alt} /> : <div style={{ height: 150, display: 'grid', placeItems: 'center', color: 'var(--sub)' }}>{id ? '読み込み中' : '未選択'}</div>;
}

export function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="dialog-back" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ marginBottom: 10 }}>
          <h2 className="grow" style={{ margin: 0 }}>
            {title}
          </h2>
          <button className="btn small ghost" onClick={onClose} aria-label="閉じる">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** 確認ダイアログ（window.confirm は埋め込み表示で使えないことがあるため使わない） */
let askHook: ((msg: string, ok: string) => Promise<boolean>) | null = null;
export function setAskHook(h: typeof askHook) {
  askHook = h;
}
export function ask(msg: string, ok = 'OK'): Promise<boolean> {
  return askHook ? askHook(msg, ok) : Promise.resolve(false);
}

export function fmtBytes(n: number): string {
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'GB';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'MB';
  if (n >= 1e3) return Math.round(n / 1e3) + 'KB';
  return n + 'B';
}

/** ダウンロード。共有シートが使える端末では共有も選べる */
export async function saveFile(blob: Blob, name: string, preferShare = false) {
  const file = new File([blob], name, { type: blob.type });
  const nav: any = navigator;
  if (preferShare && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: name });
      return;
    } catch (e: any) {
      if (e?.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  toast('ダウンロードを開始しました。保存できたかはファイルアプリで確認してください');
}

export function canShareFiles(): boolean {
  try {
    const nav: any = navigator;
    return !!nav.canShare?.({ files: [new File([new Uint8Array(1)], 'x.zip', { type: 'application/zip' })] });
  } catch {
    return false;
  }
}

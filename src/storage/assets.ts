// 素材の読み込み検査。画像の判定・上限は作品紹介画像工房 storage.ts の prepare() を移植・改変（docs/REUSE.md）。
// 素材は端末内で処理し、外部へ送信しない。
import { sha256 } from './bundle';
import type { AssetRef, MaterialType } from '../model/types';

export const ASSET_LIMITS = {
  imageBytes: 20e6,
  imagePixels: 25e6,
  imageLongSide: 16384,
  audioBytes: 30e6,
  audioSeconds: 600,
  thumbLongSide: 512,
};

export interface PreparedAsset {
  ref: AssetRef;
  blob: Blob;
  thumb?: Blob;
}

function sniffImage(h: Uint8Array): string | null {
  const sig = String.fromCharCode(...h.slice(0, 12));
  if (sig.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (sig.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (sig.startsWith('RIFF') && sig.endsWith('WEBP')) return 'image/webp';
  if (/^GIF8[79]a/.test(sig)) return 'image/gif';
  return null;
}

function isHeic(h: Uint8Array): boolean {
  const s = String.fromCharCode(...h.slice(4, 12));
  return s.startsWith('ftyp') && /heic|heix|hevc|mif1|msf1/.test(s.slice(4));
}

export function sniffAudio(h: Uint8Array): { mime: string; ext: string } | null {
  const sig = String.fromCharCode(...h.slice(0, 12));
  if (sig.startsWith('ID3') || (h[0] === 0xff && (h[1] & 0xe0) === 0xe0 && (h[1] & 0x06) !== 0)) return { mime: 'audio/mpeg', ext: 'mp3' };
  if (sig.startsWith('RIFF') && sig.slice(8, 12) === 'WAVE') return { mime: 'audio/wav', ext: 'wav' };
  if (sig.slice(4, 8) === 'ftyp') return { mime: 'audio/mp4', ext: 'm4a' };
  if (sig.startsWith('OggS')) return { mime: 'audio/ogg', ext: 'ogg' };
  if (sig.startsWith('fLaC')) return { mime: 'audio/flac', ext: 'flac' };
  return null;
}

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };

async function decodeImage(blob: Blob): Promise<{ w: number; h: number; bitmap?: ImageBitmap; img?: HTMLImageElement }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      return { w: bitmap.width, h: bitmap.height, bitmap };
    } catch {
      /* 下の方法で試す */
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { w: img.naturalWidth, h: img.naturalHeight, img };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function makeThumb(src: CanvasImageSource, w: number, h: number): Promise<Blob | undefined> {
  const k = Math.min(1, ASSET_LIMITS.thumbLongSide / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * k));
  const ch = Math.max(1, Math.round(h * k));
  const c = document.createElement('canvas');
  c.width = cw;
  c.height = ch;
  const ctx = c.getContext('2d');
  if (!ctx) return undefined;
  ctx.drawImage(src, 0, 0, cw, ch);
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
  c.width = c.height = 0;
  return blob ?? undefined;
}

/** 読み込み済みの画像 Blob からサムネイルを作る（ZIP読み込み時） */
export async function makeThumbFromBlob(blob: Blob): Promise<Blob | undefined> {
  try {
    const d = await decodeImage(blob);
    const t = await makeThumb((d.bitmap ?? d.img)!, d.w, d.h);
    d.bitmap?.close();
    return t;
  } catch {
    return undefined;
  }
}

export async function prepareImage(file: Blob, name: string, type: MaterialType = 'other'): Promise<PreparedAsset> {
  if (!file.size) throw new Error('空のファイルです');
  if (file.size > ASSET_LIMITS.imageBytes) throw new Error('画像は20MB以下にしてください');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isHeic(bytes)) throw new Error('HEIC形式は読み込めません。写真アプリで「書き出し」や共有からJPEGで保存し直してから選んでください');
  const mime = sniffImage(bytes);
  if (!mime) throw new Error('PNG・JPEG・WebP・GIFの画像を選んでください');
  const blob = file.type === mime ? file : new Blob([bytes], { type: mime });
  let d: Awaited<ReturnType<typeof decodeImage>>;
  try {
    d = await decodeImage(blob);
  } catch {
    throw new Error('画像を読み込めませんでした');
  }
  if (!d.w || !d.h || d.w * d.h > ASSET_LIMITS.imagePixels || Math.max(d.w, d.h) > ASSET_LIMITS.imageLongSide)
    throw new Error('画像は2500万画素・長辺16384px以内にしてください');
  const thumb = await makeThumb((d.bitmap ?? d.img)!, d.w, d.h);
  d.bitmap?.close();
  const hash = await sha256(bytes);
  return {
    blob,
    thumb,
    ref: {
      id: 'img_' + hash,
      kind: 'image',
      name: name.slice(0, 150),
      mime,
      ext: EXT[mime],
      bytes: blob.size,
      width: d.w,
      height: d.h,
      type,
      attrs: {},
      usage: type === 'three_view' || type === 'storyboard' ? 'design_only' : 'generation',
      addedAt: new Date().toISOString(),
    },
  };
}

function audioDuration(blob: Blob): Promise<number> {
  return new Promise((ok, fail) => {
    const a = document.createElement('audio');
    const url = URL.createObjectURL(blob);
    const cleanup = () => URL.revokeObjectURL(url);
    a.preload = 'metadata';
    a.onloadedmetadata = () => {
      const d = a.duration;
      cleanup();
      if (!isFinite(d) || d <= 0) fail(new Error('楽曲の長さを読み取れませんでした'));
      else ok(d);
    };
    a.onerror = () => {
      cleanup();
      fail(new Error('この端末では再生できない形式です。MP3・M4A・WAVを推奨します'));
    };
    a.src = url;
  });
}

export async function prepareAudio(file: Blob, name: string): Promise<PreparedAsset> {
  if (!file.size) throw new Error('空のファイルです');
  if (file.size > ASSET_LIMITS.audioBytes) throw new Error('楽曲は30MB以下にしてください');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniffAudio(bytes);
  if (!kind) throw new Error('MP3・M4A・WAV・OGG・FLACの楽曲を選んでください');
  const blob = file.type === kind.mime ? file : new Blob([bytes], { type: kind.mime });
  const durationSec = await audioDuration(blob);
  if (durationSec > ASSET_LIMITS.audioSeconds) throw new Error('楽曲は10分以内にしてください');
  const hash = await sha256(bytes);
  return {
    blob,
    ref: {
      id: 'aud_' + hash,
      kind: 'audio',
      name: name.slice(0, 150),
      mime: kind.mime,
      ext: kind.ext,
      bytes: blob.size,
      durationSec: Math.round(durationSec * 1000) / 1000,
      type: 'other',
      attrs: {},
      usage: 'generation',
      addedAt: new Date().toISOString(),
    },
  };
}

/** ZIPに入れるASCIIのファイル名（設計書10章）。元名の英数字だけを残す */
export function asciiName(base: string, max = 40): string {
  const stem = base.replace(/\.[^.]*$/, '');
  const a = stem
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, max);
  return a || 'file';
}

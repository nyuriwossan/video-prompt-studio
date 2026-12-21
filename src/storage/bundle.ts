// ZIP の作成と厳格な読み込み検査。
// 作品紹介画像工房 src/editor/bundle.ts（feature/phase-9-quality-release c5cd38a）を移植・改変（docs/REUSE.md）。
// 受け付けるのは工房が作る形式（無圧縮・拡張フィールドなし・許可したパスのみ）だけで、任意のZIPは扱わない。
import { zipSync, strFromU8 } from 'fflate';

export type Files = Record<string, Uint8Array>;

export const ZIP_LIMITS = {
  /** 読み込める ZIP 全体 */
  zipBytes: 160e6,
  /** 1ファイル */
  fileBytes: 40e6,
  /** 項目数 */
  entries: 3000,
};

export const ALLOWED_PATH =
  /^(project\.json|manifest\.json|backup\.json|README\.md|instruction\.md|prompts\/[a-z0-9_]{1,60}\.md|edit\/[a-z0-9_]{1,60}\.(md|csv)|materials\/[A-Za-z0-9._-]{1,160}|parts\/part_[0-9]{2}_of_[0-9]{2}\.md)$/;

export async function sha256(bytes: Uint8Array | ArrayBuffer): Promise<string> {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const d = await crypto.subtle.digest('SHA-256', new Uint8Array(buf));
  return Array.from(new Uint8Array(d), (n) => n.toString(16).padStart(2, '0')).join('');
}

export function pack(files: Files): Blob {
  for (const p of Object.keys(files)) if (!ALLOWED_PATH.test(p)) throw new Error(`ZIPに入れられない名前です：${p}`);
  const data = zipSync(files, { level: 0 });
  if (data.length > ZIP_LIMITS.zipBytes) throw new Error('ZIPが160MBを超えます。楽曲を含めない・使う素材だけにする・分割する、のいずれかを選んでください');
  return new Blob([new Uint8Array(data)], { type: 'application/zip' });
}

/** ZIP の構造を検査して中身を返す。1つでも不正があれば例外（何も取り込まない） */
export async function unpack(file: Blob): Promise<Files> {
  if (file.size > ZIP_LIMITS.zipBytes) throw new Error('ZIPの容量が上限（160MB）を超えています');
  const data = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const u = (i: number) => view.getUint32(i, true);
  const s = (i: number) => view.getUint16(i, true);
  const end = data.length - 22;
  const check = (ok: boolean, why = '形式') => {
    if (!ok) throw new Error(`このZIPは工房の形式ではないか、壊れています（${why}）`);
  };
  check(end > 0 && u(end) === 0x06054b50 && !s(end + 20) && !u(end + 4) && s(end + 8) === s(end + 10) && s(end + 10) <= ZIP_LIMITS.entries, '終端');
  const first = u(end + 16);
  const files: Files = Object.create(null);
  let local = 0;
  let dir = first;
  for (let i = 0; i < s(end + 10); i++) {
    check(dir + 46 <= data.length && local + 30 <= data.length, '範囲');
    const size = u(dir + 20);
    const n = s(dir + 28);
    const path = strFromU8(data.subarray(dir + 46, dir + 46 + n));
    check(
      u(dir) === 0x02014b50 &&
        u(local) === 0x04034b50 &&
        u(dir + 42) === local &&
        u(dir + 8) === 0 &&
        u(local + 6) === 0 &&
        !s(dir + 30) &&
        !s(dir + 32) &&
        !s(local + 28) &&
        s(local + 26) === n &&
        path === strFromU8(data.subarray(local + 30, local + 30 + n)),
      'ヘッダー',
    );
    check(!files[path] && ALLOWED_PATH.test(path), `パス ${path}`);
    check(size === u(dir + 24) && size === u(local + 18) && size === u(local + 22) && size <= ZIP_LIMITS.fileBytes, 'サイズ');
    local += 30 + n;
    check(local + size <= data.length, '範囲');
    const bytes = data.subarray(local, local + size);
    let crc = -1;
    for (const x of bytes) {
      crc ^= x;
      for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    check(~crc >>> 0 === u(dir + 16) && u(dir + 16) === u(local - n - 16), 'CRC');
    files[path] = bytes.slice();
    local += size;
    dir += 46 + n;
  }
  check(local === first && dir === end && first + u(end + 12) === end, '目録');
  return files;
}

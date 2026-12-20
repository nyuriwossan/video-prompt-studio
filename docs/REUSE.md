# 既存工房からの再利用（Phase 1）

既存の工房のリポジトリには一切変更を加えていません。必要な部分だけを、この工房のコードとして写し、改変しています。

| 移植先 | 元 | 元の場所（確認したコミット） | 主な改変 |
|---|---|---|---|
| `src/storage/bundle.ts` | 作品紹介画像工房（story-showcase-studio） | `src/storage/bundle.ts`（c5cd38a） | 許可するパスの正規表現・上限値をこの工房向けに変更。STORE（無圧縮）のみ |
| `src/storage/db.ts` の構成 | 作品紹介画像工房 | IndexedDB の保存処理 | DB名を `video-prompt-studio:{環境}:v1` に変更。revision による別タブとの競合検出を追加 |
| `src/store.ts` | 音楽プロンプト工房（music-prompt-studio） | `src/store/store.ts`（useSyncExternalStore＋スナップショット式Undo） | 保存先を localStorage から IndexedDB に変更。自動保存（600ms・最大2秒） |
| `data/source/*` | 調査ZIP（2026-12-20）・Muse技術補足（2026-12-21） | 研究資料 | 原文のまま保管。アプリ用の値は `data/overlay/*` で上書きし、`scripts/build-data.mjs` で合成 |

## 依存ライブラリのライセンス

| ライブラリ | ライセンス | 用途 |
|---|---|---|
| react / react-dom | MIT | 画面 |
| fflate | MIT | ZIPの作成・読み込み |
| zod | MIT | 読み込んだJSONの検証 |

開発用（配布物には含まれない）：vite・@vitejs/plugin-react・typescript・vitest・@playwright/test・fake-indexeddb・jsdom（いずれも MIT または Apache-2.0）。

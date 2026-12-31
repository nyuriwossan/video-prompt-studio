# 動画プロンプト工房（Video Prompt Studio）

> あなたの世界を、動き出す物語に。

オリジナルキャラクター・イラスト・楽曲から、SNS宣伝用の短い動画（20〜60秒）を外部の生成AIで作るための「設計図」と「指示書」を作る、無料の静的Webアプリです。動画の生成そのものは Muse・PIXAI などの外部サービスで行います。

- APIキー・アカウント登録は不要です。
- 画像・楽曲・プロジェクトは、使っている端末のブラウザの中（IndexedDB）にだけ保存し、外部には送信しません。
- 外部サービスの仕様は変わります。工房が示す仕様には根拠の区分（公式・実験・未確認など）と調査日を付けています。「未確認」の項目に推測の値は入れていません。
- 生成結果（動き・キャラクターの一貫性・音との同期）は保証できません。

## 公開URL

- 検証版：https://nyuriwossan.github.io/video-prompt-studio/staging/
- 本番：v1.0.0 の公開時に https://nyuriwossan.github.io/video-prompt-studio/

## 開発

```sh
npm ci
npm run dev            # 開発サーバー
npm test               # 単体テスト（Vitest）
npm run build          # 本番ビルド → dist/
npm run build:staging  # 検証版ビルド → dist-staging/（/staging/ に配置）
npx playwright test    # ブラウザテスト（インストール済みの Google Chrome を使用）
```

`npm run data` は `data/source`（調査資料・原文のまま）と `data/overlay`（アプリ用の値）から `public/data/*.json` を作り、整合性を検査します（結果は `reports/data-validation.md`）。

## 配置

`main` は本番（gh-pages のルート）、`develop` は検証版（gh-pages の `staging/`）に配置されます。本番と検証版は保存領域（IndexedDB・localStorage・Cache Storage）の名前がすべて異なり、同じ github.io 上の他の工房のデータにも触れません。

## 依存ライブラリと再利用

依存ライブラリと、既存工房から写したコードについては `docs/REUSE.md` を参照してください。

## 利用条件

- 個人・商用を問わず無料で利用できます。
- 通常の操作で得たプロンプト・文章等の出力物は、自由に編集・加工・公開・配布・再配布・販売・商用利用できます。出力物をもとに制作した作品も公開・販売できます。
- 利用報告・許可申請・クレジット表記は不要です。
- ツールの紹介・公式URLの共有は自由です。
- ツール本体の無断改変・転載・再配布・販売・有料提供、ソースコードの無断転用、内蔵辞書やデータベースの一括抽出・無断転載・転用、内蔵画像・デザイン素材等の無断転用は禁止します。

既存の許諾や第三者の権利・ライセンスについては、それぞれの条件に従ってください。詳細は [LICENSE](./LICENSE) を参照してください。

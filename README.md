このアプリは実験中です。生成AIを使用しています。

# document-diff-hikaku — GitHub風 Word 差分ビューア

2つの Word (`.docx`) ファイルを比較し、**GitHub の Pull Request Diff のように**差分を表示する完全ローカル動作の Web アプリです。

Word の「変更履歴」を次の版まで承諾できない作業途中のファイルでも、未承諾の変更履歴（`w:ins` / `w:del`）を自動認識して実差分を確認できます。

## 主な機能

- **完全ローカル完結**: ファイルはブラウザ内のみで解析され、外部サーバーへ一切送信されません
- **GitHub風 Diff UI**: Split（左右並列）/ Unified（統合）表示、ライト/ダークテーマ、変更のない行の折りたたみ（`@@ ... @@`）、前/次の変更ジャンプ
- **Word未承諾の変更履歴に対応**:
  - `現在の表示状態（推奨）`: 未承諾の挿入を反映・削除を除外して比較
  - `変更履歴適用前`: 履歴適用前の状態で比較
  - `履歴マークアップ表示`: `[+挿入+]` / `[-削除-]` 付きで比較
- **日本語に強いインラインハイライト**: `Intl.Segmenter` による単語単位・文字単位の細かい差分ハイライト
- **Word要素を幅広く比較**: 本文（段落・見出し・箇条書き）・表（行/セル単位の差分）・ヘッダー/フッター・コメント（対象箇所付き）・脚注/文末脚注
- **HTMLエクスポート**: Split/Unified切替・テーマ切替付きの単一 `.html` レポートを出力
- **拡張しやすい設計**: `DocumentAdapter` / `DocumentRegistry` により、将来的に Excel (`.xlsx`) や PowerPoint (`.pptx`) のアダプタを追加可能

## 使い方

### 1. そのままブラウザで開く（サーバー不要）

ビルド済みの [dist/index.html](dist/index.html) をダブルクリックしてブラウザ（Chrome / Edge 等）で開くだけで使えます。

### 2. 開発サーバーで起動する

```bash
npm install
npm run dev
```

### 3. テスト・ビルド

```bash
npm test
npm run build
```

## アーキテクチャ（Excel / PowerPoint 拡張向け）

- `src/core/types.ts`: 全形式共通の `NormalizedDocument` / `DocumentSection` / `DocumentBlock` と差分モデル
- `src/core/registry.ts`: 拡張子ごとにアダプタを切り替える `DocumentRegistry`
- `src/core/parsers/docx/`: Word (`.docx`) 用 OpenXML パーサー（`DocxAdapter`）
- `src/core/parsers/index.ts`: アダプタ登録ポイント（将来 `XlsxAdapter`, `PptxAdapter` をここに追加）
- `src/core/diff/`: 日本語対応インライン差分・ブロック/表差分エンジン
- `src/core/export/htmlExporter.ts`: 単一HTMLレポート生成

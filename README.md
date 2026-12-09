<p align="center">
  <img src="docs/brand/hero.png" alt="ai-app-factory — 要件の説明から Web アプリを生成・検証・デプロイする、AI アプリ生産パイプライン" width="100%">
</p>

<p align="center"><b>要件の説明から Web アプリを生成・検証・デプロイする、AI アプリ生産パイプライン</b></p>

<p align="center">
  <a href="https://github.com/Jclaw-AI/ai-app-factory/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Jclaw-AI/ai-app-factory/ci.yml?branch=main&style=for-the-badge&label=CI&labelColor=0A0D14&color=00D2FF"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/License-Apache_2.0-2E5BFF?style=for-the-badge&labelColor=0A0D14"></a>
  <a href="https://apirouter.jp/register?utm_source=githubhttps://apirouter.jp/register?aff=jclawai-ai-app-factory&utm_source=github&utm_medium=readme&utm_campaign=ai-app-factoryutm_medium=readmehttps://apirouter.jp/register?aff=jclawai-ai-app-factory&utm_source=github&utm_medium=readme&utm_campaign=ai-app-factoryutm_campaign=ai-app-factory"><img alt="Powered by APIRouter" src="https://img.shields.io/badge/Powered_by-APIRouter-2E5BFF?style=for-the-badge&labelColor=0A0D14"></a>
  <a href="https://jclawai.net"><img alt="JClawAI" src="https://img.shields.io/badge/JClawAI-open_source-00D2FF?style=for-the-badge&labelColor=0A0D14"></a>
</p>


<p align="center"><b>日本語</b> · <a href="README.en.md">English</a> · <a href="#クイックスタート">クイックスタート</a> · <a href="#セルフホスト">セルフホスト</a> · <a href="https://jclawai.net">jclawai.net</a></p>

「こんなアプリがほしい」という説明文から、**仕様 → 作業計画 → コーディングエージェントによる実装 → 隔離環境での検証 → デプロイ**までを一本のパイプラインで回すツールです。人が確認するのは仕様と完成品だけ。途中の「書く・テストする・直す」はエージェントと検証器のループが受け持ちます。

```text
要件の説明 ──▶ spec ──▶ plan ──▶ new ──▶ build ───────────────────────────▶ deploy
 (日本語の文章)   仕様      作業計画   雛形     ┌ エージェントが実装              Docker + Caddy
                 ▲人が確認                    ├ 検証（型・テスト・ビルド） ← サンドボックス
                                              └ 失敗なら誤りを返して修正 → 通ったらコミット
```

## 特長

- **説明文からアプリへ**：日本語の要件から、機能・画面・データ・受け入れ条件つきの仕様（`spec.json`）を作り、エージェント向けの小さな作業に分けて順に実装します。
- **検証済みのものだけが進む**：各作業のあとに型チェック・テスト・ビルドを実行し、失敗したらエラーをそのままエージェントに返して直させます。通ったら 1 作業 1 コミット。
- **生成コードは隔離して実行**：検証は使い捨ての Docker コンテナで、ネットワークなし・読み取り専用・権限なしで走ります。ホストの環境変数や API キーは中に入りません。
- **エージェントもモデルも選べる**：Claude Code と OpenAI Codex CLI に対応。API は OpenAI / Anthropic 互換ならどこでも使えます。
- **そのまま公開まで**：Docker + Caddy で HTTPS 付きのブルーグリーンデプロイ。1 コマンドで前のバージョンに戻せます。

## 技術的なポイント

- **構造化出力を自前で検証して直させる**：仕様と計画は JSON Schema で定義し、OpenAI 互換は `json_schema`（strict）、Anthropic 互換は「強制ツール呼び出し」で受け取ります。返ってきた JSON はローカルでも同じスキーマと業務ルール（`must` 機能が 1 つ以上ある、ID の重複がない、依存は前の作業だけを指す、など）で検査し、問題点の一覧をモデルに返して修正させます。SDK に頼らず `fetch` だけで書いているので、互換 API の差に強く、ランタイム依存はゼロです。
- **サンドボックスの隔離をテストで固定**：検証用コンテナの `docker run` 引数は純粋関数で組み立て、`--network none`・`--read-only`・`--cap-drop ALL`・`no-new-privileges`・メモリ / CPU / プロセス数の上限・ホスト環境の非継承をユニットテストで保証しています。依存のインストールだけがネットワークを使い、`node_modules` はプロジェクトごとの Docker ボリュームに置くので、macOS と Linux のバイナリが混ざりません。
- **止まるべきときに止まるループ**：修正回数の上限、2 回続けて何も変更しないエージェントの検知、コスト上限（USD）を持ち、状態は毎ステップ `state.json` に保存します。中断しても続きから再開でき、失敗した作業の変更は消さずに残して人に渡します。
- **トラフィックは健康なコンテナにしか流さない**：デプロイは新しいコンテナを立てて応答を確認してから Caddy の向き先を切り替え、古いコンテナを消します。応答しなければ切り替えずに新コンテナを捨てるので、壊れたリリースが公開されることはありません。アプリのコンテナも読み取り専用・権限なしで動きます。
- **雛形はエージェントのための説明書つき**：生成されるアプリ（Vite + React + TypeScript）は `AGENTS.md` に構成・UI 文言・アクセシビリティ・禁止事項を持ち、計画とエージェントの両方がそれを読みます。仕様の値は HTML / JSON それぞれに合わせてエスケープして埋め込みます。

## クイックスタート

必要なもの：Node.js 22.18 以上、Git、Docker（検証とデプロイ用）、そして [Claude Code](https://docs.anthropic.com/en/docs/claude-code) か [Codex CLI](https://github.com/openai/codex) のどちらか。

```bash
git clone https://github.com/Jclaw-AI/ai-app-factory.git
cd ai-app-factory
npm install
cp .env.example .env   # API キーを設定

# 1. 要件の説明から仕様を作る → runs/<slug>/spec.json を確認・編集
node src/cli.ts spec --file examples/kakeibo.ja.md --slug kakeibo-note

# 2. 作業計画を作る → runs/<slug>/tasks.json
node src/cli.ts plan runs/kakeibo-note

# 3. 雛形からアプリを作る（apps/<slug>、独立した Git リポジトリ）
node src/cli.ts new runs/kakeibo-note

# 4. エージェントに実装させる（検証は Docker サンドボックスで実行）
node src/cli.ts build runs/kakeibo-note --budget 10

# 5. 手元で確認
cd apps/kakeibo-note && npm run dev
```

モデルを呼ばずに流れだけ試すときは `--agent mock` を使います。`build` は途中で止めても、もう一度実行すれば続きから再開します。

| コマンド | すること |
|---|---|
| `aaf spec "<説明>"` / `--file <md>` | 要件の説明 → 仕様と必要な共通機能（ログイン・共有・ファイル・AI） |
| `aaf plan <runDir>` / `--change "<変更>"` | 仕様 → 作業計画。`--change` で既存アプリへの差分だけを計画 |
| `aaf new <runDir>` | 雛形からアプリを作成し、最初のコミットまで |
| `aaf build <runDir>` | 実装 → 検証 → 修正のループ。`--agent` `--sandbox` `--max-tasks` `--budget` |
| `aaf validate <appDir>` | 検証だけを実行 |
| `aaf deploy <appDir> --host <ドメイン>` | ブルーグリーンデプロイ |
| `aaf rollback <slug>` | 前のバージョンに戻す |

（`aaf` は `node src/cli.ts` のことです。`npm link` すると `aaf` で呼べます。）

## API の設定

OpenAI 互換 API と Anthropic 互換 API のどちらでも動きます。`.env` で接続先を切り替えてください。

| 変数 | 説明 | 既定値 |
|---|---|---|
| `ANTHROPIC_API_KEY` / `ANTHROPIC_BASE_URL` | Anthropic 互換 API のキーと接続先（仕様・計画、Claude Code） | `https://apirouter.jp` |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` | OpenAI 互換 API のキーと接続先（仕様・計画、Codex） | `https://apirouter.jp/v1` |
| `AAF_LLM` / `AAF_MODEL` | 仕様・計画に使う API の種類とモデル ID | キーがある方 / `claude-sonnet-5-5` |
| `AAF_AGENT` / `AAF_AGENT_MODEL` | `claude-code`・`codex`・`mock` とそのモデル | キーがある方 |
| `AAF_SANDBOX` / `AAF_SANDBOX_IMAGE` | 検証の実行場所（`docker` か `local`）とイメージ | `docker` / `node:22-bookworm-slim` |

公式 API を使うなら `ANTHROPIC_BASE_URL=https://api.anthropic.com`、`OPENAI_BASE_URL=https://api.openai.com/v1` のように書き換えるだけです。ローカル LLM など、ほかの互換サービスも同じように指定できます。

## Powered by APIRouter

このリポジトリの開発・テスト・デモで使っている AI API は、すべて [APIRouter](https://apirouter.jp/register?utm_source=github&utm_medium=readme&utm_campaign=ai-app-factory) が提供しています。仕様づくりと計画の言語モデル、Claude Code と Codex によるコーディングを、1 つのキーでまとめて呼び出せます。OpenAI 形式と Anthropic 形式の両方に対応しています。

APIRouter は JClawAI を運営するチームが提供しているサービスです。ai-app-factory 自体は OpenAI / Anthropic 互換の API ならどれでも動くので、公式 API やほかの互換サービスもそのまま使えます。

## セルフホスト

1 台の Linux サーバー（Docker が入ったもの）で、生成したアプリを HTTPS 付きで公開できます。

```bash
# サーバーで一度だけ：入口になる Caddy を起動（80/443 を使います）
docker compose -f infra/compose.yaml up -d

# DNS でドメイン（例 kakeibo.example.com）をこのサーバーに向けてから
node src/cli.ts deploy apps/kakeibo-note --host kakeibo.example.com
node src/cli.ts rollback kakeibo-note        # 1 つ前に戻す
```

- 証明書は Caddy が自動で取得・更新します。期限切れの通知がほしいときは `infra/Caddyfile` に `email` を書いてください。
- サイトの設定は `infra/sites/<slug>.caddy`、デプロイ記録は `infra/state/<slug>.json` に保存されます（どちらも Git には入りません）。
- アプリのコンテナは読み取り専用・権限なし・メモリ 256MB / CPU 0.5 で動きます。値は `DockerCaddyDeployer` のオプションで変えられます。
- macOS の colima や Docker Desktop で検証を動かすときは、プロジェクトのディレクトリが VM と共有されている必要があります（colima の既定はホームディレクトリのみ）。

## セキュリティについて

生成されたコードは信頼できないものとして扱います。検証はサンドボックスで実行し、`--sandbox local` は自分で読んだコードにだけ使ってください。

- コーディングエージェント自体はホスト上で動きます。Claude Code は使えるツールを絞り（ファイル操作と npm・node だけ、`git push` なし）、Codex は自身のサンドボックス（`workspace-write`）を有効にしたまま起動します。より強く分けたい場合は、このリポジトリごとコンテナや専用の VM で動かしてください。
- `npm install` のステップだけはパッケージレジストリに出るためネットワークを使います。依存パッケージ自体の安全性はこのツールでは保証しません。
- コンテナはホストのカーネルを共有します。悪意あるコードに対する強い多重テナント分離を約束するものではありません。

脆弱性の報告は [SECURITY.md](SECURITY.md) をご覧ください。

## 開発

```bash
npm install
npm run typecheck
npm test          # API キーも Docker も不要（モデル呼び出しはすべてスタブ）
```

構成とデータの流れは [docs/architecture.md](docs/architecture.md) にまとめています。

## コントリビュート

Issue や Pull Request を歓迎します。[CONTRIBUTING.md](CONTRIBUTING.md) をご覧ください。
質問や雑談は [JClawAI コミュニティ](https://jclawai.net) へどうぞ。

## ライセンス

[Apache-2.0](LICENSE)

---

<a href="https://jclawai.net">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logotype-dark-bg.svg">
    <img alt="JClawAI" src="docs/brand/logotype.svg" width="140">
  </picture>
</a>

JClawAI は、日本の AI 開発者とアプリ開発者のためのオープンソースコミュニティです。現場で使っているツールを、そのまま公開しています。 → [jclawai.net](https://jclawai.net)

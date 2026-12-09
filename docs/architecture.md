# アーキテクチャ / Architecture

ai-app-factory は「要件の説明 → 動くアプリ」を、人が確認しやすい段階に分けて進めます。各段階の出力はファイルなので、途中で読んだり直したりできます。

## 段階とファイル

| 段階 | 入力 | 出力 | モジュール |
|---|---|---|---|
| spec | 要件の説明（テキスト） | `runs/<slug>/spec.json`, `capabilities.json` | `src/spec.ts`, `src/capabilities.ts` |
| plan | `spec.json` + 雛形の `AGENTS.md` | `runs/<slug>/tasks.json` | `src/planner.ts` |
| new | `spec.json` | `apps/<slug>/`（独立した Git リポジトリ） | `src/scaffold.ts`, `templates/web-app/` |
| build | `tasks.json` | 作業ごとのコミット, `runs/<slug>/state.json`, `logs/` | `src/orchestrator.ts`, `src/agents/`, `src/validators.ts`, `src/sandbox.ts` |
| deploy | `apps/<slug>/Dockerfile` | 稼働中のコンテナ, `infra/sites/<slug>.caddy`, `infra/state/<slug>.json` | `src/deploy/docker-caddy.ts` |

## 言語モデルの呼び出し（`src/llm.ts`）

- 1 つの関数 `structured()` が、OpenAI 互換（`/chat/completions` + `json_schema` strict）と Anthropic 互換（`/v1/messages` + 強制ツール呼び出し）の両方を扱います。
- スキーマは `src/schema.ts` の小さなビルダーで書きます。strict モードの条件（全プロパティ必須、追加プロパティなし）を満たし、同じ定義でローカル検証もできます。
- 失敗の扱いは 2 種類です。HTTP 429 / 5xx とネットワークエラーは指数バックオフで再試行。スキーマ違反や業務ルール違反は、問題点の一覧を会話に足してモデルに直させます（既定 2 回）。

## build のループ（`src/orchestrator.ts`）

```text
while 実行できる作業がある（依存がすべて完了）:
  for round in 0..maxRepairRounds:
    予算を超えていたら停止
    snapshot = 作業ツリーのハッシュ
    エージェントに依頼（前回の検証エラーがあれば添える）
    変更がなければ記録（2 回続いたら停止）
    検証（install → typecheck → lint → test → build → e2e、最初の失敗で止める）
    通ったら break
  通った → git commit、state.json を更新
  通らない → state.failed に理由を書いて停止（変更は残す）
```

- 作業の順序は計画の段階で「依存は前の作業だけ」と検査済みなので、そのまま上から実行できます。
- `state.json` に作業リストごと保存するため、計画ファイルを書き換えても実行中の build には影響しません。

## サンドボックス（`src/sandbox.ts`）

検証の各ステップは新しいコンテナで実行します。

| 項目 | 設定 |
|---|---|
| ネットワーク | `none`（依存のインストールだけ `bridge`） |
| ファイルシステム | ルートは読み取り専用。書けるのは `/tmp`（tmpfs）、プロジェクト（`/work`）、`node_modules` ボリューム |
| 権限 | `--cap-drop ALL`、`no-new-privileges`、ホストと同じ uid の非 root ユーザー |
| 資源 | メモリ 2GB（スワップなし）、CPU 2、プロセス 512、ステップごとのタイムアウト |
| 環境変数 | ホストからは引き継がない。`KEY` `TOKEN` `SECRET` などを含む名前は渡そうとするとエラー |

## デプロイ（`src/deploy/docker-caddy.ts`）

1. `docker build` でイメージを作る（タグは時刻ベース）
2. 新しいコンテナを起動（読み取り専用、権限なし、256MB / 0.5 CPU）
3. コンテナ内から `http://127.0.0.1:8080/` が応答するまで待つ。応答しなければ新コンテナを消して終了
4. Caddy のサイト設定を新コンテナに向けて `caddy reload`
5. 古いコンテナを削除し、`current` / `previous` を記録

`rollback` は `previous` のイメージで 2〜5 を行います。

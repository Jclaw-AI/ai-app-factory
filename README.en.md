<p align="center">
  <img src="docs/brand/hero.png" alt="ai-app-factory — An AI app production pipeline: turn a plain-language requirement into a validated, deployable web app." width="100%">
</p>

<p align="center"><b>An AI app production pipeline: turn a plain-language requirement into a validated, deployable web app.</b></p>

<p align="center">
  <a href="https://github.com/Jclaw-AI/ai-app-factory/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Jclaw-AI/ai-app-factory/ci.yml?branch=main&style=for-the-badge&label=CI&labelColor=0A0D14&color=00D2FF"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/License-Apache_2.0-2E5BFF?style=for-the-badge&labelColor=0A0D14"></a>
  <a href="https://apirouter.jp/register?utm_source=githubhttps://apirouter.jp/register?aff=jclawai-ai-app-factory&utm_source=github&utm_medium=readme&utm_campaign=ai-app-factoryutm_medium=readmehttps://apirouter.jp/register?aff=jclawai-ai-app-factory&utm_source=github&utm_medium=readme&utm_campaign=ai-app-factoryutm_campaign=ai-app-factory"><img alt="Powered by APIRouter" src="https://img.shields.io/badge/Powered_by-APIRouter-2E5BFF?style=for-the-badge&labelColor=0A0D14"></a>
  <a href="https://jclawai.net"><img alt="JClawAI" src="https://img.shields.io/badge/JClawAI-open_source-00D2FF?style=for-the-badge&labelColor=0A0D14"></a>
</p>


<p align="center"><a href="README.md">日本語</a> · <b>English</b> · <a href="#quick-start">Quick start</a> · <a href="#self-hosting">Self-hosting</a> · <a href="https://jclawai.net">jclawai.net</a></p>

ai-app-factory takes a plain-language description of the app you want and runs it through one pipeline: **spec → task plan → implementation by a coding agent → validation in an isolated sandbox → deployment**. People review the spec and the finished app; the write–test–fix loop in between is handled by the agent and the validators.

```text
requirement ──▶ spec ──▶ plan ──▶ new ──▶ build ──────────────────────────────▶ deploy
 (plain text)   spec      tasks   scaffold  ┌ agent implements a task          Docker + Caddy
               ▲human review                ├ validate (types, tests, build) ← sandbox
                                            └ failed? errors go back to the agent → passed: commit
```

## Features

- **From a description to an app**: turns a requirement (Japanese or English) into a spec with features, screens, data and acceptance criteria (`spec.json`), splits it into small agent-sized tasks and implements them in order.
- **Only validated work moves forward**: after each task it runs type checks, tests and the build; failures are fed straight back to the agent to fix. One commit per passing task.
- **Generated code runs isolated**: validation runs in a disposable Docker container with no network, a read-only filesystem and no capabilities. Host environment variables and API keys never get in.
- **Choose your agent and model**: works with Claude Code and the OpenAI Codex CLI, and with any OpenAI- or Anthropic-compatible API.
- **All the way to production**: blue/green deploys with Docker + Caddy and automatic HTTPS, with one-command rollback.

## Under the hood

- **Structured output, checked and repaired locally**: specs and plans are JSON Schemas, requested with `json_schema` (strict) on OpenAI-compatible APIs and with a forced tool call on Anthropic-compatible ones. Every response is checked against the same schema plus business rules (at least one `must` feature, unique IDs, dependencies only on earlier tasks, ...), and the list of problems is sent back to the model for a fix. It is plain `fetch`, no SDKs: robust against differences between compatible APIs, and zero runtime dependencies.
- **Sandbox isolation pinned by tests**: the `docker run` arguments for validation are built by a pure function, and unit tests guarantee `--network none`, `--read-only`, `--cap-drop ALL`, `no-new-privileges`, memory/CPU/process limits and no inherited host environment. Only dependency installation gets a network, and `node_modules` lives in a per-project Docker volume so macOS and Linux binaries never mix.
- **A loop that knows when to stop**: a repair-round limit, detection of an agent that changes nothing twice in a row, and a USD cost budget. State is saved to `state.json` after every step, so an interrupted run resumes where it left off, and a failed task's edits are kept for a human.
- **Traffic only goes to healthy containers**: a deploy starts the new container, waits for it to answer, then switches Caddy and removes the old one. If it never answers, traffic never moves and the new container is discarded. App containers run read-only and without capabilities too.
- **A template with instructions for agents**: generated apps (Vite + React + TypeScript) ship an `AGENTS.md` covering layout, UI copy, accessibility and don'ts, read by both the planner and the agent. Spec values are escaped for HTML and JSON before they are filled in.

## Quick start

Requirements: Node.js 22.18+, Git, Docker (for validation and deployment), and either [Claude Code](https://docs.anthropic.com/en/docs/claude-code) or the [Codex CLI](https://github.com/openai/codex).

```bash
git clone https://github.com/Jclaw-AI/ai-app-factory.git
cd ai-app-factory
npm install
cp .env.example .env   # set your API key

# 1. Requirement -> spec. Review and edit runs/<slug>/spec.json
node src/cli.ts spec --file examples/kakeibo.ja.md --slug kakeibo-note

# 2. Spec -> task plan (runs/<slug>/tasks.json)
node src/cli.ts plan runs/kakeibo-note

# 3. Scaffold the app (apps/<slug>, its own Git repository)
node src/cli.ts new runs/kakeibo-note

# 4. Let the agent build it (validation runs in the Docker sandbox)
node src/cli.ts build runs/kakeibo-note --budget 10

# 5. Try it
cd apps/kakeibo-note && npm run dev
```

Use `--agent mock` to try the flow without calling any model. `build` can be stopped at any time; run it again to resume.

| Command | What it does |
|---|---|
| `aaf spec "<description>"` / `--file <md>` | Requirement → spec and the shared capabilities it needs (login, sharing, files, AI) |
| `aaf plan <runDir>` / `--change "<change>"` | Spec → task plan. `--change` plans only a change to an existing app |
| `aaf new <runDir>` | Scaffold the app from the template, with a first commit |
| `aaf build <runDir>` | The implement → validate → repair loop. `--agent` `--sandbox` `--max-tasks` `--budget` |
| `aaf validate <appDir>` | Run the validators only |
| `aaf deploy <appDir> --host <domain>` | Blue/green deploy |
| `aaf rollback <slug>` | Go back to the previous release |

(`aaf` means `node src/cli.ts`; after `npm link` you can call it as `aaf`.)

## API configuration

Works with any OpenAI-compatible or Anthropic-compatible API. Choose the endpoint in `.env`.

| Variable | Description | Default |
|---|---|---|
| `ANTHROPIC_API_KEY` / `ANTHROPIC_BASE_URL` | Key and endpoint of an Anthropic-compatible API (spec/plan, Claude Code) | `https://apirouter.jp` |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` | Key and endpoint of an OpenAI-compatible API (spec/plan, Codex) | `https://apirouter.jp/v1` |
| `AAF_LLM` / `AAF_MODEL` | API type and model ID for spec and planning | whichever key is set / `claude-sonnet-5-5` |
| `AAF_AGENT` / `AAF_AGENT_MODEL` | `claude-code`, `codex` or `mock`, and its model | whichever key is set |
| `AAF_SANDBOX` / `AAF_SANDBOX_IMAGE` | Where validation runs (`docker` or `local`) and the image | `docker` / `node:22-bookworm-slim` |

To use the official APIs, set `ANTHROPIC_BASE_URL=https://api.anthropic.com` or `OPENAI_BASE_URL=https://api.openai.com/v1`. Local LLMs and other compatible services work the same way.

## Powered by APIRouter

Every AI API this repository uses in development, testing and demos is provided by [APIRouter](https://apirouter.jp/register?utm_source=github&utm_medium=readme&utm_campaign=ai-app-factory): the language models for specs and planning, and coding with Claude Code and Codex, through one key. Both the OpenAI and the Anthropic formats are supported.

APIRouter is run by the team behind JClawAI. ai-app-factory works with any OpenAI- or Anthropic-compatible API, so official APIs and other compatible services work just as well.

## Self-hosting

One Linux server with Docker is enough to publish generated apps over HTTPS.

```bash
# Once per server: start Caddy as the entry point (uses ports 80/443)
docker compose -f infra/compose.yaml up -d

# Point a domain (e.g. kakeibo.example.com) at the server, then
node src/cli.ts deploy apps/kakeibo-note --host kakeibo.example.com
node src/cli.ts rollback kakeibo-note        # back to the previous release
```

- Caddy obtains and renews certificates automatically. Add `email` to `infra/Caddyfile` if you want expiry notices.
- Site files go to `infra/sites/<slug>.caddy` and deploy records to `infra/state/<slug>.json` (both git-ignored).
- App containers run read-only, without capabilities, with 256 MB of memory and 0.5 CPU. Change the limits through the `DockerCaddyDeployer` options.
- When validating on macOS with colima or Docker Desktop, the project directory must be shared with the VM (colima shares only your home directory by default).

## Security

Generated code is treated as untrusted. Validation runs in the sandbox; use `--sandbox local` only for code you have read.

- The coding agent itself runs on the host. Claude Code gets a narrow tool list (file access plus npm/node, no `git push`), and Codex runs with its own sandbox (`workspace-write`) enabled. For stronger separation, run this repository inside a container or a dedicated VM.
- Only the `npm install` step has network access, to reach the package registry. This tool does not vouch for the dependencies themselves.
- Containers share the host kernel. This is not a promise of strong multi-tenant isolation against malicious code.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Development

```bash
npm install
npm run typecheck
npm test          # no API key and no Docker needed (all model calls are stubbed)
```

The architecture and data flow are described in [docs/architecture.md](docs/architecture.md).

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).
For questions and discussion, join the [JClawAI community](https://jclawai.net).

## License

[Apache-2.0](LICENSE)

---

<a href="https://jclawai.net">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logotype-dark-bg.svg">
    <img alt="JClawAI" src="docs/brand/logotype.svg" width="140">
  </picture>
</a>

JClawAI is an open-source community for AI developers and app builders in Japan. We publish the tools we use in our own work. → [jclawai.net](https://jclawai.net)

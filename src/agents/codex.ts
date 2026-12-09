/**
 * Runs one task with the OpenAI Codex CLI in headless mode (`codex exec --json`).
 * It always uses a custom provider pointing at the configured OpenAI-compatible base URL and key,
 * so it never falls back to a personal Codex login. Codex's own sandbox stays on (workspace-write).
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { run as defaultRun, type Exec } from "../process.ts";
import { describeCodexEvent, jsonLines, type CodexEvent } from "./events.ts";
import type { AgentResult, AgentRunner, AgentTask } from "./types.ts";

export interface CodexOptions {
  bin?: string;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  /** "responses" (default) or "chat", depending on what the endpoint supports. */
  wireApi?: "responses" | "chat";
  sandbox?: "read-only" | "workspace-write";
  exec?: Exec;
}

const quote = (s: string) => JSON.stringify(s);

/** Command-line arguments for one run. Pure. */
export function codexArgs(opts: CodexOptions, cwd: string, lastMessageFile: string, prompt: string): string[] {
  const base = (opts.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
  const args = [
    "exec",
    "--json",
    "-C",
    cwd,
    "-s",
    opts.sandbox ?? "workspace-write",
    "--skip-git-repo-check",
    "-o",
    lastMessageFile,
    "-c",
    "model_provider=aaf",
    "-c",
    `model_providers.aaf.name=${quote("aaf")}`,
    "-c",
    `model_providers.aaf.base_url=${quote(base)}`,
    "-c",
    `model_providers.aaf.env_key=${quote("OPENAI_API_KEY")}`,
    "-c",
    `model_providers.aaf.wire_api=${quote(opts.wireApi ?? "responses")}`,
  ];
  if (opts.model) args.push("-m", opts.model);
  args.push(prompt);
  return args;
}

export class CodexRunner implements AgentRunner {
  readonly name = "codex";
  private readonly opts: CodexOptions;
  constructor(opts: CodexOptions = {}) {
    this.opts = opts;
  }

  async run(task: AgentTask): Promise<AgentResult> {
    const key = this.opts.apiKey ?? process.env.OPENAI_API_KEY;
    if (!key) return { ok: false, summary: "OPENAI_API_KEY is not set" };
    const tmp = mkdtempSync(path.join(tmpdir(), "aaf-codex-"));
    const last = path.join(tmp, "last.md");
    const env: NodeJS.ProcessEnv = { ...process.env, OPENAI_API_KEY: key };
    delete env.CODEX_API_KEY;
    let failure = "";
    const usage = { input: 0, output: 0 };
    const onLine = jsonLines((raw) => {
      const e = raw as CodexEvent;
      if (e.type === "turn.completed" && e.usage) {
        usage.input += e.usage.input_tokens ?? 0;
        usage.output += e.usage.output_tokens ?? 0;
      } else if (e.type === "turn.failed") failure = e.error?.message ?? "turn failed";
      for (const line of describeCodexEvent(e, task.cwd)) task.onActivity?.(line);
    });
    try {
      const r = await (this.opts.exec ?? defaultRun)(this.opts.bin ?? "codex", codexArgs({ ...this.opts, apiKey: key }, task.cwd, last, task.prompt), {
        env,
        timeoutMs: task.timeoutMs ?? 60 * 60_000,
        signal: task.signal,
        onLine: (l, s) => s === "stdout" && onLine(l),
        maxOutput: 20_000,
      });
      let summary = "";
      try {
        summary = readFileSync(last, "utf8").trim();
      } catch {
        /* no final message */
      }
      if (r.timedOut) return { ok: false, summary: "agent timed out and was stopped" };
      if (task.signal?.aborted) return { ok: false, summary: "stopped" };
      const ok = r.code === 0 && !failure;
      return { ok, summary: ok ? summary : failure || r.output.slice(-2000) || summary, inputTokens: usage.input, outputTokens: usage.output };
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
}

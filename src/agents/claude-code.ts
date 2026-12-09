/**
 * Runs one task with Claude Code in headless mode (`claude -p`).
 * Edits are auto-accepted, but tools are limited to file access and the package manager;
 * there is no git push and no arbitrary network tool. The orchestrator commits, not the agent.
 */
import { run as defaultRun, type Exec } from "../process.ts";
import { describeClaudeEvent, jsonLines, type ClaudeEvent } from "./events.ts";
import type { AgentResult, AgentRunner, AgentTask } from "./types.ts";

export const DEFAULT_CLAUDE_TOOLS = [
  "Read",
  "Edit",
  "Write",
  "Glob",
  "Grep",
  "Bash(npm run *)",
  "Bash(npm test*)",
  "Bash(npm install *)",
  "Bash(npx tsc*)",
  "Bash(npx vitest*)",
  "Bash(node *)",
  "Bash(ls *)",
];

export interface ClaudeCodeOptions {
  bin?: string;
  model?: string;
  allowedTools?: string[];
  /** Environment for the agent. Pass ANTHROPIC_BASE_URL / ANTHROPIC_API_KEY here to route through your API. */
  env?: NodeJS.ProcessEnv;
  exec?: Exec;
}

/** Command-line arguments for one run. Pure. */
export function claudeArgs(task: Pick<AgentTask, "prompt" | "maxTurns">, opts: Pick<ClaudeCodeOptions, "model" | "allowedTools"> = {}): string[] {
  const args = [
    "-p",
    task.prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-mode",
    "acceptEdits",
    "--max-turns",
    String(task.maxTurns ?? 60),
    "--allowedTools",
    ...(opts.allowedTools ?? DEFAULT_CLAUDE_TOOLS),
  ];
  if (opts.model) args.push("--model", opts.model);
  return args;
}

interface ResultEvent {
  type: "result";
  is_error?: boolean;
  result?: string;
  total_cost_usd?: number;
  usage?: { input_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number; output_tokens?: number };
}

export class ClaudeCodeRunner implements AgentRunner {
  readonly name = "claude-code";
  private readonly opts: ClaudeCodeOptions;
  constructor(opts: ClaudeCodeOptions = {}) {
    this.opts = opts;
  }

  async run(task: AgentTask): Promise<AgentResult> {
    let result: ResultEvent | undefined;
    const onLine = jsonLines((e) => {
      if (e.type === "result") result = e as unknown as ResultEvent;
      else for (const line of describeClaudeEvent(e as ClaudeEvent, task.cwd)) task.onActivity?.(line);
    });
    const r = await (this.opts.exec ?? defaultRun)(this.opts.bin ?? "claude", claudeArgs(task, this.opts), {
      cwd: task.cwd,
      env: this.opts.env ?? process.env,
      timeoutMs: task.timeoutMs ?? 60 * 60_000,
      signal: task.signal,
      onLine: (l, s) => s === "stdout" && onLine(l),
      maxOutput: 20_000,
    });
    if (r.timedOut) return { ok: false, summary: "agent timed out and was stopped" };
    if (task.signal?.aborted) return { ok: false, summary: "stopped" };
    const res = result as ResultEvent | undefined;
    if (!res) return { ok: false, summary: r.output.slice(-2000) || `claude exited with code ${r.code}` };
    const u = res.usage ?? {};
    return {
      ok: r.code === 0 && !res.is_error,
      summary: res.result ?? "",
      costUsd: res.total_cost_usd,
      inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
      outputTokens: u.output_tokens ?? 0,
    };
  }
}

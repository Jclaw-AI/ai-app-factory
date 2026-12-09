import { DEFAULT_ANTHROPIC_BASE_URL, DEFAULT_OPENAI_BASE_URL, type Env } from "../config.ts";
import { ClaudeCodeRunner } from "./claude-code.ts";
import { CodexRunner } from "./codex.ts";
import { MockRunner } from "./mock.ts";
import type { AgentRunner } from "./types.ts";

export { ClaudeCodeRunner, CodexRunner, MockRunner };
export type { AgentRunner, AgentResult, AgentTask } from "./types.ts";

export const AGENTS = ["claude-code", "codex", "mock"] as const;
export type AgentKind = (typeof AGENTS)[number];

/** Picks the agent kind: AAF_AGENT, else Claude Code if an Anthropic key is set, else Codex if an OpenAI key is set. Pure. */
export function agentKind(env: Env, explicit?: string): AgentKind {
  const k = explicit || env.AAF_AGENT || (env.ANTHROPIC_API_KEY ? "claude-code" : env.OPENAI_API_KEY ? "codex" : "claude-code");
  if (!(AGENTS as readonly string[]).includes(k)) throw new Error(`unknown agent "${k}" (use ${AGENTS.join(", ")})`);
  return k as AgentKind;
}

/**
 * Builds the runner. Both real agents are pointed at the same configurable base URLs as the planner,
 * so a single APIRouter (or any compatible) key covers the whole pipeline.
 */
export function createRunner(env: Env = process.env, explicit?: string): AgentRunner {
  const kind = agentKind(env, explicit);
  const model = env.AAF_AGENT_MODEL || undefined;
  if (kind === "mock") return new MockRunner();
  if (kind === "codex") {
    return new CodexRunner({
      model,
      apiKey: env.OPENAI_API_KEY,
      baseUrl: env.OPENAI_BASE_URL || DEFAULT_OPENAI_BASE_URL,
      wireApi: env.AAF_CODEX_WIRE_API === "chat" ? "chat" : "responses",
    });
  }
  const agentEnv: NodeJS.ProcessEnv = { ...process.env, ...env };
  if (env.ANTHROPIC_API_KEY) agentEnv.ANTHROPIC_BASE_URL = env.ANTHROPIC_BASE_URL || DEFAULT_ANTHROPIC_BASE_URL;
  return new ClaudeCodeRunner({ model, env: agentEnv });
}

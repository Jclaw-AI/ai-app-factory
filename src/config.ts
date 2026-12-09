/**
 * Settings come from environment variables (optionally loaded from a .env file).
 * Any OpenAI- or Anthropic-compatible endpoint works; APIRouter is only the default base URL.
 */
import { existsSync, readFileSync } from "node:fs";

export const DEFAULT_OPENAI_BASE_URL = "https://apirouter.jp/v1";
export const DEFAULT_ANTHROPIC_BASE_URL = "https://apirouter.jp";
export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-5";

export type Env = Record<string, string | undefined>;
export type Provider = "openai" | "anthropic";

export interface LlmConfig {
  provider: Provider;
  baseUrl: string;
  apiKey: string;
  model: string;
}

/** Parses .env text. Values may be wrapped in single or double quotes; `#` starts a comment only at line start. */
export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2] ?? "";
    if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) v = v.slice(1, -1);
    out[m[1] as string] = v;
  }
  return out;
}

/** Loads a .env file into `env` without overriding values that are already set. */
export function loadDotEnv(file: string, env: Env = process.env): void {
  if (!existsSync(file)) return;
  for (const [k, v] of Object.entries(parseDotEnv(readFileSync(file, "utf8")))) {
    if (env[k] == null || env[k] === "") env[k] = v;
  }
}

const trimSlash = (s: string) => s.replace(/\/+$/, "");
const nonEmpty = (s: string | undefined) => (s && s.trim() ? s.trim() : undefined);

/** Decides which LLM endpoint to use for spec / planning calls. Throws a readable error when nothing is configured. */
export function resolveLlm(env: Env = process.env): LlmConfig {
  const explicit = nonEmpty(env.AAF_LLM);
  if (explicit && explicit !== "openai" && explicit !== "anthropic") {
    throw new Error(`AAF_LLM must be "anthropic" or "openai" (got "${explicit}")`);
  }
  const provider: Provider | undefined =
    (explicit as Provider | undefined) ?? (nonEmpty(env.ANTHROPIC_API_KEY) ? "anthropic" : nonEmpty(env.OPENAI_API_KEY) ? "openai" : undefined);
  if (!provider) throw new Error("No API key found. Set ANTHROPIC_API_KEY or OPENAI_API_KEY (see .env.example).");
  if (provider === "anthropic") {
    const apiKey = nonEmpty(env.ANTHROPIC_API_KEY);
    if (!apiKey) throw new Error("AAF_LLM=anthropic but ANTHROPIC_API_KEY is empty");
    return {
      provider,
      apiKey,
      baseUrl: trimSlash(nonEmpty(env.ANTHROPIC_BASE_URL) ?? DEFAULT_ANTHROPIC_BASE_URL),
      model: nonEmpty(env.AAF_MODEL) ?? DEFAULT_ANTHROPIC_MODEL,
    };
  }
  const apiKey = nonEmpty(env.OPENAI_API_KEY);
  if (!apiKey) throw new Error("AAF_LLM=openai but OPENAI_API_KEY is empty");
  const model = nonEmpty(env.AAF_MODEL);
  if (!model) throw new Error("Set AAF_MODEL to the model ID to use with the OpenAI-compatible API");
  return { provider, apiKey, baseUrl: trimSlash(nonEmpty(env.OPENAI_BASE_URL) ?? DEFAULT_OPENAI_BASE_URL), model };
}

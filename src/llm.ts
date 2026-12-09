/**
 * Structured output over plain fetch, for OpenAI- and Anthropic-compatible APIs.
 *
 * - OpenAI-compatible: Chat Completions with `response_format: json_schema` (strict).
 * - Anthropic-compatible: Messages API with one forced tool whose input schema is the output schema.
 *   Forced tool use works on practically every Anthropic-compatible gateway.
 *
 * Whatever comes back is checked locally against the same schema (plus optional semantic checks).
 * If it does not pass, the problems are sent back to the model for a repair round.
 */
import type { LlmConfig } from "./config.ts";
import { check, type JsonSchema } from "./schema.ts";

export interface StructuredRequest<T> {
  /** Schema / tool name: letters, digits, _ and - only. */
  name: string;
  system: string;
  text: string;
  schema: JsonSchema;
  /** Extra checks that a JSON schema cannot express. Return problems; empty means OK. */
  validate?: (value: T) => string[];
  maxTokens?: number;
}

export interface LlmOptions {
  fetch?: typeof fetch;
  /** Retries for transient HTTP / network errors. */
  retries?: number;
  /** Rounds in which invalid output is sent back to the model together with the list of problems. */
  repairs?: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
}

export class LlmError extends Error {
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "LlmError";
    this.status = status;
  }
}

const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504, 529]);
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Turn = { role: "user" | "assistant"; content: string };

export async function structured<T>(cfg: LlmConfig, req: StructuredRequest<T>, opts: LlmOptions = {}): Promise<T> {
  const repairs = opts.repairs ?? 2;
  const turns: Turn[] = [{ role: "user", content: req.text }];
  let lastProblems: string[] = [];
  for (let round = 0; round <= repairs; round++) {
    const raw = await withRetry(() => callOnce(cfg, req, turns, opts), opts);
    const problems = check(req.schema, raw);
    if (!problems.length && req.validate) problems.push(...req.validate(raw as T));
    if (!problems.length) return raw as T;
    lastProblems = problems;
    if (round === repairs) break;
    opts.log?.(`[llm] ${req.name}: ${problems.length} problem(s) in the output, asking for a fix (${round + 1}/${repairs})`);
    turns.push(
      { role: "assistant", content: typeof raw === "string" ? raw : JSON.stringify(raw) },
      { role: "user", content: `The output above has problems. Return the whole corrected object.\n- ${problems.slice(0, 40).join("\n- ")}` },
    );
  }
  throw new LlmError(`${req.name}: output still invalid after ${repairs} repair round(s):\n- ${lastProblems.slice(0, 20).join("\n- ")}`);
}

async function withRetry<T>(fn: () => Promise<T>, opts: LlmOptions): Promise<T> {
  const retries = opts.retries ?? 4;
  const sleep = opts.sleep ?? defaultSleep;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      // HTTP errors carry a status; network errors (TypeError from fetch) do not and are worth retrying.
      const status = e instanceof LlmError ? e.status : undefined;
      const transient = e instanceof LlmError ? status != null && RETRYABLE_STATUS.has(status) : true;
      if (attempt >= retries || !transient) throw e;
      const wait = Math.min(2_000 * 2 ** attempt, 60_000);
      opts.log?.(`[llm] retry ${attempt + 1}/${retries} in ${wait / 1000}s: ${String(e).slice(0, 160)}`);
      await sleep(wait);
    }
  }
}

async function post(f: typeof fetch, url: string, headers: Record<string, string>, body: unknown): Promise<unknown> {
  const res = await f(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new LlmError(`${url} -> HTTP ${res.status}: ${text.slice(0, 500)}`, res.status);
  try {
    return JSON.parse(text);
  } catch {
    throw new LlmError(`${url} returned non-JSON: ${text.slice(0, 200)}`);
  }
}

/** Request body for one call. Exported for tests and for anyone porting to another client. */
export function requestFor(cfg: LlmConfig, req: StructuredRequest<unknown>, turns: Turn[]): { url: string; headers: Record<string, string>; body: unknown } {
  if (cfg.provider === "anthropic") {
    return {
      url: `${cfg.baseUrl}/v1/messages`,
      headers: { "x-api-key": cfg.apiKey, "anthropic-version": "2023-06-01" },
      body: {
        model: cfg.model,
        max_tokens: req.maxTokens ?? 16_000,
        system: req.system,
        messages: turns,
        tools: [{ name: req.name, description: `Return the ${req.name} object.`, input_schema: req.schema }],
        tool_choice: { type: "tool", name: req.name },
      },
    };
  }
  return {
    url: `${cfg.baseUrl}/chat/completions`,
    headers: { authorization: `Bearer ${cfg.apiKey}` },
    body: {
      model: cfg.model,
      max_completion_tokens: req.maxTokens ?? 16_000,
      messages: [{ role: "system", content: req.system }, ...turns],
      response_format: { type: "json_schema", json_schema: { name: req.name, schema: req.schema, strict: true } },
    },
  };
}

async function callOnce<T>(cfg: LlmConfig, req: StructuredRequest<T>, turns: Turn[], opts: LlmOptions): Promise<unknown> {
  const { url, headers, body } = requestFor(cfg, req as StructuredRequest<unknown>, turns);
  const res = await post(opts.fetch ?? fetch, url, headers, body);
  if (cfg.provider === "anthropic") {
    const r = res as { stop_reason?: string; content?: { type: string; name?: string; input?: unknown }[] };
    if (r.stop_reason === "refusal") throw new LlmError("the model refused the request");
    const block = r.content?.find((b) => b.type === "tool_use" && b.name === req.name);
    if (!block) throw new LlmError(`no ${req.name} tool call in the response (stop_reason ${r.stop_reason ?? "unknown"})`);
    return block.input;
  }
  const r = res as { choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }[] };
  const msg = r.choices?.[0]?.message;
  if (msg?.refusal) throw new LlmError(`the model refused the request: ${msg.refusal}`);
  if (!msg?.content) throw new LlmError(`empty response (finish_reason ${r.choices?.[0]?.finish_reason ?? "unknown"})`);
  try {
    return JSON.parse(msg.content);
  } catch {
    // Treated like any other invalid output: the repair loop reports a type mismatch to the model.
    return msg.content;
  }
}

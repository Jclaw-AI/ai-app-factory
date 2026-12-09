import assert from "node:assert/strict";
import { test } from "node:test";
import { agentKind, createRunner } from "../src/agents/index.ts";
import { ClaudeCodeRunner, claudeArgs } from "../src/agents/claude-code.ts";
import { codexArgs } from "../src/agents/codex.ts";
import { describeClaudeEvent, describeCodexEvent } from "../src/agents/events.ts";
import type { Exec } from "../src/process.ts";

test("claude args: headless, edits auto-accepted, limited tools, no push", () => {
  const a = claudeArgs({ prompt: "do it" }, { model: "m" });
  assert.deepEqual(a.slice(0, 2), ["-p", "do it"]);
  assert.ok(a.includes("acceptEdits"));
  assert.equal(a[a.indexOf("--model") + 1], "m");
  assert.ok(!a.some((x) => /git push|WebFetch|curl/.test(x)));
});

test("codex args: custom provider at the configured base URL, sandbox kept on", () => {
  const a = codexArgs({ baseUrl: "https://gw.example/v1/", model: "m" }, "/app", "/tmp/last.md", "task");
  assert.ok(a.includes('model_providers.aaf.base_url="https://gw.example/v1"'));
  assert.ok(a.includes('model_providers.aaf.env_key="OPENAI_API_KEY"'));
  assert.equal(a[a.indexOf("-s") + 1], "workspace-write");
  assert.equal(a.at(-1), "task");
});

test("event streams become short progress lines with relative paths", () => {
  const lines = describeClaudeEvent(
    {
      type: "assistant",
      message: {
        content: [
          { type: "text", text: "Adding the form" },
          { type: "tool_use", name: "Write", input: { file_path: "/app/src/Form.tsx" } },
          { type: "tool_use", name: "Bash", input: { command: "npm test" } },
        ],
      },
    },
    "/app",
  );
  assert.deepEqual(lines, ["note: Adding the form", "edit src/Form.tsx", "run npm test"]);
  assert.deepEqual(describeCodexEvent({ type: "item.completed", item: { type: "file_change", changes: [{ path: "/app/a.ts" }] } }, "/app"), ["edit a.ts"]);
  assert.deepEqual(describeClaudeEvent({ type: "system" }), []);
});

test("ClaudeCodeRunner reads the result event and reports progress", async () => {
  const exec: Exec = async (_cmd, _args, opts) => {
    opts?.onLine?.(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Edit", input: { file_path: "/app/x.ts" } }] } }), "stdout");
    opts?.onLine?.(JSON.stringify({ type: "result", result: "done", total_cost_usd: 0.12, usage: { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 3 } }), "stdout");
    return { code: 0, output: "", timedOut: false };
  };
  const activity: string[] = [];
  const r = await new ClaudeCodeRunner({ exec }).run({ cwd: "/app", prompt: "p", onActivity: (l) => activity.push(l) });
  assert.deepEqual(r, { ok: true, summary: "done", costUsd: 0.12, inputTokens: 15, outputTokens: 3 });
  assert.deepEqual(activity, ["edit x.ts"]);
});

test("agent choice follows AAF_AGENT, then the available keys", () => {
  assert.equal(agentKind({ AAF_AGENT: "codex" }), "codex");
  assert.equal(agentKind({ OPENAI_API_KEY: "o" }), "codex");
  assert.equal(agentKind({ ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "o" }), "claude-code");
  assert.equal(agentKind({}, "mock"), "mock");
  assert.throws(() => agentKind({ AAF_AGENT: "other" }), /unknown agent/);
  assert.equal(createRunner({}, "mock").name, "mock");
});

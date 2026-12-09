import assert from "node:assert/strict";
import { test } from "node:test";
import type { LlmConfig } from "../src/config.ts";
import { structured } from "../src/llm.ts";
import { int, obj, str } from "../src/schema.ts";
import { fakeFetch } from "./helpers.ts";

const anthropic: LlmConfig = { provider: "anthropic", baseUrl: "https://gw.example", apiKey: "sk-test", model: "m" };
const openai: LlmConfig = { provider: "openai", baseUrl: "https://gw.example/v1", apiKey: "sk-test", model: "m" };
const schema = obj({ title: str(), n: int(1, 3) });
const req = { name: "Thing", system: "sys", text: "make a thing", schema };
const noSleep = async () => {};
const toolUse = (input: unknown) => ({ body: { stop_reason: "tool_use", content: [{ type: "tool_use", name: "Thing", input }] } });
const chat = (content: string) => ({ body: { choices: [{ finish_reason: "stop", message: { content } }] } });

test("anthropic: forces a tool call whose schema is the output schema", async () => {
  const f = fakeFetch([toolUse({ title: "x", n: 2 })]);
  const out = await structured(anthropic, req, { fetch: f.fetch });
  assert.deepEqual(out, { title: "x", n: 2 });
  const call = f.calls[0]!;
  assert.equal(call.url, "https://gw.example/v1/messages");
  assert.equal(call.headers["x-api-key"], "sk-test");
  assert.deepEqual(call.body.tool_choice, { type: "tool", name: "Thing" });
  assert.deepEqual((call.body.tools as { input_schema: unknown }[])[0]!.input_schema, schema);
});

test("openai: uses strict json_schema response format", async () => {
  const f = fakeFetch([chat('{"title":"y","n":1}')]);
  assert.deepEqual(await structured(openai, req, { fetch: f.fetch }), { title: "y", n: 1 });
  const call = f.calls[0]!;
  assert.equal(call.url, "https://gw.example/v1/chat/completions");
  assert.equal(call.headers.authorization, "Bearer sk-test");
  assert.equal((call.body.response_format as { json_schema: { strict: boolean } }).json_schema.strict, true);
});

test("retries transient HTTP errors but not client errors", async () => {
  const f = fakeFetch([{ status: 429, body: "slow down" }, { status: 503, body: "busy" }, toolUse({ title: "z", n: 3 })]);
  assert.deepEqual(await structured(anthropic, req, { fetch: f.fetch, sleep: noSleep }), { title: "z", n: 3 });
  assert.equal(f.calls.length, 3);
  const bad = fakeFetch([{ status: 401, body: "no" }]);
  await assert.rejects(structured(anthropic, req, { fetch: bad.fetch, sleep: noSleep }), /HTTP 401/);
  assert.equal(bad.calls.length, 1);
});

test("sends invalid output back to the model with the problems", async () => {
  const f = fakeFetch([chat('{"title":"y","n":7}'), chat('{"title":"y","n":2}')]);
  assert.deepEqual(await structured(openai, req, { fetch: f.fetch }), { title: "y", n: 2 });
  const second = f.calls[1]!.body.messages as { role: string; content: string }[];
  assert.equal(second.at(-2)!.role, "assistant");
  assert.match(second.at(-1)!.content, /\$\.n: 7 > maximum 3/);
});

test("semantic checks also trigger a repair, and give up after the limit", async () => {
  const validate = (v: { title: string }) => (v.title === "bad" ? ["title must not be bad"] : []);
  const f = fakeFetch([toolUse({ title: "bad", n: 1 }), toolUse({ title: "bad", n: 1 })]);
  await assert.rejects(structured(anthropic, { ...req, validate }, { fetch: f.fetch, repairs: 1 }), /title must not be bad/);
  assert.equal(f.calls.length, 2);
});

test("refusals are errors", async () => {
  const f = fakeFetch([{ body: { stop_reason: "refusal", content: [] } }]);
  await assert.rejects(structured(anthropic, req, { fetch: f.fetch }), /refused/);
});

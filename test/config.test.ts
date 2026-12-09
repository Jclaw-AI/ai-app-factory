import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { DEFAULT_ANTHROPIC_BASE_URL, DEFAULT_OPENAI_BASE_URL, loadDotEnv, parseDotEnv, resolveLlm } from "../src/config.ts";

test("defaults to APIRouter base URLs but any endpoint can be set", () => {
  assert.equal(resolveLlm({ ANTHROPIC_API_KEY: "k" }).baseUrl, DEFAULT_ANTHROPIC_BASE_URL);
  assert.equal(resolveLlm({ OPENAI_API_KEY: "k", AAF_MODEL: "m" }).baseUrl, DEFAULT_OPENAI_BASE_URL);
  const custom = resolveLlm({ ANTHROPIC_API_KEY: "k", ANTHROPIC_BASE_URL: "https://api.anthropic.com/" });
  assert.equal(custom.baseUrl, "https://api.anthropic.com");
  assert.equal(resolveLlm({ OPENAI_API_KEY: "k", AAF_MODEL: "m", OPENAI_BASE_URL: "http://localhost:11434/v1" }).baseUrl, "http://localhost:11434/v1");
});

test("picks the provider from the keys, AAF_LLM wins", () => {
  assert.equal(resolveLlm({ ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "o", AAF_MODEL: "m" }).provider, "anthropic");
  assert.equal(resolveLlm({ ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "o", AAF_MODEL: "m", AAF_LLM: "openai" }).provider, "openai");
});

test("gives readable errors", () => {
  assert.throws(() => resolveLlm({}), /No API key/);
  assert.throws(() => resolveLlm({ OPENAI_API_KEY: "o" }), /AAF_MODEL/);
  assert.throws(() => resolveLlm({ AAF_LLM: "gemini", OPENAI_API_KEY: "o" }), /AAF_LLM/);
});

test("parses .env and does not override existing values", () => {
  assert.deepEqual(parseDotEnv('# c\nA=1\nexport B="two words"\nC=\'x\'\nBAD LINE\n'), { A: "1", B: "two words", C: "x" });
  const dir = mkdtempSync(path.join(tmpdir(), "aaf-env-"));
  writeFileSync(path.join(dir, ".env"), "X=from-file\nY=from-file\n");
  const env: Record<string, string | undefined> = { X: "already" };
  loadDotEnv(path.join(dir, ".env"), env);
  assert.deepEqual(env, { X: "already", Y: "from-file" });
});

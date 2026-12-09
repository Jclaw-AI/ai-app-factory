import assert from "node:assert/strict";
import { test } from "node:test";
import { settle, type Capabilities } from "../src/capabilities.ts";
import type { LlmConfig } from "../src/config.ts";
import { check } from "../src/schema.ts";
import { generateSpec, ProductSpecSchema, specProblems } from "../src/spec.ts";
import { fakeFetch, sampleSpec } from "./helpers.ts";

test("the sample spec is valid", () => {
  assert.deepEqual(check(ProductSpecSchema, sampleSpec()), []);
  assert.deepEqual(specProblems(sampleSpec()), []);
});

test("identifiers must be ASCII", () => {
  const s = sampleSpec({ screens: [{ id: "ホーム", route: "/ホーム", purpose: "", elements: [], requiresAuth: false }] });
  const problems = check(ProductSpecSchema, s);
  assert.ok(problems.some((p) => p.startsWith("$.screens[0].id")));
  assert.ok(problems.some((p) => p.startsWith("$.screens[0].route")));
});

test("semantic problems: no must feature, duplicates, no home route", () => {
  const s = sampleSpec();
  s.features = s.features.map((f) => ({ ...f, priority: "should" as const, id: "same" }));
  s.screens = [{ ...s.screens[1]! }, { ...s.screens[1]! }];
  const p = specProblems(s);
  assert.ok(p.some((x) => x.includes('at least one feature must have priority "must"')));
  assert.ok(p.some((x) => x.includes('duplicate id "same"')));
  assert.ok(p.some((x) => x.includes('duplicate route "/summary"')));
  assert.ok(p.some((x) => x.includes('route "/"')));
});

test("generateSpec feeds semantic problems back to the model", async () => {
  const cfg: LlmConfig = { provider: "anthropic", baseUrl: "https://gw.example", apiKey: "k", model: "m" };
  const noHome = sampleSpec({ screens: [sampleSpec().screens[1]!] });
  const tool = (input: unknown) => ({ body: { content: [{ type: "tool_use", name: "ProductSpec", input }] } });
  const f = fakeFetch([tool(noHome), tool(sampleSpec())]);
  const spec = await generateSpec(cfg, "家計簿アプリがほしい", { fetch: f.fetch, slug: "kakeibo-note" });
  assert.equal(spec.slug, "kakeibo-note");
  assert.match(String(f.calls[0]!.body.messages && JSON.stringify(f.calls[0]!.body.messages)), /kakeibo-note/);
  assert.match(JSON.stringify(f.calls[1]!.body.messages), /route \\"\/\\"/);
});

const cap = (over: Partial<Capabilities>): Capabilities => ({
  login: { value: "none", reason: "r" },
  shared: { value: false, reason: "r" },
  files: { value: false, reason: "r" },
  ai: { value: [], reason: "r" },
  ...over,
});

test("settle: sharing or AI needs an account, files need at least optional login", () => {
  assert.equal(settle(cap({ shared: { value: true, reason: "" } })).login.value, "required");
  assert.equal(settle(cap({ ai: { value: ["text"], reason: "" } })).login.value, "required");
  assert.equal(settle(cap({ files: { value: true, reason: "" } })).login.value, "optional");
  assert.equal(settle(cap({ files: { value: true, reason: "" }, login: { value: "required", reason: "" } })).login.value, "required");
  assert.equal(settle(cap({})).login.value, "none");
});

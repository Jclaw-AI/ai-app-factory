import assert from "node:assert/strict";
import { test } from "node:test";
import type { Exec } from "../src/process.ts";
import { dockerRunner, modulesVolume, sandboxArgs, type Step } from "../src/sandbox.ts";

const step: Step = { command: ["npm", "test"], network: false, timeoutMs: 1000 };
const opts = { image: "node:22-bookworm-slim", user: "1000:1000" };

test("steps run without network, read-only, without capabilities, with limits", () => {
  const a = sandboxArgs("/apps/memo", step, opts);
  const after = (flag: string) => a[a.indexOf(flag) + 1];
  assert.equal(after("--network"), "none");
  assert.ok(a.includes("--read-only"));
  assert.equal(after("--cap-drop"), "ALL");
  assert.equal(after("--security-opt"), "no-new-privileges");
  assert.equal(after("--user"), "1000:1000");
  assert.ok(a.includes("--pids-limit") && a.includes("--memory") && a.includes("--cpus"));
  assert.ok(a.includes("type=bind,src=/apps/memo,dst=/work"));
  assert.ok(a.includes(`type=volume,src=${modulesVolume("/apps/memo")},dst=/work/node_modules`));
  assert.deepEqual(a.slice(-3), ["node:22-bookworm-slim", "npm", "test"]);
});

test("only the install step gets a network", () => {
  const a = sandboxArgs("/apps/memo", { ...step, network: true }, opts);
  assert.equal(a[a.indexOf("--network") + 1], "bridge");
});

test("the host environment never leaks in, and secret-like variables are refused", () => {
  process.env.AAF_TEST_LEAK = "should-not-appear";
  const a = sandboxArgs("/apps/memo", step, opts);
  assert.ok(!a.some((x) => x.includes("should-not-appear")));
  assert.throws(() => sandboxArgs("/apps/memo", step, { ...opts, env: { OPENAI_API_KEY: "x" } }), /secret-like/);
  assert.throws(() => sandboxArgs("/apps/memo", step, { ...opts, env: { GITHUB_TOKEN: "x" } }), /secret-like/);
});

test("volume names are stable per project and differ between projects", () => {
  assert.equal(modulesVolume("/a"), modulesVolume("/a"));
  assert.notEqual(modulesVolume("/a"), modulesVolume("/b"));
});

test("dockerRunner prepares the volume once, then runs each step", async () => {
  const calls: string[][] = [];
  const exec: Exec = async (_cmd, args) => {
    calls.push(args);
    return { code: 0, output: "", timedOut: false };
  };
  const runStep = dockerRunner({ ...opts, exec });
  await runStep("/apps/memo", step);
  await runStep("/apps/memo", step);
  assert.deepEqual(calls.map((c) => c[0]), ["volume", "run", "run", "run"]);
  assert.ok(calls[1]!.includes("chown"));
});

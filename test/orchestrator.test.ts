import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { MockRunner } from "../src/agents/mock.ts";
import { git, initRepo, commitAll } from "../src/git.ts";
import { loadState, orchestrate, taskPrompt } from "../src/orchestrator.ts";
import type { BuildTask } from "../src/planner.ts";
import type { ValidationResult } from "../src/validators.ts";
import { sampleSpec } from "./helpers.ts";

const task = (id: string, dependsOn: string[] = []): BuildTask => ({
  id,
  title: `title ${id}`,
  kind: "logic",
  instructions: `do ${id}`,
  files: [`src/${id}.ts`],
  acceptance: [`${id} works`],
  dependsOn,
});

function workspace() {
  const root = mkdtempSync(path.join(tmpdir(), "aaf-orch-"));
  const appDir = path.join(root, "app");
  const runDir = path.join(root, "run");
  git(root, "init", "-q", "app");
  writeFileSync(path.join(appDir, "README.md"), "app\n");
  commitAll(appDir, "init");
  return { appDir, runDir };
}

const pass = async (): Promise<ValidationResult[]> => [{ name: "test", ok: true, output: "", durationMs: 1 }];
const writer = (appDir: string) => new MockRunner((t, n) => appendFileSync(path.join(appDir, `change-${n}.txt`), t.prompt.slice(0, 20)));
const quiet = () => {};

test("runs tasks in dependency order and commits each one", async () => {
  const { appDir, runDir } = workspace();
  const tasks = [task("b", ["a"]), task("a"), task("c", ["b"])].sort((x, y) => x.id.localeCompare(y.id));
  const state = await orchestrate(sampleSpec(), tasks, { appDir, runDir, runner: writer(appDir), validate: pass, log: quiet });
  assert.deepEqual(state.done, ["a", "b", "c"]);
  assert.equal(state.failed, null);
  assert.equal(git(appDir, "rev-list", "--count", "HEAD"), "4");
  assert.match(git(appDir, "log", "-1", "--format=%s"), /\(c\)$/);
});

test("feeds validation errors back to the agent until they pass", async () => {
  const { appDir, runDir } = workspace();
  const runner = writer(appDir);
  let round = 0;
  const validate = async (): Promise<ValidationResult[]> =>
    round++ === 0 ? [{ name: "typecheck", ok: false, output: "TS2322: Type 'string' is not assignable", durationMs: 1 }] : pass();
  const state = await orchestrate(sampleSpec(), [task("a")], { appDir, runDir, runner, validate, log: quiet });
  assert.deepEqual(state.done, ["a"]);
  assert.equal(runner.calls.length, 2);
  assert.match(runner.calls[1]!.prompt, /did not pass validation[\s\S]*TS2322/);
  assert.ok(readFileSync(path.join(runDir, "logs", "a-round0.log"), "utf8").includes("TS2322"));
});

test("stops for a human after the repair limit and resumes later", async () => {
  const { appDir, runDir } = workspace();
  const fail = async (): Promise<ValidationResult[]> => [{ name: "build", ok: false, output: "boom", durationMs: 1 }];
  const first = await orchestrate(sampleSpec(), [task("a"), task("b", ["a"])], { appDir, runDir, runner: writer(appDir), validate: fail, maxRepairRounds: 1, log: quiet });
  assert.equal(first.failed?.taskId, "a");
  assert.equal(first.failed?.attempts, 2);
  assert.deepEqual(loadState(runDir)?.done, []);

  const second = await orchestrate(sampleSpec(), [], { appDir, runDir, runner: writer(appDir), validate: pass, log: quiet });
  assert.deepEqual(second.done, ["a", "b"], "resumes from saved state, including the saved task list");
  assert.equal(second.failed, null);
});

test("an agent that changes nothing twice in a row stops the run", async () => {
  const { appDir, runDir } = workspace();
  const idle = new MockRunner();
  const fail = async (): Promise<ValidationResult[]> => [{ name: "test", ok: false, output: "1 failing", durationMs: 1 }];
  const state = await orchestrate(sampleSpec(), [task("a")], { appDir, runDir, runner: idle, validate: fail, log: quiet });
  assert.match(state.failed?.reason ?? "", /no changes/);
  assert.equal(idle.calls.length, 2);
  assert.match(idle.calls[1]!.prompt, /changed no files/);
});

test("respects the cost budget", async () => {
  const { appDir, runDir } = workspace();
  let n = 0;
  const inner = new MockRunner(() => appendFileSync(path.join(appDir, `f${++n}`), "x"));
  const runner = { name: "pricey", run: async (t: Parameters<MockRunner["run"]>[0]) => ({ ...(await inner.run(t)), costUsd: 3 }) };
  const state = await orchestrate(sampleSpec(), [task("a"), task("b"), task("c")], { appDir, runDir, runner, validate: pass, budgetUsd: 5, log: quiet });
  assert.deepEqual(state.done, ["a", "b"]);
  assert.match(state.failed?.reason ?? "", /budget/);
});

test("the task prompt carries the spec, the task and the rules", () => {
  const p = taskPrompt(sampleSpec(), task("a"), { conventions: "Use Vitest." });
  assert.match(p, /かけいぼノート/);
  assert.match(p, /src\/a\.ts/);
  assert.match(p, /a works/);
  assert.match(p, /third-party brand/);
  assert.match(p, /Use Vitest\./);
});

test("initRepo creates an empty main branch", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "aaf-git-"));
  initRepo(dir);
  assert.equal(git(dir, "symbolic-ref", "--short", "HEAD"), "main");
});

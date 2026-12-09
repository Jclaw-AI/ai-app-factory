import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { sampleSpec } from "./helpers.ts";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const aaf = (args: string[], cwd: string) =>
  spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: cwd } });

test("help lists the commands", () => {
  const r = aaf(["--help"], tmpdir());
  assert.equal(r.status, 0);
  for (const c of ["spec", "plan", "new", "build", "validate", "deploy", "rollback"]) assert.match(r.stdout, new RegExp(`aaf ${c}`));
});

test("spec without an API key explains what to set", () => {
  const r = aaf(["spec", "家計簿アプリ"], mkdtempSync(path.join(tmpdir(), "aaf-cli-")));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ANTHROPIC_API_KEY or OPENAI_API_KEY/);
});

test("new + build with the mock agent and local validation, end to end without any model", () => {
  const cwd = mkdtempSync(path.join(tmpdir(), "aaf-cli-"));
  const runDir = path.join(cwd, "runs", "kakeibo-note");
  mkdirSync(runDir, { recursive: true });
  writeFileSync(path.join(runDir, "spec.json"), JSON.stringify(sampleSpec()));
  const tasks = [{ id: "t1", title: "noop", kind: "polish", instructions: "nothing", files: ["README.md"], acceptance: ["ok"], dependsOn: [] }];
  writeFileSync(path.join(runDir, "tasks.json"), JSON.stringify(tasks));
  const made = aaf(["new", "runs/kakeibo-note"], cwd);
  assert.equal(made.status, 0, made.stderr);
  assert.equal(made.stdout.trim(), path.join(cwd, "apps", "kakeibo-note"));
  // Replace the template's package.json scripts with no-ops so this test needs no npm install.
  writeFileSync(path.join(cwd, "apps", "kakeibo-note", "package.json"), JSON.stringify({ name: "x", scripts: {} }));
  const app = path.join(cwd, "apps", "kakeibo-note");
  writeFileSync(path.join(app, "package-lock.json"), JSON.stringify({ name: "x", lockfileVersion: 3, packages: { "": { name: "x" } } }));
  rmSync(path.join(app, "tsconfig.json"));
  spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qam", "test setup"], { cwd: app });
  const built = aaf(["build", "runs/kakeibo-note", "--agent", "mock", "--sandbox", "local"], cwd);
  assert.equal(built.status, 0, built.stderr);
  assert.match(built.stderr, /done 1\/1/);
  const state = JSON.parse(readFileSync(path.join(runDir, "state.json"), "utf8"));
  assert.deepEqual(state.done, ["t1"]);
});

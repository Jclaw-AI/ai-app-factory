import assert from "node:assert/strict";
import { test } from "node:test";
import { planProblems, readyTasks, type BuildTask } from "../src/planner.ts";

const t = (id: string, dependsOn: string[] = [], files = ["src/x.ts"]): BuildTask => ({
  id,
  title: id,
  kind: "logic",
  instructions: "",
  files,
  acceptance: ["works"],
  dependsOn,
});

test("a well-formed plan has no problems", () => {
  assert.deepEqual(planProblems([t("a"), t("b", ["a"]), t("c", ["a", "b"])]), []);
});

test("dependencies must point backwards; ids unique; paths inside the app", () => {
  const p = planProblems([t("a", ["b"]), t("b"), t("b"), t("c", ["c"], ["../outside.ts"])]);
  assert.ok(p.some((x) => x.includes('dependency "b" must be a task listed before it')));
  assert.ok(p.some((x) => x.includes('duplicate id "b"')));
  assert.ok(p.some((x) => x.includes("depends on itself")));
  assert.ok(p.some((x) => x.includes("relative path inside the app")));
});

test("new apps need at least 3 tasks, change requests do not", () => {
  assert.equal(planProblems([t("a")]).length, 1);
  assert.deepEqual(planProblems([t("a")], { incremental: true }), []);
});

test("readyTasks respects dependencies", () => {
  const tasks = [t("a"), t("b", ["a"]), t("c")];
  assert.deepEqual(readyTasks(tasks, new Set()).map((x) => x.id), ["a", "c"]);
  assert.deepEqual(readyTasks(tasks, new Set(["a"])).map((x) => x.id), ["b", "c"]);
});

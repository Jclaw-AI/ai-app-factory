import assert from "node:assert/strict";
import { test } from "node:test";
import type { StepRunner } from "../src/sandbox.ts";
import { detectValidators, validate } from "../src/validators.ts";

test("validators follow package.json, fast ones first", () => {
  const v = detectValidators(
    { scripts: { build: "vite build", test: "vitest run", typecheck: "tsc --noEmit", lint: "eslint ." } },
    (f) => f === "package-lock.json",
  );
  assert.deepEqual(v.map((x) => x.name), ["install", "typecheck", "lint", "test", "build"]);
  assert.deepEqual(v[0]!.command, ["npm", "ci", "--no-audit", "--no-fund"]);
  assert.deepEqual(v.filter((x) => x.network).map((x) => x.name), ["install"]);
});

test("npm's placeholder test script is ignored; tsconfig alone enables typecheck", () => {
  const v = detectValidators({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }, (f) => f === "tsconfig.json");
  assert.deepEqual(v.map((x) => x.name), ["install", "typecheck"]);
  assert.deepEqual(v[0]!.command.slice(0, 2), ["npm", "install"]);
});

test("validate stops at the first failure", async () => {
  const seen: string[] = [];
  const runStep: StepRunner = async (_dir, step) => {
    seen.push(step.command.join(" "));
    return { code: step.command.includes("typecheck") ? 2 : 0, output: "src/App.tsx(3,1): error TS2304", timedOut: false };
  };
  const res = await validate("/app", detectValidators({ scripts: { typecheck: "tsc", build: "vite build" } }, () => false), runStep);
  assert.deepEqual(res.map((r) => [r.name, r.ok]), [["install", true], ["typecheck", false]]);
  assert.equal(seen.length, 2);
  assert.match(res[1]!.output, /TS2304/);
});

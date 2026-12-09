/**
 * Validators decide whether a task is done. They are derived from the app's own package.json, run
 * fast ones first, and stop at the first failure so the agent gets one focused error to fix.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { tail } from "./process.ts";
import type { Step, StepRunner } from "./sandbox.ts";

export interface Validator extends Step {
  name: string;
}

export interface ValidationResult {
  name: string;
  ok: boolean;
  output: string;
  durationMs: number;
}

export interface PackageInfo {
  scripts?: Record<string, string>;
}

const NPM_DEFAULT_TEST = /no test specified/;
const MIN = 60_000;

/** Validator list for a project. Pure: depends only on package.json and which files exist. */
export function detectValidators(pkg: PackageInfo, has: (file: string) => boolean): Validator[] {
  const s = pkg.scripts ?? {};
  const out: Validator[] = [];
  out.push({
    name: "install",
    command: has("package-lock.json") ? ["npm", "ci", "--no-audit", "--no-fund"] : ["npm", "install", "--no-audit", "--no-fund"],
    network: true,
    timeoutMs: 10 * MIN,
  });
  if (s.typecheck) out.push({ name: "typecheck", command: ["npm", "run", "typecheck"], network: false, timeoutMs: 5 * MIN });
  else if (has("tsconfig.json")) out.push({ name: "typecheck", command: ["npx", "--no-install", "tsc", "--noEmit"], network: false, timeoutMs: 5 * MIN });
  if (s.lint) out.push({ name: "lint", command: ["npm", "run", "lint"], network: false, timeoutMs: 5 * MIN });
  if (s.test && !NPM_DEFAULT_TEST.test(s.test)) out.push({ name: "test", command: ["npm", "test"], network: false, timeoutMs: 10 * MIN });
  if (s.build) out.push({ name: "build", command: ["npm", "run", "build"], network: false, timeoutMs: 15 * MIN });
  if (s["test:e2e"]) out.push({ name: "e2e", command: ["npm", "run", "test:e2e"], network: false, timeoutMs: 15 * MIN });
  return out;
}

export function validatorsFor(appDir: string): Validator[] {
  let pkg: PackageInfo = {};
  try {
    pkg = JSON.parse(readFileSync(path.join(appDir, "package.json"), "utf8")) as PackageInfo;
  } catch {
    /* no package.json: only install would fail, which is the right signal */
  }
  return detectValidators(pkg, (f) => existsSync(path.join(appDir, f)));
}

export async function validate(appDir: string, validators: Validator[], runStep: StepRunner, opts: { failFast?: boolean; log?: (l: string) => void } = {}): Promise<ValidationResult[]> {
  const results: ValidationResult[] = [];
  for (const v of validators) {
    const t0 = Date.now();
    const r = await runStep(appDir, v);
    const ok = r.code === 0 && !r.timedOut;
    const output = tail(r.timedOut ? `${r.output}\n[timed out after ${v.timeoutMs / 1000}s]` : r.output, 6_000);
    results.push({ name: v.name, ok, output, durationMs: Date.now() - t0 });
    opts.log?.(`${ok ? "ok  " : "FAIL"} ${v.name} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    if (!ok && opts.failFast !== false) break;
  }
  return results;
}

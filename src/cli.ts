#!/usr/bin/env node
/**
 * aaf — ai-app-factory command line.
 *
 *   aaf spec "<requirement>" [--file req.md] [--slug my-app]   requirement -> runs/<slug>/spec.json (+ capabilities.json)
 *   aaf plan <runDir> [--change "<change request>"]              spec -> runs/<slug>/tasks.json
 *   aaf new <runDir> [--apps apps]                               scaffold apps/<slug> from the template
 *   aaf build <runDir> [--agent claude-code|codex|mock] [--sandbox docker|local] [--max-tasks N] [--budget USD]
 *   aaf validate <appDir> [--sandbox docker|local]
 *   aaf deploy <appDir> --host app.example.com [--infra infra]
 *   aaf rollback <slug> [--infra infra]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { createRunner } from "./agents/index.ts";
import { decideCapabilities, type Capabilities } from "./capabilities.ts";
import { loadDotEnv, resolveLlm } from "./config.ts";
import { DockerCaddyDeployer } from "./deploy/docker-caddy.ts";
import { orchestrate } from "./orchestrator.ts";
import { planTasks, type BuildTask } from "./planner.ts";
import { dockerRunner, localRunner, type StepRunner } from "./sandbox.ts";
import { scaffold } from "./scaffold.ts";
import type { ProductSpec } from "./spec.ts";
import { generateSpec } from "./spec.ts";
import { validate, validatorsFor } from "./validators.ts";

const USAGE = readFileSync(new URL(import.meta.url), "utf8")
  .split("\n")
  .filter((l) => l.startsWith(" *   aaf"))
  .map((l) => l.slice(3))
  .join("\n");

const readJson = <T>(file: string): T => {
  if (!existsSync(file)) throw new Error(`not found: ${file}`);
  return JSON.parse(readFileSync(file, "utf8")) as T;
};
const writeJson = (file: string, v: unknown) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(v, null, 2)}\n`);
};
const log = (l: string) => console.error(l);

function stepRunner(kind: string | undefined): StepRunner {
  const k = kind ?? process.env.AAF_SANDBOX ?? "docker";
  if (k === "local") {
    log("! validation runs directly on this machine (--sandbox local). Only use this for code you trust.");
    return localRunner();
  }
  if (k !== "docker") throw new Error(`--sandbox must be docker or local (got ${k})`);
  return dockerRunner({ image: process.env.AAF_SANDBOX_IMAGE || "node:22-bookworm-slim" });
}

function appDirFor(runDir: string, spec: ProductSpec, appsDir?: string): string {
  const meta = path.join(runDir, "app.json");
  if (existsSync(meta)) return readJson<{ appDir: string }>(meta).appDir;
  return path.resolve(appsDir ?? "apps", spec.slug);
}

export async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") {
    console.log(`Usage:\n${USAGE}`);
    return cmd ? 0 : 1;
  }
  loadDotEnv(path.resolve(".env"));
  const { values: v, positionals: pos } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      file: { type: "string" },
      slug: { type: "string" },
      change: { type: "string" },
      apps: { type: "string" },
      agent: { type: "string" },
      sandbox: { type: "string" },
      "max-tasks": { type: "string" },
      budget: { type: "string" },
      host: { type: "string" },
      infra: { type: "string" },
      runs: { type: "string" },
    },
  });
  const infraDir = path.resolve(v.infra ?? "infra");

  switch (cmd) {
    case "spec": {
      const requirement = v.file ? readFileSync(v.file, "utf8") : pos.join(" ");
      if (!requirement.trim()) throw new Error('give the requirement as text or with --file (例: aaf spec "家計簿アプリ…")');
      const llm = resolveLlm();
      log(`spec: asking ${llm.model} via ${llm.baseUrl}`);
      const spec = await generateSpec(llm, requirement, { slug: v.slug, log });
      const capabilities = await decideCapabilities(llm, spec, { log });
      const runDir = path.resolve(v.runs ?? "runs", spec.slug);
      writeJson(path.join(runDir, "requirement.json"), { requirement });
      writeJson(path.join(runDir, "spec.json"), spec);
      writeJson(path.join(runDir, "capabilities.json"), capabilities);
      if (spec.compliance.verdict !== "go") log(`! compliance: ${spec.compliance.verdict} — ${spec.compliance.reason}`);
      console.log(runDir);
      log(`Review and edit ${path.join(runDir, "spec.json")}, then: aaf plan ${path.relative(process.cwd(), runDir)}`);
      return 0;
    }
    case "plan": {
      const runDir = path.resolve(pos[0] ?? "");
      const spec = readJson<ProductSpec>(path.join(runDir, "spec.json"));
      if (spec.compliance.verdict === "drop") throw new Error(`the spec was rejected by the compliance check: ${spec.compliance.reason}`);
      const capFile = path.join(runDir, "capabilities.json");
      const capabilities = existsSync(capFile) ? readJson<Capabilities>(capFile) : undefined;
      const conventionsFile = path.join(appDirFor(runDir, spec, v.apps), "AGENTS.md");
      const conventions = readFileSync(existsSync(conventionsFile) ? conventionsFile : new URL("../templates/web-app/AGENTS.md", import.meta.url), "utf8");
      const tasks = await planTasks(resolveLlm(), spec, { conventions, capabilities, change: v.change, log });
      writeJson(path.join(runDir, v.change ? `tasks-${Date.now().toString(36)}.json` : "tasks.json"), tasks);
      for (const t of tasks) console.log(`${t.id}\t${t.kind}\t${t.title}`);
      return 0;
    }
    case "new": {
      const runDir = path.resolve(pos[0] ?? "");
      const spec = readJson<ProductSpec>(path.join(runDir, "spec.json"));
      const appDir = path.resolve(v.apps ?? "apps", spec.slug);
      scaffold(spec, appDir);
      writeJson(path.join(runDir, "app.json"), { appDir });
      console.log(appDir);
      return 0;
    }
    case "build": {
      const runDir = path.resolve(pos[0] ?? "");
      const spec = readJson<ProductSpec>(path.join(runDir, "spec.json"));
      const tasks = readJson<BuildTask[]>(path.join(runDir, "tasks.json"));
      const appDir = appDirFor(runDir, spec, v.apps);
      if (!existsSync(appDir)) throw new Error(`${appDir} does not exist; run: aaf new ${pos[0]}`);
      const runStep = stepRunner(v.sandbox);
      const conventionsFile = path.join(appDir, "AGENTS.md");
      const state = await orchestrate(spec, tasks, {
        appDir,
        runDir,
        runner: createRunner(process.env, v.agent),
        validate: (dir) => validate(dir, validatorsFor(dir), runStep, { log: (l) => log(`  ${l}`) }),
        conventions: existsSync(conventionsFile) ? readFileSync(conventionsFile, "utf8") : undefined,
        maxTasks: v["max-tasks"] ? Number(v["max-tasks"]) : undefined,
        budgetUsd: v.budget ? Number(v.budget) : undefined,
        log,
      });
      log(`done ${state.done.length}/${state.tasks.length}, cost $${state.costUsd.toFixed(2)}`);
      return state.failed ? 2 : 0;
    }
    case "validate": {
      const appDir = path.resolve(pos[0] ?? "");
      const results = await validate(appDir, validatorsFor(appDir), stepRunner(v.sandbox), { log });
      const failed = results.find((r) => !r.ok);
      if (failed) console.log(failed.output);
      return failed ? 1 : 0;
    }
    case "deploy": {
      const appDir = path.resolve(pos[0] ?? "");
      if (!v.host) throw new Error("--host is required (例: --host memo.example.com)");
      const spec = readJson<ProductSpec>(path.join(appDir, "product-spec.json"));
      const rec = await new DockerCaddyDeployer({ infraDir, log }).deploy(spec.slug, appDir, v.host);
      console.log(`https://${rec.host}`);
      return 0;
    }
    case "rollback": {
      const rec = await new DockerCaddyDeployer({ infraDir, log }).rollback(pos[0] ?? "");
      console.log(`https://${rec.host} -> ${rec.current?.image}`);
      return 0;
    }
    default:
      console.error(`unknown command: ${cmd}\n\nUsage:\n${USAGE}`);
      return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("/cli.ts")) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    },
  );
}

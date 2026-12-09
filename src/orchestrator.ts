/**
 * Orchestrator: runs the plan task by task.
 *
 *   for each ready task:
 *     agent edits code -> validators (in the sandbox) -> failed? feed the errors back -> repeat
 *     passed -> git commit, record progress
 *
 * State is written to <runDir>/state.json after every step, so a stopped run resumes where it left off.
 * It stops for a human when a task keeps failing, when the agent makes no change twice in a row,
 * or when the cost budget is used up. It never pushes anywhere.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AgentRunner } from "./agents/types.ts";
import { commitAll, discardChanges, snapshot } from "./git.ts";
import { readyTasks, type BuildTask } from "./planner.ts";
import type { ProductSpec } from "./spec.ts";
import type { ValidationResult } from "./validators.ts";

export interface RunState {
  slug: string;
  tasks: BuildTask[];
  done: string[];
  commits: Record<string, string | null>;
  failed: { taskId: string; attempts: number; reason: string; lastErrors: string } | null;
  costUsd: number;
  startedAt: string;
  updatedAt: string;
}

export interface OrchestratorOptions {
  appDir: string;
  runDir: string;
  runner: AgentRunner;
  /** Runs the validators for the app. Injected so the sandbox choice stays outside the loop. */
  validate: (appDir: string) => Promise<ValidationResult[]>;
  conventions?: string;
  maxRepairRounds?: number;
  maxTasks?: number;
  /** Stop before starting a new agent call once this much has been spent (USD, as reported by the agent). */
  budgetUsd?: number;
  /** Use plain git commits in appDir (default true). */
  commit?: boolean;
  log?: (line: string) => void;
  now?: () => Date;
}

const stateFile = (runDir: string) => path.join(runDir, "state.json");

export function loadState(runDir: string): RunState | null {
  const f = stateFile(runDir);
  return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as RunState) : null;
}

function save(runDir: string, s: RunState, now: () => Date) {
  s.updatedAt = now().toISOString();
  mkdirSync(runDir, { recursive: true });
  writeFileSync(stateFile(runDir), JSON.stringify(s, null, 2));
}

/** The prompt for one task (and its repair rounds). Pure. */
export function taskPrompt(spec: ProductSpec, task: BuildTask, opts: { conventions?: string; repair?: ValidationResult[]; noChange?: boolean } = {}): string {
  const parts = [
    `# Task ${task.id}: ${task.title}`,
    `You are working inside the web app "${spec.name.en}" (${spec.name.ja}): ${spec.tagline}`,
    `Target users: ${spec.targetUsers.persona}`,
    "",
    "## What to do",
    task.instructions,
    "",
    "## Files",
    ...task.files.map((f) => `- ${f}`),
    "",
    "## Acceptance criteria",
    ...task.acceptance.map((a) => `- ${a}`),
    "",
    "## Rules",
    "- Follow the project conventions (AGENTS.md). Keep user-facing copy in natural Japanese.",
    "- Do not add large dependencies, do not edit .env files, do not touch files outside this directory.",
    "- Do not copy any third-party brand, text, icon or design.",
    "- Before finishing, run the type check and tests (npm run typecheck, npm test) and make them pass.",
  ];
  if (opts.conventions) parts.push("", "## Conventions", opts.conventions.slice(0, 12_000));
  if (opts.repair?.length) {
    parts.push("", "## The previous attempt did not pass validation. Fix it.");
    for (const r of opts.repair) parts.push(`### ${r.name}`, "```", r.output, "```");
  }
  if (opts.noChange) parts.push("", "Note: the previous attempt changed no files. Make the code changes this task needs.");
  return parts.join("\n");
}

export async function orchestrate(spec: ProductSpec, tasks: BuildTask[], o: OrchestratorOptions): Promise<RunState> {
  const log = o.log ?? ((l: string) => console.log(l));
  const now = o.now ?? (() => new Date());
  const maxRounds = o.maxRepairRounds ?? 3;
  const useGit = o.commit !== false;

  let state = loadState(o.runDir);
  if (!state || state.slug !== spec.slug) {
    state = { slug: spec.slug, tasks, done: [], commits: {}, failed: null, costUsd: 0, startedAt: now().toISOString(), updatedAt: "" };
  }
  state.failed = null;
  save(o.runDir, state, now);

  let executed = 0;
  for (;;) {
    const next = readyTasks(state.tasks, new Set(state.done))[0];
    if (!next) break;
    if (o.maxTasks != null && executed >= o.maxTasks) break;
    executed++;
    log(`> ${next.id} ${next.title}`);

    let repair: ValidationResult[] | undefined;
    let noChange = false;
    let unchangedRounds = 0;
    let passed = false;
    let reason = "validation kept failing";
    for (let round = 0; round <= maxRounds; round++) {
      if (o.budgetUsd != null && state.costUsd >= o.budgetUsd) {
        reason = `budget of $${o.budgetUsd} used up ($${state.costUsd.toFixed(2)})`;
        break;
      }
      const before = useGit ? snapshot(o.appDir) : "";
      const res = await o.runner.run({
        cwd: o.appDir,
        prompt: taskPrompt(spec, next, { conventions: o.conventions, repair, noChange }),
        onActivity: (l) => log(`  · ${l}`),
      });
      state.costUsd += res.costUsd ?? 0;
      if (!res.ok) log(`  agent reported a problem: ${res.summary.slice(0, 200)}`);

      if (useGit && snapshot(o.appDir) === before) {
        unchangedRounds++;
        noChange = true;
        // An agent that edits nothing twice in a row will not get further on its own.
        if (unchangedRounds >= 2) {
          reason = "the agent made no changes in two consecutive rounds";
          break;
        }
      } else {
        unchangedRounds = 0;
        noChange = false;
      }

      const results = await o.validate(o.appDir);
      const failed = results.filter((r) => !r.ok);
      log(`  validate: ${results.map((r) => `${r.name}:${r.ok ? "ok" : "FAIL"}`).join(" ") || "(no validators)"}`);
      if (failed.length) {
        const logDir = path.join(o.runDir, "logs");
        mkdirSync(logDir, { recursive: true });
        writeFileSync(path.join(logDir, `${next.id}-round${round}.log`), failed.map((r) => `### ${r.name}\n${r.output}`).join("\n\n"));
        repair = failed;
        save(o.runDir, state, now);
        continue;
      }
      passed = true;
      break;
    }

    if (!passed) {
      state.failed = {
        taskId: next.id,
        attempts: maxRounds + 1,
        reason,
        lastErrors: repair?.map((r) => `${r.name}: ${r.output.slice(-800)}`).join("\n") ?? "",
      };
      log(`x ${next.id}: ${reason}. Stopping for a human. Uncommitted edits are kept in ${o.appDir}.`);
      save(o.runDir, state, now);
      return state;
    }
    const sha = useGit ? commitAll(o.appDir, `feat: ${next.title} (${next.id})`) : null;
    state.done.push(next.id);
    state.commits[next.id] = sha;
    log(`✓ ${next.id}${sha ? ` committed ${sha}` : ""}`);
    save(o.runDir, state, now);
  }
  return state;
}

/** Drops the uncommitted edits of a failed task so the next run starts it from a clean tree. */
export function resetFailedTask(appDir: string): void {
  discardChanges(appDir);
}

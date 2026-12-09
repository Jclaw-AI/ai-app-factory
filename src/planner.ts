/**
 * Planner: ProductSpec -> ordered list of small tasks for a coding agent.
 * Each task names the files it touches and has checkable acceptance criteria, so the
 * orchestrator can run "agent -> validate -> repair" per task and commit after each one.
 */
import type { Capabilities } from "./capabilities.ts";
import type { LlmConfig } from "./config.ts";
import { structured, type LlmOptions } from "./llm.ts";
import { arr, obj, oneOf, pattern, str, type JsonSchema } from "./schema.ts";
import type { ProductSpec } from "./spec.ts";

export const TASK_KINDS = ["data", "logic", "ui", "test", "polish"] as const;

export interface BuildTask {
  id: string;
  title: string;
  kind: (typeof TASK_KINDS)[number];
  instructions: string;
  files: string[];
  acceptance: string[];
  dependsOn: string[];
}

export const PlanSchema: JsonSchema = obj({
  tasks: arr(
    obj({
      id: pattern("^[a-z0-9][a-z0-9-]*$", "kebab-case id, e.g. t1-data-model"),
      title: str(),
      kind: oneOf(TASK_KINDS),
      instructions: str(),
      files: arr(str(), { minItems: 1 }),
      acceptance: arr(str(), { minItems: 1 }),
      dependsOn: arr(str()),
    }),
    { minItems: 1, maxItems: 20 },
  ),
});

/** Plan-level checks. Pure. Dependencies must point at tasks listed earlier, so the order is always runnable. */
export function planProblems(tasks: BuildTask[], opts: { incremental?: boolean } = {}): string[] {
  const problems: string[] = [];
  if (!opts.incremental && tasks.length < 3) problems.push(`tasks: expected at least 3 tasks for a new app, got ${tasks.length}`);
  const seen = new Set<string>();
  for (const t of tasks) {
    if (seen.has(t.id)) problems.push(`tasks: duplicate id "${t.id}"`);
    for (const d of t.dependsOn) {
      if (d === t.id) problems.push(`tasks.${t.id}: depends on itself`);
      else if (!seen.has(d)) problems.push(`tasks.${t.id}: dependency "${d}" must be a task listed before it`);
    }
    for (const f of t.files) {
      if (f.startsWith("/") || f.split(/[\\/]/).includes("..")) problems.push(`tasks.${t.id}: file "${f}" must be a relative path inside the app`);
    }
    seen.add(t.id);
  }
  return problems;
}

/** Tasks that are ready to run: not done, and every dependency done. Pure. */
export function readyTasks(tasks: BuildTask[], done: ReadonlySet<string>): BuildTask[] {
  return tasks.filter((t) => !done.has(t.id) && t.dependsOn.every((d) => done.has(d)));
}

const SYSTEM = `You are a senior engineer who plans work for an autonomous coding agent.
The app is created from a template; its conventions are described in CONVENTIONS below. Follow them.
Produce 4-12 ordered tasks for a new app: (1) data model and storage, (2) domain logic with unit tests,
(3) one task per screen or closely related group of screens, (4) polish: empty states, errors, accessibility, copy.
Rules:
- Each task must fit in one agent session, list the files it creates or edits (relative paths), and have
  acceptance criteria that a test or a quick manual check can confirm.
- A task may only depend on tasks listed before it.
- Domain logic gets unit tests in the same task. Keep dependencies minimal; prefer the platform and the template.
- Never instruct copying any third-party brand, text, or design.
- Write titles, instructions and acceptance criteria in English (the agent reads them); UI copy itself stays Japanese.`;

export async function planTasks(
  cfg: LlmConfig,
  spec: ProductSpec,
  opts: LlmOptions & { conventions?: string; capabilities?: Capabilities; change?: string } = {},
): Promise<BuildTask[]> {
  const incremental = !!opts.change?.trim();
  const system = [
    SYSTEM,
    opts.conventions ? `CONVENTIONS:\n${opts.conventions.slice(0, 20_000)}` : "",
    incremental
      ? `INCREMENTAL MODE: the app already implements the ProductSpec. Plan ONLY the tasks for this change request, read existing code before editing it, and keep existing tests passing.\nCHANGE REQUEST:\n${opts.change}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const text = `ProductSpec:\n${JSON.stringify(spec, null, 1)}` + (opts.capabilities ? `\n\nCapabilities:\n${JSON.stringify(opts.capabilities, null, 1)}` : "");
  const plan = await structured<{ tasks: BuildTask[] }>(
    cfg,
    { name: "Plan", system, text, schema: PlanSchema, validate: (p) => planProblems(p.tasks, { incremental }) },
    opts,
  );
  return plan.tasks;
}

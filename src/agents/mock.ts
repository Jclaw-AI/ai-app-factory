/** Dry-run agent: calls no model. Useful for testing the pipeline itself. */
import type { AgentResult, AgentRunner, AgentTask } from "./types.ts";

export class MockRunner implements AgentRunner {
  readonly name = "mock";
  readonly calls: AgentTask[] = [];
  private readonly onRun: ((task: AgentTask, call: number) => Promise<void> | void) | undefined;
  constructor(onRun?: (task: AgentTask, call: number) => Promise<void> | void) {
    this.onRun = onRun;
  }
  async run(task: AgentTask): Promise<AgentResult> {
    this.calls.push(task);
    await this.onRun?.(task, this.calls.length);
    return { ok: true, summary: `mock: ${task.prompt.split("\n")[0]?.slice(0, 80)}`, costUsd: 0 };
  }
}

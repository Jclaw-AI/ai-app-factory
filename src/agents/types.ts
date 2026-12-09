export interface AgentTask {
  /** Working directory: the generated app. */
  cwd: string;
  prompt: string;
  maxTurns?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Human-readable progress ("edit src/App.tsx", "run npm test", ...). */
  onActivity?: (line: string) => void;
}

export interface AgentResult {
  ok: boolean;
  summary: string;
  costUsd?: number;
  inputTokens?: number;
  outputTokens?: number;
}

export interface AgentRunner {
  readonly name: string;
  run(task: AgentTask): Promise<AgentResult>;
}

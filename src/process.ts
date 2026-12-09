/** Child-process helper shared by agents, validators, the sandbox and the deployer. */
import { spawn } from "node:child_process";

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  input?: string | Buffer;
  /** Keep at most this many characters of combined output (the tail). */
  maxOutput?: number;
  signal?: AbortSignal;
  onLine?: (line: string, stream: "stdout" | "stderr") => void;
}

export interface RunResult {
  code: number;
  output: string;
  timedOut: boolean;
}

export type Exec = (cmd: string, args: string[], opts?: RunOptions) => Promise<RunResult>;

export const tail = (s: string, n: number) => (s.length > n ? `…${s.slice(-n)}` : s);

export const run: Exec = (cmd, args, opts = {}) =>
  new Promise((resolve) => {
    const max = opts.maxOutput ?? 200_000;
    let output = "";
    let timedOut = false;
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env ?? process.env, stdio: [opts.input != null ? "pipe" : "ignore", "pipe", "pipe"] });
    const partial = { stdout: "", stderr: "" };
    const feed = (stream: "stdout" | "stderr") => (d: Buffer) => {
      const s = d.toString();
      output = tail(output + s, max);
      if (!opts.onLine) return;
      const lines = (partial[stream] + s).split("\n");
      partial[stream] = lines.pop() ?? "";
      for (const l of lines) opts.onLine(l, stream);
    };
    child.stdout?.on("data", feed("stdout"));
    child.stderr?.on("data", feed("stderr"));
    if (opts.input != null) child.stdin?.end(opts.input);
    const kill = () => {
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5_000).unref();
    };
    const timer = opts.timeoutMs ? setTimeout(() => ((timedOut = true), kill()), opts.timeoutMs) : undefined;
    opts.signal?.addEventListener("abort", kill, { once: true });
    child.on("error", (e) => {
      if (timer) clearTimeout(timer);
      resolve({ code: 127, output: `${output}${e.message}`, timedOut });
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener("abort", kill);
      if (opts.onLine) for (const s of ["stdout", "stderr"] as const) if (partial[s]) opts.onLine(partial[s], s);
      resolve({ code: code ?? 1, output, timedOut });
    });
  });

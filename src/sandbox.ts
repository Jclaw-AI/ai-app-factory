/**
 * Isolated execution for generated code.
 *
 * Code written by an agent is untrusted: its build scripts, tests and dependencies run here, not on
 * the host. Every step gets a fresh, disposable container:
 *   - no network (only the dependency install step may reach the package registry)
 *   - read-only root filesystem, writable /tmp and the project directory only
 *   - all Linux capabilities dropped, no-new-privileges, non-root user
 *   - memory / CPU / process-count limits and a wall-clock timeout
 *   - no host environment: only an explicit allowlist of variables, and nothing that looks like a secret
 * node_modules lives in a per-project Docker volume, so Linux binaries never mix with the host's.
 */
import { createHash } from "node:crypto";
import { run as defaultRun, type Exec, type RunResult } from "./process.ts";

export interface SandboxOptions {
  image: string;
  memory?: string;
  cpus?: string;
  pids?: number;
  /** uid:gid inside the container. Defaults to the host user so files in the project stay yours. */
  user?: string;
  /** Extra environment for the step. Names that look like secrets are rejected. */
  env?: Record<string, string>;
  docker?: string;
  exec?: Exec;
}

export interface Step {
  command: string[];
  /** Only dependency installation should need this. */
  network: boolean;
  timeoutMs: number;
}

const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|COOKIE|SESSION|PRIVATE)/i;

export function hostUser(): string {
  const uid = process.getuid?.() ?? 1000;
  const gid = process.getgid?.() ?? 1000;
  // Never run as root inside the sandbox, even if the host process is root.
  return uid === 0 ? "1000:1000" : `${uid}:${gid}`;
}

/** Name of the node_modules volume for a project directory. Pure. */
export const modulesVolume = (hostDir: string) => `aaf-nm-${createHash("sha256").update(hostDir).digest("hex").slice(0, 12)}`;

/** `docker run` arguments for one step. Pure, so the isolation flags are unit-tested. */
export function sandboxArgs(hostDir: string, step: Step, o: SandboxOptions): string[] {
  const env = { CI: "1", HOME: "/tmp", npm_config_cache: "/tmp/.npm", npm_config_update_notifier: "false", NEXT_TELEMETRY_DISABLED: "1", ...o.env };
  const leaked = Object.keys(env).filter((k) => SECRET_NAME.test(k));
  if (leaked.length) throw new Error(`refusing to pass secret-like variables into the sandbox: ${leaked.join(", ")}`);
  if (hostDir.includes(",")) throw new Error(`project path must not contain a comma: ${hostDir}`);
  const memory = o.memory ?? "2g";
  return [
    "run",
    "--rm",
    "--init",
    "--network",
    step.network ? "bridge" : "none",
    "--read-only",
    "--tmpfs",
    "/tmp:rw,exec,nosuid,size=1g",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--pids-limit",
    String(o.pids ?? 512),
    "--memory",
    memory,
    "--memory-swap",
    memory,
    "--cpus",
    o.cpus ?? "2",
    "--user",
    o.user ?? hostUser(),
    ...Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]),
    "--mount",
    `type=bind,src=${hostDir},dst=/work`,
    "--mount",
    `type=volume,src=${modulesVolume(hostDir)},dst=/work/node_modules`,
    "-w",
    "/work",
    o.image,
    ...step.command,
  ];
}

/** One-time preparation: create the node_modules volume and hand it to the sandbox user. Pure. */
export function prepareVolumeArgs(hostDir: string, o: SandboxOptions): string[][] {
  const vol = modulesVolume(hostDir);
  return [
    ["volume", "create", vol],
    ["run", "--rm", "--network", "none", "--mount", `type=volume,src=${vol},dst=/nm`, o.image, "chown", o.user ?? hostUser(), "/nm"],
  ];
}

export type StepRunner = (hostDir: string, step: Step) => Promise<RunResult>;

/** Runs steps directly on this machine. Only for code you trust. */
export function localRunner(exec: Exec = defaultRun): StepRunner {
  return (hostDir, step) => {
    const [cmd, ...args] = step.command;
    return exec(cmd as string, args, { cwd: hostDir, env: { ...process.env, CI: "1" }, timeoutMs: step.timeoutMs });
  };
}

/** Runs each step in a fresh, locked-down container. */
export function dockerRunner(o: SandboxOptions): StepRunner {
  const exec = o.exec ?? defaultRun;
  const docker = o.docker ?? "docker";
  const prepared = new Set<string>();
  return async (hostDir, step) => {
    if (!prepared.has(hostDir)) {
      for (const args of prepareVolumeArgs(hostDir, o)) {
        const r = await exec(docker, args, { timeoutMs: 120_000 });
        if (r.code !== 0) return { ...r, output: `sandbox preparation failed: docker ${args.join(" ")}\n${r.output}` };
      }
      prepared.add(hostDir);
    }
    return exec(docker, sandboxArgs(hostDir, step, o), { timeoutMs: step.timeoutMs + 30_000 });
  };
}

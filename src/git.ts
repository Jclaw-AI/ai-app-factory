import { spawnSync } from "node:child_process";

export function git(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout.trim();
}

/** Uses the repository's identity when one is configured, otherwise a local placeholder. */
function identity(cwd: string): string[] {
  const r = spawnSync("git", ["config", "user.email"], { cwd, encoding: "utf8" });
  return r.status === 0 && r.stdout.trim() ? [] : ["-c", "user.name=ai-app-factory", "-c", "user.email=ai-app-factory@localhost"];
}

export function initRepo(cwd: string): void {
  git(cwd, "init", "-q", "-b", "main");
}

/**
 * Hash of the working tree including uncommitted and untracked files (stages everything).
 * Comparing two snapshots tells whether anything changed in between.
 */
export function snapshot(cwd: string): string {
  git(cwd, "add", "-A");
  return git(cwd, "write-tree");
}

export function hasChanges(cwd: string): boolean {
  return git(cwd, "status", "--porcelain").length > 0;
}

/** Commits everything; returns the short SHA, or null when there was nothing to commit. */
export function commitAll(cwd: string, message: string): string | null {
  git(cwd, "add", "-A");
  if (!hasChanges(cwd)) return null;
  git(cwd, ...identity(cwd), "commit", "-q", "--no-verify", "-m", message);
  return git(cwd, "rev-parse", "--short", "HEAD");
}

/** Throws away uncommitted edits (used when a task is abandoned). */
export function discardChanges(cwd: string): void {
  git(cwd, "reset", "-q", "--hard");
  git(cwd, "clean", "-q", "-fd");
}

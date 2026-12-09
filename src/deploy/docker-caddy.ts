/**
 * Single-host deployer: Docker + Caddy.
 *
 * Each app runs as one locked-down container on a shared Docker network. Caddy (see infra/) serves
 * <host> with automatic HTTPS and proxies to the container. Deploys are blue/green: the new container
 * must answer before traffic moves to it, and the previous image is kept for one-command rollback.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { run as defaultRun, type Exec } from "../process.ts";

export interface DeployOptions {
  /** Directory where infra/compose.yaml lives; Caddy reads <infraDir>/sites/*.caddy. */
  infraDir: string;
  network?: string;
  caddyContainer?: string;
  /** Port the app listens on inside its container (the template's nginx uses 8080). */
  port?: number;
  memory?: string;
  cpus?: string;
  docker?: string;
  exec?: Exec;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
  now?: () => Date;
}

export interface Release {
  image: string;
  container: string;
  at: string;
}

export interface DeployRecord {
  slug: string;
  host: string;
  current: Release | null;
  previous: Release | null;
}

const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$|^localhost$/;
const SLUG_RE = /^[a-z][a-z0-9-]{1,38}[a-z0-9]$/;

export function assertDeployable(slug: string, host: string): void {
  if (!SLUG_RE.test(slug)) throw new Error(`invalid app slug: ${slug}`);
  if (!HOST_RE.test(host)) throw new Error(`invalid host name: ${host}`);
}

/** Caddy site block for one app. Pure. */
export function caddySite(host: string, upstream: string): string {
  return [
    `${host} {`,
    "\tencode zstd gzip",
    "\theader {",
    "\t\tX-Content-Type-Options nosniff",
    "\t\tReferrer-Policy strict-origin-when-cross-origin",
    "\t\tX-Frame-Options DENY",
    "\t}",
    `\treverse_proxy ${upstream}`,
    "}",
    "",
  ].join("\n");
}

/** `docker run` arguments for an app container. Pure, so the hardening flags are unit-tested. */
export function containerArgs(name: string, image: string, o: Pick<DeployOptions, "network" | "memory" | "cpus">): string[] {
  return [
    "run",
    "-d",
    "--name",
    name,
    "--restart",
    "unless-stopped",
    "--network",
    o.network ?? "aaf",
    "--read-only",
    "--tmpfs",
    "/tmp:rw,nosuid,size=64m",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--pids-limit",
    "128",
    "--memory",
    o.memory ?? "256m",
    "--cpus",
    o.cpus ?? "0.5",
    "--log-opt",
    "max-size=10m",
    "--log-opt",
    "max-file=3",
    "--label",
    "dev.jclawai.aaf=app",
    image,
  ];
}

function writeAtomic(file: string, text: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}

export class DockerCaddyDeployer {
  private readonly o: DeployOptions;
  private readonly exec: Exec;
  private readonly docker: string;
  constructor(o: DeployOptions) {
    this.o = o;
    this.exec = o.exec ?? defaultRun;
    this.docker = o.docker ?? "docker";
  }

  private log(line: string) {
    this.o.log?.(line);
  }
  private recordFile(slug: string) {
    return path.join(this.o.infraDir, "state", `${slug}.json`);
  }
  private siteFile(slug: string) {
    return path.join(this.o.infraDir, "sites", `${slug}.caddy`);
  }
  private now() {
    return (this.o.now ?? (() => new Date()))();
  }

  record(slug: string): DeployRecord | null {
    const f = this.recordFile(slug);
    return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as DeployRecord) : null;
  }

  private async sh(args: string[], timeoutMs = 120_000): Promise<string> {
    this.log(`$ ${this.docker} ${args.join(" ")}`);
    const r = await this.exec(this.docker, args, { timeoutMs });
    if (r.code !== 0) throw new Error(`${this.docker} ${args[0]} failed (exit ${r.code}):\n${r.output.slice(-3000)}`);
    return r.output.trim();
  }

  /** Builds the app image from its Dockerfile, then switches traffic to it. */
  async deploy(slug: string, appDir: string, host: string): Promise<DeployRecord> {
    assertDeployable(slug, host);
    if (!existsSync(path.join(appDir, "Dockerfile"))) throw new Error(`${appDir}/Dockerfile not found`);
    const tag = this.now().getTime().toString(36);
    const image = `aaf-${slug}:${tag}`;
    await this.sh(["build", "--pull", "-t", image, appDir], 30 * 60_000);
    return this.release(slug, host, image);
  }

  /** Goes back to the previous image. */
  async rollback(slug: string): Promise<DeployRecord> {
    const rec = this.record(slug);
    if (!rec?.previous) throw new Error(`no previous release recorded for ${slug}`);
    return this.release(slug, rec.host, rec.previous.image);
  }

  private async release(slug: string, host: string, image: string): Promise<DeployRecord> {
    const before = this.record(slug);
    const container = `aaf-${slug}-${this.now().getTime().toString(36)}`;
    await this.sh(containerArgs(container, image, this.o));
    try {
      await this.waitHealthy(container);
    } catch (e) {
      await this.exec(this.docker, ["rm", "-f", container]);
      throw e;
    }
    writeAtomic(this.siteFile(slug), caddySite(host, `${container}:${this.o.port ?? 8080}`));
    await this.sh(["exec", this.o.caddyContainer ?? "aaf-caddy", "caddy", "reload", "--config", "/etc/caddy/Caddyfile"]);
    if (before?.current && before.current.container !== container) {
      await this.exec(this.docker, ["rm", "-f", before.current.container]);
    }
    const rec: DeployRecord = {
      slug,
      host,
      current: { image, container, at: this.now().toISOString() },
      previous: before?.current && before.current.image !== image ? before.current : (before?.previous ?? null),
    };
    writeAtomic(this.recordFile(slug), JSON.stringify(rec, null, 2));
    this.log(`live: https://${host} -> ${container}`);
    return rec;
  }

  private async waitHealthy(container: string, timeoutMs = 60_000): Promise<void> {
    const sleep = this.o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const url = `http://127.0.0.1:${this.o.port ?? 8080}/`;
    const until = Date.now() + timeoutMs;
    for (;;) {
      const r = await this.exec(this.docker, ["exec", container, "wget", "-q", "-O", "/dev/null", "-T", "5", url], { timeoutMs: 15_000 });
      if (r.code === 0) return;
      if (Date.now() >= until) {
        const logs = await this.exec(this.docker, ["logs", "--tail", "40", container]);
        throw new Error(`${container} did not answer on ${url} within ${timeoutMs / 1000}s\n${logs.output}`);
      }
      await sleep(2_000);
    }
  }
}

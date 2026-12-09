import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { assertDeployable, caddySite, containerArgs, DockerCaddyDeployer } from "../src/deploy/docker-caddy.ts";
import type { Exec } from "../src/process.ts";

test("caddy site proxies the host to the container with safe headers", () => {
  const s = caddySite("memo.example.com", "aaf-memo-1:8080");
  assert.match(s, /^memo\.example\.com \{/);
  assert.match(s, /reverse_proxy aaf-memo-1:8080/);
  assert.match(s, /X-Content-Type-Options nosniff/);
});

test("app containers are read-only, capability-free and resource-limited", () => {
  const a = containerArgs("aaf-memo-1", "aaf-memo:1", {});
  for (const flag of ["--read-only", "--cap-drop", "--security-opt", "--memory", "--cpus", "--pids-limit"]) assert.ok(a.includes(flag), flag);
  assert.equal(a.at(-1), "aaf-memo:1");
});

test("rejects unsafe slugs and host names before running anything", () => {
  assert.throws(() => assertDeployable("../etc", "memo.example.com"), /slug/);
  assert.throws(() => assertDeployable("memo", "memo.example.com; rm -rf /"), /host/);
  assert.doesNotThrow(() => assertDeployable("memo-app", "memo.example.com"));
});

function setup() {
  const root = mkdtempSync(path.join(tmpdir(), "aaf-deploy-"));
  const appDir = path.join(root, "memo-app");
  mkdirSync(appDir);
  writeFileSync(path.join(appDir, "Dockerfile"), "FROM scratch\n");
  const calls: string[][] = [];
  let healthy = true;
  const exec: Exec = async (_cmd, args) => {
    calls.push(args);
    const ok = args[0] !== "exec" || args.includes("caddy") || healthy;
    return { code: ok ? 0 : 1, output: "", timedOut: false };
  };
  let t = Date.UTC(2026, 0, 1);
  const deployer = new DockerCaddyDeployer({ infraDir: path.join(root, "infra"), exec, sleep: async () => {}, now: () => new Date((t += 1000)) });
  return { root, appDir, calls, deployer, setHealthy: (h: boolean) => (healthy = h) };
}

test("blue/green deploy: build, start, health check, switch Caddy, remove the old container", async () => {
  const { root, appDir, calls, deployer } = setup();
  const first = await deployer.deploy("memo-app", appDir, "memo.example.com");
  const second = await deployer.deploy("memo-app", appDir, "memo.example.com");
  assert.equal(second.previous?.image, first.current?.image);
  const site = readFileSync(path.join(root, "infra", "sites", "memo-app.caddy"), "utf8");
  assert.match(site, new RegExp(`reverse_proxy ${second.current!.container}:8080`));
  assert.deepEqual(calls.filter((c) => c[0] === "rm").at(-1), ["rm", "-f", first.current!.container]);
  const order = calls.slice(0, 4).map((c) => c[0]);
  assert.deepEqual(order, ["build", "run", "exec", "exec"]);
});

test("rollback switches back to the previous image", async () => {
  const { appDir, deployer } = setup();
  const first = await deployer.deploy("memo-app", appDir, "memo.example.com");
  await deployer.deploy("memo-app", appDir, "memo.example.com");
  const back = await deployer.rollback("memo-app");
  assert.equal(back.current?.image, first.current?.image);
});

test("an unhealthy release never receives traffic", async () => {
  const { root, appDir, calls, deployer, setHealthy } = setup();
  await deployer.deploy("memo-app", appDir, "memo.example.com");
  const site = readFileSync(path.join(root, "infra", "sites", "memo-app.caddy"), "utf8");
  setHealthy(false);
  await assert.rejects(deployer.deploy("memo-app", appDir, "memo.example.com"), /did not answer/);
  assert.equal(readFileSync(path.join(root, "infra", "sites", "memo-app.caddy"), "utf8"), site);
  assert.equal(calls.at(-1)![0], "rm");
});

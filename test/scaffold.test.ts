import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { git } from "../src/git.ts";
import { fill, placeholders, scaffold } from "../src/scaffold.ts";
import { sampleSpec } from "./helpers.ts";

test("placeholders are escaped for where they appear", () => {
  const v = placeholders(sampleSpec({ name: { ja: '<script>"x"', en: "X" } }));
  assert.equal(v.__APP_NAME__, "&lt;script&gt;&quot;x&quot;");
  assert.equal(JSON.parse(v.__APP_CONFIG__!).nameJa, '<script>"x"');
  assert.equal(fill("a __APP_SLUG__ __UNKNOWN__", v), "a kakeibo-note __UNKNOWN__");
});

test("scaffold creates a filled-in app as its own git repository", () => {
  const dest = path.join(mkdtempSync(path.join(tmpdir(), "aaf-new-")), "kakeibo-note");
  scaffold(sampleSpec(), dest);
  const pkg = JSON.parse(readFileSync(path.join(dest, "package.json"), "utf8"));
  assert.equal(pkg.name, "kakeibo-note");
  assert.match(readFileSync(path.join(dest, "index.html"), "utf8"), /<title>かけいぼノート<\/title>/);
  assert.match(readFileSync(path.join(dest, "src", "app.css"), "utf8"), /--primary: #2E5BFF/);
  assert.match(readFileSync(path.join(dest, "src", "app.config.ts"), "utf8"), /"tagline": "毎日の支出を 10 秒で記録"/);
  assert.ok(existsSync(path.join(dest, ".gitignore")));
  assert.ok(existsSync(path.join(dest, "product-spec.json")));
  assert.equal(git(dest, "status", "--porcelain"), "");
  assert.equal(git(dest, "rev-list", "--count", "HEAD"), "1");
  const leftovers = spawnSync("git", ["grep", "-l", "-E", "__APP_[A-Z]+__|__PRIMARY_COLOR__"], { cwd: dest, encoding: "utf8" });
  assert.equal(leftovers.status, 1, `placeholders left in: ${leftovers.stdout}`);
});

test("scaffold refuses to overwrite a non-empty directory", () => {
  const dest = path.join(mkdtempSync(path.join(tmpdir(), "aaf-new-")), "app");
  scaffold(sampleSpec(), dest, { git: false });
  assert.throws(() => scaffold(sampleSpec(), dest), /not empty/);
});

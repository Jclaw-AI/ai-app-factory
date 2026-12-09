/**
 * Creates a new app directory from a template, filled in from the product spec, as its own git repo.
 */
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { commitAll, initRepo } from "./git.ts";
import type { ProductSpec } from "./spec.ts";

export const TEMPLATES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "templates");
const TEXT = /\.(ts|tsx|js|mjs|json|html|css|md|svg|conf|txt|yml|yaml)$|^(Dockerfile|gitignore|\.dockerignore)$/;
const SKIP = new Set(["node_modules", "dist", ".git"]);

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

/** Placeholder -> value for a spec. Values are already escaped for where they appear. Pure. */
export function placeholders(spec: ProductSpec): Record<string, string> {
  const config = { slug: spec.slug, nameJa: spec.name.ja, nameEn: spec.name.en, tagline: spec.tagline, primaryColor: spec.visualDirection.primaryColor };
  return {
    __APP_CONFIG__: JSON.stringify(config, null, 2),
    __APP_SLUG__: spec.slug,
    __APP_NAME__: escapeHtml(spec.name.ja),
    __APP_TAGLINE__: escapeHtml(spec.tagline),
    __PRIMARY_COLOR__: spec.visualDirection.primaryColor,
  };
}

export function fill(text: string, values: Record<string, string>): string {
  return text.replace(/__APP_[A-Z]+__|__PRIMARY_COLOR__/g, (m) => values[m] ?? m);
}

function walk(dir: string, visit: (file: string) => void) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, visit);
    else visit(p);
  }
}

export interface ScaffoldOptions {
  template?: string;
  templatesDir?: string;
  git?: boolean;
}

/** Copies the template to `dest`, fills placeholders, stores the spec, and makes the first commit. */
export function scaffold(spec: ProductSpec, dest: string, opts: ScaffoldOptions = {}): void {
  const src = path.join(opts.templatesDir ?? TEMPLATES_DIR, opts.template ?? "web-app");
  if (!existsSync(src)) throw new Error(`template not found: ${src}`);
  if (existsSync(dest) && readdirSync(dest).length) throw new Error(`destination is not empty: ${dest}`);
  cpSync(src, dest, { recursive: true, filter: (p) => !SKIP.has(path.basename(p)) });
  const values = placeholders(spec);
  walk(dest, (file) => {
    if (!TEXT.test(path.basename(file))) return;
    const text = readFileSync(file, "utf8");
    const filled = fill(text, values);
    if (filled !== text) writeFileSync(file, filled);
  });
  if (existsSync(path.join(dest, "gitignore"))) renameSync(path.join(dest, "gitignore"), path.join(dest, ".gitignore"));
  writeFileSync(path.join(dest, "product-spec.json"), `${JSON.stringify(spec, null, 2)}\n`);
  if (opts.git !== false) {
    initRepo(dest);
    commitAll(dest, "chore: scaffold from ai-app-factory template");
  }
}

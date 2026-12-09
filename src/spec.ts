/**
 * ProductSpec: the single input of the build. It describes *what* to build, never how it looks in
 * someone else's product. It is generated from a plain-language requirement and meant to be read
 * and edited by a person before anything gets built (the human gate).
 */
import type { LlmConfig } from "./config.ts";
import { structured, type LlmOptions } from "./llm.ts";
import { arr, bool, int, nullable, obj, oneOf, pattern, str, type JsonSchema } from "./schema.ts";

export const PRIORITIES = ["must", "should", "later"] as const;
export const VERDICTS = ["go", "review", "drop"] as const;

export interface Feature {
  id: string;
  title: string;
  description: string;
  priority: (typeof PRIORITIES)[number];
  acceptance: string[];
}
export interface Screen {
  id: string;
  route: string;
  purpose: string;
  elements: string[];
  requiresAuth: boolean;
}
export interface Entity {
  name: string;
  fields: { name: string; type: string; note: string | null }[];
  ownedByUser: boolean;
}
export interface ProductSpec {
  slug: string;
  name: { ja: string; en: string };
  tagline: string;
  category: string;
  targetUsers: { persona: string; jobsToBeDone: string[] };
  features: Feature[];
  screens: Screen[];
  entities: Entity[];
  nonGoals: string[];
  compliance: { flags: string[]; verdict: (typeof VERDICTS)[number]; reason: string };
  visualDirection: { mood: string; primaryColor: string; notes: string };
  complexity: number;
}

export const SLUG_RE = "^[a-z][a-z0-9-]{1,38}[a-z0-9]$";
const ID_RE = "^[a-z][A-Za-z0-9]*$";

export const ProductSpecSchema: JsonSchema = obj({
  slug: pattern(SLUG_RE, "URL-safe app id: lowercase letters, digits and hyphens"),
  name: obj({ ja: str(), en: str() }),
  tagline: str(),
  category: str(),
  targetUsers: obj({ persona: str(), jobsToBeDone: arr(str(), { minItems: 1 }) }),
  features: arr(
    obj({
      id: pattern(ID_RE, "camelCase ASCII id"),
      title: str(),
      description: str(),
      priority: oneOf(PRIORITIES),
      acceptance: arr(str(), { minItems: 1 }),
    }),
    { minItems: 1 },
  ),
  screens: arr(
    obj({
      id: pattern(ID_RE, "camelCase ASCII id"),
      route: pattern("^/[A-Za-z0-9/:_-]*$", "ASCII URL path, e.g. /items/:id"),
      purpose: str(),
      elements: arr(str()),
      requiresAuth: bool(),
    }),
    { minItems: 1 },
  ),
  entities: arr(
    obj({
      name: pattern("^[A-Z][A-Za-z0-9]*$", "PascalCase ASCII name"),
      fields: arr(obj({ name: pattern(ID_RE, "camelCase ASCII name"), type: str(), note: nullable(str()) })),
      ownedByUser: bool(),
    }),
  ),
  nonGoals: arr(str()),
  compliance: obj({ flags: arr(str()), verdict: oneOf(VERDICTS), reason: str() }),
  visualDirection: obj({ mood: str(), primaryColor: pattern("^#[0-9a-fA-F]{6}$", "hex color like #2E5BFF"), notes: str() }),
  complexity: int(1, 5),
});

/** Checks that a schema cannot express. Pure. Returns problems; empty = fine. */
export function specProblems(spec: ProductSpec): string[] {
  const problems: string[] = [];
  const musts = spec.features.filter((f) => f.priority === "must").length;
  if (musts === 0) problems.push("features: at least one feature must have priority \"must\"");
  if (musts > 8) problems.push(`features: ${musts} "must" features is too many for a first version; keep it to 3-6`);
  const dupes = (xs: string[]) => [...new Set(xs.filter((x, i) => xs.indexOf(x) !== i))];
  for (const d of dupes(spec.features.map((f) => f.id))) problems.push(`features: duplicate id "${d}"`);
  for (const d of dupes(spec.screens.map((s) => s.id))) problems.push(`screens: duplicate id "${d}"`);
  for (const d of dupes(spec.screens.map((s) => s.route))) problems.push(`screens: duplicate route "${d}"`);
  for (const d of dupes(spec.entities.map((e) => e.name))) problems.push(`entities: duplicate name "${d}"`);
  for (const e of spec.entities) {
    for (const d of dupes(e.fields.map((f) => f.name))) problems.push(`entities.${e.name}: duplicate field "${d}"`);
  }
  if (!spec.screens.some((s) => s.route === "/")) problems.push('screens: one screen must have route "/"');
  if (spec.compliance.verdict === "drop" && !spec.compliance.reason.trim()) problems.push("compliance: a drop verdict needs a reason");
  return problems;
}

const SYSTEM = `あなたは日本のユーザー向け Web アプリのプロダクトマネージャーです。
利用者が書いた「作りたいアプリの説明」から、最初のバージョンの仕様（ProductSpec）を作ります。

守ること:
- 説明に書かれた課題を解く、独自のプロダクトとして設計する。他社の製品名・ロゴ・文言・デザインを使わない。名前は新しく考える。
- 最初のバージョンは must 機能を 3〜6 個に絞る。それぞれに、画面操作で確かめられる受け入れ条件を書く。
- ギャンブル、金融商品の売買、医療の診断、仮想通貨の発行に当たる機能があれば compliance.verdict を "drop" にし、理由を書く。判断に迷うものは "review"。
- 識別子（slug、id、route、エンティティ名、フィールド名）は半角英数字だけで書く。route の 1 つは "/"。
- 説明にない大きな機能は足さない。足さなかったものや後回しにするものは nonGoals に書く。
- 画面の文言は日本語前提。slug、name.en、識別子以外はすべて日本語で書く。`;

export async function generateSpec(
  cfg: LlmConfig,
  requirement: string,
  opts: LlmOptions & { slug?: string } = {},
): Promise<ProductSpec> {
  const text = `作りたいアプリの説明:\n${requirement.trim().slice(0, 40_000)}` + (opts.slug ? `\n\nslug は "${opts.slug}" にしてください。` : "");
  return structured<ProductSpec>(cfg, { name: "ProductSpec", system: SYSTEM, text, schema: ProductSpecSchema, validate: specProblems }, opts);
}

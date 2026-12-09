/**
 * Which shared capabilities an app needs (accounts, sharing, file uploads, AI).
 * Fewer is better: every capability is something to run, secure and explain in a privacy policy.
 * The model proposes; `settle` then applies the hard rules so the result is always consistent.
 */
import type { LlmConfig } from "./config.ts";
import { structured, type LlmOptions } from "./llm.ts";
import { arr, bool, obj, oneOf, str, type JsonSchema } from "./schema.ts";
import type { ProductSpec } from "./spec.ts";

export const LOGIN = ["none", "optional", "required"] as const;
export const AI_KINDS = ["text", "vision"] as const;

interface Item<T> {
  value: T;
  reason: string;
}
export interface Capabilities {
  login: Item<(typeof LOGIN)[number]>;
  shared: Item<boolean>;
  files: Item<boolean>;
  ai: Item<(typeof AI_KINDS)[number][]>;
}

const item = (value: JsonSchema) => obj({ value, reason: str() });
export const CapabilitiesSchema = obj({
  login: item(oneOf(LOGIN)),
  shared: item(bool()),
  files: item(bool()),
  ai: item(arr(oneOf(AI_KINDS))),
});

/**
 * Makes the decision consistent. Pure.
 * - Sharing data between people or calling AI on the server needs an account.
 * - Keeping files on a server needs at least an optional login.
 */
export function settle(c: Capabilities): Capabilities {
  if ((c.shared.value || c.ai.value.length > 0) && c.login.value !== "required") {
    const why = c.shared.value ? "他の利用者とデータを共有するため" : "AI の利用量をアカウント単位で管理するため";
    return { ...c, login: { value: "required", reason: `${c.login.reason}（${why}、ログイン必須に変更）` } };
  }
  if (c.files.value && c.login.value === "none") {
    return { ...c, login: { value: "optional", reason: `${c.login.reason}（ファイルをサーバーに置くため、ログイン可能に変更）` } };
  }
  return c;
}

const SYSTEM = `あなたは Web アプリの技術設計者です。仕様を読み、このアプリに必要な共通機能を決めます。使わないものは付けません。
- login: "none" = 端末内で完結する道具。"optional" = 登録なしで使え、端末間で引き継ぎたい人だけログイン（迷ったらこれ）。"required" = アカウントがないと成り立たない。
- shared: 二人以上の利用者がお互いのデータを見るときだけ true。
- files: 利用者のファイルをサーバーに置くときだけ true。端末内に保存するだけなら false。
- ai: 中心の機能に言語モデルが本当に必要なときだけ。"text" または "vision"。
各項目の reason に、仕様のどこからそう判断したかを日本語で一文書く。`;

export async function decideCapabilities(cfg: LlmConfig, spec: ProductSpec, opts: LlmOptions = {}): Promise<Capabilities> {
  const brief = {
    name: spec.name.ja,
    tagline: spec.tagline,
    persona: spec.targetUsers.persona,
    features: spec.features.map((f) => ({ title: f.title, description: f.description, priority: f.priority })),
    entities: spec.entities.map((e) => ({ name: e.name, ownedByUser: e.ownedByUser })),
    nonGoals: spec.nonGoals,
  };
  const c = await structured<Capabilities>(
    cfg,
    { name: "Capabilities", system: SYSTEM, text: `仕様:\n${JSON.stringify(brief, null, 1)}`, schema: CapabilitiesSchema, maxTokens: 4_000 },
    opts,
  );
  return settle(c);
}

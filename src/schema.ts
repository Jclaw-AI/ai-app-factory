/**
 * A tiny JSON Schema subset: enough to describe structured LLM output and to check it locally.
 *
 * The builders produce "strict" schemas (every property required, no extra properties), which is
 * what OpenAI's `json_schema` strict mode and Anthropic tool input schemas both accept. Optional
 * values are expressed as `nullable(...)` instead of leaving a property out.
 */

export type JsonSchema =
  | { type: "string"; enum?: string[]; pattern?: string; description?: string }
  | { type: "number" | "integer"; minimum?: number; maximum?: number; description?: string }
  | { type: "boolean"; description?: string }
  | { type: "null" }
  | { type: "array"; items: JsonSchema; minItems?: number; maxItems?: number; description?: string }
  | {
      type: "object";
      properties: Record<string, JsonSchema>;
      required: string[];
      additionalProperties: false;
      description?: string;
    }
  | { anyOf: JsonSchema[]; description?: string };

const desc = (description?: string) => (description ? { description } : {});

export const str = (description?: string): JsonSchema => ({ type: "string", ...desc(description) });
export const pattern = (re: string, description?: string): JsonSchema => ({ type: "string", pattern: re, ...desc(description) });
export const oneOf = (values: readonly string[], description?: string): JsonSchema => ({ type: "string", enum: [...values], ...desc(description) });
export const int = (minimum?: number, maximum?: number): JsonSchema => ({
  type: "integer",
  ...(minimum != null ? { minimum } : {}),
  ...(maximum != null ? { maximum } : {}),
});
export const bool = (description?: string): JsonSchema => ({ type: "boolean", ...desc(description) });
export const arr = (items: JsonSchema, opts: { minItems?: number; maxItems?: number; description?: string } = {}): JsonSchema => ({
  type: "array",
  items,
  ...opts,
});
export const obj = (properties: Record<string, JsonSchema>, description?: string): JsonSchema => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
  ...desc(description),
});
export const nullable = (s: JsonSchema): JsonSchema => ({ anyOf: [s, { type: "null" }] });

const kind = (v: unknown): string => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);

/** Validates `value` against `schema`. Returns a list of problems (empty = valid), each prefixed with its JSON path. */
export function check(schema: JsonSchema, value: unknown, path = "$"): string[] {
  if ("anyOf" in schema) {
    const attempts = schema.anyOf.map((s) => check(s, value, path));
    if (attempts.some((a) => a.length === 0)) return [];
    return attempts.sort((a, b) => a.length - b.length)[0] ?? [`${path}: no match`];
  }
  const k = kind(value);
  switch (schema.type) {
    case "null":
      return k === "null" ? [] : [`${path}: expected null, got ${k}`];
    case "boolean":
      return k === "boolean" ? [] : [`${path}: expected boolean, got ${k}`];
    case "string": {
      if (k !== "string") return [`${path}: expected string, got ${k}`];
      const s = value as string;
      if (schema.enum && !schema.enum.includes(s)) return [`${path}: "${s}" is not one of ${schema.enum.join(" | ")}`];
      if (schema.pattern && !new RegExp(schema.pattern).test(s)) return [`${path}: "${s}" does not match /${schema.pattern}/`];
      return [];
    }
    case "number":
    case "integer": {
      if (k !== "number" || Number.isNaN(value)) return [`${path}: expected ${schema.type}, got ${k}`];
      const n = value as number;
      if (schema.type === "integer" && !Number.isInteger(n)) return [`${path}: expected integer, got ${n}`];
      if (schema.minimum != null && n < schema.minimum) return [`${path}: ${n} < minimum ${schema.minimum}`];
      if (schema.maximum != null && n > schema.maximum) return [`${path}: ${n} > maximum ${schema.maximum}`];
      return [];
    }
    case "array": {
      if (k !== "array") return [`${path}: expected array, got ${k}`];
      const a = value as unknown[];
      const out: string[] = [];
      if (schema.minItems != null && a.length < schema.minItems) out.push(`${path}: needs at least ${schema.minItems} items`);
      if (schema.maxItems != null && a.length > schema.maxItems) out.push(`${path}: allows at most ${schema.maxItems} items`);
      a.forEach((item, i) => out.push(...check(schema.items, item, `${path}[${i}]`)));
      return out;
    }
    case "object": {
      if (k !== "object") return [`${path}: expected object, got ${k}`];
      const o = value as Record<string, unknown>;
      const out: string[] = [];
      for (const key of schema.required) if (!(key in o)) out.push(`${path}.${key}: missing`);
      for (const key of Object.keys(o)) {
        const sub = schema.properties[key];
        if (!sub) out.push(`${path}.${key}: unexpected property`);
        else out.push(...check(sub, o[key], `${path}.${key}`));
      }
      return out;
    }
  }
}

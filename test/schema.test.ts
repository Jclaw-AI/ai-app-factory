import assert from "node:assert/strict";
import { test } from "node:test";
import { arr, check, int, nullable, obj, oneOf, pattern, str } from "../src/schema.ts";

const S = obj({ id: pattern("^[a-z]+$"), kind: oneOf(["a", "b"]), n: int(1, 5), tags: arr(str(), { minItems: 1 }), note: nullable(str()) });

test("accepts a valid object", () => {
  assert.deepEqual(check(S, { id: "abc", kind: "a", n: 3, tags: ["x"], note: null }), []);
});

test("reports every problem with its path", () => {
  const problems = check(S, { id: "ABC", kind: "c", n: 9, tags: [], extra: 1 });
  assert.ok(problems.some((p) => p.startsWith("$.id:")));
  assert.ok(problems.some((p) => p.startsWith("$.kind:")));
  assert.ok(problems.some((p) => p.includes("maximum")));
  assert.ok(problems.some((p) => p.startsWith("$.tags:")));
  assert.ok(problems.includes("$.note: missing"));
  assert.ok(problems.includes("$.extra: unexpected property"));
});

test("builders produce strict schemas", () => {
  const o = S as { required: string[]; additionalProperties: boolean };
  assert.deepEqual(o.required, ["id", "kind", "n", "tags", "note"]);
  assert.equal(o.additionalProperties, false);
});

test("integers must be whole numbers", () => {
  assert.deepEqual(check(int(), 1), []);
  assert.equal(check(int(), 1.5).length, 1);
  assert.equal(check(int(), "1").length, 1);
});

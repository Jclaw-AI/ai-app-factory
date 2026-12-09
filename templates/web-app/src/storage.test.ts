import { describe, expect, it } from "vitest";
import { createStore, type KeyValueStore } from "./storage";

function memory(): KeyValueStore {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

describe("createStore", () => {
  it("returns the fallback until something is saved", () => {
    const s = createStore("app", "items", 1, [] as string[], memory());
    expect(s.load()).toEqual([]);
    s.save(["a"]);
    expect(s.load()).toEqual(["a"]);
  });

  it("namespaces keys by app, name and version", () => {
    expect(createStore("app", "items", 2, 0, memory()).key).toBe("app:items:v2");
  });

  it("falls back when stored data is broken", () => {
    const kv = memory();
    kv.setItem("app:items:v1", "{not json");
    expect(createStore("app", "items", 1, 42, kv).load()).toBe(42);
  });
});

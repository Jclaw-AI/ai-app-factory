import type { ProductSpec } from "../src/spec.ts";

export function sampleSpec(over: Partial<ProductSpec> = {}): ProductSpec {
  return {
    slug: "kakeibo-note",
    name: { ja: "かけいぼノート", en: "Kakeibo Note" },
    tagline: "毎日の支出を 10 秒で記録",
    category: "finance-tools",
    targetUsers: { persona: "一人暮らしの社会人", jobsToBeDone: ["月の支出を把握したい"] },
    features: [
      { id: "addExpense", title: "支出を記録", description: "金額と分類を入力", priority: "must", acceptance: ["金額を入れて保存すると一覧に出る"] },
      { id: "monthlySummary", title: "月の合計", description: "分類別の合計", priority: "should", acceptance: ["今月の合計が表示される"] },
    ],
    screens: [
      { id: "home", route: "/", purpose: "一覧と入力", elements: ["入力フォーム", "一覧"], requiresAuth: false },
      { id: "summary", route: "/summary", purpose: "集計", elements: ["グラフ"], requiresAuth: false },
    ],
    entities: [{ name: "Expense", fields: [{ name: "amount", type: "number", note: null }], ownedByUser: true }],
    nonGoals: ["銀行連携"],
    compliance: { flags: [], verdict: "go", reason: "" },
    visualDirection: { mood: "落ち着いた", primaryColor: "#2E5BFF", notes: "" },
    complexity: 2,
    ...over,
  };
}

/** A fetch stub that returns queued JSON responses and records the requests. */
export function fakeFetch(responses: { status?: number; body: unknown }[]) {
  const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) });
    const r = responses.shift();
    if (!r) throw new Error("no more fake responses");
    return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as typeof fetch;
  return { fetch: f, calls };
}

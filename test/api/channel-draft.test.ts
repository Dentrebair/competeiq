import { beforeEach, describe, expect, it, vi } from "vitest";

/** The draft route's contract: what is refused before spending, what is recorded, and what the browser sees. */

const mocks = vi.hoisted(() => ({
  configured: { current: true },
  authorized: { current: true },
  /** What the brand has spent on AI today, or null when it cannot be read. */
  spent: { current: 0 as number | null },
  profile: { current: null as Record<string, unknown> | null },
  rules: { current: [] as { channel: string | null; rule_text: string }[] },
  rows: {} as Record<string, unknown>,
  errors: {} as Record<string, { message: string } | undefined>,
  inserted: [] as [string, Record<string, unknown>][],
  run: vi.fn(),
}));

vi.mock("@/lib/dal", () => ({
  requireUserOrRespond: async () => (mocks.authorized.current ? null : Response.json({ error: "no" }, { status: 401 })),
  getBrand: async () => ({ id: "brand-1", name: "Mine", maxCompetitors: 2, maxAiUsdPerDay: 3 }),
}));
vi.mock("@/lib/gemini", async (original) => ({ ...(await original<typeof import("@/lib/gemini")>()), isGeminiConfigured: () => mocks.configured.current }));
vi.mock("@/lib/brand-profile", () => ({
  readBrandProfile: async () => mocks.profile.current,
  readBrandRules: async () => mocks.rules.current,
}));
vi.mock("@/lib/brand-context", () => ({
  brandProfileContext: (_profile: unknown, rules: { rule_text: string }[]) => `<brand_profile>${rules.map((r) => r.rule_text).join("|")}</brand_profile>`,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/agent/harness", () => ({ alertDraftTask: (input: unknown) => input, runAgent: mocks.run }));
vi.mock("@/lib/blueprint/tasks", () => ({ blueprintDraftTask: (subject: object, channel: string, tools: object) => ({ ...subject, channel, tools }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async () => ({ data: mocks.spent.current, error: mocks.spent.current === null ? { message: "denied" } : null }),
    from: (table: string) => {
      let inserting: Record<string, unknown> | null = null;
      const answer = () =>
        mocks.errors[inserting ? `insert:${table}` : table]
          ? { data: null, error: mocks.errors[inserting ? `insert:${table}` : table] }
          : { data: inserting ? { id: "d1", trace_id: "t1", ...inserting } : (mocks.rows[table] ?? null), error: null };
      const builder: Record<string, unknown> = {
        insert: (row: Record<string, unknown>) => {
          inserting = row;
          mocks.inserted.push([table, row]);
          return builder;
        },
        maybeSingle: async () => answer(),
        single: async () => answer(),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(answer()).then(resolve),
      };
      for (const step of ["select", "eq", "gt", "gte", "not", "order", "limit"]) builder[step] = () => builder;
      return builder;
    },
  }),
}));

const { POST } = await import("@/app/api/channel-draft/route");

const trace = { model: "m", tools_called: [], repair_attempts: 0, guardrail_fails: [], tokens_in: 1, tokens_out: 2, cost_usd: 0.01, latency_ms: 5 };
const ask = (body: unknown = { alertId: 7, channel: "email_sms_klaviyo" }, raw?: string) =>
  POST(new Request("https://app.example/api/channel-draft", { method: "POST", body: raw ?? JSON.stringify(body) }));
const frames = async (response: Response) => (await response.text()).split("\n").filter(Boolean).map((line) => JSON.parse(line));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.configured.current = true;
  mocks.authorized.current = true;
  mocks.spent.current = 0;
  mocks.profile.current = {
    stage: "growth", url: "https://www.mine.example", platform: "shopify", currency: "USD", pricing_posture: "never_discount",
    active_channels: ["email_sms_klaviyo", "seo"], hero_products: [{ title: "Tee" }],
  };
  mocks.rules.current = [];
  mocks.rows = {
    alerts: { id: 7, competitor_id: "c1", competitor_name: "Acme", event: "price_cut", product_url: "https://acme.example/products/x" },
    agent_runs: [{ cost_usd: "0.20" }],
    competitors: { url: "https://acme.example" },
    channel_drafts: [],
  };
  mocks.errors = {};
  mocks.inserted.length = 0;
  mocks.run.mockResolvedValue({ outcome: "draft", draft: { diagnosis: "d" }, trace });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("before anything is spent", () => {
  it.each<[string, number, () => void, unknown?, string?]>([
    ["a caller who is not signed in", 401, () => (mocks.authorized.current = false)],
    ["a missing key", 503, () => (mocks.configured.current = false)],
    ["malformed JSON", 400, () => {}, undefined, "nope"],
    ["a channel that does not exist", 400, () => {}, { alertId: 7, channel: "fax" }],
    ["a bad alert id", 400, () => {}, { alertId: "7", channel: "seo" }],
    ["an alert that is gone", 404, () => (mocks.rows.alerts = null)],
    ["a channel the owner does not sell on", 409, () => {}, { alertId: 7, channel: "youtube" }],
    ["an owner who has not finished Store setup", 409, () => (mocks.profile.current = null)],
    ["a day that has reached its limit", 429, () => (mocks.rows.agent_runs = [{ cost_usd: "0.6" }, { cost_usd: 0.4 }])],
    ["spending that cannot be read", 500, () => (mocks.errors.agent_runs = { message: "permission denied" })],
  ])("refuses %s", async (_label, status, arrange, body, raw) => {
    arrange();
    expect((await ask(body, raw)).status).toBe(status);
    expect(mocks.run).not.toHaveBeenCalled();
    expect(mocks.inserted).toHaveLength(0);
  });
});

describe("from a Launch Blueprint", () => {
  const body = { blueprintId: "b1", channel: "seo" };
  beforeEach(() => {
    mocks.rows.blueprints = { id: "b1", status: "ready", report: { rows: [] }, plan: { confidence: "low" } };
  });

  it("saves the draft against the Blueprint, in step with its plan, with no competitor page to look up", async () => {
    expect((await frames(await ask(body))).at(-1)).toMatchObject({ type: "done" });
    expect(mocks.run.mock.calls[0][0]).toMatchObject({ plan: { confidence: "low" }, channel: "seo", tools: { competitor: { origin: null }, objective: "first_channel_acquisition" } });
    expect(mocks.inserted[0]).toEqual(["agent_runs", expect.objectContaining({ trigger_type: "blueprint", blueprint_id: "b1", purpose: "channel_draft" })]);
    expect(mocks.inserted[1]).toEqual(["channel_drafts", expect.objectContaining({ blueprint_id: "b1", trace_id: "t1" })]);
    expect(mocks.inserted[1][1]).not.toHaveProperty("alert_id");
  });

  it.each<[string, () => void, object, number]>([
    ["one that is gone", () => (mocks.rows.blueprints = null), body, 409],
    ["both an alert and a Blueprint", () => {}, { ...body, alertId: 7 }, 400],
  ])("refuses %s", async (_label, arrange, asked, status) => {
    arrange();
    expect((await ask(asked)).status).toBe(status);
    expect(mocks.run).not.toHaveBeenCalled();
  });
});

describe("writing", () => {
  it("records the attempt, saves the draft against it, and hands it over", async () => {
    mocks.run.mockImplementation(async (_input, { onStep }) => {
      onStep("Writing the draft");
      return { outcome: "draft", draft: { diagnosis: "d" }, trace };
    });
    expect(await frames(await ask())).toEqual([{ type: "step", label: "Writing the draft" }, { type: "done", draft: expect.objectContaining({ id: "d1" }) }]);
    expect(mocks.inserted.map(([table]) => table)).toEqual(["agent_runs", "channel_drafts"]);
    expect(mocks.inserted[0][1]).toMatchObject({ trigger_type: "alert", outcome: "draft", cost_usd: 0.01 });
    expect(mocks.inserted[1][1]).toMatchObject({ trace_id: "t1", alert_id: 7, event: "price_cut" });
  });

  it("gives the agent only this channel's rules, and addresses it looked up itself", async () => {
    mocks.rules.current = [{ channel: null, rule_text: "everywhere" }, { channel: "seo", rule_text: "seo only" }];
    await frames(await ask());
    const input = mocks.run.mock.calls[0][0];
    expect(input.brand).toBe("<brand_profile>everywhere</brand_profile>");
    expect(input.check).toMatchObject({ posture: "never_discount", products: ["Tee"], ownHost: "mine.example" });
    expect(input.tools).toMatchObject({ ownStore: "https://www.mine.example", competitor: { origin: "https://acme.example" } });
  });

  it.each([
    [{ outcome: "fallback", note: { reason: "checks", what: "w", checks: [] }, trace }, { type: "fallback" }],
    [{ outcome: "error", message: "HTTP 500", trace }, { type: "error", message: "The draft could not be written. Try again." }],
  ])("records an attempt that gave no draft, and saves no draft", async (result, frame) => {
    mocks.run.mockResolvedValue(result);
    expect((await frames(await ask())).at(-1)).toMatchObject(frame);
    expect(mocks.inserted.map(([table]) => table)).toEqual(["agent_runs"]);
  });

  it("does not show a draft whose cost could not be recorded", async () => {
    mocks.errors["insert:agent_runs"] = { message: "down" };
    expect((await frames(await ask())).at(-1)).toMatchObject({ type: "error", message: expect.stringContaining("could not be saved") });
    expect(mocks.inserted.map(([table]) => table)).toEqual(["agent_runs"]);
  });

  it("stops the agent when the reader leaves, and still records what it cost", async () => {
    let stopped!: () => void;
    const seen = new Promise<void>((resolve) => (stopped = resolve));
    mocks.run.mockImplementation((_input, { signal }: { signal: AbortSignal }) =>
      new Promise((resolve) => signal.addEventListener("abort", () => { resolve({ outcome: "cancelled", trace }); stopped(); })));
    const reader = (await ask()).body!.getReader();
    await reader.cancel();
    await seen;
    await vi.waitFor(() => expect(mocks.inserted[0]?.[1]).toMatchObject({ outcome: "cancelled" }));
  });
});

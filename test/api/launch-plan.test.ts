import { beforeEach, describe, expect, it, vi } from "vitest";

/** The plan route's contract: what is refused before spending, what is recorded, and what is saved. */

const mocks = vi.hoisted(() => ({
  configured: { current: true },
  authorized: { current: true },
  /** What the brand has spent on AI today, or null when it cannot be read. */
  spent: { current: 0 as number | null },
  profile: { current: null as Record<string, unknown> | null },
  rows: {} as Record<string, unknown>,
  errors: {} as Record<string, { message: string } | undefined>,
  writes: [] as [string, Record<string, unknown>][],
  task: vi.fn((...input: unknown[]) => input),
  run: vi.fn(),
}));

vi.mock("@/lib/dal", () => ({
  requireUserOrRespond: async () => (mocks.authorized.current ? null : Response.json({ error: "no" }, { status: 401 })),
  getBrand: async () => ({ id: "brand-1", name: "Mine", maxCompetitors: 2, maxAiUsdPerDay: 3 }),
}));
vi.mock("@/lib/gemini", async (original) => ({ ...(await original<typeof import("@/lib/gemini")>()), isGeminiConfigured: () => mocks.configured.current }));
vi.mock("@/lib/brand-profile", () => ({ readBrandProfile: async () => mocks.profile.current, readBrandRules: async () => [] }));
vi.mock("@/lib/brand-context", () => ({ brandProfileContext: () => "<brand_profile/>" }));
vi.mock("@/lib/agent/harness", () => ({ runAgent: mocks.run }));
vi.mock("@/lib/blueprint/tasks", () => ({ launchPlanTask: mocks.task }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async () => ({ data: mocks.spent.current, error: mocks.spent.current === null ? { message: "denied" } : null }),
    from: (table: string) => {
      let written: Record<string, unknown> | null = null;
      let op = "";
      const answer = () => {
        const error = mocks.errors[`${op}${table}`] ?? null;
        return { data: error ? null : (written ?? mocks.rows[table] ?? null), error };
      };
      const write = (name: string) => (row: Record<string, unknown>) => {
        op = `${name}:`;
        written = row;
        mocks.writes.push([`${name}:${table}`, row]);
        return builder;
      };
      const builder: Record<string, unknown> = {
        insert: write("insert"),
        update: write("update"),
        maybeSingle: async () => answer(),
        single: async () => answer(),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(answer()).then(resolve),
      };
      for (const step of ["select", "eq", "gte"]) builder[step] = () => builder;
      return builder;
    },
  }),
}));

const { POST } = await import("@/app/api/launch-plan/route");

const trace = { model: "m", tools_called: [], repair_attempts: 0, guardrail_fails: [], tokens_in: 1, tokens_out: 2, cost_usd: 0.01, latency_ms: 5 };
const ask = (body: unknown = { blueprintId: "b1" }, raw?: string) =>
  POST(new Request("https://app.example/api/launch-plan", { method: "POST", body: raw ?? JSON.stringify(body) }));
const frames = async (response: Response) => (await response.text()).split("\n").filter(Boolean).map((line) => JSON.parse(line));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.configured.current = true;
  mocks.authorized.current = true;
  mocks.spent.current = 0;
  mocks.profile.current = {
    stage: "early_live", url: "https://www.mine.example", pricing_posture: "never_discount", active_channels: ["seo"], hero_products: [{ title: "Tee" }],
  };
  mocks.rows = { agent_runs: [{ cost_usd: "0.20" }], blueprints: { id: "b1", status: "ready", report: { rows: [{ id: "r1" }] }, plan: null, plan_feedback: null } };
  mocks.errors = {};
  mocks.writes.length = 0;
  mocks.run.mockResolvedValue({ outcome: "draft", draft: { confidence: "low" }, trace });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("before anything is spent", () => {
  it.each<[string, number, () => void, unknown?, string?]>([
    ["a caller who is not signed in", 401, () => (mocks.authorized.current = false)],
    ["a missing key", 503, () => (mocks.configured.current = false)],
    ["malformed JSON", 400, () => {}, undefined, "nope"],
    ["no Blueprint named", 400, () => {}, { blueprintId: 7 }],
    ["a day that has reached its limit", 429, () => (mocks.rows.agent_runs = [{ cost_usd: "0.6" }, { cost_usd: 0.4 }])],
    ["spending that cannot be read", 500, () => (mocks.errors.agent_runs = { message: "denied" })],
    ["a brand that has used all its AI for today", 429, () => (mocks.spent.current = 3)],
    ["a Blueprint that is gone", 409, () => (mocks.rows.blueprints = null)],
    ["an owner who has not finished Store setup", 409, () => (mocks.profile.current = null)],
    ["a store past the early stages", 409, () => (mocks.profile.current!.stage = "growth")],
    ["a comparison with no prices in it", 409, () => (mocks.rows.blueprints = { id: "b1", report: { rows: [] } })],
  ])("refuses %s", async (_label, status, arrange, body, raw) => {
    arrange();
    expect((await ask(body, raw)).status).toBe(status);
    expect(mocks.run).not.toHaveBeenCalled();
    expect(mocks.writes).toHaveLength(0);
  });
});

describe("writing", () => {
  it("records what it cost, then saves the plan and clears the old answer", async () => {
    expect((await frames(await ask())).at(-1)).toMatchObject({ type: "done", draft: { plan: { confidence: "low" }, plan_feedback: null } });
    expect(mocks.writes.map(([what]) => what)).toEqual(["insert:agent_runs", "update:blueprints"]);
    expect(mocks.writes[0][1]).toMatchObject({ trigger_type: "blueprint", blueprint_id: "b1", purpose: "launch_plan", outcome: "draft", cost_usd: 0.01 });
    expect(mocks.writes[1][1]).toMatchObject({ plan: { confidence: "low" }, plan_feedback: null, plan_feedback_at: null });
  });

  it("holds it to the owner's position, products and channels, and tells it about the last plan", async () => {
    (mocks.rows.blueprints as Record<string, unknown>).plan = { old: true };
    (mocks.rows.blueprints as Record<string, unknown>).plan_feedback = "not_relevant";
    await frames(await ask());
    const [subject, channels, last] = mocks.task.mock.calls[0] as [{ check: unknown }, string[], unknown];
    expect(subject.check).toEqual({ posture: "never_discount", stage: "early_live", products: ["Tee"], ownHost: "mine.example" });
    expect(channels).toEqual(["seo"]);
    expect(last).toEqual({ plan: { old: true }, feedback: "not_relevant" });
  });

  it("lets it choose from every channel when the owner has named none", async () => {
    mocks.profile.current!.active_channels = [];
    await frames(await ask());
    expect((mocks.task.mock.calls[0][1] as string[]).length).toBeGreaterThan(5);
  });

  it.each([
    [{ outcome: "fallback", note: { reason: "checks", what: "w", checks: [] }, trace }, { type: "fallback" }],
    [{ outcome: "error", message: "HTTP 500", trace }, { type: "error" }],
  ])("records an attempt that gave no plan, and leaves the last plan alone", async (result, frame) => {
    mocks.run.mockResolvedValue(result);
    expect((await frames(await ask())).at(-1)).toMatchObject(frame);
    expect(mocks.writes.map(([what]) => what)).toEqual(["insert:agent_runs"]);
  });

  it.each(["insert:agent_runs", "update:blueprints"])("does not show a plan when %s failed", async (step) => {
    mocks.errors[step] = { message: "down" };
    expect((await frames(await ask())).at(-1)).toMatchObject({ type: "error", message: expect.stringContaining("could not be saved") });
  });
});

// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useDiscovery } from "@/components/discovery/use-discovery";

const hold = vi.hoisted(() => ({ wait: (async () => {}) as () => Promise<void> }));
vi.mock("@/lib/progress-color", async (original) => ({
  ...(await original<typeof import("@/lib/progress-color")>()),
  holdAtComplete: () => hold.wait(),
}));


function stream(frames: unknown[], { close = true }: { close?: boolean } = {}) {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const frame of frames) controller.enqueue(encoder.encode(`${JSON.stringify(frame)}\n`));
        if (close) controller.close();
      },
    }),
  );
}

const suggestion = { id: "1", domain: "a.example", name: "A", match_score: 90 };
const results = (final: boolean) => ({ type: "results", suggestions: [suggestion], rejected: [], belowThreshold: 0, strongMatches: 1, final });

afterEach(() => {
  vi.unstubAllGlobals();
  hold.wait = async () => {};
});

describe("useDiscovery", () => {
  it("applies progress, activity and results as they arrive, and ends at 100%", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      stream([
        { type: "progress", percent: 30, stage: "searching", label: "Searching the web", round: 1, rounds: 3 },
        { type: "activity", text: "Searching the web", tone: "info" },
        { type: "progress", percent: 20, stage: "searching", label: "Searching the web", round: 1, rounds: 3 },
        results(true),
      ]),
    ));
    const { result } = renderHook(() => useDiscovery());
    act(() => result.current.start({ mode: "profile" }));
    expect(result.current.state.status).toBe("running");

    await waitFor(() => expect(result.current.state.status).toBe("idle"), { timeout: 3000 });
    const { state } = result.current;
    expect(state.suggestions).toEqual([suggestion]);
    expect(state.activity).toEqual([{ text: "Searching the web", tone: "info" }]);
    expect(state.percent).toBe(100);
    expect(state.hasSearched).toBe(true);
    expect(state.error).toBeNull();
  });

  it("stays running at 100% for a moment before giving way to the results", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => stream([results(true)])));
    let release!: () => void;
    hold.wait = () => new Promise<void>((resolve) => (release = resolve));
    const { result } = renderHook(() => useDiscovery());
    act(() => result.current.start({ mode: "profile" }));

    await waitFor(() => expect(result.current.state.percent).toBe(100));
    expect(result.current.state.status).toBe("running");
    act(() => release());
    await waitFor(() => expect(result.current.state.status).toBe("idle"), { timeout: 3000 });
  });

  it("never lets the percent move backwards", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      stream([
        { type: "progress", percent: 40, stage: "checking", label: "x" },
        { type: "progress", percent: 10, stage: "checking", label: "y" },
        results(false),
      ], { close: false }),
    ));
    const { result } = renderHook(() => useDiscovery());
    act(() => result.current.start({ mode: "profile" }));
    await waitFor(() => expect(result.current.state.label).toBe("y"));
    expect(result.current.state.percent).toBe(40);
    act(() => result.current.stop());
  });

  it("keeps interim results when stopped, and marks it stopped", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => stream([results(false)], { close: false })));
    const { result } = renderHook(() => useDiscovery());
    act(() => result.current.start({ mode: "profile" }));
    await waitFor(() => expect(result.current.state.suggestions).toHaveLength(1));
    act(() => result.current.stop());
    expect(result.current.state).toMatchObject({ status: "idle", stopped: true, hasSearched: true, error: null });
    expect(result.current.state.suggestions).toHaveLength(1);
  });

  it("reports a server error frame", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => stream([{ type: "error", message: "Search failed" }])));
    const { result } = renderHook(() => useDiscovery());
    act(() => result.current.start({ mode: "profile" }));
    await waitFor(() => expect(result.current.state.status).toBe("idle"));
    expect(result.current.state.error).toBe("Search failed");
    expect(result.current.state.percent).toBeLessThan(100);
  });

  it("treats a stream that ends without a final frame as a failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => stream([{ type: "progress", percent: 5, stage: "searching", label: "x" }])));
    const { result } = renderHook(() => useDiscovery());
    act(() => result.current.start({ mode: "profile" }));
    await waitFor(() => expect(result.current.state.status).toBe("idle"));
    expect(result.current.state.error).toMatch(/ended unexpectedly/);
  });

  it("surfaces an HTTP error body", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Not signed in" }), { status: 401 })));
    const { result } = renderHook(() => useDiscovery());
    act(() => result.current.start({ mode: "profile" }));
    await waitFor(() => expect(result.current.state.error).toBe("Not signed in"));
  });

  it("ignores a second start while one is running", async () => {
    const fetchMock = vi.fn(async () => stream([results(false)], { close: false }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useDiscovery());
    act(() => result.current.start({ mode: "profile" }));
    act(() => result.current.start({ mode: "profile" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    act(() => result.current.stop());
  });

  it("removes suggestions that were added or dismissed", () => {
    const { result } = renderHook(() => useDiscovery([suggestion as never]));
    act(() => result.current.remove(["1"]));
    expect(result.current.state.suggestions).toEqual([]);
  });
});

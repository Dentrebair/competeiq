// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAnalysis } from "@/components/analysis/use-analysis";

const hold = vi.hoisted(() => ({ wait: (async () => {}) as () => Promise<void> }));
vi.mock("@/lib/progress-color", async (original) => ({
  ...(await original<typeof import("@/lib/progress-color")>()),
  holdAtComplete: () => hold.wait(),
}));


/** A response whose frames the test releases one at a time, like a model reasoning. */
function liveResponse() {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  return {
    response: new Response(body, { status: 200, headers: { "content-type": "application/x-ndjson" } }),
    send: (frame: Record<string, unknown>) => controller.enqueue(encoder.encode(`${JSON.stringify(frame)}\n`)),
    sendRaw: (text: string) => controller.enqueue(encoder.encode(text)),
    close: () => controller.close(),
  };
}

const ANALYSIS = { id: "a1", alert_id: 7, deeper_impact: "It lands on your entry price.", alternatives: [] };

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  hold.wait = async () => {};
});

describe("useAnalysis", () => {
  it("starts idle, with nothing to show", () => {
    const { result } = renderHook(() => useAnalysis(7, vi.fn()));
    expect(result.current).toMatchObject({ status: "idle", phases: [], writing: false, startedAt: null, error: null });
  });

  it("shows each reasoning step as it arrives, then hands over the saved analysis", async () => {
    const live = liveResponse();
    fetchMock.mockResolvedValue(live.response);
    const onAnalysed = vi.fn();
    const { result } = renderHook(() => useAnalysis(7, onAnalysed));

    act(() => result.current.start("meaning"));
    expect(result.current.status).toBe("running");
    expect(result.current.startedAt).not.toBeNull();

    act(() => live.send({ type: "phase", title: "Analyzing the Deal" }));
    await waitFor(() => expect(result.current.phases).toEqual(["Analyzing the Deal"]));

    act(() => live.send({ type: "phase", title: "Evaluating the Options" }));
    await waitFor(() => expect(result.current.phases).toEqual(["Analyzing the Deal", "Evaluating the Options"]));

    act(() => live.send({ type: "writing" }));
    await waitFor(() => expect(result.current.writing).toBe(true));
    expect(onAnalysed).not.toHaveBeenCalled();

    act(() => {
      live.send({ type: "done", analysis: ANALYSIS });
      live.close();
    });
    await waitFor(() => expect(result.current.status).toBe("idle"));
    expect(onAnalysed).toHaveBeenCalledWith(ANALYSIS);
    expect(result.current.error).toBeNull();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/analysis");
    expect(JSON.parse(init.body)).toEqual({ alertId: 7, part: "meaning" });
  });

  it("does not list the same step twice in a row", async () => {
    const live = liveResponse();
    fetchMock.mockResolvedValue(live.response);
    const { result } = renderHook(() => useAnalysis(7, vi.fn()));

    act(() => result.current.start("meaning"));
    act(() => {
      live.send({ type: "phase", title: "Analyzing the Deal" });
      live.send({ type: "phase", title: "Analyzing the Deal" });
      live.send({ type: "phase", title: "Weighing a Bundle" });
    });

    await waitFor(() => expect(result.current.phases).toEqual(["Analyzing the Deal", "Weighing a Bundle"]));
  });

  it("copes with a frame split across network chunks", async () => {
    const live = liveResponse();
    fetchMock.mockResolvedValue(live.response);
    const onAnalysed = vi.fn();
    const { result } = renderHook(() => useAnalysis(7, onAnalysed));

    act(() => result.current.start("meaning"));
    const line = `${JSON.stringify({ type: "done", analysis: ANALYSIS })}\n`;
    act(() => {
      live.sendRaw(line.slice(0, 15));
      live.sendRaw(line.slice(15));
      live.close();
    });

    await waitFor(() => expect(onAnalysed).toHaveBeenCalledWith(ANALYSIS));
  });

  it("reports the model's error and offers a retry, without claiming success", async () => {
    const live = liveResponse();
    fetchMock.mockResolvedValue(live.response);
    const onAnalysed = vi.fn();
    const { result } = renderHook(() => useAnalysis(7, onAnalysed));

    act(() => result.current.start("meaning"));
    act(() => {
      live.send({ type: "error", message: "Gemini stopped the reply: quota exceeded" });
      live.close();
    });

    await waitFor(() => expect(result.current.status).toBe("idle"));
    expect(result.current.error).toBe("Gemini stopped the reply: quota exceeded");
    expect(onAnalysed).not.toHaveBeenCalled();

    // Trying again clears the old error and runs again.
    const second = liveResponse();
    fetchMock.mockResolvedValue(second.response);
    act(() => result.current.start("meaning"));
    expect(result.current.error).toBeNull();
    expect(result.current.status).toBe("running");
    act(() => second.close());
    await waitFor(() => expect(result.current.status).toBe("idle"));
  });

  it("treats a stream that ends without saying how it went as a failure", async () => {
    const live = liveResponse();
    fetchMock.mockResolvedValue(live.response);
    const onAnalysed = vi.fn();
    const { result } = renderHook(() => useAnalysis(7, onAnalysed));

    act(() => result.current.start("meaning"));
    act(() => {
      live.send({ type: "phase", title: "Analyzing the Deal" });
      live.close();
    });

    await waitFor(() => expect(result.current.error).toMatch(/stopped before it was finished/));
    expect(onAnalysed).not.toHaveBeenCalled();
  });

  it("shows the server's message when it refuses before streaming (not set up, gone, signed out)", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: "Deeper analysis is not set up yet — GEMINI_API_KEY is missing." }), { status: 503 }),
    );
    const { result } = renderHook(() => useAnalysis(7, vi.fn()));

    act(() => result.current.start("meaning"));

    await waitFor(() => expect(result.current.error).toContain("GEMINI_API_KEY"));
    expect(result.current.status).toBe("idle");
  });

  it("falls back to the status code when a failure has no readable body", async () => {
    fetchMock.mockResolvedValue(new Response("<html>bad gateway</html>", { status: 502 }));
    const { result } = renderHook(() => useAnalysis(7, vi.fn()));

    act(() => result.current.start("meaning"));

    await waitFor(() => expect(result.current.error).toBe("That didn't work (502)."));
  });

  it("reports a network failure", async () => {
    fetchMock.mockRejectedValue(new Error("Failed to fetch"));
    const { result } = renderHook(() => useAnalysis(7, vi.fn()));

    act(() => result.current.start("meaning"));

    await waitFor(() => expect(result.current.error).toBe("Failed to fetch"));
    expect(result.current.status).toBe("idle");
  });

  it("ignores a second click while one is running, so it cannot start two analyses", async () => {
    const live = liveResponse();
    fetchMock.mockResolvedValue(live.response);
    const { result } = renderHook(() => useAnalysis(7, vi.fn()));

    act(() => {
      result.current.start("meaning");
      result.current.start("meaning");
      result.current.start("meaning");
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    act(() => live.close());
    await waitFor(() => expect(result.current.status).toBe("idle"));
  });

  it("aborts the request when the page goes away, so it stops spending tokens", async () => {
    const live = liveResponse();
    let signal: AbortSignal | undefined;
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return live.response;
    });
    const { result, unmount } = renderHook(() => useAnalysis(7, vi.fn()));

    act(() => result.current.start("meaning"));
    await waitFor(() => expect(signal).toBeDefined());
    unmount();

    expect(signal?.aborted).toBe(true);
  });

  it("rests at 100% before handing over the result", async () => {
    const live = liveResponse();
    fetchMock.mockResolvedValue(live.response);
    const onAnalysed = vi.fn();
    let release!: () => void;
    hold.wait = () => new Promise<void>((resolve) => (release = resolve));
    const { result } = renderHook(() => useAnalysis(7, onAnalysed));

    act(() => result.current.start("meaning"));
    await waitFor(() => expect(result.current.status).toBe("running"));
    live.send({ type: "done", analysis: ANALYSIS });
    live.close();

    await waitFor(() => expect(result.current.completing).toBe(true));
    expect(onAnalysed).not.toHaveBeenCalled();
    expect(result.current.status).toBe("running");
    act(() => release());

    await waitFor(() => expect(onAnalysed).toHaveBeenCalledWith(ANALYSIS), { timeout: 3000 });
    await waitFor(() => expect(result.current.status).toBe("idle"), { timeout: 3000 });
  });

  it("stops on request: aborts the call, goes idle, and shows no error", async () => {
    const live = liveResponse();
    let signal: AbortSignal | undefined;
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return live.response;
    });
    const onAnalysed = vi.fn();
    const { result } = renderHook(() => useAnalysis(7, onAnalysed));

    act(() => result.current.start("meaning"));
    await waitFor(() => expect(signal).toBeDefined());
    act(() => result.current.stop());

    expect(signal?.aborted).toBe(true);
    expect(result.current).toMatchObject({ status: "idle", phases: [], error: null });
    expect(onAnalysed).not.toHaveBeenCalled();

    // And it can be started again afterwards.
    fetchMock.mockImplementation(async () => liveResponse().response);
    act(() => result.current.start("meaning"));
    await waitFor(() => expect(result.current.status).toBe("running"));
  });

  it("calls the latest callback, not the one from when it started", async () => {
    const live = liveResponse();
    fetchMock.mockResolvedValue(live.response);
    const first = vi.fn();
    const second = vi.fn();
    const { result, rerender } = renderHook(({ cb }) => useAnalysis(7, cb), { initialProps: { cb: first } });

    act(() => result.current.start("meaning"));
    rerender({ cb: second });
    act(() => {
      live.send({ type: "done", analysis: ANALYSIS });
      live.close();
    });

    await waitFor(() => expect(second).toHaveBeenCalledWith(ANALYSIS));
    expect(first).not.toHaveBeenCalled();
  });
});

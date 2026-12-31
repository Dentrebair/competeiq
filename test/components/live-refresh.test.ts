// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.hoisted(() => vi.fn());
const removeChannel = vi.hoisted(() => vi.fn());
const heard = vi.hoisted(() => ({ on: new Map<string, () => void>(), status: (() => {}) as (status: string) => void }));

vi.mock("next/navigation", () => {
  const router = { refresh };
  return { useRouter: () => router };
});
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    const channel = {
      on: (_type: string, { event, table }: { event: string; table: string }, tell: () => void) => {
        heard.on.set(`${event} ${table}`, tell);
        return channel;
      },
      subscribe: (tell: (status: string) => void) => {
        heard.status = tell;
        return channel;
      },
    };
    return { channel: () => channel, removeChannel };
  },
}));

import { LiveRefresh } from "@/components/live-refresh";

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("a page that keeps itself up to date", () => {
  it("says nothing while it is listening, and says so when it has stopped", () => {
    const { container } = render(createElement(LiveRefresh));
    expect(container.textContent).toBe("");
    act(() => heard.status("SUBSCRIBED"));
    expect(container.textContent).toBe("");
    act(() => heard.status("CHANNEL_ERROR"));
    expect(screen.getByRole("status").textContent).toContain("Not updating by itself");
    act(() => heard.status("SUBSCRIBED"));
    expect(container.textContent).toBe("");
  });

  it("asks for the page once when a check writes several alerts, and again for a briefing", () => {
    render(createElement(LiveRefresh));
    for (let i = 0; i < 5; i += 1) heard.on.get("INSERT alerts")!();
    expect(refresh).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(2000));
    expect(refresh).toHaveBeenCalledTimes(1);
    heard.on.get("UPDATE digests")!();
    act(() => vi.advanceTimersByTime(2000));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("stops listening, and does not reload, once the page is left", () => {
    const { unmount } = render(createElement(LiveRefresh));
    heard.on.get("INSERT alerts")!();
    unmount();
    vi.advanceTimersByTime(5000);
    expect(refresh).not.toHaveBeenCalled();
    expect(removeChannel).toHaveBeenCalledOnce();
  });
});

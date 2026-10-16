import { describe, expect, it } from "vitest";

import { readNdjson } from "@/lib/ndjson";

function streamOf(chunks: string[]) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function all(chunks: string[]) {
  const frames = [];
  for await (const frame of readNdjson(streamOf(chunks))) frames.push(frame);
  return frames;
}

describe("readNdjson", () => {
  it("reads one frame per line", async () => {
    expect(await all(['{"type":"a"}\n{"type":"b","n":1}\n'])).toEqual([{ type: "a" }, { type: "b", n: 1 }]);
  });

  it("reassembles a frame split across chunks at any point", async () => {
    const whole = '{"type":"text","text":"héllo wörld"}\n{"type":"done"}\n';
    for (let cut = 1; cut < whole.length; cut++) {
      expect(await all([whole.slice(0, cut), whole.slice(cut)]), `cut at ${cut}`).toEqual([
        { type: "text", text: "héllo wörld" },
        { type: "done" },
      ]);
    }
  });

  it("does not split a multi-byte character delivered in pieces", async () => {
    const bytes = new TextEncoder().encode('{"t":"€"}\n');
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 7)); // ends inside the three-byte euro sign
        controller.enqueue(bytes.slice(7));
        controller.close();
      },
    });
    const frames = [];
    for await (const frame of readNdjson(stream)) frames.push(frame);
    expect(frames).toEqual([{ t: "€" }]);
  });

  it("still yields a last frame that has no trailing newline", async () => {
    expect(await all(['{"type":"a"}\n{"type":"done"}'])).toEqual([{ type: "a" }, { type: "done" }]);
  });

  it("skips blank lines, garbage and non-objects instead of ending the stream", async () => {
    expect(await all(['\n{"type":"a"}\nnot json\n42\n[1]\n"str"\n{"type":"b"}\n'])).toEqual([{ type: "a" }, { type: "b" }]);
  });

  it("yields nothing for an empty stream", async () => {
    expect(await all([])).toEqual([]);
  });
});

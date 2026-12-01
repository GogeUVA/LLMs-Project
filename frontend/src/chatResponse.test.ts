import { describe, expect, it, vi } from "vitest";
import { ChatResponseError, readChatReply } from "./chatResponse";

function stream(chunks: string[]) {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
        controller.close();
      },
    }),
    { headers: { "content-type": "application/x-ndjson" } },
  );
}
describe("issue #37 streamed chat response", () => {
  it("decodes split events and reports thinking/correction progress", async () => {
    const progress = vi.fn();
    const reply = { status: "ready", text: "café" };
    expect(
      await readChatReply(
        stream([
          '\n{"type":"progress"}\n{"type":"progress","stage":"correcting"}\n{"type":"rep',
          `ly","reply":${JSON.stringify(reply)}}\n`,
        ]),
        progress,
      ),
    ).toEqual(reply);
    expect(progress.mock.calls).toEqual([["thinking"], ["correcting"]]);
  });
  it("accepts a final reply without a trailing newline", async () => {
    expect(
      await readChatReply(
        stream(['{"type":"reply","reply":{"status":"ready"}}']),
        vi.fn(),
      ),
    ).toEqual({ status: "ready" });
  });
  it("propagates safe HTTP and stream errors", async () => {
    await expect(
      readChatReply(new Response(null, { status: 503 }), vi.fn()),
    ).rejects.toMatchObject({ status: 503 });
    await expect(
      readChatReply(stream(['{"type":"error","status":504}\n']), vi.fn()),
    ).rejects.toBeInstanceOf(ChatResponseError);
    await expect(
      readChatReply(stream(['{"type":"progress"}\n']), vi.fn()),
    ).rejects.toThrow("Incomplete response stream");
    await expect(
      readChatReply(stream(["invalid\n"]), vi.fn()),
    ).rejects.toBeInstanceOf(SyntaxError);
    await expect(
      readChatReply(
        new Response(null, {
          headers: { "content-type": "application/x-ndjson" },
        }),
        vi.fn(),
      ),
    ).rejects.toThrow("Missing response stream");
  });
});

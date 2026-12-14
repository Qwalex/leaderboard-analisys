import { describe, expect, it } from "vitest";
import { createPolymarketClient } from "./client";
import { PolymarketError } from "./errors";

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("createPolymarketClient", () => {
  it("повторяет запрос после 429 и ждёт Retry-After", async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const client = createPolymarketClient({
      baseUrl: "https://example.test",
      acquire: async () => {},
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) {
          return jsonResponse(
            429,
            { error: "busy", code: "rate_limited", retryable: true, trace_id: "t1" },
            { "retry-after": "1", "x-trace-id": "t1" },
          );
        }
        return jsonResponse(200, {
          data: [],
          pagination: { limit: 1, offset: 0, has_more: false, next_cursor: null },
        });
      },
    });

    const page = await client.getLeaderboard({ timePeriod: "all", limit: 1 });
    expect(calls).toBe(2);
    expect(sleeps).toEqual([1000]);
    expect(page.data).toEqual([]);
  });

  it("не повторяет обычную ошибку 400", async () => {
    let calls = 0;
    const client = createPolymarketClient({
      baseUrl: "https://example.test",
      acquire: async () => {},
      sleep: async () => {
        throw new Error("sleep не должен вызываться");
      },
      fetchImpl: async () => {
        calls += 1;
        return jsonResponse(
          400,
          { error: "bad cursor", code: "invalid_request", retryable: false, trace_id: "bad" },
          { "x-trace-id": "bad" },
        );
      },
    });

    await expect(client.getLeaderboard({ timePeriod: "all" })).rejects.toBeInstanceOf(PolymarketError);
    await expect(client.getLeaderboard({ timePeriod: "all" })).rejects.toMatchObject({
      status: 400,
      traceId: "bad",
      retryable: false,
    });
    expect(calls).toBe(2);
  });
});

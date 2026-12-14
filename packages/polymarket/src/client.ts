import { PolymarketError } from "./errors";
import {
  parseActivityTrade,
  parseLeader,
  parsePage,
  parsePnlPoint,
  parsePortfolioValue,
  parsePosition,
  parseUserStats,
} from "./parse";
import type { ActivityQuery, LeaderRow, LeaderboardQuery, Page, PositionsQuery } from "./types";

type FetchLike = (input: string, init?: { headers?: Record<string, string> }) => Promise<Response>;

export type PolymarketClientOptions = {
  baseUrl: string;
  fetchImpl?: FetchLike;
  acquire?: () => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
  onResponse?: (info: { route: string; status: number; traceId: string | null }) => void;
  penalize?: (ms: number) => Promise<void>;
  maxAttempts?: number;
};

function sleepDefault(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createPolymarketClient(options: PolymarketClientOptions) {
  const fetchImpl = options.fetchImpl ?? ((input: string, init?: { headers?: Record<string, string> }) => fetch(input, init));
  const acquire = options.acquire ?? (async () => {});
  const sleep = options.sleep ?? sleepDefault;
  const maxAttempts = options.maxAttempts ?? 4;
  const baseUrl = options.baseUrl.replace(/\/$/, "");

  async function request(route: string, query: Record<string, string | number | null | undefined>) {
    const url = new URL(baseUrl + route);
    for (const [key, value] of Object.entries(query)) {
      if (value == null || value === "") continue;
      url.searchParams.set(key, String(value));
    }

    let lastError: PolymarketError | null = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      await acquire();
      const response = await fetchImpl(url.toString(), {
        headers: { accept: "application/json" },
      });
      const traceId = response.headers.get("x-trace-id");
      options.onResponse?.({ route, status: response.status, traceId });
      if (response.status === 429 || response.status === 503) {
        const retryAfter = Number(response.headers.get("retry-after"));
        const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : attempt * 1000;
        await options.penalize?.(waitMs);
        lastError = new PolymarketError(
          `Polymarket ${response.status} на ${route}`,
          response.status,
          response.status === 429 ? "rate_limited" : "request_timeout",
          traceId,
          true,
        );
        if (attempt === maxAttempts) throw lastError;
        await sleep(waitMs);
        continue;
      }
      const text = await response.text();
      const body = text ? safeJson(text) : null;
      if (!response.ok) {
        const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
        throw new PolymarketError(
          typeof record.error === "string" ? record.error : `Polymarket ${response.status} на ${route}`,
          response.status,
          typeof record.code === "string" ? record.code : "http_error",
          typeof record.trace_id === "string" ? record.trace_id : traceId,
          record.retryable === true,
        );
      }
      return body;
    }
    throw lastError ?? new PolymarketError(`Пустой ответ ${route}`, 0, "internal", null, false);
  }

  return {
    async getLeaderboard(query: LeaderboardQuery): Promise<Page<LeaderRow>> {
      const body = await request("/v2/leaderboard", {
        time_period: query.timePeriod,
        category: query.category ?? "overall",
        sort_by: query.sortBy ?? "PNL",
        limit: query.limit ?? 100,
        cursor: query.cursor,
      });
      return parsePage(body, parseLeader);
    },
    async getUserStats(user: string) {
      const body = await request("/v2/user-stats", { user });
      return parseUserStats(body);
    },
    async getUserPnl(user: string, interval: string, fidelity: string) {
      const body = await request("/v2/user-pnl", { user, interval, fidelity });
      const data = body && typeof body === "object" ? (body as { data?: { points?: unknown[] } }).data : null;
      const points = Array.isArray(data?.points) ? data.points : [];
      return points
        .map(parsePnlPoint)
        .filter((point): point is NonNullable<typeof point> => point != null)
        .sort((a, b) => a.timestamp - b.timestamp);
    },
    async getActivity(query: ActivityQuery) {
      const body = await request("/v2/activity", {
        user: query.user,
        type: query.type ?? "TRADE",
        start: query.start,
        end: query.end,
        limit: query.limit ?? 100,
        cursor: query.cursor,
      });
      return parsePage(body, (row) => parseActivityTrade(row, query.user));
    },
    async getPositions(query: PositionsQuery) {
      const body = await request("/v2/positions", {
        user: query.user,
        status: query.status ?? "OPEN",
        sort_by: query.sortBy,
        limit: query.limit ?? 100,
        cursor: query.cursor,
      });
      return parsePage(body, parsePosition);
    },
    async getValue(user: string) {
      const body = await request("/v2/value", { user });
      return parsePortfolioValue(body);
    },
  };
}

function safeJson(text: string) {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export type PolymarketClient = ReturnType<typeof createPolymarketClient>;

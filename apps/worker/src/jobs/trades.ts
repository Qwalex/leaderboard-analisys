import { trades } from "@leaderboard/db";
import type { ActivityTrade } from "@leaderboard/polymarket";
import type Redis from "ioredis";
import { chunk } from "../chunk";
import type { WorkerContext } from "../context";
import { forwardCopy } from "./copy";
import { tradesIngested } from "../metrics";

export type LivePayload = {
  dedupeKey: string;
  wallet: string;
  userName: string;
  side: string | null;
  title: string;
  outcome: string;
  size: number | null;
  price: number | null;
  usdcSize: number | null;
  tradedAt: string;
  eventSlug: string;
};

export function tradeDedupeKey(trade: ActivityTrade) {
  return [
    trade.wallet,
    trade.transactionHash ?? "",
    trade.conditionId ?? "",
    trade.side ?? "",
    String(trade.timestamp),
    trade.sizeRaw,
    trade.priceRaw,
    trade.outcome,
  ].join("|");
}

export async function storeTrades(ctx: WorkerContext, rows: ActivityTrade[], userName: string) {
  const unique = new Map<string, (typeof rows)[number] & { dedupeKey: string }>();
  for (const trade of rows) {
    if (!trade.wallet) continue;
    const dedupeKey = tradeDedupeKey(trade);
    unique.set(dedupeKey, { ...trade, dedupeKey });
  }
  if (unique.size === 0) return [];

  const values = [...unique.values()].map((trade) => ({
    dedupeKey: trade.dedupeKey,
    wallet: trade.wallet,
    transactionHash: trade.transactionHash,
    conditionId: trade.conditionId,
    tokenId: trade.tokenId,
    side: trade.side,
    size: trade.size,
    price: trade.price,
    usdcSize: trade.usdcSize,
    outcome: trade.outcome,
    outcomeIndex: trade.outcomeIndex,
    title: trade.title,
    slug: trade.slug,
    eventSlug: trade.eventSlug,
    isCombo: trade.isCombo,
    tradedAt: new Date(trade.timestamp * 1000),
  }));

  const inserted = [];
  for (const part of chunk(values, 80)) {
    const saved = await ctx.db
      .insert(trades)
      .values(part)
      .onConflictDoNothing({ target: trades.dedupeKey })
      .returning();
    inserted.push(...saved);
  }
  if (inserted.length === 0) return [];
  tradesIngested.inc(inserted.length);
  await forwardCopy(ctx, inserted);
  await publishTrades(
    ctx.redis,
    inserted.map((row) => ({
      dedupeKey: row.dedupeKey,
      wallet: row.wallet,
      userName,
      side: row.side,
      title: row.title,
      outcome: row.outcome,
      size: row.size,
      price: row.price,
      usdcSize: row.usdcSize,
      tradedAt: row.tradedAt.toISOString(),
      eventSlug: row.eventSlug,
    })),
  );
  return inserted;
}

async function publishTrades(redis: Redis, payloads: LivePayload[]) {
  const pipeline = redis.pipeline();
  for (const payload of payloads) pipeline.publish("trades:live", JSON.stringify(payload));
  await pipeline.exec();
}

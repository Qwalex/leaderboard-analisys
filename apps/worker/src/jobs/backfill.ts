import { ingestCursors, traders, trades } from "@leaderboard/db";
import type { ActivityTrade } from "@leaderboard/polymarket";
import { and, eq, sql } from "drizzle-orm";
import type { WorkerContext } from "../context";
import { watchedWallets } from "./score";
import { storeTrades } from "./trades";

export async function backfillWallet(ctx: WorkerContext, wallet: string, days: number) {
  const start = Math.floor(Date.now() / 1000) - days * 86_400;
  let cursor: string | null = null;
  let pages = 0;
  let stored = 0;
  let newest = 0;
  const name = await walletName(ctx, wallet);
  do {
    const page = await ctx.client.getActivity({
      user: wallet,
      type: "TRADE",
      start,
      limit: 100,
      cursor,
    });
    stored += (await storeTrades(ctx, page.data, name)).length;
    for (const trade of page.data) newest = Math.max(newest, trade.timestamp);
    if (page.data.length > 0 && page.data.every((trade: ActivityTrade) => trade.timestamp < start)) break;
    if (!page.hasMore || !page.nextCursor) break;
    cursor = page.nextCursor;
    pages += 1;
  } while (pages < 40);

  if (newest > 0) await moveWatermark(ctx, wallet, newest);
  ctx.logger.info({ wallet, days, stored, pages }, "история сделок догружена");
  return stored;
}

export async function extendHistory(ctx: WorkerContext) {
  const people = await watchedWallets(ctx);
  const border = new Date(Date.now() - ctx.config.historyDays * 86_400_000);
  let stored = 0;
  for (const person of people) {
    const [oldest] = await ctx.db
      .select({ ts: sql<Date | null>`min(${trades.tradedAt})` })
      .from(trades)
      .where(eq(trades.wallet, person.wallet));
    const ts = oldest?.ts ? new Date(oldest.ts) : null;
    if (ts && ts <= border) continue;
    stored += await backfillWallet(ctx, person.wallet, ctx.config.historyDays);
  }
  return stored;
}

async function walletName(ctx: WorkerContext, wallet: string) {
  const [row] = await ctx.db
    .select({ userName: traders.userName })
    .from(traders)
    .where(eq(traders.wallet, wallet));
  return row?.userName || wallet;
}

async function moveWatermark(ctx: WorkerContext, wallet: string, epochSeconds: number) {
  const next = new Date(epochSeconds * 1000);
  const [current] = await ctx.db
    .select({ watermark: ingestCursors.watermark })
    .from(ingestCursors)
    .where(and(eq(ingestCursors.wallet, wallet), eq(ingestCursors.stream, "activity")));
  const watermark =
    current?.watermark && current.watermark > next ? current.watermark : next;
  const updatedAt = new Date();
  await ctx.db
    .insert(ingestCursors)
    .values({ wallet, stream: "activity", watermark, updatedAt })
    .onConflictDoUpdate({
      target: [ingestCursors.wallet, ingestCursors.stream],
      set: { watermark, updatedAt },
    });
}

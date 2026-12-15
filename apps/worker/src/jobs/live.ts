import { ingestCursors, pnlPoints, positions, traders } from "@leaderboard/db";
import { PolymarketError, type PositionRow } from "@leaderboard/polymarket";
import { and, eq, sql } from "drizzle-orm";
import { chunk } from "../chunk";
import type { WorkerContext } from "../context";
import { activeCopyAssignments } from "./copy";
import { watchedWallets } from "./score";
import { storeTrades } from "./trades";

export type ActivityScope = "live" | "copy" | "watch";

async function activityTargets(ctx: WorkerContext, scope: ActivityScope) {
  const live = new Set(ctx.config.liveCopyWallets);
  const assigned = await activeCopyAssignments(ctx);
  const byWallet = new Map(assigned.map((row) => [row.wallet.toLowerCase(), row]));
  if (scope === "live") {
    return [...live].map((wallet) => ({
      wallet: byWallet.get(wallet)?.wallet ?? wallet,
      userName: byWallet.get(wallet)?.userName || wallet,
    }));
  }
  if (scope === "copy") {
    return assigned
      .filter((row) => !live.has(row.wallet.toLowerCase()))
      .map((row) => ({ wallet: row.wallet, userName: row.userName }));
  }
  const skip = new Set<string>([...live, ...assigned.map((row) => row.wallet.toLowerCase())]);
  return (await watchedWallets(ctx)).filter((person) => !skip.has(person.wallet.toLowerCase()));
}

export async function pollActivity(ctx: WorkerContext, scope: ActivityScope = "watch") {
  const people = await activityTargets(ctx, scope);
  let stored = 0;
  let failed = 0;
  for (const person of people) {
    try {
      stored += await pollWallet(ctx, person.wallet, person.userName);
    } catch (error) {
      failed += 1;
      ctx.logger.error(
        { wallet: person.wallet, traceId: error instanceof PolymarketError ? error.traceId : undefined, err: error },
        "не удалось прочитать ленту",
      );
    }
  }
  if (people.length > 0 && failed === people.length) throw new Error("Лента всех наблюдаемых кошельков недоступна");
  return stored;
}

async function pollWallet(ctx: WorkerContext, wallet: string, userName: string) {
  const [cursorRow] = await ctx.db
    .select({ watermark: ingestCursors.watermark })
    .from(ingestCursors)
    .where(and(eq(ingestCursors.wallet, wallet), eq(ingestCursors.stream, "activity")));
  if (!cursorRow?.watermark) return 0;
  const start = Math.floor(cursorRow.watermark.getTime() / 1000) - 5;
  let cursor: string | null = null;
  let pages = 0;
  let stored = 0;
  let newest = Math.floor(cursorRow.watermark.getTime() / 1000);
  do {
    const page = await ctx.client.getActivity({ user: wallet, type: "TRADE", start, limit: 100, cursor });
    stored += (await storeTrades(ctx, page.data, userName || wallet)).length;
    for (const trade of page.data) newest = Math.max(newest, trade.timestamp);
    if (page.data.length > 0 && page.data.every((trade) => trade.timestamp < start)) break;
    if (!page.hasMore || !page.nextCursor) break;
    cursor = page.nextCursor;
    pages += 1;
  } while (pages < 5);

  if (newest > Math.floor(cursorRow.watermark.getTime() / 1000)) {
    const watermark = new Date(newest * 1000);
    const updatedAt = new Date();
    await ctx.db
      .update(ingestCursors)
      .set({ watermark, updatedAt })
      .where(and(eq(ingestCursors.wallet, wallet), eq(ingestCursors.stream, "activity")));
    await ctx.db
      .update(traders)
      .set({ lastActivityAt: watermark, updatedAt })
      .where(eq(traders.wallet, wallet));
  }
  return stored;
}

async function basketTargets(ctx: WorkerContext) {
  const live = await activityTargets(ctx, "live");
  const copy = await activityTargets(ctx, "copy");
  const seen = new Set<string>();
  const people = [];
  for (const person of [...live, ...copy]) {
    const key = person.wallet.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    people.push(person);
  }
  return people;
}

export async function pollPositions(ctx: WorkerContext) {
  const people = await basketTargets(ctx);
  let updated = 0;
  let failed = 0;
  for (const person of people) {
    try {
      await refreshPositions(ctx, person.wallet);
      updated += 1;
    } catch (error) {
      failed += 1;
      ctx.logger.error(
        { wallet: person.wallet, traceId: error instanceof PolymarketError ? error.traceId : undefined, err: error },
        "не удалось обновить позиции",
      );
    }
  }
  if (people.length > 0 && failed === people.length) throw new Error("Позиции всех наблюдаемых кошельков недоступны");
  return updated;
}

async function refreshPositions(ctx: WorkerContext, wallet: string) {
  const open: PositionRow[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const page = await ctx.client.getPositions({ user: wallet, status: "OPEN", limit: 100, cursor });
    open.push(...page.data);
    if (!page.hasMore || !page.nextCursor) break;
    cursor = page.nextCursor;
    pages += 1;
  } while (pages < 5);
  const value = await ctx.client.getValue(wallet);
  const updatedAt = new Date();
  await ctx.db.transaction(async (tx) => {
    await tx.delete(positions).where(eq(positions.wallet, wallet));
    for (const part of chunk(open, 80)) {
      await tx.insert(positions).values(
        part.map((row) => ({
          wallet,
          tokenId: row.tokenId,
          conditionId: row.conditionId,
          title: row.title,
          slug: row.slug,
          eventSlug: row.eventSlug,
          outcome: row.outcome,
          outcomeIndex: row.outcomeIndex,
          currentSize: row.currentSize,
          avgPrice: row.avgPrice,
          currentPrice: row.currentPrice,
          currentValue: row.currentValue,
          unrealizedPnl: row.unrealizedPnl,
          realizedPnl: row.realizedPnl,
          percentPnl: row.percentPnl,
          status: row.status,
          redeemable: row.redeemable,
          updatedAt,
        })),
      );
    }
    await tx
      .update(traders)
      .set({ portfolioValue: value, updatedAt })
      .where(eq(traders.wallet, wallet));
  });
}

async function refreshPnl(ctx: WorkerContext, wallet: string) {
  const points = await ctx.client.getUserPnl(wallet, "1m", "1d");
  for (const part of chunk(points, 200)) {
    if (part.length === 0) continue;
    await ctx.db
      .insert(pnlPoints)
      .values(
        part.map((point) => ({
          wallet,
          ts: new Date(point.timestamp * 1000),
          realizedPnl: point.realizedPnl,
          positionPnl: point.positionPnl,
          volumeUsdc: point.volumeUsdc,
          tradeCount: point.tradeCount,
        })),
      )
      .onConflictDoUpdate({
        target: [pnlPoints.wallet, pnlPoints.ts],
        set: {
          realizedPnl: sql`excluded.realized_pnl`,
          positionPnl: sql`excluded.position_pnl`,
          volumeUsdc: sql`excluded.volume_usdc`,
          tradeCount: sql`excluded.trade_count`,
        },
      });
  }
}

export async function pollPnl(ctx: WorkerContext) {
  const people = await basketTargets(ctx);
  let updated = 0;
  for (const person of people) {
    try {
      await refreshPnl(ctx, person.wallet);
      updated += 1;
    } catch (error) {
      ctx.logger.error(
        { wallet: person.wallet, traceId: error instanceof PolymarketError ? error.traceId : undefined, err: error },
        "не удалось обновить короткий ряд PnL",
      );
    }
  }
  return updated;
}

/** Один ночной проход кошельков вне бумажной и живой корзины: по очереди, не параллельно. */
export async function pollOutsideBasket(ctx: WorkerContext) {
  const people = (await activityTargets(ctx, "watch")).sort((a, b) => a.wallet.localeCompare(b.wallet));
  let done = 0;
  for (const person of people) {
    try {
      await pollWallet(ctx, person.wallet, person.userName);
      await refreshPositions(ctx, person.wallet);
      await refreshPnl(ctx, person.wallet);
      done += 1;
    } catch (error) {
      ctx.logger.error(
        { wallet: person.wallet, traceId: error instanceof PolymarketError ? error.traceId : undefined, err: error },
        "ночной опрос кошелька вне корзины не прошёл",
      );
    }
  }
  ctx.logger.info({ wallets: people.length, done }, "ночной опрос кошельков вне корзины закончен");
  return done;
}

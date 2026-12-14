import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const traders = pgTable("traders", {
  wallet: text("wallet").primaryKey(),
  userName: text("user_name").notNull().default(""),
  profileImage: text("profile_image").notNull().default(""),
  xUsername: text("x_username").notNull().default(""),
  verified: boolean("verified").notNull().default(false),
  joinDate: timestamp("join_date", { withTimezone: true }),
  distinctMarkets: integer("distinct_markets"),
  biggestWin: doublePrecision("biggest_win"),
  allTimeRealizedPnl: doublePrecision("all_time_realized_pnl"),
  allTimePositionPnl: doublePrecision("all_time_position_pnl"),
  volumeUsdc: doublePrecision("volume_usdc"),
  tradeCount: bigint("trade_count", { mode: "number" }),
  lastActivityAt: timestamp("last_activity_at", { withTimezone: true }),
  portfolioValue: doublePrecision("portfolio_value"),
  enrichedAt: timestamp("enriched_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const leaderboardRows = pgTable(
  "leaderboard_rows",
  {
    category: text("category").notNull().default("overall"),
    timePeriod: text("time_period").notNull(),
    wallet: text("wallet").notNull(),
    rank: integer("rank").notNull(),
    pnl: doublePrecision("pnl").notNull(),
    volume: doublePrecision("volume").notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.category, table.timePeriod, table.wallet] })],
);

export const pnlPoints = pgTable(
  "pnl_points",
  {
    wallet: text("wallet").notNull(),
    ts: timestamp("ts", { withTimezone: true }).notNull(),
    realizedPnl: doublePrecision("realized_pnl"),
    positionPnl: doublePrecision("position_pnl"),
    volumeUsdc: doublePrecision("volume_usdc"),
    tradeCount: bigint("trade_count", { mode: "number" }),
  },
  (table) => [
    primaryKey({ columns: [table.wallet, table.ts] }),
    index("pnl_points_wallet_ts_idx").on(table.wallet, table.ts),
  ],
);

export const traderScores = pgTable("trader_scores", {
  wallet: text("wallet").primaryKey(),
  eligible: boolean("eligible").notNull(),
  score: doublePrecision("score").notNull(),
  copyCandidate: boolean("copy_candidate").notNull().default(false),
  watched: boolean("watched").notNull().default(false),
  curve: text("curve").notNull(),
  metrics: jsonb("metrics").notNull(),
  reasons: jsonb("reasons").notNull(),
  computedAt: timestamp("computed_at", { withTimezone: true }).notNull(),
});

export const trades = pgTable(
  "trades",
  {
    id: serial("id").primaryKey(),
    dedupeKey: text("dedupe_key").notNull(),
    wallet: text("wallet").notNull(),
    transactionHash: text("transaction_hash"),
    conditionId: text("condition_id"),
    tokenId: text("token_id"),
    side: text("side"),
    size: doublePrecision("size"),
    price: doublePrecision("price"),
    usdcSize: doublePrecision("usdc_size"),
    outcome: text("outcome").notNull().default(""),
    outcomeIndex: integer("outcome_index"),
    title: text("title").notNull().default(""),
    slug: text("slug").notNull().default(""),
    eventSlug: text("event_slug").notNull().default(""),
    isCombo: boolean("is_combo").notNull().default(false),
    tradedAt: timestamp("traded_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex("trades_dedupe_key_idx").on(table.dedupeKey),
    index("trades_wallet_traded_at_idx").on(table.wallet, table.tradedAt),
    index("trades_traded_at_idx").on(table.tradedAt),
  ],
);

export const positions = pgTable(
  "positions",
  {
    wallet: text("wallet").notNull(),
    tokenId: text("token_id").notNull(),
    conditionId: text("condition_id").notNull().default(""),
    title: text("title").notNull().default(""),
    slug: text("slug").notNull().default(""),
    eventSlug: text("event_slug").notNull().default(""),
    outcome: text("outcome").notNull().default(""),
    outcomeIndex: integer("outcome_index"),
    currentSize: doublePrecision("current_size"),
    avgPrice: doublePrecision("avg_price"),
    currentPrice: doublePrecision("current_price"),
    currentValue: doublePrecision("current_value"),
    unrealizedPnl: doublePrecision("unrealized_pnl"),
    realizedPnl: doublePrecision("realized_pnl"),
    percentPnl: doublePrecision("percent_pnl"),
    status: text("status").notNull().default(""),
    redeemable: boolean("redeemable").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.wallet, table.tokenId] })],
);

export const ingestCursors = pgTable(
  "ingest_cursors",
  {
    wallet: text("wallet").notNull(),
    stream: text("stream").notNull(),
    watermark: timestamp("watermark", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.wallet, table.stream] })],
);

export const copyAssignments = pgTable("copy_assignments", {
  id: text("id").primaryKey(),
  wallet: text("wallet").notNull(),
  userName: text("user_name").notNull().default(""),
  score: doublePrecision("score"),
  assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull(),
  lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
  lastStatus: text("last_status"),
  lastError: text("last_error"),
});

export const jobRuns = pgTable(
  "job_runs",
  {
    id: serial("id").primaryKey(),
    job: text("job").notNull(),
    status: text("status").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    rowCount: integer("row_count"),
    error: text("error"),
  },
  (table) => [index("job_runs_job_started_idx").on(table.job, table.startedAt)],
);

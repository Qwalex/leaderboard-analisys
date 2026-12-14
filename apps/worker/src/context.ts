import type { AppDatabase } from "@leaderboard/db";
import type { PolymarketClient } from "@leaderboard/polymarket";
import type { Queue } from "bullmq";
import type Redis from "ioredis";
import type postgres from "postgres";
import type { Logger } from "pino";
import type { Config } from "./config";

export type WorkerContext = {
  db: AppDatabase;
  sql: postgres.Sql;
  client: PolymarketClient;
  config: Config;
  logger: Logger;
  redis: Redis;
  heavy: Queue;
};

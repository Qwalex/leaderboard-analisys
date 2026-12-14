import { createDb, type AppDatabase } from "@leaderboard/db";
import Redis from "ioredis";

const globalStore = globalThis as unknown as { db?: AppDatabase; redis?: Redis };

export function getDb() {
  if (!globalStore.db) {
    const url = process.env.DATABASE_URL ?? "postgres://leaderboard:leaderboard@localhost:5432/leaderboard";
    globalStore.db = createDb(url).db;
  }
  return globalStore.db;
}

export function getRedis() {
  if (!globalStore.redis) {
    globalStore.redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", {
      maxRetriesPerRequest: 1,
    });
  }
  return globalStore.redis;
}

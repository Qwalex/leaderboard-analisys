import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from "prom-client";

export const register = new Registry();
collectDefaultMetrics({ register });

export const httpRequests = new Counter({
  name: "polymarket_http_requests_total",
  help: "Запросы к Data API Polymarket",
  labelNames: ["route", "status"],
  registers: [register],
});

export const rateLimits = new Counter({
  name: "polymarket_rate_limits_total",
  help: "Ответы 429 и 503 Polymarket",
  labelNames: ["status"],
  registers: [register],
});

export const jobDuration = new Histogram({
  name: "job_duration_seconds",
  help: "Длительность задач воркера",
  labelNames: ["job"],
  buckets: [0.5, 1, 2, 5, 10, 30, 60, 120, 300, 600],
  registers: [register],
});

export const jobLastSuccess = new Gauge({
  name: "job_last_success_timestamp",
  help: "Unix-время последнего успешного завершения задачи",
  labelNames: ["job"],
  registers: [register],
});

export const watchlistSize = new Gauge({
  name: "watchlist_size",
  help: "Сколько кошельков сейчас в живом наблюдении",
  registers: [register],
});

export const tradesIngested = new Counter({
  name: "trades_ingested_total",
  help: "Новые сделки, записанные в базу",
  registers: [register],
});

export const ingestLag = new Gauge({
  name: "ingest_lag_seconds",
  help: "Секунды с последнего успешного прогона задачи",
  labelNames: ["job"],
  registers: [register],
});

export const lastSuccess = new Map<string, number>();

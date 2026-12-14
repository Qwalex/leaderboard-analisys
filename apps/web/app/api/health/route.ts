import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb, getRedis } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await getDb().execute(sql`select 1`);
    const pong = await getRedis().ping();
    if (pong !== "PONG") throw new Error("redis");
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "unavailable" },
      { status: 503 },
    );
  }
}

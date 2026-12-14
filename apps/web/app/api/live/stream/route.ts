import Redis from "ioredis";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", { maxRetriesPerRequest: null });
  const encoder = new TextEncoder();
  let closed = false;
  let timer: NodeJS.Timeout | undefined;

  const stream = new ReadableStream({
    async start(controller) {
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
        }
      };
      send(": ok\n\n");
      timer = setInterval(() => send(": ping\n\n"), 15_000);
      await redis.subscribe("trades:live");
      redis.on("message", (_channel, message) => send(`data: ${message}\n\n`));
    },
    cancel() {
      closed = true;
      if (timer) clearInterval(timer);
      redis.disconnect();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

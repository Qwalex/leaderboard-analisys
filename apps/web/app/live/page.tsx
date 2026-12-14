import { LiveTape } from "@/components/LiveTape";
import { liveTrades } from "@/lib/queries";
import type { LiveTrade } from "@/lib/types";

export default async function LivePage() {
  const rows = await liveTrades();
  const initial: LiveTrade[] = rows.map((row) => ({
    dedupeKey: row.dedupeKey,
    wallet: row.wallet,
    userName: row.userName,
    side: row.side,
    title: row.title,
    outcome: row.outcome,
    size: row.size,
    price: row.price,
    usdcSize: row.usdcSize,
    tradedAt: row.tradedAt.toISOString(),
    eventSlug: row.eventSlug,
  }));

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Живая лента</h1>
          <p className="lede">
            Только кошельки из наблюдения. Новая сделка приходит по потоку, без опроса страницы. История глубже 30 дней
            добирается ночным прогоном.
          </p>
        </div>
      </header>
      <LiveTape initial={initial} />
    </>
  );
}

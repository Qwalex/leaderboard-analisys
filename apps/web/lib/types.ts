export type LiveTrade = {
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

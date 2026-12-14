export type WatchCandidate = {
  wallet: string;
  eligible: boolean;
  score: number;
};

export function selectWatchlist(input: {
  ranked: WatchCandidate[];
  previouslyWatched: string[];
  size: number;
  buffer: number;
}) {
  const eligible = input.ranked
    .filter((row) => row.eligible)
    .sort((a, b) => b.score - a.score || a.wallet.localeCompare(b.wallet));
  const top = eligible.slice(0, input.size).map((row) => row.wallet);
  const cushion = new Set(eligible.slice(0, input.buffer).map((row) => row.wallet));
  const kept = input.previouslyWatched.filter((wallet) => cushion.has(wallet) && !top.includes(wallet));
  return [...top, ...kept];
}

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@leaderboard/db", "@leaderboard/scoring"],
  serverExternalPackages: ["postgres", "ioredis"],
  outputFileTracingRoot: root,
};

export default nextConfig;

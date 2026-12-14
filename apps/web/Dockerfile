FROM node:22-alpine
RUN corepack enable && corepack prepare pnpm@10.34.5 --activate
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @leaderboard/web build
EXPOSE 3000
CMD ["pnpm", "--filter", "@leaderboard/web", "start"]

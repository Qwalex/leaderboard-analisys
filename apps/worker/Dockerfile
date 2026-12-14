FROM node:22-alpine
RUN corepack enable && corepack prepare pnpm@10.34.5 --activate
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile
EXPOSE 9464
CMD ["pnpm", "--filter", "@leaderboard/worker", "start"]

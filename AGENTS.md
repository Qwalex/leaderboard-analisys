## Mandatory Rules (highest priority)

- Порядок разработки и деплоя (приоритет выше всех остальных правил): локальная правка и проверка → `git commit` → `git push` в репозиторий → только потом деплой на сервер `poly` с пересборкой контейнеров (`docker compose build` + `up -d`). Выкладка без push и ручные правки на сервере запрещены. Подробности: `.clinerules/000-commit-push-deploy.md` в каждом проекте.

## Learned User Preferences

- Validate all new trading and copytrading strategies on a paper account targeting a `$100` bankroll (budget ceiling `$200`) before enabling live orders.
- Size stakes dynamically as a percentage of current account equity while respecting Polymarket's `$1` minimum bet.
- Prefer testing realistic, production-representative strategy variants on paper accounts rather than overly defensive modes, so weaknesses surface quickly.
- Keep separate strategies on isolated paper books and databases (`copytrade.sqlite`, `momoney.sqlite`, `pinnacle_clv.sqlite`, `weather.sqlite`, `barrier.sqlite`) without altering closed historical trades or mixing balances.
- When running multiple markets under one strategy account, display one unified balance on a single dashboard page with a per-market profit breakdown.
- Build interactive balance charts that show full history with TradingView-style zoom/pan (preserving viewport on live refresh) and update live window progress in place without expanding the layout vertically.
- Show collected markets on the dashboard even when a frame is observation-only; keep that display separate from which frames are actually traded.
- When adding a new dashboard page in `polyhistory`, expose its navigation link across all page headers (`index.html`, `overview.html`, `copy.html`, `momoney.html`, `pinnacle.html`, `weather.html`, `barrier.html`).
- Prefer reverse-engineering and running standalone strategy logic over blind copytrading when possible, and verify drawdowns or strategy gaps against the same historical windows before changing rules.
- Keep `polyhistory/rules.md` in sync with active strategy rules and verify changes with `2/3` train / `1/3` test validation before trusting results.

## Learned Workspace Facts

- Multi-root workspace: `leaderboard-analisys` (Next.js + BullMQ/Postgres/Redis worker, scores Polymarket leaders, `/opt/leaderboard` on `poly`) and `polyhistory` (FastAPI + SQLite, `/opt/poly`, container `poly-app-1`, Nginx → `8050`). Operating rules (analytics, criteria, server ops, token saving) live in each project's `.clinerules/`; analytics workflow in `polyhistory/docs/analytics_workflow.md`.
- Discovery scans the overall board and niche boards (`politics`, `sports`, `esports`, `crypto`, `weather`, `economics`, `tech`, `finance`, `culture`, `mentions`) for `all`/`month`/`week`; niche specialists often never reach the overall board. The `audit` job checks out-of-sample ROI and slippage before copy slots are trusted.
- Signals go through `COPY_URL` (`/api/copy/commands`, `COPY_SECRET`); `apps/worker/src/jobs/copy.ts` selects directional leaders and excludes 5m/15m HFT and two-sided market makers. Paper fills use the live CLOB quote (`BUY` at ask, `SELL` at bid); skipped: empty book, buy outside `0.03–0.90`, ask more than `0.03` above leader price. Several leaders share one `/copy` balance. Backfill never replays history as live commands.
- Paper subsystems in `polyhistory`, each with its own SQLite: `/copy` (`copytrade.sqlite`), `/momoney` (`momoney.sqlite`), `/pfair` (`pfair.sqlite`), `/pinnacle` (`pinnacle_clv.sqlite`), `/weather` (`weather.sqlite`), `/barrier` (`barrier.sqlite`), plus live copy (`live_copy.sqlite`). `pinnacle-clv`, `weather-paper`, `barrier-paper` services hold a `docker exec` into `poly-app-1`.
- `/momoney` parameters and traded frames: `polyhistory/rules.md` is the source of truth (currently 1h markets of BTC/ETH/SOL/XRP on a `$35` bank; 5m/15m are `ws_ticks` collection only). Verify with `app/momoney_backtest.py` (`2/3` / `1/3`).
- Deploying `polyhistory`: do not blindly overwrite server `app/main.py` or `static/momoney.html`; keep `ws_ticks` when resetting `momoney.sqlite`. SQLite files are copied into a Docker volume on startup (Windows bind mounts lock). Live CLOB orders need `py-clob-client-v2`.
- The `poly` VPS is in Stockholm (~43–48 ms to Polymarket CLOB in London `eu-west-2`, ~254 ms to Binance Spot in Tokyo); migration targets must be near London but outside geoblocked jurisdictions (e.g. Ireland `eu-west-1`).

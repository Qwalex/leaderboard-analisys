import type postgres from "postgres";

const statements = [
  `create table if not exists traders (
    wallet text primary key,
    user_name text not null default '',
    profile_image text not null default '',
    x_username text not null default '',
    verified boolean not null default false,
    join_date timestamptz,
    distinct_markets integer,
    biggest_win double precision,
    all_time_realized_pnl double precision,
    all_time_position_pnl double precision,
    volume_usdc double precision,
    trade_count bigint,
    last_activity_at timestamptz,
    portfolio_value double precision,
    enriched_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  )`,
  `create table if not exists leaderboard_rows (
    category text not null default 'overall',
    time_period text not null,
    wallet text not null references traders(wallet) on delete cascade,
    rank integer not null,
    pnl double precision not null,
    volume double precision not null,
    captured_at timestamptz not null,
    primary key (category, time_period, wallet)
  )`,
  `do $$ begin
    if not exists (
      select 1 from information_schema.columns
      where table_name = 'leaderboard_rows' and column_name = 'category'
    ) then
      alter table leaderboard_rows add column category text not null default 'overall';
      alter table leaderboard_rows drop constraint if exists leaderboard_rows_pkey;
      alter table leaderboard_rows add primary key (category, time_period, wallet);
    end if;
  end $$`,
  `create index if not exists leaderboard_rows_wallet_idx on leaderboard_rows (wallet)`,
  `create table if not exists pnl_points (
    wallet text not null references traders(wallet) on delete cascade,
    ts timestamptz not null,
    realized_pnl double precision,
    position_pnl double precision,
    volume_usdc double precision,
    trade_count bigint,
    primary key (wallet, ts)
  )`,
  `create index if not exists pnl_points_wallet_ts_idx on pnl_points (wallet, ts)`,
  `create table if not exists trader_scores (
    wallet text primary key references traders(wallet) on delete cascade,
    eligible boolean not null,
    score double precision not null,
    copy_candidate boolean not null default false,
    watched boolean not null default false,
    curve text not null,
    metrics jsonb not null,
    reasons jsonb not null,
    computed_at timestamptz not null
  )`,
  `create table if not exists trades (
    id serial primary key,
    dedupe_key text not null,
    wallet text not null references traders(wallet) on delete cascade,
    transaction_hash text,
    condition_id text,
    token_id text,
    side text,
    size double precision,
    price double precision,
    usdc_size double precision,
    outcome text not null default '',
    outcome_index integer,
    title text not null default '',
    slug text not null default '',
    event_slug text not null default '',
    is_combo boolean not null default false,
    traded_at timestamptz not null
  )`,
  `create unique index if not exists trades_dedupe_key_idx on trades (dedupe_key)`,
  `create index if not exists trades_wallet_traded_at_idx on trades (wallet, traded_at desc)`,
  `create index if not exists trades_traded_at_idx on trades (traded_at desc)`,
  `create table if not exists positions (
    wallet text not null references traders(wallet) on delete cascade,
    token_id text not null,
    condition_id text not null default '',
    title text not null default '',
    slug text not null default '',
    event_slug text not null default '',
    outcome text not null default '',
    outcome_index integer,
    current_size double precision,
    avg_price double precision,
    current_price double precision,
    current_value double precision,
    unrealized_pnl double precision,
    realized_pnl double precision,
    percent_pnl double precision,
    status text not null default '',
    redeemable boolean not null default false,
    updated_at timestamptz not null,
    primary key (wallet, token_id)
  )`,
  `alter table positions add column if not exists redeemable boolean not null default false`,
  `create table if not exists ingest_cursors (
    wallet text not null references traders(wallet) on delete cascade,
    stream text not null,
    watermark timestamptz,
    updated_at timestamptz not null,
    primary key (wallet, stream)
  )`,
  `create table if not exists copy_assignments (
    id text primary key,
    wallet text not null references traders(wallet) on delete cascade,
    user_name text not null default '',
    score double precision,
    assigned_at timestamptz not null,
    last_sent_at timestamptz,
    last_status text,
    last_error text
  )`,
  `create table if not exists job_runs (
    id serial primary key,
    job text not null,
    status text not null,
    started_at timestamptz not null,
    finished_at timestamptz,
    row_count integer,
    error text
  )`,
  `create index if not exists job_runs_job_started_idx on job_runs (job, started_at desc)`,
];

export async function migrate(sql: postgres.Sql) {
  for (const statement of statements) {
    await sql.unsafe(statement);
  }
}

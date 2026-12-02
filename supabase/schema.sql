-- ============================================================================
-- SCHEMA SUPABASE · CARTEIRA ESTILO DRIVVO (PostgreSQL + RLS + Realtime)
-- Execute este script uma única vez no SQL Editor do seu projeto Supabase.
-- ============================================================================

-- 1. Configurações e Metas do Usuário
create table if not exists public.user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade default auth.uid(),
  cdi numeric(8,4) not null default 14.47,
  ipca numeric(8,4) not null default 4.50,
  selic numeric(8,4) not null default 14.75,
  goal_patrimonio numeric(14,2) not null default 100000,
  goal_renda_mensal numeric(14,2) not null default 1000,
  aporte_mensal_est numeric(14,2) not null default 1500,
  theme text not null default 'auto',
  group_mode text not null default 'broker',
  auto_backup boolean not null default false,
  updated_at timestamptz not null default now()
);

-- 2. Ativos por Banco / Instituição
create table if not exists public.assets (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  name text not null,
  cat text not null default 'Renda Fixa',
  broker text not null,
  balance numeric(14,2) not null default 0,
  idx text not null default 'CDI',
  rate numeric(10,4) not null default 0,
  cap numeric(14,2) not null default 0,
  exc numeric(10,4) not null default 0,
  ir numeric(6,2) not null default 0,
  ir_mode text not null default 'manual',
  start_date text default '',
  maturity_date text default '',
  liquidity text not null default 'Diária',
  notes text default '',
  last_odometer_at timestamptz,
  updated_at timestamptz not null default now()
);

-- 3. Linha do Tempo (Aportes, Resgates, Rendimentos, Odômetro e Transferências)
create table if not exists public.transactions (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  asset_id text,
  asset_name text not null,
  broker text not null,
  target_asset_id text,
  target_asset_name text,
  target_broker text,
  tx_type text not null check (tx_type in ('APORTE', 'RESGATE', 'RENDIMENTO', 'TRANSFER', 'ODOMETRO')),
  tx_date date not null default current_date,
  amount numeric(14,2) not null default 0,
  rend_amount numeric(14,2) not null default 0,
  prev_balance numeric(14,2) not null default 0,
  new_balance numeric(14,2) not null default 0,
  notes text default '',
  closing_key text,
  created_at timestamptz not null default now()
);

-- 4. Fechamentos Mensais Consolidados
create table if not exists public.monthly_closings (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  month_key text not null,
  init_total numeric(14,2) not null default 0,
  aporte numeric(14,2) not null default 0,
  rend numeric(14,2) not null default 0,
  val numeric(14,2) not null default 0,
  total numeric(14,2) not null default 0,
  cdi_at_close numeric(8,4) not null default 14.47,
  obs text default '',
  snap_v2 jsonb,
  updated_at timestamptz not null default now(),
  unique (user_id, month_key)
);

-- Índices para performance
create index if not exists idx_assets_user on public.assets (user_id);
create index if not exists idx_tx_user_date on public.transactions (user_id, tx_date desc, created_at desc);
create index if not exists idx_closings_user_month on public.monthly_closings (user_id, month_key desc);

-- Habilitar Row Level Security (RLS)
alter table public.user_settings enable row level security;
alter table public.assets enable row level security;
alter table public.transactions enable row level security;
alter table public.monthly_closings enable row level security;

-- Políticas de Segurança: cada usuário só enxerga e altera os próprios dados
drop policy if exists "user_settings_own" on public.user_settings;
create policy "user_settings_own"
  on public.user_settings for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "assets_own" on public.assets;
create policy "assets_own"
  on public.assets for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "transactions_own" on public.transactions;
create policy "transactions_own"
  on public.transactions for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "monthly_closings_own" on public.monthly_closings;
create policy "monthly_closings_own"
  on public.monthly_closings for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Habilitar Realtime para sincronização instantânea entre Celular e PC
alter table public.user_settings replica identity full;
alter table public.assets replica identity full;
alter table public.transactions replica identity full;
alter table public.monthly_closings replica identity full;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'user_settings') then
    alter publication supabase_realtime add table public.user_settings;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'assets') then
    alter publication supabase_realtime add table public.assets;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'transactions') then
    alter publication supabase_realtime add table public.transactions;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'monthly_closings') then
    alter publication supabase_realtime add table public.monthly_closings;
  end if;
end $$;

-- Permissões de tabela exigidas pelo PostgREST / Supabase API (a segurança por usuário continua garantida pelo RLS acima)
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on table
  public.user_settings,
  public.assets,
  public.transactions,
  public.monthly_closings
to anon, authenticated, service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;

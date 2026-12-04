-- Team Tornado Backend Schema for Supabase
-- Paste and run this in: Supabase Dashboard -> SQL Editor -> New Query

create table if not exists public.support_requests (
  request_id text primary key,
  request_type text not null check (request_type in ('removal', 'recovery')),
  full_name text not null,
  telegram_username text not null,
  target_type text not null,
  target_value text not null,
  reason text not null,
  ban_reason text,
  banned_message text,
  has_screenshot boolean not null default false,
  additional_details text,
  status text not null default 'Pending',
  submitted_at timestamptz not null default now(),
  telegram_delivered boolean not null default false,
  support_chat_url text,
  user_chat_id text,
  user_telegram_id bigint,
  user_telegram_first_name text,
  user_telegram_full_name text,
  user_telegram_handle text,
  user_confirmed_start boolean not null default false,
  price_quote text,
  price_message text,
  price_sent_at timestamptz,
  price_decision text check (price_decision is null or price_decision in ('proceed', 'cancel')),
  price_decided_at timestamptz,
  payment_confirmed_at timestamptz,
  cancelled_at timestamptz,
  conversation jsonb not null default '[]'::jsonb
);

create index if not exists idx_support_requests_submitted_at
  on public.support_requests (submitted_at desc);

create index if not exists idx_support_requests_user_chat_id
  on public.support_requests (user_chat_id);

create index if not exists idx_support_requests_status
  on public.support_requests (status);

create table if not exists public.bot_users (
  chat_id text primary key,
  username text,
  first_name text,
  last_seen_at timestamptz not null default now()
);

create table if not exists public.bot_admins (
  chat_id text primary key,
  added_by text not null,
  added_at timestamptz not null default now()
);

create table if not exists public.cleared_keyboards (
  chat_id text primary key,
  cleared_at timestamptz not null default now()
);

create table if not exists public.push_subscriptions (
  id text primary key,
  request_id text not null,
  site_url text not null,
  subscription jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_push_subscriptions_request_id
  on public.push_subscriptions (request_id);

create table if not exists public.app_config (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- Enable Row Level Security on all tables so public browser callers cannot
-- read or modify private request/user records directly.
-- The server backend uses SUPABASE_SERVICE_ROLE_KEY (sb_secret_...), which
-- securely bypasses RLS from server.ts and worker.ts.
alter table public.support_requests enable row level security;
alter table public.bot_users enable row level security;
alter table public.bot_admins enable row level security;
alter table public.cleared_keyboards enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.app_config enable row level security;

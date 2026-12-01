-- Shopping lists: a wishlist (things to buy later, optionally planned for a month) and a grocery
-- list (one per user, with suggestions computed in the app from receipt_items history).
-- Additive only; safe to apply before the app deploy.

-- ---------------------------------------------------------------------------
-- wishlist
-- ---------------------------------------------------------------------------
create type public.wish_status as enum ('wanted', 'bought', 'skipped');

create table public.wishlist_items (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name            text not null check (char_length(btrim(name)) between 1 and 120),
  note            text check (char_length(note) <= 1000),
  url             text check (url is null or (url ~* '^https?://' and char_length(url) <= 2000)),
  category_id     uuid,
  subcategory_id  uuid,
  price           numeric(14, 2) check (price is null or price >= 0),
  currency        char(3) not null check (currency ~ '^[A-Z]{3}$'),
  priority        smallint not null default 2 check (priority between 1 and 3),
  target_month    date check (target_month is null or extract(day from target_month) = 1),
  plan_kind       public.plan_kind,                 -- null = pay in full
  plan_months     int check (plan_months is null or plan_months between 1 and 360),
  wait_until      date,                             -- cooling-off end; null = no wait
  status          public.wish_status not null default 'wanted',
  decided_at      timestamptz,
  transaction_id  uuid,
  source_item     text check (char_length(source_item) <= 120), -- receipt_items.normalized_name ("buy again")
  sort_order      int not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (id, user_id),
  check ((plan_kind is null) = (plan_months is null)),
  foreign key (category_id, user_id) references public.categories (id, user_id)
    on delete set null (category_id),
  foreign key (subcategory_id) references public.subcategories (id) on delete set null,
  foreign key (transaction_id, user_id) references public.transactions (id, user_id)
    on delete set null (transaction_id)
);
create index wishlist_items_user_status_idx on public.wishlist_items (user_id, status, target_month);
create trigger wishlist_items_updated_at before update on public.wishlist_items
  for each row execute function public.set_updated_at();

-- Manual price log; drawn with PriceLine in the item detail.
create table public.wishlist_prices (
  id        uuid primary key default gen_random_uuid(),
  user_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  item_id   uuid not null,
  price     numeric(14, 2) not null check (price >= 0),
  currency  char(3) not null check (currency ~ '^[A-Z]{3}$'),
  noted_at  date not null default current_date,
  foreign key (item_id, user_id) references public.wishlist_items (id, user_id) on delete cascade
);
create index wishlist_prices_item_idx on public.wishlist_prices (item_id, noted_at);

-- ---------------------------------------------------------------------------
-- grocery list
-- ---------------------------------------------------------------------------
create type public.grocery_source as enum ('manual', 'suggested', 'ai');

create table public.grocery_items (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name             text not null check (char_length(btrim(name)) between 1 and 120),
  match_name       text check (char_length(match_name) <= 120), -- normalized name for receipts/history
  quantity         numeric(12, 3) check (quantity is null or quantity > 0),
  unit             text check (char_length(unit) <= 20),
  note             text check (char_length(note) <= 300),
  merchant_id      uuid,                                         -- null = "Anywhere"
  est_price        numeric(14, 2) check (est_price is null or est_price >= 0),
  checked_at       timestamptz,
  receipt_item_id  uuid references public.receipt_items (id) on delete set null, -- set by receipt auto-tick
  source           public.grocery_source not null default 'manual',
  sort_order       int not null default 0,
  created_at       timestamptz not null default now(),
  unique (id, user_id),
  foreign key (merchant_id, user_id) references public.merchants (id, user_id)
    on delete set null (merchant_id)
);
create index grocery_items_user_idx on public.grocery_items (user_id, checked_at);

-- Per-item suggestion preferences: pin (always suggest when due), mute (never), snooze until a date.
create table public.grocery_staples (
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  match_name     text not null check (char_length(match_name) between 1 and 120),
  mode           text check (mode in ('pinned', 'muted')),
  snoozed_until  date,
  primary key (user_id, match_name)
);

-- Which category the grocery list total is compared against (defaults to "Groceries" in the app).
alter table public.profiles add column grocery_category_id uuid;
alter table public.profiles
  add constraint profiles_grocery_category_fk
  foreign key (grocery_category_id, id) references public.categories (id, user_id)
  on delete set null (grocery_category_id);

-- ---------------------------------------------------------------------------
-- RLS: owner only
-- ---------------------------------------------------------------------------
alter table public.wishlist_items enable row level security;
create policy wishlist_items_owner on public.wishlist_items for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

alter table public.wishlist_prices enable row level security;
create policy wishlist_prices_owner on public.wishlist_prices for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

alter table public.grocery_items enable row level security;
create policy grocery_items_owner on public.grocery_items for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

alter table public.grocery_staples enable row level security;
create policy grocery_staples_owner on public.grocery_staples for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant select, insert, update, delete on
  public.wishlist_items, public.wishlist_prices, public.grocery_items, public.grocery_staples
  to authenticated;

-- ---------------------------------------------------------------------------
-- reset_account: lists are user data, so both reset modes clear them
-- ---------------------------------------------------------------------------
create or replace function public.reset_account(p_reset_setup boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  -- lists first: wishlist_items reference transactions and categories.
  delete from public.wishlist_items where user_id = uid; -- cascades wishlist_prices
  delete from public.grocery_items where user_id = uid;
  delete from public.grocery_staples where user_id = uid;

  -- transactions next: categories are restrict-referenced by them.
  -- Cascades: spread_plans, installments, ai_flags.
  delete from public.transactions where user_id = uid;
  delete from public.receipt_items where user_id = uid;
  delete from public.receipts where user_id = uid;
  delete from public.merchants where user_id = uid;
  delete from public.trips where user_id = uid;
  delete from public.card_payments where user_id = uid;
  delete from public.ai_insights where user_id = uid;
  delete from public.notification_state where user_id = uid;

  if p_reset_setup then
    update public.profiles set grocery_category_id = null where id = uid;
    delete from public.budgets where user_id = uid;
    delete from public.categories where user_id = uid; -- cascades subcategories
    delete from public.payment_methods where user_id = uid; -- profiles.default_payment_method_id set null
    delete from public.people where user_id = uid;
    perform public.seed_user_defaults(uid);
  end if;
end $$;

revoke execute on function public.reset_account(boolean) from public, anon;
grant execute on function public.reset_account(boolean) to authenticated;

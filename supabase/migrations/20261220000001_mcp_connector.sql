-- MCP connector (Claude Home Screen widget). See docs/widget-mcp-plan.md.
--
-- Tokens issued by the Supabase OAuth 2.1 server are ordinary user JWTs plus a `client_id` claim,
-- so by default they could do anything the signed-in user can (including reset_account).
-- This migration fences them in at the database:
--   1. a PostgREST pre-request guard: OAuth tokens may only read (GET/HEAD), call `ledger`,
--      and call the two mcp_* functions below; and only while their session still exists,
--      so removing the app in Settings, Security takes effect at once, not at token expiry.
--   2. storage: OAuth tokens get no access to receipt or trip-cover files.
--   3. writes go through mcp_add_transaction, which checks amount, category, date and rate,
--      and records every call in mcp_calls (tool, client, time; no amounts).
-- Normal app sessions have no client_id claim and are not affected.

alter type public.txn_source add value if not exists 'widget';

-- ---------------------------------------------------------------------------
-- Audit log + rate-limit counter
-- ---------------------------------------------------------------------------
create table public.mcp_calls (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  client_id  text check (char_length(client_id) <= 200),
  tool       text not null check (char_length(tool) between 1 and 60),
  created_at timestamptz not null default now()
);
create index mcp_calls_user_time_idx on public.mcp_calls (user_id, created_at desc);

alter table public.mcp_calls enable row level security;
create policy mcp_calls_select on public.mcp_calls for select to authenticated
  using (user_id = (select auth.uid()));
create policy mcp_calls_insert on public.mcp_calls for insert to authenticated
  with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Pre-request guard for OAuth (connector) tokens
-- ---------------------------------------------------------------------------
create schema if not exists private;
grant usage on schema private to anon, authenticated;

create or replace function private.oauth_request_guard()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  claims   jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  v_client text  := nullif(claims ->> 'client_id', '');
  v_method text  := current_setting('request.method', true);
  v_path   text  := current_setting('request.path', true);
begin
  if v_client is null then
    return;  -- app sessions, anon, service role: unchanged
  end if;

  -- grant removed (Settings, Security) => session row gone => refuse immediately
  if not exists (
    select 1 from auth.sessions s where s.id = nullif(claims ->> 'session_id', '')::uuid
  ) then
    raise sqlstate 'PT401' using message = 'Access was removed. Connect the app again';
  end if;

  if v_method in ('GET', 'HEAD') then
    return;
  end if;
  if v_method = 'POST' and v_path in ('/rpc/ledger', '/rpc/mcp_add_transaction', '/rpc/mcp_log_call') then
    return;
  end if;

  raise sqlstate 'PT403' using message = 'Connected apps can only read and add transactions';
end;
$$;

revoke all on function private.oauth_request_guard() from public;
grant execute on function private.oauth_request_guard() to anon, authenticated;

alter role authenticator set pgrst.db_pre_request = 'private.oauth_request_guard';
notify pgrst, 'reload config';

-- ---------------------------------------------------------------------------
-- Storage: no file access for OAuth tokens
-- ---------------------------------------------------------------------------
create policy objects_no_oauth_clients on storage.objects as restrictive for all to authenticated
  using (nullif(auth.jwt() ->> 'client_id', '') is null)
  with check (nullif(auth.jwt() ->> 'client_id', '') is null);

-- ---------------------------------------------------------------------------
-- Writes
-- ---------------------------------------------------------------------------

/** Records a read-only tool call (for the audit log). */
create or replace function public.mcp_log_call(p_tool text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  insert into public.mcp_calls (user_id, client_id, tool)
  values (auth.uid(), nullif(auth.jwt() ->> 'client_id', ''), left(p_tool, 60));
end;
$$;

/**
 * Adds one expense or income for the signed-in user, in their base currency.
 * Limits: amount 0 < x <= 5000; date from 31 days ago to 1 day ahead (user's time zone);
 * category must be the user's own, active, and of the same kind; 20 adds a minute, 100 a day.
 */
create or replace function public.mcp_add_transaction(
  p_type        text,
  p_amount      numeric,
  p_category_id uuid,
  p_note        text default null,
  p_date        date default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid        uuid := auth.uid();
  v_client   text := nullif(auth.jwt() ->> 'client_id', '');
  v_currency char(3);
  v_tz       text;
  v_pm       uuid;
  v_today    date;
  v_date     date;
  v_amount   numeric := round(p_amount, 2);
  v_note     text := nullif(btrim(p_note), '');
  v_cat_kind text;
  v_cat_name text;
  v_minute   int;
  v_day      int;
  v_id       uuid;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_type is null or p_type not in ('expense', 'income') then
    raise exception 'Type must be expense or income' using errcode = '22023';
  end if;
  if v_amount is null or v_amount <= 0 or v_amount > 5000 then
    raise exception 'Amount must be more than 0 and at most 5000' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 200 then
    raise exception 'Note is too long (200 characters at most)' using errcode = '22023';
  end if;

  select p.base_currency, p.timezone, p.default_payment_method_id
    into v_currency, v_tz, v_pm
    from public.profiles p where p.id = uid;
  begin
    v_today := (now() at time zone coalesce(v_tz, 'UTC'))::date;
  exception when others then
    v_today := (now() at time zone 'UTC')::date;
  end;
  v_date := coalesce(p_date, v_today);
  if v_date < v_today - 31 or v_date > v_today + 1 then
    raise exception 'Date must be within the last 31 days' using errcode = '22023';
  end if;

  select c.kind::text, c.name into v_cat_kind, v_cat_name
    from public.categories c
   where c.id = p_category_id and c.user_id = uid and not c.archived;
  if v_cat_kind is null then
    raise exception 'Category not found' using errcode = '22023';
  end if;
  if v_cat_kind <> p_type then
    raise exception 'That is an % category', v_cat_kind using errcode = '22023';
  end if;

  -- serialise this user's adds so the rate count is exact
  perform pg_advisory_xact_lock(hashtextextended('mcp_add:' || uid::text, 0));
  select count(*) filter (where m.created_at > now() - interval '1 minute'),
         count(*)
    into v_minute, v_day
    from public.mcp_calls m
   where m.user_id = uid and m.tool in ('add_expense', 'add_income')
     and m.created_at > now() - interval '1 day';
  if v_minute >= 20 or v_day >= 100 then
    raise sqlstate 'PT429' using message = 'Too many entries added. Try again later';
  end if;

  insert into public.transactions (user_id, date, type, category_id, description, amount, currency, fx_rate, payment_method_id, source)
  values (uid, v_date, p_type::public.txn_type, p_category_id, v_note, v_amount, coalesce(v_currency, 'USD'), 1,
          case when p_type = 'expense' then v_pm end, 'widget'::public.txn_source)
  returning id into v_id;

  insert into public.mcp_calls (user_id, client_id, tool) values (uid, v_client, 'add_' || p_type);

  return jsonb_build_object(
    'id', v_id, 'type', p_type, 'amount', v_amount, 'currency', coalesce(v_currency, 'USD'),
    'date', v_date, 'category', v_cat_name);
end;
$$;

revoke all on function public.mcp_log_call(text) from public, anon;
revoke all on function public.mcp_add_transaction(text, numeric, uuid, text, date) from public, anon;
grant execute on function public.mcp_log_call(text) to authenticated;
grant execute on function public.mcp_add_transaction(text, numeric, uuid, text, date) to authenticated;

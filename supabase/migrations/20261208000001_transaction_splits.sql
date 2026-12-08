-- Split a transaction with other people.
--   transaction_splits: one row per other person and their share (in the transaction's currency).
--   transactions.my_share: what's left for you (amount - sum of splits); null = not split, the whole amount is yours.
--   transactions.share_base_amount: your share in base currency. The ledger counts this, so budgets and
--   analysis see only your part; the full amount stays in amount/base_amount (cards, receipts, plans).
-- Additive: new nullable columns and a new table. Existing rows are unchanged (my_share null = whole amount).

alter table public.transactions
  add column my_share numeric(14, 2),
  add column split_method text,
  add constraint transactions_my_share_check check (my_share is null or (my_share >= 0 and my_share <= amount)),
  add constraint transactions_split_method_check check (split_method is null or split_method in ('equal', 'amount', 'percent'));

alter table public.transactions
  add column share_base_amount numeric(14, 2) generated always as (round(coalesce(my_share, amount) * fx_rate, 2)) stored;

create table public.transaction_splits (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  transaction_id uuid not null,
  person_id      uuid not null,
  amount         numeric(14, 2) not null check (amount >= 0),
  settled        boolean not null default false,
  created_at     timestamptz not null default now(),
  unique (transaction_id, person_id),
  foreign key (transaction_id, user_id) references public.transactions (id, user_id) on delete cascade,
  foreign key (person_id, user_id) references public.people (id, user_id) on delete cascade
);
create index transaction_splits_person_idx on public.transaction_splits (user_id, person_id);

alter table public.transaction_splits enable row level security;
create policy transaction_splits_owner on public.transaction_splits for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Keep my_share consistent when the amount changes outside save_transaction (e.g. a currency rebase only touches fx_rate,
-- but an edit through the table API could change amount): shares are clamped so the check never fails.
create or replace function public.trg_txn_share_clamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.my_share is not null and new.my_share > new.amount then
    new.my_share := new.amount;
  end if;
  return new;
end $$;
create trigger transactions_share_clamp before update of amount on public.transactions
  for each row execute function public.trg_txn_share_clamp();

-- ---------------------------------------------------------------------------
-- save_transaction (from 20261106000001_transaction_links.sql) + splits and a payer given by name.
-- p.splits: [{ person_id?: uuid, name?: text, amount: number }]; p.split_method: equal | amount | percent
-- ---------------------------------------------------------------------------
create or replace function public.save_transaction(p jsonb)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  uid        uuid := auth.uid();
  v_id       uuid := nullif(p ->> 'id', '')::uuid;
  v_merchant uuid;
  v_name     text := nullif(btrim(p ->> 'merchant_name'), '');
  v_plan     jsonb := p -> 'plan';
  v_cat      uuid := (p ->> 'category_id')::uuid;
  v_sub      uuid := nullif(p ->> 'subcategory_id', '')::uuid;
  v_splits   jsonb := p -> 'splits';
  v_payer    uuid := nullif(p ->> 'paid_by_id', '')::uuid;
  v_payer_nm text := nullif(btrim(p ->> 'paid_by_name'), '');
  v_amount   numeric := (p ->> 'amount')::numeric;
  v_others   numeric;
  e          jsonb;
  v_person   uuid;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  if v_name is not null then
    insert into public.merchants (user_id, name, default_category_id, default_subcategory_id)
    values (uid, v_name, v_cat, v_sub)
    on conflict (user_id, name_key) do update
      set default_category_id = excluded.default_category_id,
          default_subcategory_id = excluded.default_subcategory_id
    returning id into v_merchant;
  end if;

  -- a payer typed as a new name in the split (saved as a person)
  if v_payer is null and v_payer_nm is not null then
    insert into public.people (user_id, name) values (uid, v_payer_nm)
    on conflict (user_id, name) do update set archived = false
    returning id into v_payer;
  end if;

  if v_id is null then
    insert into public.transactions (
      user_id, date, type, category_id, subcategory_id, merchant_id, description, external_url,
      amount, currency, fx_rate, payment_method_id, paid_by_id, trip_id, receipt_id, notes, source)
    values (
      uid, (p ->> 'date')::date, (p ->> 'type')::public.txn_type, v_cat, v_sub, v_merchant,
      nullif(p ->> 'description', ''), nullif(p ->> 'external_url', ''), (p ->> 'amount')::numeric,
      coalesce(nullif(p ->> 'currency', ''), 'USD'), coalesce(nullif(p ->> 'fx_rate', '')::numeric, 1),
      nullif(p ->> 'payment_method_id', '')::uuid, v_payer,
      nullif(p ->> 'trip_id', '')::uuid, nullif(p ->> 'receipt_id', '')::uuid,
      nullif(p ->> 'notes', ''), coalesce(nullif(p ->> 'source', ''), 'manual')::public.txn_source)
    returning id into v_id;
  else
    update public.transactions set
      date = (p ->> 'date')::date,
      type = (p ->> 'type')::public.txn_type,
      category_id = v_cat,
      subcategory_id = v_sub,
      merchant_id = v_merchant,
      description = nullif(p ->> 'description', ''),
      external_url = nullif(p ->> 'external_url', ''),
      amount = (p ->> 'amount')::numeric,
      currency = coalesce(nullif(p ->> 'currency', ''), 'USD'),
      fx_rate = coalesce(nullif(p ->> 'fx_rate', '')::numeric, 1),
      payment_method_id = nullif(p ->> 'payment_method_id', '')::uuid,
      paid_by_id = v_payer,
      trip_id = nullif(p ->> 'trip_id', '')::uuid,
      receipt_id = nullif(p ->> 'receipt_id', '')::uuid,
      notes = nullif(p ->> 'notes', '')
    where id = v_id and user_id = uid;
    if not found then
      raise exception 'transaction not found' using errcode = 'P0002';
    end if;
  end if;

  -- splits: who else shares this cost. Your share (my_share) is what's left and is what counts as your spending.
  delete from public.transaction_splits where transaction_id = v_id;
  if v_splits is null or jsonb_typeof(v_splits) <> 'array' or jsonb_array_length(v_splits) = 0 then
    update public.transactions set my_share = null, split_method = null where id = v_id;
  else
    for e in select * from jsonb_array_elements(v_splits) loop
      v_person := nullif(e ->> 'person_id', '')::uuid;
      if v_person is null then
        insert into public.people (user_id, name) values (uid, btrim(e ->> 'name'))
        on conflict (user_id, name) do update set archived = false
        returning id into v_person;
      end if;
      insert into public.transaction_splits (user_id, transaction_id, person_id, amount)
      values (uid, v_id, v_person, (e ->> 'amount')::numeric)
      on conflict (transaction_id, person_id) do update set amount = public.transaction_splits.amount + excluded.amount;
    end loop;
    select coalesce(sum(amount), 0) into v_others from public.transaction_splits where transaction_id = v_id;
    if v_others > v_amount then
      raise exception 'split shares add up to more than the amount' using errcode = '22023';
    end if;
    update public.transactions
      set my_share = v_amount - v_others,
          split_method = coalesce(nullif(p ->> 'split_method', ''), 'equal')
      where id = v_id;
  end if;

  if v_plan is null or jsonb_typeof(v_plan) = 'null' then
    delete from public.spread_plans where transaction_id = v_id;
  elsif coalesce((v_plan ->> 'unchanged')::boolean, false) then
    null;
  else
    insert into public.spread_plans (user_id, transaction_id, kind, months, start_month, installment_amount, interest)
    values (
      uid, v_id, (v_plan ->> 'kind')::public.plan_kind, (v_plan ->> 'months')::int,
      date_trunc('month', (v_plan ->> 'start_month')::date)::date,
      nullif(v_plan ->> 'installment_amount', '')::numeric,
      coalesce(nullif(v_plan ->> 'interest', '')::numeric, 0))
    on conflict (transaction_id) do update set
      kind = excluded.kind,
      months = excluded.months,
      start_month = excluded.start_month,
      installment_amount = excluded.installment_amount,
      interest = excluded.interest,
      custom_schedule = false;
  end if;

  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- LEDGER (from 20261005000004_functions.sql), now counting only your share of split transactions.
-- LEDGER: what counts toward analysis. Single source for dashboard and analysis.
--   normalized: spread + EMI plans -> installments; lump-sum trips optionally spread
--   cash:       spread -> full amount on purchase date; EMI -> installments
--   trips:      excluded (default) -> not counted; itemized -> each txn; lump_sum -> one row
--   p_include_excluded_trips: treat every trip as itemized (used when browsing a trip)
-- spend = +expense / -refund, income = income amount.
-- ---------------------------------------------------------------------------
create or replace function public.ledger(
  p_mode public.ledger_mode,
  p_from date,
  p_to date,
  p_include_excluded_trips boolean default false
)
returns table (
  entry_date        date,
  month             date,
  type              public.txn_type,
  category_id       uuid,
  subcategory_id    uuid,
  merchant_id       uuid,
  merchant_name     text,
  description       text,
  trip_id           uuid,
  txn_id            uuid,
  payment_method_id uuid,
  paid_by_id        uuid,
  receipt_id        uuid,
  amount            numeric,
  spend             numeric,
  income            numeric,
  is_core           boolean,
  is_scheduled      boolean,
  plan_kind         public.plan_kind,
  installment_seq   int,
  installment_count int,
  is_lump           boolean,
  orig_amount       numeric,
  orig_currency     text
)
language sql
stable
set search_path = ''
as $$
  with tx as (
    select t.id, t.date, t.type, t.category_id, t.subcategory_id, t.merchant_id, t.description,
           t.trip_id, t.payment_method_id, t.paid_by_id, t.receipt_id, t.amount, t.currency,
           t.share_base_amount as base_amount, t.my_share,
           case when t.my_share is null or t.amount = 0 then 1 else t.my_share / t.amount end as share_ratio,
           c.is_core, m.name as merchant_name,
           sp.id as plan_id, sp.kind as plan_kind, sp.months as plan_months, tr.include_mode
    from public.transactions t
    join public.categories c on c.id = t.category_id
    left join public.merchants m on m.id = t.merchant_id
    left join public.spread_plans sp on sp.transaction_id = t.id
    left join public.trips tr on tr.id = t.trip_id
    where t.user_id = auth.uid()
  ),
  counted as (
    select * from tx
    where trip_id is null or include_mode = 'itemized' or p_include_excluded_trips
  ),
  direct as (
    select x.date as entry_date, x.type, x.category_id, x.subcategory_id, x.merchant_id,
           x.merchant_name, x.description, x.trip_id, x.id as txn_id, x.payment_method_id,
           x.paid_by_id, x.receipt_id, x.base_amount as amount, x.is_core, x.plan_kind,
           null::int as installment_seq, x.plan_months as installment_count, false as is_lump,
           coalesce(x.my_share, x.amount) as orig_amount, x.currency::text as orig_currency
    from counted x
    where x.plan_id is null or (x.plan_kind = 'spread' and p_mode = 'cash')
  ),
  inst as (
    select i.due_date as entry_date, x.type, x.category_id, x.subcategory_id, x.merchant_id,
           x.merchant_name, x.description, x.trip_id, x.id as txn_id, x.payment_method_id,
           x.paid_by_id, x.receipt_id, round(i.amount_base * x.share_ratio, 2) as amount, x.is_core, x.plan_kind,
           i.seq as installment_seq, x.plan_months as installment_count, false as is_lump,
           coalesce(x.my_share, x.amount) as orig_amount, x.currency::text as orig_currency
    from counted x
    join public.installments i on i.plan_id = x.plan_id
    where not (x.plan_kind = 'spread' and p_mode = 'cash')
  ),
  lump_totals as (
    select tr.id as trip_id, tr.name, tr.lump_category_id,
           coalesce(tr.lump_date, tr.start_date, min(t.date)) as lump_date,
           case when p_mode = 'normalized' then coalesce(tr.lump_spread_months, 1) else 1 end as n,
           sum(case t.type when 'expense' then t.share_base_amount when 'refund' then -t.share_base_amount else 0 end) as total
    from public.trips tr
    join public.transactions t on t.trip_id = tr.id
    where tr.user_id = auth.uid() and tr.include_mode = 'lump_sum' and not p_include_excluded_trips
    group by tr.id
  ),
  lump as (
    select (l.lump_date + make_interval(months => g - 1))::date as entry_date,
           'expense'::public.txn_type as type, l.lump_category_id as category_id,
           null::uuid as subcategory_id, null::uuid as merchant_id, null::text as merchant_name,
           l.name as description, l.trip_id, null::uuid as txn_id, null::uuid as payment_method_id,
           null::uuid as paid_by_id, null::uuid as receipt_id,
           case when g < l.n then round(l.total / l.n, 2)
                else l.total - round(l.total / l.n, 2) * (l.n - 1) end as amount,
           c.is_core, null::public.plan_kind as plan_kind,
           case when l.n > 1 then g end as installment_seq,
           case when l.n > 1 then l.n end as installment_count,
           true as is_lump, l.total as orig_amount, null::text as orig_currency
    from lump_totals l
    join public.categories c on c.id = l.lump_category_id
    cross join lateral generate_series(1, l.n) as g
    where l.total > 0
  ),
  all_rows as (
    select * from direct
    union all select * from inst
    union all select * from lump
  )
  select r.entry_date,
         date_trunc('month', r.entry_date)::date,
         r.type, r.category_id, r.subcategory_id, r.merchant_id, r.merchant_name, r.description,
         r.trip_id, r.txn_id, r.payment_method_id, r.paid_by_id, r.receipt_id,
         r.amount,
         case r.type when 'expense' then r.amount when 'refund' then -r.amount else 0 end,
         case when r.type = 'income' then r.amount else 0 end,
         r.is_core,
         r.entry_date > public.user_today(),
         r.plan_kind, r.installment_seq, r.installment_count, r.is_lump,
         r.orig_amount, r.orig_currency
  from all_rows r
  where r.entry_date between p_from and p_to
  order by r.entry_date desc, r.amount desc
$$;


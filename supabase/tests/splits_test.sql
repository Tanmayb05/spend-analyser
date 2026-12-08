begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'split-a@test.dev'),
  ('00000000-0000-0000-0000-0000000000c2', 'split-b@test.dev');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';

create temp table ids (k text primary key, v uuid) on commit drop;
grant all on ids to authenticated;
insert into ids select 'dining', id from public.categories where name = 'Dining & Drinks';
insert into ids select 'shopping', id from public.categories where name = 'Shopping';
insert into ids select 'me', id from public.people where is_self;
insert into public.people (name) values ('Sam');
insert into ids select 'sam', id from public.people where name = 'Sam';

-- $90 dinner, you paid, Sam owes 30 and a new person Riya owes 30
insert into ids select 'dinner', public.save_transaction(jsonb_build_object(
  'date', '2026-09-10', 'type', 'expense', 'category_id', (select v from ids where k = 'dining'),
  'amount', 90, 'paid_by_id', (select v from ids where k = 'me'), 'split_method', 'equal',
  'splits', jsonb_build_array(
    jsonb_build_object('person_id', (select v from ids where k = 'sam'), 'amount', 30),
    jsonb_build_object('name', 'Riya', 'amount', 30))));
select is((select my_share from public.transactions where id = (select v from ids where k = 'dinner')), 30.00, 'my share is what is left');
select is((select share_base_amount from public.transactions where id = (select v from ids where k = 'dinner')), 30.00, 'share in base currency');
select is((select base_amount from public.transactions where id = (select v from ids where k = 'dinner')), 90.00, 'full amount kept');
select is((select split_method from public.transactions where id = (select v from ids where k = 'dinner')), 'equal', 'split method stored');
select is((select count(*)::int from public.transaction_splits where transaction_id = (select v from ids where k = 'dinner')), 2, 'two split rows');
select is((select count(*)::int from public.people where name = 'Riya'), 1, 'new person saved to People');
select is((select sum(spend) from public.ledger('normalized', '2026-09-01', '2026-09-30')), 30.00, 'ledger counts only your share');

-- spread a split purchase: installments scale to your share
insert into ids select 'tv', public.save_transaction(jsonb_build_object(
  'date', '2026-10-05', 'type', 'expense', 'category_id', (select v from ids where k = 'shopping'),
  'amount', 1200, 'split_method', 'amount',
  'splits', jsonb_build_array(jsonb_build_object('person_id', (select v from ids where k = 'sam'), 'amount', 600)),
  'plan', jsonb_build_object('kind', 'spread', 'months', 12, 'start_month', '2026-10-01')));
select is((select sum(spend) from public.ledger('normalized', '2026-10-01', '2026-10-31')), 50.00, 'spread installment counts your half');
select is((select sum(spend) from public.ledger('cash', '2026-10-01', '2026-10-31')), 600.00, 'cash view counts your share upfront');

-- editing without splits clears them
select public.save_transaction(jsonb_build_object(
  'id', (select v from ids where k = 'dinner'), 'date', '2026-09-10', 'type', 'expense',
  'category_id', (select v from ids where k = 'dining'), 'amount', 90));
select is((select my_share from public.transactions where id = (select v from ids where k = 'dinner')), null, 'unsplit clears my share');
select is((select count(*)::int from public.transaction_splits where transaction_id = (select v from ids where k = 'dinner')), 0, 'unsplit removes rows');

-- shares over the amount are refused
select throws_ok(
  format($q$select public.save_transaction(jsonb_build_object('date', '2026-09-11', 'type', 'expense', 'category_id', %L, 'amount', 20,
    'splits', jsonb_build_array(jsonb_build_object('person_id', %L, 'amount', 25))))$q$,
    (select v from ids where k = 'dining'), (select v from ids where k = 'sam')),
  '22023', 'split shares add up to more than the amount', 'shares over the total are refused');

-- a payer named in the split is created and set
insert into ids select 'paid', public.save_transaction(jsonb_build_object(
  'date', '2026-09-12', 'type', 'expense', 'category_id', (select v from ids where k = 'dining'), 'amount', 40,
  'paid_by_name', 'Jordan', 'splits', jsonb_build_array(jsonb_build_object('name', 'Jordan', 'amount', 20))));
select is((select p.name from public.transactions t join public.people p on p.id = t.paid_by_id where t.id = (select v from ids where k = 'paid')), 'Jordan', 'payer by name');
select is((select count(*)::int from public.people where name = 'Jordan'), 1, 'payer and split person are one person');

-- lowering the amount below my share keeps the row valid
update public.transactions set amount = 10 where id = (select v from ids where k = 'paid');
select is((select my_share from public.transactions where id = (select v from ids where k = 'paid')), 10.00, 'my share clamps to the amount');

-- another user sees none of it
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c2","role":"authenticated"}';
select is((select count(*)::int from public.transaction_splits), 0, 'splits are private');

select * from finish();
rollback;

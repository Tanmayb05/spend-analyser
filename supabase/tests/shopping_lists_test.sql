begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'lists1@test.dev'),
  ('00000000-0000-0000-0000-0000000000f2', 'lists2@test.dev');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}';

-- ---- wishlist ----------------------------------------------------------------------------
select lives_ok(
  $$ insert into public.wishlist_items (id, name, price, currency, category_id, target_month, plan_kind, plan_months, url)
     select '00000000-0000-0000-0000-00000000f101', 'Headphones', 300, 'USD', id, '2027-01-01', 'emi', 3, 'https://example.com/x'
     from public.categories where name = 'Shopping' $$,
  'owner can add a planned wishlist item');
select is((select user_id from public.wishlist_items), '00000000-0000-0000-0000-0000000000f1'::uuid, 'user_id defaults to the caller');
select is((select status::text from public.wishlist_items), 'wanted', 'status defaults to wanted');

select throws_ok(
  $$ insert into public.wishlist_items (name, currency, url) values ('Bad link', 'USD', 'javascript:alert(1)') $$,
  '23514', null, 'only http/https links');
select throws_ok(
  $$ insert into public.wishlist_items (name, currency, plan_kind) values ('Half plan', 'USD', 'emi') $$,
  '23514', null, 'plan kind needs plan months');
select throws_ok(
  $$ insert into public.wishlist_items (name, currency, target_month) values ('Mid month', 'USD', '2027-01-15') $$,
  '23514', null, 'target month must be a month start');

select lives_ok(
  $$ insert into public.wishlist_prices (item_id, price, currency) values ('00000000-0000-0000-0000-00000000f101', 280, 'USD') $$,
  'owner can log a price');

-- deleting the category keeps the item and clears its category
reset role;
delete from public.categories where user_id = '00000000-0000-0000-0000-0000000000f1' and name = 'Shopping';
set local role authenticated;
select is((select category_id from public.wishlist_items where id = '00000000-0000-0000-0000-00000000f101'), null, 'category delete sets it null');

-- ---- grocery -----------------------------------------------------------------------------
select lives_ok(
  $$ insert into public.grocery_items (name, match_name, quantity, est_price) values ('Milk', 'milk', 2, 3.5) $$,
  'owner can add a grocery item');
select throws_ok(
  $$ insert into public.grocery_items (name, quantity) values ('Zero', 0) $$,
  '23514', null, 'quantity must be positive');
select lives_ok(
  $$ insert into public.grocery_staples (match_name, mode) values ('milk', 'pinned')
     on conflict (user_id, match_name) do update set mode = excluded.mode $$,
  'owner can pin a staple');
select throws_ok(
  $$ insert into public.grocery_staples (match_name, mode) values ('eggs', 'always') $$,
  '23514', null, 'staple mode is pinned or muted');
select lives_ok(
  $$ update public.profiles set grocery_category_id = (select id from public.categories where name = 'Groceries') $$,
  'owner can set the grocery category');

-- ---- isolation ---------------------------------------------------------------------------
select throws_ok(
  $$ insert into public.grocery_items (user_id, name) values ('00000000-0000-0000-0000-0000000000f2', 'spoof') $$,
  '42501', null, 'cannot write another user''s list');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f2","role":"authenticated"}';
select is((select count(*) from public.wishlist_items) + (select count(*) from public.wishlist_prices)
        + (select count(*) from public.grocery_items) + (select count(*) from public.grocery_staples),
        0::bigint, 'other users see none of it');
select throws_ok(
  $$ insert into public.wishlist_prices (item_id, price, currency) values ('00000000-0000-0000-0000-00000000f101', 1, 'USD') $$,
  '23503', null, 'cannot log a price on someone else''s item');

-- ---- reset -------------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}';
select lives_ok($$ select public.reset_account(false) $$, 'data-only reset runs');
select is((select count(*) from public.wishlist_items) + (select count(*) from public.wishlist_prices), 0::bigint, 'wishlist cleared');
select is((select count(*) from public.grocery_items) + (select count(*) from public.grocery_staples), 0::bigint, 'grocery list cleared');

select lives_ok($$ select public.reset_account(true) $$, 'setup reset runs with a grocery category set');

select * from finish();
rollback;

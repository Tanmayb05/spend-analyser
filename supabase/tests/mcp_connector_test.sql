begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

-- two users; the signup trigger seeds default categories for both
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'mcp1@test.dev'),
  ('00000000-0000-0000-0000-0000000000f2', 'mcp2@test.dev');
-- live OAuth session for user 1 (the guard checks it still exists)
insert into auth.sessions (id, user_id) values
  ('00000000-0000-0000-0000-00000000f5e1', '00000000-0000-0000-0000-0000000000f1');

create temp table ids as
  select
    (select id from public.categories where user_id = '00000000-0000-0000-0000-0000000000f1' and kind = 'expense' order by sort_order limit 1) as exp1,
    (select id from public.categories where user_id = '00000000-0000-0000-0000-0000000000f1' and kind = 'income' order by sort_order limit 1) as inc1,
    (select id from public.categories where user_id = '00000000-0000-0000-0000-0000000000f2' and kind = 'expense' order by sort_order limit 1) as exp2;
grant select on ids to authenticated;

-- ---- pre-request guard -------------------------------------------------------------------
set local role authenticated;

-- app session (no client_id): everything passes
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated","session_id":"00000000-0000-0000-0000-00000000dead"}';
set local request.method = 'DELETE';
set local request.path = '/transactions';
select lives_ok($$ select private.oauth_request_guard() $$, 'app session: delete allowed');

-- OAuth client token, live session
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated","client_id":"c1","session_id":"00000000-0000-0000-0000-00000000f5e1"}';
set local request.method = 'GET';
set local request.path = '/transactions';
select lives_ok($$ select private.oauth_request_guard() $$, 'oauth: GET allowed');
set local request.method = 'POST';
set local request.path = '/rpc/ledger';
select lives_ok($$ select private.oauth_request_guard() $$, 'oauth: ledger allowed');
set local request.path = '/rpc/mcp_add_transaction';
select lives_ok($$ select private.oauth_request_guard() $$, 'oauth: mcp_add_transaction allowed');
set local request.path = '/rpc/reset_account';
select throws_ok($$ select private.oauth_request_guard() $$, 'PT403', null, 'oauth: reset_account refused');
set local request.path = '/transactions';
select throws_ok($$ select private.oauth_request_guard() $$, 'PT403', null, 'oauth: direct insert refused');
set local request.method = 'PATCH';
select throws_ok($$ select private.oauth_request_guard() $$, 'PT403', null, 'oauth: update refused');
set local request.method = 'DELETE';
select throws_ok($$ select private.oauth_request_guard() $$, 'PT403', null, 'oauth: delete refused');

-- OAuth token whose session is gone (grant removed)
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated","client_id":"c1","session_id":"00000000-0000-0000-0000-00000000dead"}';
set local request.method = 'GET';
select throws_ok($$ select private.oauth_request_guard() $$, 'PT401', null, 'oauth: revoked session refused');

-- ---- mcp_add_transaction -----------------------------------------------------------------
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok($$ select public.mcp_add_transaction('expense', 5, (select exp1 from ids)) $$, '42501', null, 'needs a signed-in user');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated","client_id":"c1","session_id":"00000000-0000-0000-0000-00000000f5e1"}';
select lives_ok($$ select public.mcp_add_transaction('expense', 4.5, (select exp1 from ids), 'Coffee') $$, 'adds an expense');
select is((select source::text from public.transactions where description = 'Coffee'), 'widget', 'source is widget');
select is((select count(*) from public.mcp_calls where tool = 'add_expense' and client_id = 'c1'), 1::bigint, 'call logged with client');
select lives_ok($$ select public.mcp_add_transaction('income', 100, (select inc1 from ids)) $$, 'adds income');
select throws_ok($$ select public.mcp_add_transaction('income', 5, (select exp1 from ids)) $$, '22023', null, 'category kind must match');
select throws_ok($$ select public.mcp_add_transaction('expense', 5, (select exp2 from ids)) $$, '22023', null, 'another user''s category refused');
select throws_ok($$ select public.mcp_add_transaction('expense', 0, (select exp1 from ids)) $$, '22023', null, 'zero refused');
select throws_ok($$ select public.mcp_add_transaction('expense', 5000.01, (select exp1 from ids)) $$, '22023', null, 'over cap refused');
select throws_ok($$ select public.mcp_add_transaction('refund', 5, (select exp1 from ids)) $$, '22023', null, 'refund type refused');
select throws_ok($$ select public.mcp_add_transaction('expense', 5, (select exp1 from ids), null, current_date - 40) $$, '22023', null, 'old date refused');
select throws_ok($$ select public.mcp_add_transaction('expense', 5, (select exp1 from ids), repeat('x', 201)) $$, '22023', null, 'long note refused');

-- rate limit: 2 adds so far; 18 more fit in the minute, the next is refused
select lives_ok($$ select public.mcp_add_transaction('expense', 1, (select exp1 from ids)) from generate_series(1, 18) $$, '20 adds in a minute allowed');
select throws_ok($$ select public.mcp_add_transaction('expense', 1, (select exp1 from ids)) $$, 'PT429', null, '21st add in a minute refused');

-- ---- isolation -----------------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f2","role":"authenticated"}';
select is((select count(*) from public.mcp_calls), 0::bigint, 'other user sees none of the call log');

select * from finish();
rollback;

-- PostgREST runs the pre-request guard for every role, including service_role (server-side admin calls).
-- 20261220000001 granted it to anon and authenticated only, which made service_role requests fail with 42501.
grant usage on schema private to service_role;
grant execute on function private.oauth_request_guard() to service_role;

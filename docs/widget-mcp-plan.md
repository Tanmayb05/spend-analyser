# iPhone widget + MCP connector: implementation plan

Companion to `docs/Spend Analyser iPhone widget and MCP connector.md`. Research done 2026-12-20; answers that doc's open questions and corrects a few assumptions.

## Research findings

### Claude Home Screen widgets (official help center, beta since 2026-12-14)
- Plans: Pro, Max, Ultra. iOS/iPadOS 26.4+ (extra-large needs iOS 27). Android 12+.
- One connector per widget. First run shows the connector's tools; user taps Allow. "Can read and make changes" lets buttons write.
- Limit: **30 Claude asks per widget per device per day**, plus plan usage.
- Refresh every 15–60 min, iOS decides. Open Claude at least weekly or widget stops updating.
- iOS: taps only, no text input. Android: text up to 500 chars.
- **Not allowed:** "Most apps for finance, health, or fitness (QuickBooks, Stripe, …)" and "connectors the directory lists under finance or health". Same article says finance data "can still reach a widget through a connector you add yourself". So a custom connector should work. Risk: unverified until tried. Validate early (phase 0).
- iOS article documents no link-opening from a widget (Android asks before opening links). Doc's "fallback button opens app in browser" is **not guaranteed on iOS**.
- Third-party (Upstash) account: widget JS calls `connector.call(tool, args)` directly; tools marked read-only can run on background refresh, write tools only on tap, with "Tap again" confirm.

### Supabase OAuth 2.1 server
- Beta, **all plans**, no extra charge. Doc's open question answered.
- Config: `[auth.oauth_server] enabled, authorization_url_path = "/oauth/consent", allow_dynamic_registration`. Already stubbed (disabled) in `supabase/config.toml:381`.
- Consent page: Supabase redirects to `<site_url>/oauth/consent?authorization_id=…`. Page uses `supabase.auth.oauth.getAuthorizationDetails / approveAuthorization / denyAuthorization`, then redirects to returned `redirect_url`.
- Tokens: normal Supabase JWTs (`sub`, `role`, plus `client_id`). RLS with `auth.uid()` works unchanged. `aud` is `authenticated`, **not** the MCP server URL. Real audience binding needs a Custom Access Token Hook. Doc's "audience check" task needs rewording (see below).
- Verify via JWKS (`/auth/v1/.well-known/jwks.json`). Needs **asymmetric signing keys**; legacy HS256 can't be checked with JWKS. Check hosted project's key type.
- Discovery: `https://<ref>.supabase.co/.well-known/oauth-authorization-server/auth/v1`.
- Dynamic registration lets any client register; consent page is the guard.

### Libraries
- `mcp-handler` 2.6.0 (peer: `next >=13`, `@modelcontextprotocol/server ^2`). Gives `createMcpHandler`, `withMcpAuth(handler, verifyToken, {required, resourceMetadataPath})`, `protectedResourceHandler`. Token verify is ours.
- `@supabase/server` 1.10 has `withOAuthProtectedResource`. Overlaps with mcp-handler; pick one. **Plan: mcp-handler** (Next route, Vercel docs, Clerk reference repo uses same shape).

## Answers to doc's open questions
| Question | Answer |
| --- | --- |
| Tables / columns | `transactions(date, type expense/income/refund, category_id NOT NULL, amount > 0, currency, fx_rate, description, notes, source, payment_method_id, …)`. `categories(name, kind expense/income, archived, sort_order, is_core, color)`. RLS covers both (`20261005000002_rls.sql`). |
| Next / router | Next 16.3.8, App Router, `src/proxy.ts` (not middleware). |
| Income "source" | No source table. Income = transaction with `type='income'` and an income-kind category. Tool takes category. |
| OAuth on plan | Yes, all plans (beta). |
| Caps, presets | User decision. Proposed defaults below. |

## Design decisions
1. **MCP route in Next app** (`src/app/mcp/[transport]/route.ts` → URL `/mcp/mcp`), not Supabase Edge Function. Reuses zod validation, `src/lib/analytics/summary.ts`, types.
2. **Per-request Supabase client from bearer token** (`createClient(url, publishable, { global: { headers: { Authorization: 'Bearer …' } } })`). RLS does scoping. No service-role key in MCP path.
3. **Token check:** `supabase.auth.getClaims(token)` → require `sub`, and require `client_id` claim (rejects plain web-session tokens being replayed at MCP). Optional hardening later: Custom Access Token Hook setting `aud` for OAuth clients.
4. **Proxy:** `src/lib/supabase/proxy.ts` redirects every non-public path to `/login`. Add `/mcp` and `/.well-known` to bypass (they do bearer auth, must return 401 + `WWW-Authenticate`, not a redirect). `/oauth/consent` stays guarded; proxy already appends `?next=` so login returns with `authorization_id`.
5. **Tool annotations:** `readOnlyHint: true` on reads so widget can refresh them in background.
6. **Rate limit + audit in Postgres** (no Redis): new `mcp_calls(user_id, tool, client_id, created_at)` table, RLS insert/select own. Count recent rows before writes. No amounts logged.
7. **New `txn_source` value `'widget'`** (additive enum migration) so widget entries are filterable and undoable later.

## Tools
| Tool | Read-only | Input | Notes |
| --- | --- | --- | --- |
| `list_categories` | yes | `kind?` | Non-archived, sorted by `sort_order`; id, name, kind, color. Widget presets come from here. |
| `get_summary` | yes | `month?` (YYYY-MM) | Spent, income, net, top 5 categories via `totalsFor`/`byCategory`/`topWithOther`. Uses profile `base_currency`, `timezone`, `dashboard_mode`. |
| `add_expense` | no | `amount, category_id, note?, date?` | Category must be expense-kind, own, not archived. Currency = base currency. `date` default = today in profile tz. Returns id + updated month total. |
| `add_income` | no | `amount, category_id, note?, date?` | Same, income-kind category. |
| `get_recent` (optional) | yes | `limit ≤ 5` | Last entries so widget can show "saved". |

`getLedger` in `src/lib/data/ledger.ts` uses the cookie server client. Refactor to accept a client param (default = current behaviour) so MCP can pass the bearer client.

## Guardrail defaults (confirm)
- Amount: > 0, ≤ 5,000 in base currency per entry.
- Writes: 20/min, 100/day per user.
- Date: within 31 days past, 1 day future.
- Note: ≤ 200 chars, stored in `description`.

## Phases

### Phase 0: de-risk (no code in repo)
- In Claude, add any public read-only remote MCP as custom connector, build a test widget on the iPhone. Confirms plan, iOS version, and that custom connectors aren't blocked. Then later check our "finance-ish" connector isn't blocked.

### Phase 1: local OAuth + consent page
- `supabase/config.toml`: enable `oauth_server`, `allow_dynamic_registration = true`. Check local signing keys (asymmetric) for `getClaims`.
- `src/app/oauth/consent/page.tsx` (+ server actions approve/deny). Shows client name, redirect URI, scopes. UI per AGENTS.md style.
- Settings page: "Connected apps" list with revoke (check Supabase API for listing user grants; if missing, defer).
- Restart local stack with `SUPABASE_PROJECT_ID=spend-analyser`.

**Status 2026-12-20: done locally.** `config.toml` OAuth server + dynamic registration on; `src/app/(auth)/oauth/consent/` (page + approve/deny actions); Connected apps card on `/settings/security` (`listGrants` / `revokeGrant`). Scripted check passed: register 201 → authorize 302 to consent → signed-out redirect keeps `authorization_id` → approve → token 200 (ES256, `aud: authenticated`, `client_id` present) → RLS read works → revoke → refresh 400.

Findings that shape phase 2:
- **Revoke does not kill the live access token.** It keeps working until expiry (`jwt_expiry` 3600s); only refresh fails. MCP route should check the grant/session server-side (`getUser`, or `listGrants`-style check) or accept up to 1h lag.
- **OAuth token has full PostgREST access as the user** (anything RLS allows, including delete), not just our MCP tools. Limit it with RLS: e.g. restrictive policies that deny update/delete when `auth.jwt() ->> 'client_id' is not null`, and allow insert only on `transactions`.

### Phase 2: MCP route
- `npm i mcp-handler @modelcontextprotocol/server` (confirm Next 16 compat; read `node_modules/next/dist/docs` route handler guide).
- `src/lib/mcp/auth.ts` (verifyToken), `src/lib/mcp/tools.ts` (pure handlers taking a supabase client; unit-testable), `src/app/mcp/[transport]/route.ts`, `src/app/.well-known/oauth-protected-resource/route.ts`.
- Proxy bypass.
- Migration: `txn_source` add `'widget'`; `mcp_calls` table + RLS. Then `npm run db:types`.

**Status 2026-12-20: done locally.** Endpoint `http://localhost:3000/mcp` (not `/mcp/mcp`), metadata at `/.well-known/oauth-protected-resource/mcp`. Tools: `list_categories`, `get_summary`, `list_recent` (read-only), `add_expense`, `add_income`.

What changed from the design above:
- Writes go through the SQL function `mcp_add_transaction` (amount cap, kind/ownership, date window, 20/min + 100/day, audit row), so the limits hold even if the token is used against the database directly.
- PostgREST pre-request guard `private.oauth_request_guard` (migration `20261220000001`): tokens with `client_id` may only GET, call `ledger`, `mcp_add_transaction`, `mcp_log_call`; everything else is 403. Removed grants are refused at once (the session row is gone), fixing the 1h lag from phase 1. Storage is closed to OAuth tokens.
- `20261220000002` grants the guard to `service_role`; without it every server-side admin call returned 42501.
- Checks: scripted end-to-end run 28/28 (discovery, 401s, tools, guard blocks, rate limit, revoke); pgTAP `mcp_connector_test.sql` 24/24; unit `tests/unit/mcp.test.ts`.

Open items:
- **Auth API is not fenced.** An OAuth token can call `PUT /auth/v1/user` (200 locally), so a connected app could change the account's password. The database guard can't cover the Auth server. Options: turn on `secure_password_change` (check it doesn't break Settings, Security password change), or ask Supabase whether OAuth-client tokens can be refused on `/user`. Decide before going live.
  - 2026-12-20: hosted `secure_password_change` left off. It only asks for reauthentication when the session is over 24 hours old, and a fresh connector grant is under that, so it adds little; it would also break Settings, Security password change for older sessions. "Require current password" would break that page outright (it doesn't send the current password). Follow-up: send the current password from Settings, then turn on "Require current password".
  - 2026-12-20: Settings, Security now asks for the current password. The server action checks it and also sends it as `current_password`. GoTrue skips the check for recovery sessions, so reset links still work. Remaining step: turn on "Require current password" in the hosted dashboard after this ships.
- The 2026-07-28 MCP spec prefers Client ID Metadata Documents (CIMD) over dynamic registration. Supabase's metadata doesn't advertise CIMD, so Claude must fall back to dynamic registration. Confirm in phase 4.
- Caps (5000, 20/min, 100/day, 31 days) are the proposed defaults, hard-coded in the SQL function and the zod schema.

### Phase 3: test locally
- Vitest: tools with mocked client (validation, caps, wrong-kind category, rate limit).
- `test:db`: RLS on `mcp_calls`; user A token cannot insert into user B category.
- MCP Inspector (`npx @modelcontextprotocol/inspector`) against `http://localhost:3000/mcp`: full OAuth dance with local Supabase, call each tool, see rows in app at `/transactions`.

**Status 2026-12-20: done locally.** Validation, caps, wrong-kind and cross-user category, and the rate limit are covered in pgTAP (the checks live in `mcp_add_transaction`, so mocked Vitest would test nothing); Vitest covers token checks and error mapping. MCP Inspector v2.13.0 in Chrome: dynamic registration and the consent page worked, protocol 2025-11-25 negotiated, all 5 tools listed with read-only hints, `list_categories`/`get_summary`/`add_expense`/`list_recent` ran, the entry showed on `/transactions`, Connected apps listed the Inspector, and after Remove the next call returned "Access was removed. Connect the app again". Test entry deleted afterwards.

### Phase 4: Claude end-to-end (needs user go-ahead, touches outside world)
- Claude can't reach localhost. Option A: cloudflared tunnel to local app + local Supabase, set `jwt_issuer` to tunnel URL. Option B: Vercel preview + hosted Supabase. B = hosted changes, user does it.
- Hosted: enable OAuth server + dynamic registration in dashboard, Site URL check, migrate signing keys to asymmetric if HS256, `supabase db push`.
- Claude Settings → Connectors → add `https://spend-analyser-tau.vercel.app/mcp`, sign in, test tools in chat.

**Status 2026-12-20:** `db push` applied both MCP migrations to hosted (prod app checked, still loads). Hosted OAuth server on, path `/oauth/consent`, dynamic registration on. Signing keys were already ES256. Site URL changed from `https://spend-analyser-tanmay-s-org.vercel.app/` (behind Vercel login) to `https://spend-analyser-tau.vercel.app`. Code pushed to main (`9149ccf`), prod `/mcp` answers 401 with the resource-metadata challenge. Custom connector added in claude.ai (OAuth, automatic registration/DCR; CIMD not supported by Supabase), consent approved, tools tested in chat, test entry deleted. Phase 4 done.

### Phase 5: widget (in Claude app)

**Status 2026-12-20: blocked by Claude.** Asked on iPhone, Claude refused to build a widget on the Spend Analyser connector: widgets can't use connectors that handle personal money (banks, cards, budgeting or accounting), custom connectors included. The connector still works in Claude chat (including voice/dictation adds). Home Screen quick add moves to the fallback below (iOS Shortcuts plus a pre-filled add page).

**Fallback built locally 2026-12-20:** any app page opens the add sheet from `?new=1`. Form fill: `amount`, `category` (name or id, active and matching kind), `note`, `date`, `type=income`. Voice: `describe=<text>` opens Describe it with the text typed in. The link only fills the sheet, never saves. Code: `src/lib/quick-add.ts`, `src/components/transactions/quick-add-link.tsx`, tests in `tests/unit/quick-add.test.ts`.
- Small: month spend + 1 preset button.
- Medium/large: 3–6 presets, income vs expense, top categories, add income.
- Amounts on iOS: presets + ± steppers in widget state (no text input).
- Fallback: since iOS link-opening not documented, use an iOS Shortcut or Home Screen web-app icon to `/transactions?new=1&amount=…&category=…`. Needs a pre-fill query handler on add sheet (small, separate task).

## Doc corrections to make
- "Verify each token was issued for this server (audience check)" → "Require OAuth `client_id` claim; optional Custom Access Token Hook to set audience".
- `add_income(amount, source, …)` → `category_id`.
- `app/[transport]/route.ts` → `src/app/mcp/[transport]/route.ts`; mention `src/proxy.ts` bypass.
- Add widget limits: 30 asks/day/widget, Pro+ plan, iOS 26.4+, finance-directory restriction, no documented iOS link-out.
- Open question "OAuth on current plan?" → resolved: all plans, beta.

## Ship order
Migrations are additive (enum value, new table) → can `db push` before UI deploy. Enable hosted OAuth server before adding connector in Claude. Turn on dynamic registration last.

## Sources
- Claude widgets (iOS): https://support.claude.com/en/articles/18999074-make-your-own-home-screen-widgets-with-claude-for-ios
- Claude widgets (Android): https://support.claude.com/en/articles/18999073-make-your-own-home-screen-widgets-with-claude-for-android
- Upstash widget build notes: https://upstash.com/blog/claude-home-screen-widgets-upstash-mcp
- Supabase MCP auth: https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication
- Supabase OAuth server setup: https://supabase.com/docs/guides/auth/oauth-server/getting-started
- `withOAuthProtectedResource`: https://supabase.com/docs/reference/server/middleware-withoauthprotectedresource
- mcp-handler: https://github.com/vercel/mcp-handler
- Vercel MCP OAuth: https://vercel.com/changelog/oauth-support-added-to-mcp-adapter

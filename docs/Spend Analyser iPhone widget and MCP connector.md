# Spend Analyser iPhone widget and MCP connector

Dec 19, 2026 · @Hero

## Background

Logging an expense or income in Spend Analyser today takes too many steps on a phone, so entries get skipped and the analytics drift from reality. The goal is to log in one or two taps from the iPhone Home Screen, and to see spending at a glance without opening the app.

- **The app:** Spend Analyser is a Next.js web app on Vercel ([spend-analyser-tau.vercel.app](https://spend-analyser-tau.vercel.app/)), with data and sign-in in Supabase. Every page sits behind an email and password login.
- **The trigger:** Claude can build Home Screen widgets for iPhone. A widget can show live data and has buttons that run actions, so it is a natural place for quick add and a spending summary.
- **The blocker:** a widget cannot sign in to the app, and it cannot safely hold a password, API key or login token. So the widget cannot call the app’s existing pages or a key-protected API directly.

## Goals and non-goals

The feature succeeds when an expense can be saved from the Home Screen in one or two taps, straight into the user’s own Supabase data.

**Goals**

- Add an expense or income from an iPhone widget, saved to the same tables the web app uses.
- One-tap presets for frequent entries (for example coffee or groceries), plus a custom amount.
- A spending summary on the widget: this month’s spend, income vs. expense, and top categories.
- Sign-in through the user’s existing Spend Analyser account, with no API key or password stored anywhere in Claude or the widget.

**Non-goals**

- Editing or deleting past entries from the widget.
- Bank syncing or importing statements.
- An Android widget (could follow later with the same backend).
- Typing free text on the widget: iPhone widgets have no text input, so custom amounts come from steppers or presets.

## Constraints that shaped the design

The widget can only call addresses that need no login, which rules out the simple options and points to a Claude connector.

| Option | Works? | Why |
| --- | --- | --- |
| Widget calls the app’s existing pages | No | Pages require a Supabase login the widget cannot do |
| Widget calls an API with an API key | No | Claude does not store keys, passwords or tokens, and widget code must not contain them |
| Public endpoint with no auth | Possible, not recommended | Anyone who finds the URL could add entries or read totals |
| Widget button opens the app’s add page in the browser | Uncertain on iPhone | Claude’s iOS help page does not say a widget can open links (Android asks before opening one). Use an iOS Shortcut or a Home Screen web-app icon that opens a pre-filled add page instead |
| App exposed as an MCP connector with OAuth | Yes, chosen | The user signs in once in Claude; Claude holds the session and the widget calls the connector’s tools |

Other widget limits to design around (from Claude’s help pages, widgets are in beta):

- **Plans and devices:** Pro, Max and Ultra plans only; iOS or iPadOS 26.4 or later (extra-large size needs iOS 27).
- **One connector per widget.** On first run the phone lists the connector’s tools and the user taps Allow. Buttons can only write if the grant says “Can read and make changes”.
- **Daily cap:** each widget can ask Claude 30 times a day on each device, on top of plan usage limits.
- **Refresh:** new data every 15 to 60 minutes, on iOS’s schedule. Claude must be opened at least once a week or the widget stops updating.
- **Input:** taps only on iPhone; no text input. Custom amounts come from presets and steppers.
- **Finance restriction:** widgets cannot use “most apps for finance, health, or fitness” or connectors the directory lists under finance or health. The same page says such data “can still reach a widget through a connector you add yourself”, so a custom connector should work, but this must be checked on a real phone before building (step 0 below).
- **Read vs write:** tools marked read-only can refresh in the background; write tools run only on a tap, with a “Tap again” confirmation.

## Proposed architecture

The app becomes a remote MCP server on Vercel, protected by Supabase Auth, and Claude connects to it as a custom connector that the widget uses.

*Diagram: The widget reaches your data only through a signed-in connector (architecture · widget to Supabase through a Claude connector)*

The user signs in once from Claude; after that each widget tap calls a tool on the MCP route, which checks the token and writes through RLS. A dashed fallback link opens the web app’s pre-filled add page if the connector is down; on iPhone that link comes from a Shortcut or Home Screen web-app icon, since the widget may not be able to open links.

## Work to be done

Most of the work is in the Spend Analyser repo: an MCP route, Supabase OAuth, and four tools. The widget is built last, once the connector works in Claude. Step-by-step detail is in `docs/widget-mcp-plan.md`.

**0. Check the widget platform first**

- [ ] On the iPhone, add any public read-only remote MCP server as a custom connector in Claude and build a test widget with it. This confirms the plan, the iOS version and that custom connectors are allowed before any code is written.

**1. Supabase auth as the OAuth server**

- [ ] Turn on Supabase Auth’s OAuth 2.1 server (beta, available on all plans) with dynamic client registration so Claude can register itself. Locally this is `[auth.oauth_server]` in `supabase/config.toml`, already present but disabled.
- [ ] Add an `/oauth/consent` page where the signed-in user approves or denies Claude, using `supabase.auth.oauth.getAuthorizationDetails`, `approveAuthorization` and `denyAuthorization`.
- [ ] Make sure the project signs tokens with asymmetric keys (RS256 or ES256) so the MCP route can verify them against the public key set. Projects on the older HS256 secret need to migrate.
- [ ] Confirm row-level security (RLS) policies on `transactions` and `categories` limit every query to `auth.uid()` (they do today, in `20261005000002_rls.sql`).

**2. MCP route on Vercel**

- [ ] Install `mcp-handler` and `@modelcontextprotocol/server`; add `src/app/mcp/[transport]/route.ts` (App Router, Next.js 16).
- [ ] Wrap the handler in `withMcpAuth` so every call needs a valid Supabase access token, and build a per-request Supabase client from that token so RLS does the scoping. No service-role key in this path.
- [ ] Publish the protected-resource metadata at `/.well-known/oauth-protected-resource` so Claude can find the authorization server.
- [ ] Let `/mcp` and `/.well-known` through the login redirect in `src/proxy.ts`, so they answer 401 with a `WWW-Authenticate` header instead of sending Claude to the login page.
- [ ] Require the token’s `client_id` claim, so only OAuth tokens are accepted and a normal web login token cannot be reused here. Supabase tokens carry `aud: authenticated`, not this server’s URL, so a true audience check needs a Custom Access Token Hook; that is optional hardening for later.

**3. Tools**

- [ ] `list_categories(kind?)`: returns the user’s active categories so the widget can offer presets. Read-only.
- [ ] `get_summary(month?)`: returns this month’s spend, income vs. expense and top categories, reusing the app’s existing summary code. Read-only.
- [ ] `add_expense(amount, category_id, note?, date?)`: inserts one expense in an expense category, in the user’s base currency, dated today in their time zone by default.
- [ ] `add_income(amount, category_id, note?, date?)`: inserts one income entry. Income has no separate source table; it is a transaction in an income category.
- [ ] Mark entries with a new `widget` value on the transaction `source` column (additive migration), so they can be filtered later.

**4. Connect to Claude**

- [ ] Deploy, then add the MCP URL in Claude under Settings, Connectors, and sign in once.
- [ ] Test each tool from a Claude chat before building the widget.

**5. Widget**

- [ ] Small: this month’s spend and one Add expense button.
- [ ] Medium and large: presets, income vs. expense, top categories, and Add income.
- [ ] Fallback outside the widget: an iOS Shortcut or Home Screen web-app icon that opens the app’s add page with the amount and category filled in.

## Security and guardrails

No secret leaves Supabase: Claude holds only an OAuth session the user can revoke, and RLS keeps every call scoped to that user’s rows.

- **Auth:** OAuth 2.1 through Supabase Auth; short-lived access tokens; the user can revoke Claude’s access from the app or from Claude’s connector settings.
- **Data scope:** RLS on every table; tools never take a user id as input, they read it from the token.
- **Input checks:** amount must be positive and below a set cap; category must be one of the user’s own; date no further than a set number of days from today.
- **Rate limits:** cap writes per user per minute and per day in the MCP route, counted in a Postgres table so no extra service is needed.
- **Least privilege:** only add and read-summary tools; no delete or bulk tools.
- **Audit:** log each tool call with user, client, tool name and time (not the amounts) in the same table, to spot misuse.
- **Dynamic registration:** any client can register itself, so the consent page is the gate. It shows the client’s name and redirect address before the user approves.

## Open questions and next steps

The repo has been reviewed, so the remaining questions are choices rather than unknowns. The next step is the phone check in step 0.

**Answered**

- **Tables:** `transactions` (`date`, `type` of expense, income or refund, `category_id` required, `amount` above 0, `currency`, `description`, `notes`, `source`) and `categories` (`name`, `kind` of expense or income, `archived`, `sort_order`).
- **Framework:** Next.js 16.3 with the App Router; request guarding lives in `src/proxy.ts`.
- **OAuth on the current plan:** yes. Supabase’s OAuth 2.1 server is in beta on all plans at no extra charge.

**Still open**

- Guardrail caps. Proposed: at most 5,000 per entry, 20 writes a minute and 100 a day, dates from 31 days back to 1 day ahead.
- Which 3 to 6 presets belong on the widget?
- How to test from Claude before release: a tunnel to the local app, or a Vercel preview against hosted Supabase?
- Does a custom connector for a spending app pass the widget’s finance restriction? Step 0 answers this.

## Sources

- [Supabase Server SDK: MCP servers with Supabase Auth and RLS](https://supabase.com/features/server-sdk)
- [Vercel: OAuth support added to the MCP adapter](https://vercel.com/changelog/oauth-support-added-to-mcp-adapter)
- [Vercel: MCP server OAuth authorization](https://vercel.com/i/mcp-server-oauth-authorization)
- [mcp-handler on GitHub](https://github.com/vercel/mcp-handler)
- [Claude help: Home Screen widgets for iOS](https://support.claude.com/en/articles/18999074-make-your-own-home-screen-widgets-with-claude-for-ios)
- [Claude help: Home Screen widgets for Android](https://support.claude.com/en/articles/18999073-make-your-own-home-screen-widgets-with-claude-for-android)
- [Upstash: Claude Home Screen widgets with an MCP connector](https://upstash.com/blog/claude-home-screen-widgets-upstash-mcp)
- [Supabase: MCP authentication](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication)
- [Supabase: getting started with the OAuth 2.1 server](https://supabase.com/docs/guides/auth/oauth-server/getting-started)

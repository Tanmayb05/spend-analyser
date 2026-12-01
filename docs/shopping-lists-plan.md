# Shopping lists: Wishlist (todo 17) and Grocery list (todo 18)

Status: all seven phases built (2026-11-30). Migration applied to hosted Supabase.

## Goal

Two new tabs on the Items page, **Items | Grocery | Wishlist | Inbox**:

- **Grocery:** a running list for regular shopping. It suggests items you buy every month, using your scanned receipts, and you choose what to add.
- **Wishlist:** things you want, and a way to plan when and how to buy them.

Both build on data the app already has: `receipt_items` price history, category budgets, EMI/spread plans, notifications and receipt scanning.

## Decisions (Q&A, 2026-11-30)

### Wishlist
| Topic | Decision |
|---|---|
| Planning | All four: target month with a monthly set-aside, counts in that month's budget, EMI/spread preview, optional cooling-off wait |
| Adding | By hand (name, price), "Add to wishlist" from Items history, AI text/voice, product link kept as a plain field (no fetching or scraping) |
| On purchase | "Mark bought" opens the add-transaction sheet filled in; saving links the transaction and moves the item to Bought (planned vs actual) |
| Price tracking | Manual only: each price edit is logged and drawn with the existing `PriceLine` |
| Set-aside | Worked out from price and months left, no saved-balance logging |
| AI entry | Its own text/voice box on the Wishlist tab; the transaction AI input stays as is |
| Budget view | A separate lighter "planned" segment on budget bars; near/over warnings use spent + planned |

### Grocery
| Topic | Decision |
|---|---|
| Placement | Its own tab, separate from Wishlist |
| Recurring rule | Hybrid: an item counts if bought in at least 3 of the last 4 calendar months. Its due date is the last purchase plus the median gap between purchases |
| Adding suggestions | Suggest only. Tap to add one, or "Add all due". Dismiss hides it until its next cycle. Nothing is added on its own |
| Extras | Estimated total, receipt scan ticks items off, group by store (or by aisle), share or copy the list |

## Defaults I picked (say if you want different)

**Wishlist**
- Status is `wanted | bought | skipped`. "Planned" means `target_month` is set.
- An item planned as EMI/spread counts its monthly share in each month of the plan (`buildSchedule` from `src/lib/installments.ts`), not the full price in the target month.
- Each item keeps its own currency. Budget and set-aside figures convert to base currency through `src/lib/fx.ts`.
- If its category is deleted, the item stays and its category becomes null.
- "Not spent" is the total of skipped items' last prices. It is a figure only; no money moves.
- Links open in a new tab with `rel="noopener noreferrer"`, and only http/https links are accepted.

**Grocery**
- There is one list per user, not several named lists.
- Window: the 4 calendar months ending with the current month, with at least 3 distinct months that have a purchase. At least 2 purchase dates are needed for a median gap; with fewer, the item's due date is the last purchase plus 30 days.
- Suggestion states: **overdue** (past its due date), **due** (within 3 days), **soon** (within 7 days). Later items are left out.
- Estimated price is the last unit price × the median quantity bought, both from receipts.
- Suggestions come from every receipt item, not only groceries. Mute an item to stop suggesting it, or pin one so it is always suggested when due.
- The budget comparison uses a "Grocery list category" setting on the profile. It defaults to the category named "Groceries" when one exists.
- Receipt auto-tick matches on `normalized_name`: exact first, then the loose `matchByName` rule from `src/lib/ai/parse-text.ts`. An ambiguous match is left unticked.
- "Clear ticked" deletes ticked rows. History already lives in `receipt_items`, so nothing is lost.
- Group toggle: **Store** (the last merchant for that item, or "Anywhere") or **Aisle** (`item_category`: Produce, Dairy and so on).

## Real-life UI equivalents

These follow the house style: tokens only, hairline rules, one accent, `money`/`num-lg` figures, no gradients or glows. They reuse the cut-corner and notch techniques from `price-tag.tsx`, `luggage-tag.tsx`, `trip-card.tsx` and `plan-ticket.tsx`, and the stamp from `trip-stamp.tsx`.

Ranked by value for effort:

| # | Where | Real-life equivalent | Data | Reuses | Effort |
|---|---|---|---|---|---|
| 1 | Grocery list | **Notepad list.** A ruled paper sheet with a torn top edge (the receipt zigzag) and a hairline margin rule in accent. Ticking an item draws a hand-drawn strike line across it (SVG stroke, `--dur-base`), with no checkbox fill | list rows | receipt zigzag edge | Low |
| 2 | Grocery list footer | **Till receipt total.** Dotted leaders from each group subtotal, a mono "Est. total" and "Groceries left this month" beneath it. Ticked items with a receipt price show the real price in ink, with the estimate in `text-faint` | est price, budget | thermal receipt styles | Low |
| 3 | Grocery suggestions | **Pantry shelf.** Each due item is a small jar with a level that falls through its cycle (days since last purchase ÷ median gap). Overdue jars are empty and toned `warn`. Tapping a jar adds the item | median gap, last date | flat SVG, no new library | Med |
| 4 | Wishlist planned item | **Store hold tag.** A hang tag on a string loop with the item name, price, target month and "Hold for March". Wanted items with no date stay as ruled list rows, so not every item gets a card | wishlist item | `luggage-tag.tsx` shape | Low |
| 5 | Cooling-off wait | **Rubber stamp** on the hold tag: "Wait until 12 Dec". When the wait ends it becomes a "Ready" stamp, then "Bought" or "Skipped" once you decide | `wait_until`, status | `trip-stamp.tsx` (rotation, fit) | Low |
| 6 | Set-aside | **Cash envelope.** "Put aside $150 a month" written on an envelope flap, with one tally mark for each month passed out of the months planned. It shows time, not money held, so it stays honest about "computed only" | price, created_at, target_month | new small component | Low |
| 7 | EMI preview | **Unpunched ticket.** The same punch card as the Plans tab, with every hole open, so you see the instalment count and monthly cost before buying | plan_kind, plan_months | `plan-ticket.tsx`, `plan-punches.ts` | Low |
| 8 | Wishlist price change | **Markdown sticker.** The old price struck through and the new price beside it, with ▲/▼ in bad/good tone and the `PriceLine` history in the detail | `wishlist_prices` | `price-tag.tsx` | Low |
| 9 | Budget bars (dashboard, Insights) | **Pencilled in.** The planned share is a hatched, lighter segment after the inked "spent" fill, like a pencil note in a ledger | `plannedByCategory` | `spend-donut.tsx` bar | Low |
| 10 | "Not spent" figure | **Coin jar** in the Wishlist stat strip: the total of skipped items with a small jar icon outline. No celebration, just the figure | skipped prices | `stat-strip.tsx` | Low |
| 11 | Group by store | **Store tile** headers: the merchant monogram tile on each group heading, as used on ledger rows | merchant | `monogram.ts` | Low |
| 12 | Copy / share | **Torn-off list.** Plain text in list order, `☐ Milk ×2`, grouped the same way, through `navigator.share` on phones and copy elsewhere | list | none | Low |

## Data model (one additive migration)

`supabase/migrations/20261130000001_shopping_lists.sql`

```sql
-- Wishlist ------------------------------------------------------------------
create type public.wish_status as enum ('wanted', 'bought', 'skipped');

create table public.wishlist_items (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name            text not null check (char_length(btrim(name)) between 1 and 120),
  note            text check (char_length(note) <= 1000),
  url             text check (url is null or (url ~* '^https?://' and char_length(url) <= 2000)),
  category_id     uuid,           -- fk (category_id, user_id) on delete set null (category_id)
  subcategory_id  uuid,           -- fk (subcategory_id, user_id) on delete set null (subcategory_id)
  price           numeric(14, 2) check (price is null or price >= 0),
  currency        char(3) not null,
  priority        smallint not null default 2 check (priority between 1 and 3),
  target_month    date check (target_month is null or extract(day from target_month) = 1),
  plan_kind       public.plan_kind,                       -- null = pay in full
  plan_months     int check (plan_months is null or plan_months between 1 and 360),
  wait_until      date,                                   -- cooling-off end; null = no wait
  status          public.wish_status not null default 'wanted',
  decided_at      timestamptz,
  transaction_id  uuid,           -- fk (transaction_id, user_id) on delete set null (transaction_id)
  source_item     text,           -- receipt_items.normalized_name for "buy again"
  sort_order      int not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (id, user_id),
  check ((plan_kind is null) = (plan_months is null))
);
create index wishlist_items_user_status_idx on public.wishlist_items (user_id, status, target_month);

create table public.wishlist_prices (
  id        uuid primary key default gen_random_uuid(),
  user_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  item_id   uuid not null,        -- fk (item_id, user_id) on delete cascade
  price     numeric(14, 2) not null check (price >= 0),
  currency  char(3) not null,
  noted_at  date not null default current_date
);

-- Grocery -------------------------------------------------------------------
create type public.grocery_source as enum ('manual', 'suggested', 'ai');

create table public.grocery_items (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name             text not null check (char_length(btrim(name)) between 1 and 120),
  match_name       text,          -- normalized name used to match receipts and history
  quantity         numeric(12, 3) check (quantity is null or quantity > 0),
  unit             text check (char_length(unit) <= 20),
  note             text check (char_length(note) <= 300),
  merchant_id      uuid,          -- fk on delete set null (merchant_id); null = "Anywhere"
  est_price        numeric(14, 2) check (est_price is null or est_price >= 0),
  checked_at       timestamptz,
  receipt_item_id  uuid,          -- fk on delete set null (receipt_item_id); set by auto-tick
  source           public.grocery_source not null default 'manual',
  sort_order       int not null default 0,
  created_at       timestamptz not null default now(),
  unique (id, user_id)
);
create index grocery_items_user_idx on public.grocery_items (user_id, checked_at);

-- Per-item suggestion preferences: mute, pin, or snooze until the next cycle.
create table public.grocery_staples (
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  match_name     text not null check (char_length(match_name) between 1 and 120),
  mode           text check (mode in ('pinned', 'muted')),
  snoozed_until  date,
  primary key (user_id, match_name)
);

alter table public.profiles add column grocery_category_id uuid;  -- fk (grocery_category_id, id) on delete set null
```

Also in the migration:
- Owner RLS policies and grants on all five new tables, the same shape as `notification_state`.
- An `updated_at` trigger on `wishlist_items`.
- `create or replace` of `reset_account`, so it also deletes `wishlist_prices`, `wishlist_items`, `grocery_items` and `grocery_staples`, and nulls `grocery_category_id`.

Then run `npm run db:types`. DB test: `supabase/tests/shopping_lists_test.sql` covers RLS isolation, the url and plan checks, and that reset clears the rows.

## Code layout

| File | What |
|---|---|
| `src/lib/wishlist.ts` | Pure, unit-tested: `setAside`, `waitState`, `plannedByCategory` (aware of EMI shares), `skippedTotal`, `envelopeTally`, grouping |
| `src/lib/grocery.ts` | Pure, unit-tested: `recurringItems(rows, today)` (3-of-4-months rule, median gap, due date, cycle progress, est price), `suggestionState`, `estTotal`, `groupBy(store/aisle)`, `toShareText`, `matchReceiptLines(list, lines)` |
| `src/lib/data/wishlist.ts`, `src/lib/data/grocery.ts` | Loaders |
| `src/app/(app)/items/wishlist-actions.ts` | Create, update, update price, skip, restore, delete with undo, link bought, `parseWishAction` |
| `src/app/(app)/items/grocery-actions.ts` | Add, add many (suggestions), tick/untick, edit, reorder, clear ticked, mute/pin/snooze, set grocery category |
| `src/components/items/wishlist-*.tsx` | List, hold tag, envelope, detail, sheet, quick-add box |
| `src/components/items/grocery-*.tsx` | Notepad list, strike line, pantry shelf, till total, group headers, share button |
| `src/lib/ai/schemas.ts`, `prompts.ts`, `mock.ts` | `wishSchema` with its prompt and mock |
| `src/lib/notifications/rules.ts` | `wishNotices`, `groceryNotices` |
| `src/app/(app)/receipts/actions.ts` | `saveReceiptAction` calls `matchReceiptLines` after inserting items |

## Phases

### Phase 1: Data and logic (both features) — done 2026-11-30, applied locally
1. Write the migration and apply it with `npx supabase migration up`, then `npm run db:types`.
2. `src/lib/wishlist.ts` and `src/lib/grocery.ts` with unit tests:
   - set-aside across a year boundary and for a past target month
   - EMI share per month
   - wait states
   - the 3-of-4 rule at month edges, median gap with an odd/even count, the 30-day fallback with 1 gap, muted/pinned/snoozed items, and share text
3. The DB test.

### Phase 2: Grocery tab — done 2026-11-30 (Wishlist tab link comes with Phase 4)
1. The tab bar becomes Items | Grocery (n unticked) | Wishlist (n) | Inbox, with `?tab=grocery` and `?tab=wishlist`.
2. The **notepad list** (#1): an add row at the top (name, optional quantity), ruled rows, and the strike line on tick. Ticked items sink to the bottom, and "Clear ticked" sits there.
3. **Pantry shelf** (#3) above the list: due, overdue and soon items, "Add all due", and a menu on each jar with Snooze, Mute and Pin.
4. A group toggle for Store / Aisle (#11). The choice is remembered in localStorage (wrapped in try/catch).
5. **Till total** (#2), with a grocery category picker when none is set.
6. **Copy / share** (#12).
7. "Add to grocery list" in the Items tab detail card.

### Phase 3: Receipt auto-tick — done 2026-11-30
1. `saveReceiptAction` runs `matchReceiptLines` against unticked rows, then sets `checked_at` and `receipt_item_id`.
2. The result reports the count, and the receipt flow's toast says "2 list items ticked off".
3. Ticked-by-receipt rows show the real price in ink and a receipt link.

### Phase 4: Wishlist tab (CRUD) — done 2026-11-30
1. Stat strip: planned this month, put aside per month, and Not spent (#10).
2. Sections: Planned as **hold tags** (#4) in a grid ordered by target month; Wanted as ruled rows by priority; Bought and Skipped collapsed.
3. The detail panel has the price history with the markdown sticker (#8), the **envelope** (#6), the link, the note and actions.
4. The item sheet has: name, price and currency, category, link, note, priority, target month, how to pay with the **unpunched ticket** preview (#7), and cooling-off (none / 1 / 7 / 30 days).
5. Update price, skip, and delete with Undo (`delete-with-undo.ts` pattern).

### Phase 5: Buying and buy-again (wishlist) — done 2026-11-30
1. "Mark bought" opens the transaction sheet with a preset:
   - amount, currency, category, subcategory, and the item name as description
   - `spread`, `plan_kind` and `plan_months` when the item is planned as EMI/spread
   - `wish_id`
2. `saveTransaction` accepts an optional `wish_id`. After the insert it sets the item to bought and stores `transaction_id` and `decided_at`.
3. The **stamp** (#5) shows Bought or Skipped, and the Bought section shows planned vs actual.
4. The Items detail card gets "Add to wishlist", filled in from history and with `source_item` set.

### Phase 6: Budgets and notifications — done 2026-11-30
1. In `spend-donut.tsx`, a `planned` prop drives the **pencilled-in** hatched segment (#9), and the status uses spent + planned. The dashboard and the Insights budget view feed it.
2. Notifications, each with a stable id:
   - `wish-ready|<id>|<wait_until>`: the cooling-off is over
   - `wish-due|<id>|<target_month>`: the item is planned for this month
   - `wish-late|<id>|<month>`: the target month has passed and the item is still wanted
   - `grocery-due|<yyyy-mm-dd>`: "4 regular items due". One per day, and only when the list doesn't already hold them
3. Command menu entries: "Add to grocery list" and "Add to wishlist".

### Phase 7: AI and voice quick add (wishlist) — done 2026-11-30
1. A text box with a mic on the Wishlist tab, reusing `transcribeAction` and the existing quota and usage logging.
2. `parseWishAction` returns presets that open in the item sheet for review. Nothing is saved on its own.
3. The box is hidden when AI isn't set up (`ref.aiReady`).

## Verification
- `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:db`.
- The UI leftover grep from `CLAUDE.md`.
- By hand, at http://localhost:3000/items?tab=grocery: add items, tick them, scan a receipt to see the auto-tick, then copy the list. At `?tab=wishlist`: add, plan, buy and skip an item. Then check the dashboard budget bar for the hatched planned segment.
- Recurring suggestions need receipts spanning at least 3 months. If the local data is thin, a dev-only seed script in the scratchpad can add some (it is never committed).

## Before you ship
The migration only adds tables, types and one column, plus a function replace. It can go to hosted Supabase before the UI deploys: commit and push, then `npx supabase db push`.

## Sources
- YNAB "needed for spending by date" targets: https://support.ynab.com/en_us/how-to-use-targets-rk5kkI9ks.md
- YNAB sinking funds: https://www.ynab.com/blog/what-is-a-sinking-fund
- 30-day rule and wait-before-buy apps: https://financebuzz.com/what-is-the-30-day-rule, https://apps.apple.com/us/app/-/id6496203443
- Wishlist with savings goals for each item: https://apps.apple.com/mx/app/almost-mine/id6753651495
- Median-gap restock model: https://docs.coveo.com/en/qbb1t045
- Restock cycle estimation (patent): https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/11010814
- Interval prediction baselines (mean / median / EMA): https://arxiv.org/pdf/2601.10132
- Smart shopping list ordered by purchase interval: https://github.com/the-collab-lab/tcl-31-smart-shopping-list/blob/main/README.md
- Listonic suggestions from history: https://listonic.com/f/product-suggestions

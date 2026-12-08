
Here is the plan for adding Motion, BKlit UI and Kokonut UI to your app, built from your choices. Nothing has been changed in the repo yet.

**Choices fixed so far**

- **Motion:** all four interactions (drag-to-close sheets, swipeable transaction rows, layout transitions, drag to reorder).
- **BKlit:** convert one chart as a trial, then decide.
- **Kokonut:** file upload, undo button, amount pad and empty state. The Smooth Drawer is out because the existing Sheet gets drag-to-close instead.
- **Toasts:** stay on sonner, the existing toast library.
- **Animated numbers:** `@number-flow/react`.
- **No database migration:** categories, subcategories and payment methods already have a `sort_order` column, so reordering doesn't need one.

## Phase 0: Shared setup

1. Install `motion` and `@number-flow/react`.
2. Write `components.json` by hand with the `@bklit` and `@kokonutui` registries. I won't run `shadcn init` or Kokonut's `utils.json`, because both would overwrite your `cn()`, which carries the custom tokens. After every `shadcn add` I'll check the diff to `globals.css`.
3. `src/lib/motion.ts` holds the timing constants. Motion can't read your CSS variables, so `--ease-ui` and `--dur-*` are copied as numbers (the ease curve `[0.22,1,0.36,1]`; durations in seconds, so 150ms is `0.15`). A comment ties them to `globals.css`.
4. A `MotionProvider` client component goes in the root layout:
   - It loads Motion's drag and layout features after first paint, keeping the starting bundle at about 5kb.
   - It turns off movement for users who ask for reduced motion; fades still play.
   - All code uses Motion's lighter `m.*` components, and the provider is set to throw if a full `motion.*` component slips in.

## Phase 1: Motion interactions

**1a. Layout transitions**

- [segmented.tsx](src/components/ui/segmented.tsx): replace the measuring and ResizeObserver code with a shared `layoutId` indicator, styled `bg-accent/15` with `ring-accent`.
- Transaction list: rows animate in and out when you filter, add or delete. They don't animate on first load.
- [calendar-card.tsx](src/components/dashboard/calendar-card.tsx): replace the hand-written pointer swipe with a horizontal drag that slides the month. The guard that stops the click after a swipe from selecting a day stays.

**1b. Drag down to close sheets** ([sheet.tsx](src/components/ui/sheet.tsx))

- The `<dialog>` stays, so focus handling and Esc keep working; an inner wrapper does the dragging.
- Only a grip handle starts the drag, so scrolling inside the sheet isn't hijacked.
- It closes past 100px or a fast flick. It applies to bottom sheets on phones only, not desktop or the left drawer.

**1c. Swipe transaction rows** ([ledger-item.tsx](src/components/transactions/ledger-item.tsx))

- Touch only: swipe left to reveal Edit and Delete, and a full swipe deletes.
- Delete reuses the existing `deleteTransactions`, `restoreTransactions` and Undo toast.
- The swipe locks to whichever direction you start, so vertical scrolling still works. Mouse and keyboard behaviour don't change.

**1d. Drag to reorder** (categories, subcategories and payment-method editors)

- Lists can be reordered by dragging a grip handle, with Move up and Move down buttons for keyboard users.
- A new `reorder(table, ids)` server action writes `sort_order` and saves when you let go. If the save fails, the list returns to the old order and shows an error toast.

## Phase 2: Animated numbers

- A `<MoneyFlow>` wrapper around NumberFlow keeps the `money` and `num-lg` styles and your currency formatting, and respects reduced motion.
- It goes on display figures only: period KPIs, the stat strip, the donut centre and the summary card. Amounts in table rows stay static.

## Phase 3: BKlit trial on one chart

- **Chart:** [price-line.tsx](src/components/charts/price-line.tsx) on the Items page, the smallest chart (51 lines).
- **Install:** `npx shadcn add @bklit/line-chart`.
- **Colours:** map its colour variables to your tokens in `globals.css` (`--chart-1: var(--accent)`, grid to `--border`, labels to `--muted`). This removes its default indigo and purple.
- **Turn off:** glow, faded edges and the shimmering loading text.
- **Reduced motion:** the 1100ms reveal runs only when the user allows motion.
- **Accessibility:** add an `aria-label` that summarises the data.
- **Same interface:** the props stay the same, so reverting is a one-file change.
- **Decision point:** we compare bundle size (from `next build`), light and dark looks, and screen-reader output. Then you decide whether to convert the other charts.

## Phase 4: Kokonut components

- **Where they go:** `src/components/vendor/kokonut/`, each with a header comment giving its source URL and date. Kokonut has no versioned releases, so each file is a copy you own.
- **Restyle checklist for every component:**
  - Replace the hard-coded `zinc-*` colours and `dark:` classes with your tokens.
  - Replace radius values with radius tokens.
  - Replace arbitrary `text-[Npx]` sizes with the type scale.
  - Use `shadow-pop` only.
  - Name the properties each transition animates.
  - Use your `cn()`.
  - Remove any purple, gradients and sparkle icons.
- **Components:**
  - **File upload:** goes into the import screen ([import-card.tsx](src/components/settings/import-card.tsx)) first, then optionally the receipt upload (`receipt-flow.tsx`).
  - **Undo button:** its countdown-ring look becomes the action on the sonner toast in [delete-txn-button.tsx](src/components/transactions/delete-txn-button.tsx) and on the swipe-delete toast.
  - **Import progress:** uses sonner's `toast.promise`, not Kokonut's promise toast.
  - **Amount pad:** used for the amount in [transaction-sheet.tsx](src/components/transactions/transaction-sheet.tsx) on touch devices only. The desktop keeps the decimal keyboard input.
  - **Empty state:** goes into [empty.tsx](src/components/ui/empty.tsx), with its purple-to-pink gradient and `rounded-[24px]` removed.

## Phase 5: Checks, after each phase

- `npm run typecheck`, `lint` and `test`.
- Grep for banned styles, plus `zinc-|dark:|violet|purple|gradient` in the vendor folder.
- Check by hand on `localhost:3000`, at phone and desktop widths, with reduced motion both on and off.
- After phases 3 and 4, check bundle size with `next build`.
- The working tree is left uncommitted for your review.

**Order and risk:** each phase can be reviewed and shipped on its own. Phase 0 must come first. After that the order is 1b, 1a, 1c, 1d, then 2, 3 and 4. The riskiest items are row swipe (it competes with scrolling on phones) and reorder (it saves data); those need testing on a real phone.

Say "go phase 0", or name a phase, and I'll start.

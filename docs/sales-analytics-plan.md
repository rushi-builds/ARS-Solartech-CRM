# The Sales & CRM analytics screen

What this is, in one line: **the enquiry board gets a dashboard above it and a
team tab beside it, and every figure on both comes from orders whose owner is a
real account rather than a typed name.**

Written before the code, because two of the decisions here change rows that
already exist, and a decision about existing rows is not one to make while
typing.

---

## 1. Why the numbers cannot be built yet

The desk shipped with a funnel, a call list, a target band and a rep table. All
four are built on **leads**, and a lead is the promise of an order, not the order.
So "who brought how much business" cannot be answered from it: the money in this
shop is `rate × mt` on the order, and the desk never reads the order book.

Two things block a trustworthy answer:

1. **Attribution is text.** `orders.sales_owner` is a free-text box. "Neha",
   "neha" and "Neha Shetty" are three salespeople on a dashboard that groups by
   string, and a typo silently creates a fourth. Any per-member graph built on
   this today would be wrong on the first week of real data.
2. **Nothing links an order back to the account that brought it.** A lead carries
   `owner_sub` (the account) and `order_id`; an order carries `sales_owner` (a
   name) and nothing else. The chain breaks exactly where the question is asked.

The value itself is *not* missing: an order has carried `rate` and `mt` since it
was priced, `rateOf()` already guards the unpriced case, and `payPlan()` already
turns that pair into a contract figure with GST. The dashboard reuses both rather
than inventing a third definition of "order value".

### The fix, in two columns and one backfill

- `orders.owner_sub` - the account that brought the order. Nullable: orders
  raised before this change have only a name, and pretending otherwise would put
  a wrong account on a dashboard.
- `leads.from_sub` - the account that *referred* the enquiry, when the person
  recording it is not the person who owns it. Nullable for the same reason.

Migration (v39 -> v40), run once:

- Each order `owner_sub` is filled from `sales_owner` **only when exactly one
  account folds to that name**. Folding is the same `foldDept`-style normaliser
  the shop already uses for departments. Two Nehas, or a name nobody answers to,
  leaves the order unattributed and it appears under "(unattributed)" with a
  one-click "this is Neha" fix on the row. Guessing is the one thing this must
  not do.
- New orders written from a lead inherit the lead's `owner_sub`. New orders typed
  by hand default to whoever is signed in, in a picker they can change.

## 2. What the screen is

Two tabs over one page, next to the existing behaviour rather than replacing it.

### Dashboard (default)

1. **Calendar** - the piece the shop asked for by name. A month grid where each
   day carries its own weight: a bar under the date proportional to that day's
   booked value, a dot when something closed, a ring when a PO landed. Clicking a
   day opens **that day's record**: every order booked, every lead won or lost,
   every call logged, with customer, kWp, tons, value and stage. Days in the
   future are drawn but empty. This is the "kal kya hua" answer, and it is not on
   any industrial CRM at this price point.
2. **Period bar** - `This month` / `Last month` / `This quarter` / `FY to date` /
   `12 months` / `All` / a custom `from - to`. Each period chip shows the delta
   against the same length before it, so "up or down" is never a second thought.
3. **KPI row** - booked value, orders, tons, kWp, average ticket, win rate. Each
   with the previous period underneath.
4. **The big chart** - twelve months of value, one bar per month, with a measure
   switch: **₹ / Tons / kWp / Orders**. One chart, four questions, no second
   component to keep in step with the first. The current period is drawn in the
   accent, everything before it muted, and the target is a hairline across the
   bars when a target exists for that month.
5. **Members, as bars** - who brought what for the selected period, biggest
   first, each in **that member's colour**, with ₹, tons, kWp and order count.
   Total across the top. This is the bar chart that was asked for in words.
6. **Share donut** - the same members as a share of the total, because "Neha is
   42% of the shop's business" is a sentence a bar chart cannot say. Small, one
   ring, legend in member colours.
7. **Source mix donut** - referral / walk-in / exhibition / existing customer,
   using the desk's existing `LEAD_SOURCES`. Answers "where does the business
   come from", which no bar of people can.
8. **Funnel** - the existing one, kept, with counts *and* value per stage.

### Team (the tab)

- **Member cards**, one per account that holds the Sales & CRM tick: name, photo,
  this month's value, order count, tons, win rate, and a **twelve-month
  sparkline in the member's own colour**. Cards sort by value.
- **A total card first** - the whole team's figure, so the cards have something
  to add up to.
- Click a card -> **member detail**: their twelve-month bars, their orders as a
  proper table (order no, customer, date, kWp, tons, ₹, current stage, invoiced
  or not), their leads, their win/loss, and the same period chips.
- A member with no orders says so in words ("no order yet") rather than drawing
  an empty chart, because an empty chart reads as a broken screen.

### Where the existing desk goes

It does not move. The call list, tabs, drawer and new-enquiry sheet stay exactly
where they are, under a third tab **Enquiries**. Somebody who works the desk all
day lands on the same list they landed on yesterday.

## 3. Colour

A fixed palette of ten, chosen to be distinguishable on both themes and to avoid
the accent amber, the ok green and the bad red that already carry meaning:

```
1 #4f9cf9 blue     2 #a78bfa violet   3 #2dd4bf teal     4 #f472b6 pink
5 #38bdf8 sky      6 #c084fc orchid   7 #8fd14f lime     8 #fb923c orange
9 #94a3b8 slate   10 #e879f9 fuchsia
```

Assignment order: **the biggest owner of the selected period gets colour 1**, so
the eye always starts in the same place; ties are broken by name so the order is
stable across reloads. The colour then follows the **account**, not the row
position, so the same person keeps the same colour when the period changes -
except when they become the biggest, which is a promotion the chart should show.

Unattributed work is grey (`--text-3`) and always last. A name that matches no
account is drawn the same way and is clickable to fix - the dashboard is allowed
to show a mess, but it must name the mess and offer the repair.

## 4. Sync

- Orders, leads and payments are already in `REVISION_TABLES`, so the existing
  twenty-second poll wakes an open dashboard. No new mechanism.
- A new order that arrives while the dashboard is open shows a **landing strip**:
  "New order - Sunrise Textiles - 120 kWp - 8.5L - Neha", and the charts
  re-render. Same for a lead won.
- Creating a lead with `from_sub` set to somebody else, then closing it won and
  raising the order, carries the chain all the way: lead owner -> order owner ->
  dashboard bar. That is the "auto sync" that was asked for, and it is the reason
  `from_sub` exists.

## 5. Access

- The dashboard and the team tab sit **behind the same `page_sales` tick** as the
  desk. Nobody gains a screen.
- **No new act.** A dashboard is read-only, and the three existing acts already
  cover creating, chasing and closing. A fourth tick would be a fourth decision
  for an admin with nothing to withhold.
- The **team list is derived**, never typed: an account appears on it when it
  holds `page_sales`. That is the answer the shop gave, and it means the team tab
  can never disagree with Access control.
- A member whose access is taken away disappears from the team list, but their
  orders stay in the charts, attributed to their name. History is not rewritten
  by an access change.

## 6. Files

| file | what it holds |
| --- | --- |
| `src/analytics.ts` | new, pure: month ranges, period maths, attribution folding, per-owner roll-up, daily buckets, colour assignment, delta vs the previous period. No D1, so the smoke can hand it real rows. |
| `src/schema.ts` | v40: `orders.owner_sub`, `leads.from_sub`, and the one-time backfill. |
| `src/db.ts` | order type + save path grows `owner_sub`; lead save path grows `from_sub`. |
| `src/worker.ts` | `/api/sales/board?from&to&measure`; order creation inherits the lead's owner; snapshot orders carry `owner_sub`. |
| `public/app.js` | the two tabs, calendar, charts, member cards and detail. Charts are **inline SVG built by hand** - no library, no bundle, works offline, and the axis maths is testable. |
| `public/styles.css` | the analytics block: grid, bars, donut, calendar heat, member cards. |
| `scripts/smoke-analytics.mjs` | the arithmetic against real row shapes, the attribution rules (including the ambiguous-name refusal), colour stability, and the schema/worker wiring. |

## 7. What this deliberately is not

- Not a second order book: no editing from the dashboard. It opens the order it
  names.
- Not a target editor: targets keep their existing home.
- Not a forecast: every figure is booked work, not expected work, unless a card
  says otherwise.
- No chart library. The repo has no runtime dependencies in `public/` and a
  dashboard is not a reason to add one.

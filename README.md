# ARS Solartech - Sales, Orders and Management CRM

Full-stack order tracking for ARS Solartech: orders, department stage approvals,
working-day forecasts, capacity loading, dispatch log, per-user roles and an
audit trail. Runs on Cloudflare Workers with a D1 database and email + password
accounts - no server to maintain.

```
public/            static SPA (index.html, styles.css, app.js)  - no build step
src/worker.ts      Hono Worker: auth wrap + role-enforced JSON API
src/db.ts          data access + capability checks
src/plan.ts        planning engine (working days, status, capacity)
src/schema.ts      idempotent D1 bootstrap (runs on first request)
schema.sql         D1 schema (same tables, for manual/local runs)
build.mjs          esbuild bundle + Sites deploy manifest
```

## Deployment

> The live procedure for this installation is **`DEPLOY.md`** - one page, in
> order. It is the only page that reflects the current state; the two older
> runbooks (`deploy-briefing.md`, `docs/opencode-handoff.md`) are history.
>
> **`arssolartech.com` is never touched** - not its DNS, not its nameservers,
> not its website, not its Microsoft 365 mail records, and not any Cloudflare
> zone that carries it. It is live and it is not ours to change.

The Worker and its D1 database live in your own Cloudflare account. Connection
details stay in `wrangler.jsonc` and are never hard-coded in the application.
Each environment keeps its own D1 database, and the tables are created by the
Worker on its first request (`src/schema.ts`), so a fresh database needs no
manual step.

## Accounts and sign-in

Sign-in is email + password, handled entirely by this Worker - no third-party
identity provider, so it runs in any Cloudflare account.

* Passwords: PBKDF2-SHA256, 100k iterations, per-user random salt.
* Sessions: random 256-bit token, stored SHA-256 hashed in `sessions`, sent as
  an `HttpOnly; SameSite=Lax` cookie (Secure on HTTPS), 30-day expiry.
* **First visit** on an empty database shows *Create owner account*; that account
  becomes the owner. Every later account is created from **Users & roles → Add
  user** with a temporary password, which the person can change from **Your
  access** after signing in.
* Every state-changing request must come from the site's own origin; everything
  under `/api/*` is `private, no-store`.

## What the planner does

0. Sales hand-over - the order is confirmed and belongs to Sales/Coordination. It is
   due on the ERP confirmation date and blocks every step after it, so an order that
   nobody has picked up shows up as stage 0 for everyone instead of quietly sitting
   in Design.
1. Design & BOM - *N* working days after the ERP confirmation date.
2. Drawing approval and material procurement run **in parallel** from the design date.
3. Production starts the next working day after the later of the two.
4. Production lasts `ROUNDUP(MT ÷ daily capacity)` working days, or an order override.
5. QC inspection, then packing & dispatch, each add their own working days.
6. Forecast dispatch is compared with the customer due date → RED / AMBER / GREEN.
7. Every step also carries a countdown in days (`live.countdown`), which is what the
   "N days left" chip and the **Who does what next** board on the dashboard use.
8. Capacity is *working-day* overlap × MT per day per week, so weekends and
   holidays are never counted as capacity.

### Every figure is a way in

A card that says **Delayed 3** opens those three. The four cards on the dashboard
and the three figures in its hero carry their page and their filters: **Active
orders** opens the open book, **Late** the red ones, **On track** the green ones,
and **Delayed** - which means a step past its planned date, not the forecast
colour - opens the order book with the **Late step** switch on. That switch sits
in the order toolbar, so the figure can be undone in one click rather than by
hunting for the filter that trapped you.

A card that is only a total - "Quantity 214 MT" over the same table it is already
on - stays a card. A button that goes nowhere is worse than a plain one.

### Twenty orders on a real Worker

`smoke:many-orders` raises twenty orders on a real Worker and works four of them
the way a day goes - hold the whole order with a reason, mark a step done, ask
for changes on another, put two names on a step - then checks that the other
sixteen are byte for byte what they were. It holds the Hold permission to
something real (an owner and a manager may, an editor and a viewer may not, a hold
with no reason is refused), and it measures the size of the job: one act is one
order on the wire, not the book, and the whole workspace at twenty orders is a
small download.

It earned its keep on the first run: the Access screen offered "Hold order" and
`capabilities()` never answered it, so the tick was granted, drawn and then
refused by the Worker - the same bug `das` had. The capability map is now the
action list itself (`[...ACCESS_ACTIONS]`), so a new tick cannot be born
unreadable.

### Several orders at once

The floor never runs one order. Every act here is written against a single
order, and `smoke:multi-order` proves the line holds: marking a step done on one
changes that record and leaves the other two byte for byte, its done date appears
on that row and no other, a hold on one order does not stop the others' counting,
a name assigned on one step lands on that step only, and the drawer that is open
stays on the order it was opened on.

### Holding a whole order

A step on hold waits for a drawing. An **order** on hold waits for the customer -
the site is not ready, the advance has not come - and then nothing on it counts:
no days left, no days overdue, no reminder mail. The control is one line at the
top of the Stages card, above the table, where the overdue badge sits, and it
names the reason, the person and the working days the order has spent stopped.

The plan is stopped, not thrown away: releasing the order adds the working days
it lost to `orders.hold_days`, and every planned day moves on by that much
(`planOrder` shifts the whole chain). The pause is remembered, so a hold never
proves the shop late for a promise the customer broke.

Who may hold it is an Access Control tick of its own - **Hold order** - because
the person who may mark Material done is not automatically the person who may
stop the customer's order. On an upgrade the tick goes to whoever already has
Overrides, Final approval or Settings; an editor keeps their stages and gains
nothing. `smoke:order-hold` holds all of it: the numbers stop, the plan moves on,
the drawer says it in the same frame as the click, and an account without the
tick is not shown the control at all.

### The dates count the way a calendar does

Every date on the screen is worked out once, on the server, in `src/plan.ts`, and
`smoke:dates` holds it to a hand-counted November 2026 - Sundays off, one holiday,
two orders side by side. Design is five working days after the ERP confirmation;
approval and material run in parallel from the design date; production starts the
working day after the later of the two; QC and dispatch add one working day each.
The countdown is calendar days from today to the step's planned day - the same
number read backwards becomes "5d late" and "5 days overdue" - a done step has no
countdown left, and the forecast dispatch slips by exactly the days the step is
late. A buffer of three days is the tight line; below it the order is AMBER, and
past its due date RED.

### Two hands on one sheet, a backup that can be checked, and half a sign-in

- **Two people, one document.** A save carries the `updated_at` of the version
  its screen was drawn from. If the stored copy has moved since, nothing is
  overwritten: the answer is `409 stale_doc` with whose version is on the paper
  and when, and the screen fetches that version. A caller that sends no base (a
  link, a script, an old tab) keeps last-writer-wins. While the pencil is open,
  the tab also tells the presence channel which sheet it has, so the bar reads
  "Ravi is also editing this - save before they do".
- **A backup that can be checked.** The zip now carries `manifest.json`: schema
  version, who took it, when, a row count per table and a sha256 for every file.
  `POST /api/backup/verify` (or "Check a backup" on the card) holds the
  workspace against it table by table and says plainly that it compares counts,
  not content. The audit row for a backup is written before the tables are read,
  so a backup can pass its own check.
- **A message that failed says so.** WhatsApp is attempted twice; a 4xx is not
  retried, because it is a decision about that message. A failed row keeps the
  provider's reason and offers "Send by email" - by hand, once, never
  automatically: mail is for what somebody chose to mail. Receipts arrive at
  `/api/webhooks/whatsapp` (signed with `WHATSAPP_APP_SECRET`, handshake against
  `WHATSAPP_VERIFY_TOKEN`) and the outbox says delivered or read instead of sent.
- **Half a sign-in.** An account can switch on two-step sign-in from its own
  card: the secret and `otpauth://` link are shown, a code proves the app has it,
  and eight recovery codes are handed out once and stored as hashes. After that
  a right password answers with a five-minute, single-use ticket instead of a
  session, and the code finishes the sign-in. Switching it off costs a code.
- **Every tab is sections, a line each, one save.** No settings tab is the wordy
  one: each section is a heading, one line saying what it is for, then the
  control. Nothing on any of the four tabs is longer than 160 characters, and no
  card is named twice. Planning, Mail and Documents each end in one save bar;
  the letterhead's three buttons became one "Save documents".
- **Mail timing lives in Mail, and only in Mail.** The per-stage chase numbers
  (late after, remind every) and the escalate line used to sit in Planning next
  to the lead times, so "how often is this mailed" had two answers in two tabs.
  The Mail tab now owns every one of them, and it has one Save that writes the
  delivery settings plus the late numbers.
- **One card, one key.** Each settings card posts only the keys it owns, and the
  Worker keeps what it was not sent. Before this, every card posted the whole
  settings object back, so the second card to save could put back a value the
  first had just changed - the same number written twice, by two screens that
  did not know about each other.
- **Who gets mail: department, then role, then person.** Each department has one
  picker - everyone on that floor, or only one role on it - over the per-person
  switches that are the saved truth. The picker moves the same checkboxes the
  person rows use, so it can never disagree with the list under it.
- **Two ways to answer the second step.** The code field takes six digits
  whichever way they arrived: from the authenticator app, or from the account's
  own mailbox ("Email me a code instead" — six digits, 10 minutes, 5 tries, 5
  sends an hour, tied to that one sign-in by its ticket, sent through
  `deliverMail` so a notification toggle cannot switch it off). A typo in a
  mailed code does not burn the ticket; a wrong code from an app still does, and
  a recovery code still signs in when both are gone.
- **A founder who has not set one up is asked, not locked out.** An `admin` or
  `owner` without two-step gets `security.needs_two_step` in the snapshot, and the
  tab holds them at one card: the key, the field, "Turn it on". "Not now" is a
  flag in that tab - the next sign-in asks again - so a phone that was wiped can
  never cost anybody the workspace. Editors are never asked.
- **"Ravi is typing…".** A tab with the pencil open sends `{t:'typing', doc}` over
  the live channel at most once every two seconds; the room relays it and the tab
  keeps it for three seconds, and only for the sheet it has open. Nothing about
  typing is stored. The bar is not redrawn for it: one element's text is replaced,
  so the caret does not move under the word being typed.
- **A week, not a month.** A session lasts seven days, and the expiry is a
  column in the database - so a copied cookie stops working on its own, not just
  when the browser decides to forget it. It is a session lifetime, never a
  password one: expiry signs the person out and changes nothing about their
  password.
- **A lockout the attacker cannot reset.** Wrong passwords are counted in D1
  (`login_attempts`, v32), so the ceiling is the same in every isolate: eight
  against one account from one address, sixty from one address in total - the
  second number is high on purpose, because a whole plant sits behind one office
  address and a typo must not lock out the shop. A right password clears the
  slate, but only when a session is actually handed out, so a half-sign-in
  (password right, code being guessed) does not get a fresh budget. The
  in-memory counter is still underneath, as the microsecond answer.
- **A first door that can be locked.** Between `wrangler deploy` and the real
  owner arriving, `/api/auth/setup` would make an owner out of whoever asks.
  Set `BOOTSTRAP_TOKEN` before that first deploy and the request must carry it;
  leave it unset and nothing changes. The form carries an optional field for it.
- **The archive is a lock, not a guess.** The Drive bridge is only "configured"
  when the URL is https (loopback http only for local tests) and the secret is
  at least 24 characters. Anything else is treated as no archive, so a file is
  kept locally rather than posted to a door anybody can open - and a 500 from
  the bridge is a refusal even if the body says `ok`.
- **Https, and only https, in every browser.** The first middleware answers a
  plain-`http` request with a **308** to the same path over `https` — path and
  query kept, so a link to one challan still opens that challan — and it runs
  before every route because `run_worker_first` puts the HTML, the assets and
  `/api/*` all through the Worker. Every https answer carries
  `Strict-Transport-Security: max-age=31536000; includeSubDomains`, so Chrome,
  Safari and Edge stop asking after the first visit, and the CSP carries
  `upgrade-insecure-requests` so a forgotten absolute URL is fetched over https
  instead of splitting the page into secure and insecure halves. Session cookies
  are `Secure` on anything that came in over TLS, including the case where the
  Worker sits behind a proxy that terminated TLS (`x-forwarded-proto`), where the
  cookie and the origin guard used to compare against the wrong scheme.
  Loopback is exempt, because `wrangler dev` cannot speak anything else and a
  deployed Worker cannot reach a loopback address; mail and PDF links are forced
  to https by the same rule, so a `MAIL_ORIGIN` typed as `http://` cannot put an
  insecure button in an inbox.
- The setup key is the *same* key until it is proved (a new one only when asked
  for), because a card that minted a fresh secret on every open left the app
  holding a key the database no longer knew — every code the app showed was
  wrong. And the setup card is only drawn from a snapshot this page load
  fetched, so a stale cache cannot hold an account that is already enrolled.
- Tests: `smoke:challan`, `smoke:whatsapp`, `smoke:2fa`, `smoke:typing`,
  `smoke:signin-hardening`, `smoke:https`, plus the existing `smoke:delta` and
  `smoke:backup`, all wired into CI and all run against a real `wrangler dev`.
- **A smaller delta for people who cannot write Settings.** A settings save used
  to send a 3.5KB row to every open tab, most of it the access matrix and the
  mail templates - drawn on one screen. A caller without the Settings power now
  gets the rest of the row plus its own buttons: 4,118 B -> 1,467 B, measured in
  `smoke:delta` with a floor editor signed in.

### The challan, the Teams card, and what did not change

A **delivery challan** now says what it is on the paper: `DELIVERY CHALLAN /
PACKING LIST`, the order and batch it travels against, no value (because no rate
is recorded), and one free line the office can type - "Gate 2 delivery, crane
included" - which prints under the load and nowhere else. A **tax invoice** is
untouched: HSN, rate, GST and amount are still its columns, and `smoke:challan`
holds that line, because a review branch had replaced them with the challan's
four columns and would have sent customers an invoice with no tax on it.

A **Microsoft Teams** incoming webhook gets a `MessageCard`, because it answers a
bare JSON body with a page of HTML and a 400; every other gateway (Slack, n8n, a
Zap, a shop's own relay) keeps the plain `{channel, to, title, text, at}` contract
it has always had. The host decides, at send time.

Two smaller guards, each for a failure that used to be silent: a **font** that
will not embed falls back to the standard PDF faces instead of failing the
download, and a **missing secret** is named once in the Worker log, with the
`wrangler secret put` line that fixes it, instead of a channel failing one send at
a time. A third rule was already there and had no test - a **GSTIN** must be 15
characters (state code + PAN + entity + check digit) or it is dropped from a
document rather than printed - so `smoke:challan` pins it on a real Worker:
`27ABC` is dropped, `27abcde1234f1z5` is kept as `27ABCDE1234F1Z5`, and blank is
allowed for an unregistered buyer.

### Every act answers the press

"Mark done is fast" is not the same as "everything is fast". `smoke:every-act`
reads the whole actions table - every one of the ~170 acts - and asks one question
of each: is there a paint before the first `await`? A write that waits for the
Worker before it shows anything is the dead second the shop complained about, and
it does not matter whether the row is a stage, a note, a holiday, a switch on the
Users screen or an access tick.

Two things may answer by hand instead of through `optimistic()`: code that writes
its own list and repaints (a note thread, a file card), and a **job** rather than a
click - a test mail, a backfill, a whole-run digest. A job must carry
`Working at once:` and answer the press before it waits, so the screen is never
the slow part. Then the smoke *proves* it at run time: with every request hanging
for ever, eleven of those actions still move their row, their thread, their
switch, their calendar, their bell and their list on the same frame.

### The screen moves first

Every act on a step - mark done, reopen, ask for changes, hold, resume, accept,
assign - writes the step's own fields in memory and repaints the row in the same
frame; the request follows. `previewStage()` writes exactly what the row reads
(`o.a` for the done date, `o.verif` for who signed it, `o.apr` for a verdict,
`o.hold` for a pause, `o.asg` for the team), so the done date, the "by ..." line
and the changes note are on screen before the network answers. If the server
refuses, `optimistic()` puts the record back exactly as it was and the toast says
why. An order edit closes its dialog at the same moment; a new order waits,
because its id and its whole plan come from the server.

### One width, one middle

The stage table is a table, not a form, and it is evenly spaced because nothing
in it is flexible. Seven fixed tracks: 24px rail, 162px step name, 120px status,
124px planned date, 200px assigned-to, 124px done date, 134px action - each one
sized to what it holds, the people field wide enough to read a full name, and
the seven of them plus their seams adding up to the width of the drawer.

That last part is the whole trick. A column that eats the slack (\`1fr\`) opens
one hole after the step's name; a single spacer column opens one before the
dates; and either way the rest of the row looks crowded beside it. With every
track fixed, the row fills the width, every seam is the same seam, and the few
pixels left over are shared equally between them.

The date, the name field and the action are one control in three places: 32px
tall, a 9px corner, a hairline edge, 11.5-12px of text with its icon - the dates
and the name field quiet, the action on a light green. Each control fills its
column, and each title sits in the middle of the column directly above it, so
the eye runs straight down the table. The done date's dash is centred with it
instead of hanging off the left edge.

There is no progress column. A step's percentage was derived from its state chip
(0, 10, 25, 55, 100), so it said the same thing twice and cost the row a whole
column; the chip is the truth, and the order's own progress is in the drawer
header. Below 640px the row is a phone card again: the titles are gone, so every
field goes back to reading from the left, and the table never holds a desktop
minimum width.

## Staying current

There is no reload button: the workspace keeps itself live, like any other
modern web app. The browser polls `/api/revision` (a ~200-byte change token made
of table counts and the newest `updated_at`), and only pulls a full snapshot when
that token actually moves. Polling pauses while the tab is hidden, while a form is
focused, while a modal or menu is open, and for a moment after your own edit; if a
change arrives at a bad moment it waits and applies itself as soon as you are free.
At rest that is one tiny request every 20 seconds and zero workspace downloads.

The top bar shows the status instead of a control: a dot (green = live, amber =
late orders or SOP alerts, red = connection lost) plus the date and "just now".

## Roles

| Role | Can do |
| --- | --- |
| Owner / Admin | everything, including settings and creating users |
| Editor | only the stages of their department (design, purchase, production, QC, dispatch, orders) |
| Viewer | read only |

Every check happens in the Worker. The UI only greys out what the server would
refuse anyway. The first account created becomes the owner; every other account
starts with the role and department the owner picks on **Users & roles**.

The table above is only the starting point: **Settings → Access control** is the
authority, and it can be edited per role, per department and per person. A person's
own list beats their department, the department beats their role, and the owner is
never limited. Two rules keep that screen honest:

- **a tick the server reads.** Every built-in action is checked by the endpoint
  that does the work, so unticking "New order" for Editor stops an editor raising
  an order - not just the button. A row with no endpoint behind it would be a
  switch that saves, shows, and changes nothing.
- **the same rule on both sides.** The screen and the server answer "may this
  account edit the matrix?" identically: the owner, the Super Admin department, or
  anyone who may hand out access (the Users power). An account that can already
  create people and set their roles is not protected by being refused the matrix -
  it only produced a Save that looked applied and was dropped.

`npm run smoke:coherence` is the test of that promise: for six accounts covering
every role, it compares what each account's capabilities say with the status the
same call returns, flips a personal permission and re-reads it without a fresh
sign-in, and checks that a change reaches a tab that is not looking at it.

## The Design desk

**Design** in the sidebar is the design floor's own screen, not a document: it sits
between Orders and the Dispatch log because it is worked the same way every day.

The tabs are in the order the work arrives, and every card above them opens the
list it counts - the figure and the tab are one thing, not two.

* **Open orders** - the pool: orders whose drawing nobody has taken, with
  **Accept** for a designer and the picker for a TL, who assigns instead of
  taking. Accept writes the person's name onto the Design row of the stage table;
  there is no second record to keep in step, and the order drawer behind it is
  the same one Orders opens.
* **My work** - every drawing with the person's name on it, with the kWp, the
  weight, the planned date the planner set, and how many days are left (or how
  many it is late by).
* **Approvals** - drawings that are done and waiting on the Design TL, tightest
  first, each row carrying the decision itself: **Approve**, or **Changes** with
  the points that are wrong. The name of the designer who drew it sits in the
  line above.
* **Changes needed** - the drawings that were sent back, each row carrying the
  note itself, who asked for it and when. It is a list of work to do, not the
  approval queue with a different number on it, so its card opens it and nothing
  else.
* **All design** - every open drawing with the load on each designer beside it,
  and the picker on every row, for the TL who hands work out.

The sidebar entry carries a count of what is waiting on you there - the TL's
approval queue if he approves, otherwise your own drawings - so the floor does not
have to open the page to find out there is one. **Late only** narrows whichever
list is in front of you (pool, yours, the queue, the sent-back one) to the drawings
past their date, and an empty list says so. The approval rows also count the files attached to the
order, so the TL can see there is a drawing behind the decision before he makes it.

A TL can tick several drawings and give them to one designer in one move: the
selection is one request, one notification, and the boxes only appear on rows he
can actually move. The approval queue never carries them - that queue is a
decision, not a list of names.

The page is a tick like any other (**Settings → Access control → Design**). On
upgrade it follows Orders: whoever could open the order book gains the Design desk,
and a list written without Orders stays as narrow as it was. Beyond the tick, the
tab opens for the floor that can use it - `des` (draw), `apr` (approve) or `das`
(Design reassign) - and for management.

A **Design TL** is a Design-floor account with `apr` and `das`. The two are
deliberately separate: approving a drawing does not have to be the person who
moves it between designers. A designer without `das` can accept work and add a
colleague to a drawing they are already on, but cannot put somebody else's name on
one.

A TL who intends to draw gets the same **Accept** button, beside his picker -
accepting is the same act for him, his name on the row - and the server allows it
through either tick (`des` or `das`), the same two ways in that assigning has. A
`das` tick belongs to the Design floor, so another department holding it opens
neither the picker nor the button.

### Who gets the work

A step that is nobody's sits until somebody takes it. **Settings → Team → Auto-assign
work** is one switch that says otherwise:

* **Off** (the default) - nothing is written; the step waits for whoever accepts it.
* **On** - when a step goes live, the system puts a name on it.

The name is the person on that floor carrying the least work, and "least" means
steel before it means steps: the tonnage of the orders whose open steps are
theirs, then how many open steps there are, then the name so the answer does not
flicker between two people. The card draws that ranking live, so the person
flipping the switch can see who would get the next job before flipping it.

Nobody is handed more than six open steps. When a whole floor is at the ceiling
the step stays in the pool and the Activity log says why - an overloaded desk is a
decision for a person, not something an algorithm should make quietly.

The rule fires when a step becomes live: the order is taken in (with no designer
named), or the step above it is finished. It writes into the same stage row a
person's **Accept** would, so the desk, the drawer, the planned dates and the
chase mail all read one record. It never assigns over somebody - a person who has
already accepted a step, or a designer named at intake, keeps it. Approval and QC
are never handed out this way: the TL has to look, and QC has to inspect.

### Seeing the drawing

A TL approves drawings, so he has to see them. The file count on an approval row
(and **Look** on any drawing in the order drawer) opens the drawing over the page:
a PDF framed, a picture shown, a spreadsheet with a link because it cannot be read
in place. Left and right (or the arrows in the header) step through everything
attached to that order, and **Open** puts it in its own tab for printing.

When the drawing is waiting on this person, **Approve** and **Changes** sit under
it - the same stage row the row buttons write, so there is one record and one
place the decision was made. The file itself comes from the same session-checked
route the Files card uses, so nobody's reach changes: the viewer is a frame around
a link that was already allowed.

The mail follows the name: the hand-over mail goes to the one person the step was
given to, not the whole floor. Approval and QC are not on the card at all: they are
a signature, and a pool is what a signature is.

### Order document review and grand total

New and imported orders can store the **Grand total** printed on a document as a
separate, optional amount. It does not set the per-MT rate, GST, invoice, or
sales-dashboard calculations. Import reads explicitly labelled grand totals and
asks for a review; conflicting or missing totals remain blank. Multi-page PDF
text is read page by page. Review the buyer, reference, quantities and dates
against the source; when several capacity lines exist, the reviewer must confirm
whether the sum is appropriate. PO date and confirmation date are read only from
their own labels: an **OC Date** and a **Delivery/Dispatch Date** are different
dates and do not fill them automatically. Missing dates are asked in the review,
the customer due date is read only from its own label, and a filename date is
never used as a date. A filename never supplies the customer name; a missing
buyer is asked in the review.

When clearly labelled or associated with an item row, the import also offers
editable document taxable amount, tax amount, item quantity, unit, line rate and
printed line tax rates. These are saved as **source document values**, not as a
manufacturing cost or as an instruction to recalculate order/sales prices. A rate
per kW is not a rate per MT. A per-kg rate becomes the per-MT rate only when the
rate itself is clearly printed per kg (or per MT) and every line is a weight line
at the same rate; a kg quantity alone does not label the rate. Line-based GST is prefilled only when every item line, including count/No.
lines, prints a consistent GST total (for example CGST 9% + SGST 9% = 18%, or
IGST 18%); mixed, missing or unclear line taxes remain blank. An explicitly
labelled rate or GST is not used when it conflicts with detected line evidence;
unsupported or unreadable item rows also prevent aggregate rate, GST and order
quantities from being prefilled; a warning asks the reviewer to
check the original. The reviewer may edit or clear either value. The source
values can be corrected later in Edit order. Missing or ambiguous values remain
blank, and a user should verify all fields against the original PDF.

This is text extraction, **not OCR**: scanned/image-only PDFs and photos are not
read. Other PDF layouts can still produce missing or incorrect values, so the
review is essential; do not treat the result as guaranteed or use it unattended.

### "Design already done?"

Both ways in - the **New order** dialog and **Import orders** - ask the same
question, because a drawing made before the order is a real order and a drawing
that still has to be made is work nobody has taken yet.

* **Yes** - name the designer who made it (chips in the form; a `designer` column
  in a sheet). Design opens finished, dated the ERP confirmation date, with that
  name on the step, and the TL is mailed that the drawing is waiting for approval.
  Yes without a name is refused (`designers_required`): a drawing nobody made
  cannot be approved, and marking it done would put a ghost on the pipeline.
* **No** - Design opens as work. It appears in **Open orders** on the Design desk
  and the design floor gets one mail per order - for an import batch, one mail for
  the batch, not one per row.

The same answer can be given later: editing an order into "design done" records
it on the pipeline, once, and leaves an order whose Design is already finished
alone.

### Handing out the keys asks for a password

Granting **Owner** or **Admin**, or making somebody a **department super admin**
(the tick, or a department named Super Admin), asks the person doing it for **their
own password**. The Worker verifies it (`confirmPromotion`); a promotion without it
is a `400`, a wrong password is a `403`, and the account is not changed either way.
The same question is asked when an account is *created* with those keys already in
its hand.

Three things about that check are deliberate:

- **it is on the server.** The prompt used to be the entire control, living in
  `public/app.js` - a file every browser downloads - with its default password
  written in the source. Anyone could read it, or skip the prompt.
- **only a grant asks.** Demoting an admin, disabling an account or moving somebody
  between departments needs no password: removing a power lowers risk, and asking
  for a password to do it only teaches people to type one without reading.
- **the owner's account is still protected separately.** The last active Owner
  cannot be demoted, the designated root admin always stays Owner, and an Admin
  cannot demote themselves.

## Local development

```bash
npm install
npm run db:local     # create the local D1 tables
npm run dev          # http://localhost:8787
```

`wrangler.dev.jsonc` runs the same code against a local D1 database; the first
visit on `http://localhost:8787` asks you to create the owner account.

## Deploy to your own Cloudflare account

```bash
npx wrangler login                      # once per machine
npx wrangler d1 create <your-database-name>   # prints database_id
# put that id in wrangler.jsonc under d1_databases[0].database_id
npm run deploy                                # build + wrangler deploy
```

The Worker URL is printed at the end (`https://<worker>.<subdomain>.workers.dev`).
The D1 tables are created on the first request - nothing to run by hand.
`APP_ORIGIN` is optional: when it is not set, the Worker derives the origin from
the request (set it only if you serve the app from several hostnames).

Custom domain: Workers & Pages → your Worker → Settings → Domains & Routes →
Add custom domain.

### File attachments: the private Drive archive

A drawing set is 2-10 MB, a D1 row holds about 2 MB, and the whole workspace
gets 5 GB - so **file bytes never go into the database**. They go to a Google
Drive account this shop owns, behind a small Apps Script bridge; D1 keeps the
name, the size, the mime type, a Drive file id and who uploaded it (a few
hundred bytes).

Storage is tried in this order:

1. **An R2 bucket**, if one is bound - the fastest path, and the same ceiling.
2. **The archive** (`GDRIVE_WEBHOOK_URL` + `GDRIVE_BRIDGE_SECRET` set) - the
   normal path on a Worker with no bucket, up to **10 MB per file**.
3. **D1**, only when neither is available: files up to **5 MB**, in pieces, so a
   person with a drawing in hand is never turned away. The row says "kept
   locally", so nobody believes it reached the archive.

#### The bridge

For the ARS Software Cloud Data archive, deploy `scripts/gdrive-bridge.gs`
(version 3); the minimal example below does not support deduplication and must
not be used with that routing.

Create an Apps Script project in the storage account and deploy it as a Web App
(*Execute as: me*, *Who has access: anyone with the link*). The link is public -
the secret is the lock, so use a long random value:

```javascript
const SECRET = 'CHANGE_THIS_TO_A_LONG_RANDOM_STRING';
const ROOT = 'CRM_Cloud_Attachments';

function folder_(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  const body = JSON.parse(e.postData.contents);
  if (body.secret !== SECRET) return json_({ ok: false, error: 'unauthorized' });
  const root = folder_(DriveApp.getRootFolder(), ROOT);

  if (body.action === 'read') {
    const file = DriveApp.getFileById(body.fileId);
    return json_({
      ok: true,
      base64: Utilities.base64Encode(file.getBlob().getBytes()),
      mimeType: file.getMimeType(),
      name: file.getName(),
    });
  }

  // Upload. Files stay PRIVATE: no setSharing, no link. The CRM is the only way
  // in, through an authenticated proxy route.
  let target = root;
  for (const part of String(body.folder || '').split('/').filter(Boolean)) target = folder_(target, part);
  const file = target.createFile(Utilities.newBlob(
    Utilities.base64Decode(body.base64), body.mimeType || 'application/octet-stream', body.fileName));
  return json_({ ok: true, fileId: file.getId(), size: file.getSize() });
}
```

Then set the two secrets - never in the repository, never in the page:

```bash
npx wrangler secret put GDRIVE_WEBHOOK_URL      # https://script.google.com/…/exec
npx wrangler secret put GDRIVE_BRIDGE_SECRET    # the same long random string
```

`/exec` answers with a 302 to `script.googleusercontent.com`; the Worker follows
it (`redirect: 'follow'`), which is why the bridge is called over plain JSON.

#### Reading, and deleting

* **View** and **Download** both go through `GET /api/attachments/:id/file` for
  a signed-in user. The Worker asks the bridge for the bytes and streams them
  back. There is no sharing link on the Drive file, so a forwarded URL opens
  nothing.
* **Removing a file** needs the person's own password. It removes the row - the
  file leaves the order, the list and the check, and the audit records who did
  it - but it **never deletes the archived copy**. Drive is the tamper-proof
  record of what was actually received, and a mistaken delete is recoverable.

Deployments with an R2 bucket keep working: bind it and the same upload goes to
the bucket instead, with the same proxy route in front.

```jsonc
"r2_buckets": [
  { "binding": "FILES", "bucket_name": "ars-attachments" }
]
```

## Alerts, email and WhatsApp

Chase-ups are automatic. A cron trigger ticks every five minutes
(`*/5 * * * *` in `wrangler.jsonc`) and each tick runs the sweep, so a step that
goes late is mailed within minutes rather than at the next hour. The same sweep
can be run by hand from **Settings → Alert settings → Run daily sweep now**.

The tick is also what sends the daily briefing, and it reads the workspace's own
clock: **Settings → Email → Dispatch time** is the minute it arrives, in the
timezone beside it. The window is half an hour (`09:00`-`09:29`), so one missed
tick does not cost a person their briefing, and `mail_log` guarantees the mail
itself goes out once. A blank or unreadable time is treated as 09:00, never as
midnight. For each live order it
looks at the step the order is sitting on and raises:

| Situation | Alert | Who gets it |
| --- | --- | --- |
| planned date has passed | `overdue`, with the number of days late | the person assigned to that step |
| planned date is today | `due_today` | the person assigned to that step |
| nobody is assigned | same alert | the department's super admin, or owners/managers |

The sales hand-over counts like any other step, so an order that has not been
picked up by its confirmation date goes to Sales.

Every alert is idempotent for the day (`UNIQUE(sub, order_id, kind, due_on)`), so
running the sweep twice - or a retried cron - never doubles up. Unassigned work
falls back to a department super admin rather than going to nobody.

**Notifications are per account.** The bell shows your own alerts, and "Mark all
read" / "Clear read" / "Clear all" only ever touch your own rows. An admin can see
the whole outbox for troubleshooting, but another person's message is never
counted as unread for them.

### Four streams, four senders

Mail is not one thing from one address. **Settings → Mail & alerts → Sending
addresses** holds the table, one row per purpose:

| Stream | Sent to | What it is |
| --- | --- | --- |
| **Morning briefing** | everyone with an address, and something to read | their own work, their board, every live order in one line |
| **Stage alerts** | the person on the step; owners/managers if nobody is | one mail when a step slips or is due, never a stream |
| **Admin report** | the admin | the system: sign-ins, access requests, refused mail, late and unassigned steps, records that cannot print |
| **Accounts mail** | the customer | invoices, challans and the order file, sent with the PDF attached |

Each row has its own **From** and **Reply-to**. Nothing is hardcoded: the two
addresses this used to send from were string literals inside the cron, so Settings
showed a sender that nothing read and a third address could not exist at all. A
value that is not an address is refused by the server and falls back to the
default, because a sender nobody can parse is a mail that never leaves.

Every address must be on a domain verified with the mail provider. That is a DNS
task at whoever hosts the domain - Resend needs the records in place, not the
nameservers moved, so a second domain can be used without touching Cloudflare.
Until it is verified the provider refuses the message; the refusal is recorded
with its reason and shows up in the admin report.

**The admin report** is one mail a day, at the briefing's minute unless its own is
set, on the same days as the briefing, addressed to **the admin and not the
owner**. They are two jobs held by two people: the owner carries the company -
orders, customers, money - and the admin carries the workspace - accounts, access,
mail. A report about sign-ins and refused mail is the second job's mail. Putting
it in the owner's inbox every morning is how the owner learns to filter the mailbox
that also carries his order alerts, and a filtered alert is a missed order. If a
workspace has **no separate admin account**, the owner is the fallback: he is then
the only person who runs anything, and silence would be worse than the wrong desk.

It exists because four kinds of trouble had no way of reaching anybody: a mail the
provider refused, an access request nobody answered, a step with no name against
it, and a record missing the field that makes it printable. Cloudflare's plan usage and billing are not readable from
inside the Worker, so the report says so and points at the dashboard rather than
inventing a number.

### Event mail: the facts that cannot wait for tomorrow

The briefing answers *what is on me today*. Some things need an answer sooner,
and they are decided by rules in `src/events.ts` - not by a model, and not by
whoever happens to be typing:

| Fact | Who hears | When | How often |
| --- | --- | --- | --- |
| An account created, a role or password changed, an account removed, access control changed, repeated wrong passwords | the admin | at once | once per fact per day |
| An access request, a refused sign-in, a session signed out | the admin | hourly round-up | at most one an hour |
| A new order | the order's sales owner, else the head of Sales, else Sales (up to three people) | within the half hour | two a day, five orders in one sitting are one mail |
| A step becoming somebody's turn | that one person | within five minutes | three a day, and only while it still has days left |

Four rules make that table true, and each one exists because its opposite is how
this normally goes wrong:

- **One fact, one mail.** Every send claims a row keyed by the fact in
  `mail_log`, so a five-minute cron, an overlapping cron and a manual run cannot
  post the same thing twice. A failed send stays claimable; a claim is permanent.
- **A ceiling can never silence a warning.** The daily mail limit holds ordinary
  event mail back and is bypassed entirely by a security warning.
- **Nothing historical.** The first sweep after a deployment records where the
  audit log had got to and mails nothing. A switch turned off moves the same
  cursor, so switching it back on starts from now rather than releasing a
  backlog.
- **The person who did it is not mailed their own action.** An admin who creates
  an account does not get a mail telling them they created it; the other admins
  do. That is what keeps the warning meaningful instead of turning it into a
  receipt.
- **The owner is not in this stream.** `systemRecipients` in `src/events.ts`
  answers "who runs the system" with the admin, and falls back to the owner only
  when there is no admin account at all. The owner's mail stays what he asked
  for: orders, customers, money. High facts still bypass a person's mute list -
  "somebody is guessing your password" is not the mail you opt out of.

The audit log the app already keeps is the source: no second outbox to drift out
of step. Security mail goes out as the **admin** sender; new orders and
hand-offs use the **alerts** sender.

### Message everyone

**Settings → Mail & alerts → Message everyone** is the admin writing to the team:
one subject, one message, all of it or one department, from the **admin**
address. The confirmation names the audience and how many people are in it before
anything leaves.

Three properties, because this is the one control that can put a mail in every
inbox at once: a person who switched mail off does not get it; with the system
paused it refuses rather than reporting a send that never happened; and the claim
key is a hash of sender, audience, subject, message and day - so pressing Send
twice, or a retrying browser, produces one envelope per person, not two. Every
send is recorded in Activity with the audience and the outcome.

### The assistant's one job: say it better

**Settings → Mail & alerts → Notices & light lines → Assistant wording** is on by
default and costs nothing when it is off. Where it is used:

- the opening line of the briefing - *start with this, and why*;
- suggestions for a notice line, from a theme the admin types (the admin picks;
  the model never saves anything).

What it may **not** do is supply a fact. Every number, date and name in a mail is
put there by the code that read it from the database; the model is handed an
already-true line and asked for a better-sounding version of the same line. Its
answer is then checked (`src/wording.ts`): one line, within the length, no markup,
no assistant throat-clearing, and **no number that was not in the input**. An
answer that fails is thrown away and the plain sentence is sent.

It also fails soft by design: no key, a 500, a timeout - the mail goes out with
the sentence the rules wrote. Lines are cached per person per day (`ai_cache`), so
a retried cron pays nothing twice. Security mail is never reworded: a warning is
read fastest in the words the person who wrote the rule chose.

**Notices** are lines the admin writes once in **Settings → Mail & alerts →
Notices & light lines**: a reminder, a thank-you, a Friday note. Each has its own
weekdays and an on/off switch, and at most one rides at the foot of the briefing on
a chosen day - never a separate envelope for one sentence. The app's own line is
optional and only ever appears on a Friday, and only when nobody wrote one for that
day.

### The chat box: fast first, accurate always

The floating assistant is a different job from the mail wording, and a different
path. It reads the CRM snapshot and answers questions like *which orders are late
this week*. What it must never do is make somebody wait two minutes for "hi".

Speed is a matter of four lines of configuration, not of the key:

| Var | What it is | Example |
| --- | --- | --- |
| `AI_BASE_URL` | any OpenAI-compatible endpoint | `https://api.groq.com/openai/v1` |
| `AI_MODEL` | the model a real question goes to | `openai/gpt-oss-120b` |
| `AI_MODEL_FAST` | the model a greeting goes to | `openai/gpt-oss-20b` |
| `AI_FALLBACK_MODEL` | tried only when those fail | `openai/gpt-oss-20b` |

Plus `OPENAI_API_KEY` (or `wrangler secret put OPENAI_API_KEY`). In local
development they belong in `.dev.vars`, which is gitignored and never committed.

Three rules make the wait short whatever is configured:

- **A greeting never meets a reasoning model.** "hi", "thanks", a four-word
  question - these go to `AI_MODEL_FAST`, with a 160-token answer cap and a 3000
  character slice of the snapshot instead of 15 000, and a short system prompt
  instead of the one that teaches the JSON action contract.
- **Every attempt has its own deadline.** 12 seconds for a greeting, 20 for a
  question, so the worst case is under half a minute instead of two 45-second
  attempts with a pause between them.
- **A refused key is not retried.** A 401 is the same 401 on every model; asking
  twice only doubles the wait. The answer says which secret to check.

`reasoning_effort: low` is sent only to the models that understand it; the others
reject the field outright. On a provider whose fast model is a `gpt-oss` one, the
greeting gets `low` too - which is exactly what makes it fast.

Two more rules, both learned from a deployed provider rather than from a doc:
**a model the account does not serve is not a fast model**, so `AI_MODEL_FAST`
must name something the provider actually lists (a greeting on a missing model
fails, and the failover to the primary is the slow path you were trying to
avoid); and **a name that appears twice is one model** - when the fast model and
the fallback are the same, the second attempt is skipped instead of asking the
same endpoint the same question again.

### Channels

The bell always works with no configuration. Email and WhatsApp are additive; a
message that cannot be sent is recorded as `failed` with the reason, never dropped,
and **Retry failed** re-sends after the key is fixed.

```bash
npx wrangler secret put RESEND_API_KEY      # email via Resend
npx wrangler secret put NOTIFY_FROM         # e.g. "ARS Solartech <alerts@yourdomain>"
npx wrangler secret put WHATSAPP_TOKEN      # Meta WhatsApp Cloud API
npx wrangler secret put WHATSAPP_PHONE_ID
```

Then tick the channels in **Settings → Alert settings**, add a phone number to each
person in **Users & roles**, and press **Send test alert**.

WhatsApp note: the Cloud API only delivers free-form text inside the 24-hour
customer-service window (or to numbers in a test list). For unsolicited daily
chase-ups, register a **message template** with Meta and use it for the outbox; the
sweep and the in-app bell do not depend on it. If you use a different gateway,
point `WHATSAPP_URL` at it (and `RESEND_URL` at your own email API) - both are
plain HTTPS endpoints, which is also how the delivery path is tested locally.

## Importing orders

Excel workbook → *Save as CSV* → **Import** in the app. Recognised headers:

`Customer, Project, Structure Type, kWp, MT, PO Date, Confirmation Date, Due Date,
Priority, Sales Owner, Design days, Procurement days, Production days, Remarks`

Dates may be `YYYY-MM-DD` or `DD-MM-YYYY`. Imports only create new orders; they
never overwrite existing ones.

## Reports (the paper that leaves the building)

**Reports** in the sidebar holds five A4 documents: the full report, the order
register, the dispatch register, the invoice register and the inspection
register. An individual order has its own file - **Report** in the order drawer -
with its particulars, every stage planned against actual, its lorries and its
inspection, and three lines to sign.

Each document carries the ARS lockup and, beside it, the firm's own address and
GSTIN as saved in Settings → Documents - so the paper says who issued it without
anyone typing it twice. A document number (`ARS/RPT/ORD/2026-11-28`), the day it
speaks for and the minute it was made are on it as well, so two copies can be
told apart.

The **full report** is a pack: a cover page with the four figures that decide
whether anybody reads on, a numbered contents list, and sections 01-05, each
starting on its own page under a running line of firm and document number. Single
registers skip the cover - one page does not earn a title page. Every section
starts on its own page, table headers repeat across a page break, and numbers are
right-aligned with a total row at the foot.

Attribution follows what large systems print: the foot says **Generated by ARS
CRM** and the minute, not the name of whoever pressed Print, and the signatures
at the end are for the firm and its checker. Who changed what is in the audit
log, not on the paper.

On a register, **Download PDF** is the browser's own print-to-PDF: the sheet is
already laid out for A4, so choosing *Save as PDF* in the dialog gives the file
exactly as drawn, logo included. Nothing is fetched to build it - it is drawn from
the snapshot the screen is showing, which is why it opens instantly and is true at
the moment it is printed.

## Sending a document (the file the customer opens)

An invoice, a delivery challan and an order file each have a **Send** button, and
that file is not a print of the screen: the Worker builds it with `pdf-lib` -
A4, Roboto embedded and subset, logo drawn once, pages around 80 KB - so the same
bytes travel whether you download them or mail them. Registers stay on the print
path because a browser prints them perfectly well; the three documents a customer
argues about are drawn on the server so that the copy in the customer's inbox is
the copy on your screen.

**Edit before it leaves.** Every line of an invoice can be typed over without
touching the register: party block, item description, HSN/SAC, transport, LR,
e-way bill, bank block, terms, declaration, note, footer. Click the line on the
sheet (or **Edit** in the corner) and a drawer opens with every field, labelled,
with the source of anything that writes through. Two kinds of field behave
differently and say so:

| Typed in the drawer | What it changes |
| --- | --- |
| A line of the document | Only that document, stored in `doc_edits` |
| Quantity, rate, GST % | The register as well - the lorry's `qty`, the order's `rate`/`gst` - because the paper and the screen must not disagree |

A save that carries only numbers leaves the typed lines alone, and a save that
carries only lines never touches the register. A GSTIN typed into a document is
checked for shape exactly as the customer master checks one; a value that is not
a GSTIN is dropped rather than printed.

**What the mail carries.** The PDF as an attachment, a short cover in the app's
own voice with the same link, and the link itself - `/s/<token>` - which opens
the same PDF with no account at all. The token is 24 bytes from `crypto`, written
in base36 and cut to thirty-two characters - about 165 bits, short enough to
survive a WhatsApp message unbroken - and only its SHA-256 is stored, with an
expiry, so the database never holds a working key and a leaked row opens nothing. `GET` on a bad or expired token is a plain 404 with no
detail. Every response carries `cache-control: no-store` and
`x-robots-tag: noindex`.

**WhatsApp costs nothing.** There is no Cloud API, no template, no per-message
fee: **Send → WhatsApp** hands the finished PDF's link to `wa.me` with the message
already written, and WhatsApp opens in the sender's own app. The app records the
hand-off (`opened`) and the number it went to. For two to four documents a day
that is the honest route; a paid API buys delivery receipts nobody asked for.

**Who may send.** A ninth department, **Accounts**, exists for exactly this, and
the new **Send documents** power sits beside the others in the access matrix
(Settings → Access). Holding it allows editing a document's lines, minting a
link and sending; changing a *quantity* still needs Dispatch and changing a
*rate* still needs Orders, so the pencil cannot be used to rewrite the register
from the post room. A viewer is refused the PDF, the edit and the send with 403.

**Settings → Documents** now holds the three things that make a document
complete beyond the letterhead: the **Bank & terms** card (bank, account, IFSC,
branch, UPI, terms, declaration) and the **Sending** card (sender name, sender
address, reply-to). Everything is optional and a blank field prints nothing. The
sender address has to be on a domain verified with the mail provider - Resend
will refuse the message otherwise, and the app records that send as `failed` with
the provider's reason instead of pretending it went.

Sends are rate-limited to ten an hour per workspace (`429 rate_limited`) and a
single mail may carry at most six documents. Nothing here needs a paid Workers
plan: pdf-lib runs in the free tier, and there is no headless browser anywhere.

## Money: one price, and every document derived from it

The price is kept in exactly one place - **₹/MT** and a **GST %** on the order.
An invoice value is a lorry's quantity against that rate, computed when the sheet
is drawn, so re-pricing an order moves the invoice register, the order file and
every lorry's invoice together. Nothing stores a total that could drift from the
rows it is supposed to add up.

- **Invoice / delivery challan** - open it from the invoice number on the dispatch
  log, or from the lorry's **Invoice** button in an order. A priced order gives a
  tax invoice (CGST + SGST for the same state, IGST across states, the amount in
  words); an order nobody has priced gives a **delivery challan** with quantities
  and transport details and no money columns at all.
- **Letterhead** - Settings → **Documents** holds the firm's name, GSTIN, address
  and state. Whatever is not filled in prints as "not recorded"; a GSTIN that is
  not the right shape is refused, never printed.
- **Buyer details** come from the customer master (address, GSTIN, state). If
  either state is missing, the invoice prints one GST line instead of inventing a
  place of supply.

Rounding is done once, at the line, and the two halves of a CGST/SGST split are
derived from the same paise so they always add back to the tax.

#### Nested ARS Software Cloud Data archive

The Worker routing for this hierarchy requires the Apps Script in
`scripts/gdrive-bridge.gs`, **deployed as a new version of the existing web app
before deploying the Worker**. Keep the existing bridge secret private and
unchanged during that update; rotate it separately, in coordination with the
Worker secret. Confirm the script executes as the account owning the archive.
The script uses the original `CRM_Cloud_Attachments` root and creates paths
beneath `ARS Software Cloud Data`; it does not move or delete earlier files.

* Order-import originals: `OC and Imported Orders`, named `OC-number_date` when
  all imported rows share one reference. If no single reference is known, use
  the original filename and date instead of guessing.
* Downloaded document and statement PDFs: `Reports/<document kind>`, named
  `document-kind_OC-number_date` when the linked order has an OC reference. A linked order without a known OC says `OC-unavailable` rather than using a CRM order number. Multi-order statements say
  `multiple-orders`; unlinked documents use their document/customer ID. Merely
  viewing a document does not archive it. Browser-printed dashboard reports and
  CSV exports are not currently sent to Drive. PDF download still succeeds if
  the archive fails, with the failure in Worker logs.
* Order/customer attachments: `Other Files`, named with original file name,
  the known order OC number (or `OC-unavailable`), and IST date; customer-only attachments use their customer ID. R2, if bound, still takes precedence; when
  the Drive bridge is unavailable smaller files may be kept in D1 instead.

Bridge version 3 reuses identical uploaded bytes in the same folder. For PDFs
it compares a deterministic second render excluding only generated print-time
stamps; the template, assets and actual data are included. Real content changes
remain separate files with a suffix if their short names collide. A lock guards
concurrent uploads. This only applies to new, marked files, within their folder
and record scope; it does not scan or migrate older files. The Worker checks
bridge version and path rather than claiming success with an older bridge.

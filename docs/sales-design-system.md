# Sales & CRM - the design rules

Written before the rebuild, because the last attempt failed on exactly this: the
numbers were invented per-component, so nothing lined up with anything.

The reference is the shop's own Quotation Studio dashboard - navy text, one gold
accent, glass cards, and a lot of air. Those are the shop's own numbers, and they
are copied here rather than guessed at.

## The one rule

**One screen answers one question.** The question for Sales & CRM is *how is the
month going*, and everything on the page either supports that answer or lives one
click behind it. A tile that supports nothing is not a tile, it is a distraction.

## Type - four sizes, no more

| Use | Size | Weight | Colour |
|---|---|---|---|
| A number that matters (KPI, total) | **31px** | 500 | text, tabular |
| A page title | **25-32px** (clamp) | 600 | text, -0.045em |
| A card title | **15px** | 600 | text, -0.02em |
| A label, a caption, a cell | **11px** | 400-500 | muted |

Nothing below 11px. Nothing above 32px except a hero total. **No 8px, no 9px, no
10px** - the last build used those for real content and it read as dust.

Numbers use `font-variant-numeric: tabular-nums` so a column of rupees lines up.

## Colour

**One accent (gold), one neutral, semantic only for state.**

| Token | Light | Meaning |
|---|---|---|
| text | `#243e54` | what you read first |
| muted | `#647789` | labels, captions, the second half of a sentence |
| line | `#e1e9ef` | every border, 1px, never a shadow to do a border's job |
| surface | `#ffffff` | a card |
| soft | `#f5f8fb` | a card inside a card, a table head |
| gold | `#b58b4f` | the one accent: the selected tab, the target line, the owner's own colour on their card |
| green | `#397f67` | won, up |
| amber | `#a07a3d` | idle, at risk |
| red | `#b4493c` | late, lost |

Dark mode maps the same roles to the existing dark tokens; a component never
carries a raw hex of its own. **Semantic colour means something or it is not
used** - a chart bar is the accent, not blue, because blue means nothing here.

## Space - one scale

`4 · 8 · 12 · 16 · 21 · 24 · 32`

Card padding **21px 22px**. Gap between cards **16px**. Between sections
**24px**. A card's title block has **16px** under it. That is the whole scale; if
a number is not on it, it is a mistake.

Cards are **15px radius**, 1px line, no heavy shadow. A card inside a card uses
soft fill and no border.

## Layout

- **Page**: one column, max **1360px**, 24px side padding.
- **Two columns** only where the pair is genuinely read together (chart + its
  numbers). Never three.
- **KPI row**: 4 across on desktop, 2 across on a tablet, 1 on a phone.
- Nothing is centred except an empty state.
- A section that is not the main event is **behind a click**: the calendar, the
  pipeline detail, a person's file.

## What is on the dashboard, and what is not

On the page, in this order:

1. **Period row** - chips, one line, no card around them.
2. **Four numbers** - booked, open pipeline, win rate, orders. Each with its
   comparison underneath in muted 11px.
3. **The year** - one chart, full width, target line. Clicking a bar opens that
   month.
4. **Who is on it** - the team strip: four to six people, one row each, their
   colour, their total, their bar. Clicking opens their file.
5. **Recent orders** - five rows, nothing more.

Behind a click:

- the month panel (from a bar)
- a person's file (from a row)
- the pipeline board and the funnel - **their own tab**, because a board needs
  width and a dashboard needs air

That is five blocks. The last build had twelve, and twelve blocks is not a
dashboard, it is a wall.

## States

Empty, loading and error are designed, not left blank:

- **Empty**: one line saying what would be here and the one action that fills it.
- **Loading**: a skeleton of the same shape, never a spinner in the middle of
  an empty page.
- **Error**: what failed, in one sentence, and a Try again button.

A number that is unknown is `-`, not `0`. Zero is a fact; unknown is not.

## Review

Every change to this screen is looked at, not just tested. The build runs, then a
screenshot of the screen at 1440 and at 390, and only then is it called done. If
no screenshot can be taken, say so in the pull request rather than claiming it
looks right.

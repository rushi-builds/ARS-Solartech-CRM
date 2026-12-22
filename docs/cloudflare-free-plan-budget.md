# Cloudflare free-plan usage budget

This note explains where the CRM spends Cloudflare free-plan quota and which reductions are safe. No runtime behaviour is changed by this document.

## Free-plan limits that matter

| Resource | Free limit (per day unless noted) | What uses it here |
|---|---|---|
| Worker requests | 100,000 | Every page load, API call, poll and cron tick (`run_worker_first` sends static assets through the Worker too) |
| Worker CPU | 10 ms per invocation | Login (PBKDF2 100k iterations), PDF/document generation, large snapshots |
| D1 rows read | 5,000,000 | Snapshots, deltas, cron sweeps |
| D1 rows written | 100,000 | Edits, events, sessions, mail logs, login throttle rows |
| D1 storage | 5 GB total | All tables, including any legacy `attachment_chunks` |
| Durable Object requests | 100,000 | Live WebSocket messages |

Verify the current numbers on the Cloudflare pricing page before relying on them; they change occasionally.

## Current design choices that already save quota

- File bytes live in Google Drive; D1 holds metadata only (PR #255 makes new uploads Drive-only).
- Delta sync sends changed rows, not the whole workspace (`src/delta.ts`).
- A quiet poll reads one `revision` row.
- Attachment, AI and session events no longer force a full snapshot.
- Schema bootstrap batches `CREATE ... IF NOT EXISTS` to stay under 50 queries per invocation.

## Estimated daily request load

Assumptions (labelled estimates): 25 open tabs, 9-hour shift.

| Source | Calculation | Requests/day |
|---|---|---|
| 20 s revision poll (if polling is active) | 25 tabs x 180/hour x 9 h | 40,500 |
| Cron every 5 minutes | 288 ticks | 288 |
| Normal clicks, saves, page loads | 25 users x ~300 | 7,500 |
| Total | | ~48,000 |

If the Durable Object WebSocket has replaced polling (see `wrangler.jsonc`), the poll row drops close to zero and total use is well under 10% of the limit. Check which one is live in the Cloudflare dashboard under Workers > Metrics before changing anything.

## Safe reduction options (not applied)

1. **Poll interval 20 s -> 45 s** if polling is still active. Halves the largest cost. Trade-off: other people's changes appear up to 45 s later.
2. **Cron `*/5` -> `*/15`.** Cuts cron invocations from 288 to 96 per day. Trade-off: urgent alerts arrive within 15 minutes instead of 5, and a briefing set to a time like 09:10 IST would arrive at 09:15. Briefings on :00, :15, :30 or :45 are unaffected.
3. **Static assets bypassing the Worker.** Setting `run_worker_first` to a path list (only `/api/*`) would stop app.js, CSS and images counting as Worker requests. Trade-off: security headers would then need to be set through Cloudflare Transform Rules instead, which is why this was deliberately turned on. Do not change without moving the headers first.
4. **Purge legacy D1 file chunks** after confirming every legacy attachment has a Drive copy. Frees D1 storage; never run without a backup.

## Risk to watch: login CPU time

PBKDF2-SHA256 at 100,000 iterations can exceed the 10 ms free-plan CPU budget per request. If users report intermittent login failures with error 1102 ("Worker exceeded resource limits"), that is the cause. Do not lower iterations for existing hashes; the safe fix is the Workers Paid plan ($5/month), which raises the CPU limit.

## How to monitor

- Cloudflare dashboard > Workers & Pages > ars-solartech-crm > Metrics: requests, CPU time, errors.
- Cloudflare dashboard > D1 > ars-solartech-crm > Metrics: rows read, rows written, storage.
- Set a reminder to check both weekly for the first month after deploying these PRs.

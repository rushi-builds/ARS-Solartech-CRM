# Login throttle (D1-backed)

## What changed

- `src/throttle.ts` (new): failure counters in a `login_attempts` D1 table.
- `src/entry.ts` (new): thin wrapper in front of `src/worker.ts`. Only `POST /api/auth/login` is intercepted.
- `build.mjs`: entry point is now `src/entry.ts`. The output file (`dist/worker.js`) is unchanged.
- `src/worker.ts`: not touched. Its in-memory throttle still runs underneath as a second layer.

## Limits

| Key | Limit | Window | Lock after the limit |
|---|---|---|---|
| Same email from the same IP | 8 wrong passwords | 15 min | 15 min from the latest failure |
| Same IP, any email | 20 wrong passwords | 15 min | 15 min from the latest failure |

The account itself is never locked, because then anyone could lock a colleague out by typing their email wrong. Emails and IPs are stored as truncated SHA-256 hashes, not in plain text.

## Safety

- Fails open. If D1 errors, sign-in works exactly as before.
- The table is created with `CREATE TABLE IF NOT EXISTS` on the first login request. No manual migration is needed.
- Only `CF-Connecting-IP` is trusted for the IP. `X-Forwarded-For` can be forged by the client.

## Test before merging

```bash
npm run build
npm run dev
# 9 wrong passwords for one email: the 9th answer must be 429 with a Retry-After header
for i in $(seq 1 9); do
  curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:8787/api/auth/login \
    -H 'content-type: application/json' -H 'origin: http://localhost:8787' \
    -H 'cf-connecting-ip: 10.0.0.1' \
    -d '{"email":"someone@example.com","password":"wrong"}'
done
bash scripts/all-smokes.sh
```

## Unlock someone by hand

```bash
wrangler d1 execute ars-solartech-crm --remote --command "DELETE FROM login_attempts"
```

## Roll back

In `build.mjs`, change `entryPoints: ['src/entry.ts']` back to `['src/worker.ts']`, then redeploy. The `login_attempts` table can stay; nothing else reads it.

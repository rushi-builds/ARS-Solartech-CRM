# Step 7 — delete the old D1 database, and nothing else

One database is being deleted. It is the CRM's copy in the **KTM** account. It is
not the live one: the CRM now reads `c1b5cb12-e071-4918-bbcf-9441803a46b2` in the
**ARS** account, and that database is not mentioned anywhere in this file.

## Why this cannot be done with wrangler

`wrangler.jsonc` pins the ARS `account_id`. That pin wins over
`CLOUDFLARE_ACCOUNT_ID` silently, and `d1 delete <name>` then resolves the
database **by name** inside the account it resolved to. Both accounts contain a
database called `ars-solartech-crm`. So the CLI can delete the wrong one and
report success. The API cannot: the account and the uuid are in the URL, and
nothing from the environment takes part.

## Do it in three commands

Set the token and the two facts. The uuid below is the **old** database, recorded
during Step 2.

```bash
export CF_TOKEN='<a token with D1 edit on the KTM account>'
export KTM='e43beb41b3e88e546967398e5767800c'
export OLD_UUID='c456aba5-1466-48a8-9554-303c600f41c8'
```

**1. Read it first. Do not skip. Do not delete if anything is off.**

```bash
curl -s -H "Authorization: Bearer $CF_TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/$KTM/d1/database/$OLD_UUID" \
  | python3 -c 'import json,sys; r=json.load(sys.stdin).get("result") or {}; print("name :", r.get("name")); print("uuid :", r.get("uuid")); print("bytes:", r.get("file_size")); print("rows :", r.get("num_tables"), "tables")'
```

Expected — all four have to agree before you go on:

```
name : ars-solartech-crm
uuid : c456aba5-1466-48a8-9554-303c600f41c8
bytes: non-zero
rows : non-zero
```

If `name` is not `ars-solartech-crm`, **stop**. If `uuid` is not what you set,
stop. A wrong uuid here is unrecoverable.

**2. Delete, with the account and the uuid both in the URL.**

```bash
curl -s -X DELETE -H "Authorization: Bearer $CF_TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/$KTM/d1/database/$OLD_UUID"
```

`.result.uuid` in the response must be `c456aba5-1466-48a8-9554-303c600f41c8`.

**3. Verify — and check that everything else survived.**

```bash
curl -s -H "Authorization: Bearer $CF_TOKEN" \
  "https://api.cloudflare.com/client/v4/accounts/$KTM/d1/database" \
  | python3 -c 'import json,sys; [print(d["name"], d["uuid"]) for d in json.load(sys.stdin)["result"]]'
```

`ars-solartech-crm` must be **gone**. Anything else that was there before must
**still be there**, untouched — including `qs-studio-rushi` and
`quotation-studio-*` if they are listed.

## What this step does not do

- It does not touch any Worker other than checking that `ars-solartech-crm` is absent.
- It does not touch any zone, DNS record, website, mailbox or billing setting.
- It does not remove anything whose name is not `ars-solartech-crm`.

The account is not being emptied. KTM Energy Experts keeps its own business in
it, exactly as before.

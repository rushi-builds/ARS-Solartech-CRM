#!/usr/bin/env bash
# Every smoke, one after another, on this machine.
#
# CI runs the important ones on every pull request; this is the same battery the
# day before a go-live, when the question is not "did the diff break something"
# but "is the whole thing still true". It stops at the first failure with the
# failed check printed, because a later pass on top of a broken step proves
# nothing.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

names=$(node -e "const p=require('./package.json');console.log(Object.keys(p.scripts).filter(k=>k.startsWith('smoke:')&&k!=='smoke:all').join(' '))")
ok=0
bad=0
for n in $names; do
  printf '%-26s ' "$n"
  if npm run --silent "$n" >/tmp/ars-smoke-one.log 2>&1; then
    ok=$((ok + 1))
    echo "ok"
  else
    bad=$((bad + 1))
    echo "FAILED"
    grep -m 3 -E 'FAIL|✗|Error|threw' /tmp/ars-smoke-one.log | cut -c1-160
  fi
done
echo
echo "TOTAL ok=$ok bad=$bad"
[ "$bad" -eq 0 ]

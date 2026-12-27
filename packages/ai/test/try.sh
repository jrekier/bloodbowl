#!/bin/bash
# test/try.sh <name> <on> <off> [from] [seeds] — the coach with these switches (BB_ON / BB_OFF) against the frozen coach's
# games on the same seeds, which are played once and kept in /tmp/trio-frozen-<from>-<seeds>.jsonl.
cd "$(dirname "$0")/.."; F=${4:-0}; N=${5:-18}; B=/tmp/trio-frozen-$F-$N.jsonl
[ -f $B ] || npx tsx test/trio.ts $N --from $F --only frozen --json $B > /dev/null
BB_ON=$2 BB_OFF=$3 npx tsx test/trio.ts $N --from $F --only new --json /tmp/try-$1.jsonl > /dev/null
cat $B /tmp/try-$1.jsonl > /tmp/try-$1-all.jsonl; echo "== $1 (on: $2, off: $3)"; npx tsx test/trio.ts --report /tmp/try-$1-all.jsonl | grep "wins less"

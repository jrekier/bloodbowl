#!/bin/bash
# test/vs.sh <name> <on> <off> <knobs> [from] [seeds] — the coach with these switches (BB_ON, BB_OFF) and weights (BB_K)
# against the coach in src as it stands, same team and seeds, both playing the frozen coach. The coach as it stands is
# played once per range and kept in /tmp/trio-now-<from>-<seeds>.jsonl: delete it when src changes.
cd "$(dirname "$0")/.."; F=${5:-0}; N=${6:-9}; B=/tmp/trio-now-$F-$N.jsonl
[ -f $B ] || { npx tsx test/trio.ts $N --from $F --only new --json $B.new > /dev/null; sed 's/"coach":"new"/"coach":"frozen"/' $B.new > $B; }
[ "$1" = now ] && exit
BB_ON=$2 BB_OFF=$3 BB_K=$4 npx tsx test/trio.ts $N --from $F --only new --json /tmp/vs-$1.jsonl > /dev/null
cat $B /tmp/vs-$1.jsonl > /tmp/vs-$1-all.jsonl; echo "== $1 (on: $2, off: $3, weights: $4)"; npx tsx test/trio.ts --report /tmp/vs-$1-all.jsonl | grep "wins less"

#!/bin/bash
# test/ab.sh <tag> <from> <seeds> <procs> [bb7|bb11] [base] — runs ab.ts in parallel chunks, appends each chunk's
# JSON to /tmp/ab_<tag>.jsonl. test/ab-sum.py <tag> sums them.
TAG=$1; F=$2; T=$3; P=${4:-4}; RS=${5:-bb7}; B=${6:-}
cd "$(dirname "$0")/.."
per=$(( (T + P - 1) / P ))
for ((k=0; k<P; k++)); do npx tsx test/ab.ts $((F + k*per)) $per $RS $B >> /tmp/ab_${TAG}.jsonl & done; wait

// Self-play tuning of one playbook: nudge a few numbers, play the nudged version
// against the standard bots on the same seeds as the current best, keep it if it
// does better. Usage: npx tsx test/tune.ts <Bash|Agile|Balanced> [rounds] [seeds-per-opponent]
// Writes test/tuned-<style>.json with the best numbers found and the evidence.

import { writeFileSync } from 'node:fs';
import { makeup, PLAYBOOKS, type Style } from '../src/index.js';
import { newMatch } from '@bb/rules';
import { botBrain, def, playGame, TEAMS } from './harness.js';
import { Bot } from '../src/index.js';

const style = (process.argv[2] ?? 'Bash') as keyof typeof PLAYBOOKS;
const ROUNDS = Number(process.argv[3] ?? 8);
const K = Number(process.argv[4] ?? 2);

// which demo teams play this style
const styleOf = (i: number) => {
    const { state } = newMatch({ seed: 'x', home: def(TEAMS[i]!), away: def(TEAMS[(i + 1) % 5]!) });
    const b = makeup(state, 'home').bash;
    return b > 6.3 ? 'Bash' : b < 4.6 ? 'Agile' : 'Balanced';
};
const mine = TEAMS.map((_, i) => i).filter(i => styleOf(i) === style);
if (!mine.length) throw new Error(`no demo team plays ${style}`);

type Knob = { key: keyof Style; lo: number; hi: number; step: number; int?: boolean };
const KNOBS: Knob[] = [
    { key: 'scoreMin', lo: 0.4, hi: 0.95, step: 0.1 },
    { key: 'passForwardMin', lo: 0.3, hi: 0.9, step: 0.1 },
    { key: 'safeAttDown', lo: 0.02, hi: 0.15, step: 0.03 },
    { key: 'pickupMin', lo: 0.2, hi: 0.7, step: 0.1 },
    { key: 'blitzMin', lo: 0.8, hi: 1.8, step: 0.15 },
    { key: 'riskyMargin', lo: -0.1, hi: 0.4, step: 0.1 },
    { key: 'carrierSafe', lo: 0.8, hi: 0.99, step: 0.04 },
    { key: 'supportSafe', lo: 0.85, hi: 1, step: 0.03 },
    { key: 'contactAvoid', lo: 0, hi: 2, step: 0.5 },
    { key: 'receivers', lo: 0, hi: 3, step: 1, int: true },
    { key: 'cageWeight', lo: 0.3, hi: 2.5, step: 0.4 },
    { key: 'foulAppetite', lo: 0, hi: 1, step: 0.25 },
    { key: 'stallTurns', lo: 0, hi: 4, step: 1, int: true },
    { key: 'runMin', lo: 0.35, hi: 0.95, step: 0.1 },
    { key: 'ballRisk', lo: 2, hi: 12, step: 2 },
];

let r = 12345;
const rnd = () => (r = (Math.imul(r, 1664525) + 1013904223) >>> 0) / 2 ** 32;

/** Points per game for our side (win 3, draw 1) plus touchdown difference as a tie-break. */
function evaluate(over: Partial<Style>) {
    let pts = 0, td = 0, games = 0;
    for (const i of mine) for (let j = 0; j < TEAMS.length; j++) {
        if (j === i) continue;
        for (let k = 0; k < K; k++) for (const home of [true, false]) {
            const seed = `tune-${style}-${i}-${j}-${k}-${home}`;
            const us = new Bot(home ? 'home' : 'away', k * 31 + j, { [style]: over });
            const them = botBrain(home ? 'away' : 'home', k * 17 + i);
            const res = playGame(seed, def(TEAMS[home ? i : j]!), def(TEAMS[home ? j : i]!), home ? { home: us, away: them } : { home: them, away: us });
            const [a, b] = home ? [res.score.home, res.score.away] : [res.score.away, res.score.home];
            pts += a > b ? 3 : a === b ? 1 : 0; td += a - b; games++;
        }
    }
    return { ppg: pts / games, tdd: td / games, games, value: pts / games + 0.25 * (td / games) };
}

const base = PLAYBOOKS[style].style;
let best: Partial<Style> = {};
const t0 = Date.now();
let bestScore = evaluate(best);
const history = [{ round: 0, change: 'standard playbook', ...bestScore }];
console.log(`${style} (${mine.map(i => TEAMS[i]!.name).join(', ')}): standard ${bestScore.ppg.toFixed(2)} pts/game, TD diff ${bestScore.tdd.toFixed(2)} over ${bestScore.games} games (${Math.round((Date.now() - t0) / 1000)}s)`);

for (let round = 1; round <= ROUNDS; round++) {
    const cand: Partial<Style> = { ...best };
    const changed: string[] = [];
    for (let n = 0; n < 2; n++) {
        const k = KNOBS[Math.floor(rnd() * KNOBS.length)]!;
        const cur = (cand[k.key] ?? base[k.key]) as number;
        let v = cur + (rnd() < 0.5 ? -1 : 1) * k.step;
        v = Math.max(k.lo, Math.min(k.hi, k.int ? Math.round(v) : Math.round(v * 100) / 100));
        if (v === cur) continue;
        (cand as Record<string, number>)[k.key] = v;
        changed.push(`${k.key} ${cur} → ${v}`);
    }
    if (!changed.length) continue;
    const sc = evaluate(cand);
    const keep = sc.value > bestScore.value + 0.05;
    console.log(`round ${round}: ${changed.join(', ')}: ${sc.ppg.toFixed(2)} pts/game, TD diff ${sc.tdd.toFixed(2)} → ${keep ? 'KEEP' : 'drop'} (${Math.round((Date.now() - t0) / 1000)}s)`);
    history.push({ round, change: changed.join(', ') + (keep ? ' (kept)' : ' (dropped)'), ...sc });
    if (keep) { best = cand; bestScore = sc; }
}
writeFileSync(new URL(`./tuned-${style}.json`, import.meta.url), JSON.stringify({ style, best, score: bestScore, history }, null, 2));
console.log(`best ${style}: ${JSON.stringify(best)} → ${bestScore.ppg.toFixed(2)} pts/game, TD diff ${bestScore.tdd.toFixed(2)}`);

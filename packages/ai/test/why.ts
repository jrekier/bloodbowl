// npx tsx test/why.ts [file | latest] [half:turn] [--board] [--now]
// Replays a practice game saved by the app (packages/server/data/practice/<seed>.json) and prints, for each of the
// computer's actions in the chosen turn (all turns if none), what it did and why (its own notes, saved at the time).
//   --board  draws the pitch at the start of each of the computer's turns shown
//   --now    also asks today's coach at the same moments, and flags where it would act differently
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { apply, awaiting, newMatch, rulesOf, viewFor, type Action, type Coach, type MatchSetup, type MatchState } from '@bb/rules';
import { Bot } from '../src/index.js';

const DIR = join(import.meta.dirname, '../../server/data/practice');
const args = process.argv.slice(2);
const flags = new Set(args.filter(a => a.startsWith('--')));
const pos = args.filter(a => !a.startsWith('--'));
let file = pos[0] && pos[0] !== 'latest' && !/^\d+:\d+$/.test(pos[0]) ? pos[0] : null;
if (!file) {
    const all = readdirSync(DIR).filter(f => f.endsWith('.json')).map(f => join(DIR, f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    if (!all.length) { console.log(`No saved games in ${DIR}`); process.exit(1); }
    file = all[0]!;
}
const want = pos.find(a => /^\d+:\d+$/.test(a));
const game = JSON.parse(readFileSync(file, 'utf8')) as { setup: MatchSetup; log: { coach: Coach; action: Action; why?: string[] }[]; ai: Coach };
const ai = game.ai;
console.log(`${file}\n${game.setup.home.name} (home) v ${game.setup.away.name} (away); the computer coaches ${ai}; ${game.log.length} actions\n`);

function board(s: MatchState): string {
    const R = rulesOf(s);
    const at = new Map(Object.values(s.players).filter(p => p.at).map(p => [`${p.at!.x},${p.at!.y}`, p]));
    const out: string[] = ['    ' + Array.from({ length: R.cols }, (_, x) => String(x).padStart(3)).join('')];
    for (let y = 0; y < R.rows; y++) {
        let line = String(y).padStart(3) + ' ';
        for (let x = 0; x < R.cols; x++) {
            const p = at.get(`${x},${y}`);
            const ball = s.ball.at && s.ball.at.x === x && s.ball.at.y === y;
            let c = p ? (p.team === 'home' ? p.id.toUpperCase() : p.id) : ' .';
            if (p && p.state !== 'standing') c = c.toLowerCase().replace(/^./, p.state === 'prone' ? '_' : '=');
            line += (ball ? '*' : ' ') + c.padStart(2).slice(-2);
        }
        out.push(line);
    }
    return out.join('\n') + '\n  (home in capitals, away in small letters; _ prone, = stunned, * the ball)';
}

let { state } = newMatch(game.setup);
const now = flags.has('--now') ? new Bot(ai, game.setup.seed.length * 7919) : null;
let shownTurn = '';
for (const e of game.log) {
    const w = awaiting(state);
    const turn = `${state.half}:${state.turn[ai]}`;
    const show = !want || want === turn;
    if (w?.coach === ai && e.coach === ai && show && state.status === 'play') {
        if (turn !== shownTurn) {
            shownTurn = turn;
            console.log(`━━ half ${state.half}, the computer's turn ${state.turn[ai]} ━━ score ${state.score.home}-${state.score.away}`);
            if (flags.has('--board')) console.log(board(state));
        }
        console.log(`• ${JSON.stringify(e.action)}`);
        for (const l of e.why ?? ['(no reasons saved)']) console.log(`    ${l}`);
        if (now) {
            const a = now.decide(viewFor(state, ai) as MatchState);
            // (steps within an activation follow from its first decision: only the decisions themselves are compared)
            if (e.action.t !== 'step' && e.action.t !== 'endActivation' && JSON.stringify(a) !== JSON.stringify(e.action)) {
                console.log(`  ⚑ today's coach would play ${JSON.stringify(a)}:`);
                for (const l of now.explain()) console.log(`      ${l}`);
            }
        }
    } else if (now && w?.coach === ai && e.coach === ai) now.decide(viewFor(state, ai) as MatchState);   // keep its turn plans in step
    state = apply(state, e.coach, e.action).state;
}

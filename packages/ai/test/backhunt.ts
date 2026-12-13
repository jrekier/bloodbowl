import { newMatch, markers, type MatchState, type Sq } from '@bb/rules';
import { setup } from '../../rules/test/fixtures.js';
import { Bot } from '../src/index.js';
for (const want of [false, true]) {
let r = 7; const rnd = () => ((r = (Math.imul(r, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const ri = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
let back = 0, back2 = 0, n = 0;
for (let k = 0; k < 500; k++) {
    const { state } = newMatch(setup(), [1], { quickStart: true });
    const s = state as MatchState;
    for (const p of Object.values(s.players)) { p.at = null; p.state = 'reserve'; }
    const used = new Set<string>();
    const put = (id: string, q: Sq) => { const key = `${q.x},${q.y}`; if (used.has(key) || !s.players[id]) return; used.add(key); s.players[id]!.at = q; s.players[id]!.state = 'standing'; };
    const cy = ri(6, 14), cx = ri(2, 8);
    put('h5', { x: cx, y: cy });
    for (const id of ['h1', 'h2', 'h3', 'h4', 'h6', 'h7']) put(id, { x: Math.min(10, Math.max(0, cx + ri(-3, 3))), y: Math.min(19, Math.max(0, cy + ri(-1, 4))) });
    for (const id of ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7']) put(id, { x: ri(0, 10), y: Math.max(0, cy - ri(-1, 6)) });
    s.ball = { at: { x: cx, y: cy }, carrier: 'h5' };
    s.turn.home = ri(1, 5);
    if ((markers(s, s.players.h5!.at!, 'away').length > 0) !== want) continue;
    const bot = new Bot('home', 1);
    try { bot.decide(s); } catch { continue; }
    const to = (bot as unknown as { carrierAdvance(s: MatchState, c: unknown): Sq | null }).carrierAdvance(s, s.players.h5);
    n++;
    if (to && to.y > cy) back++;
    if (to && to.y > cy + 1) back2++;
}
console.log(`${want ? 'marked' : 'unmarked'}: ${back} of ${n} sent back, ${back2} more than a row`);
}

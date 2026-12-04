// Plays a whole lobby match between two bot coaches through the real server:
// register, build teams through the team API, challenge, accept, then play every
// decision over the WebSocket, choosing among the moves legalActions allows.
// Usage: tsx scripts/bot-match.ts <baseUrl> [restartAfterActions]
// Prints progress; writes the match id and coach credentials to stdout as JSON at the end.

import WebSocket from 'ws';
import { awaiting, legalActions, type Action, type Coach, type MatchState } from '@bb/rules';
import type { ServerMsg } from '@bb/shared';

const BASE = process.argv[2] ?? 'http://localhost:8793';
const PAUSE_AT = Number(process.argv[3] ?? 0);         // pause for a server restart after this many actions
const WS = BASE.replace(/^http/, 'ws') + '/ws';

let seed = Number(process.env.SEED ?? 12345);
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)]!;

async function http(cookie: string | null, method: string, path: string, body?: unknown) {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie');
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(j)}`);
    return { j: j as Record<string, unknown>, cookie: set ? set.split(';')[0]! : cookie };
}

async function coach(name: string, race: string, teamName: string, positions: string[], colour: [number, number, number]) {
    const { cookie } = await http(null, 'POST', '/api/auth/register', { username: name, password: 'hunter222', invite: process.env.INVITE_CODE });
    const t = await http(cookie, 'POST', '/api/teams', { race, name: teamName, colour, awayColour: [230, 230, 230] });
    const id = (t.j.team as { id: string }).id;
    for (const p of positions) await http(cookie, 'POST', `/api/teams/${id}/entries`, { body: { kind: 'hire', pid: '', position: p, name: `${p.split(' ').pop()} ${Math.floor(rnd() * 90 + 10)}`, sprite: 0 } });
    await http(cookie, 'POST', `/api/teams/${id}/entries`, { body: { kind: 'staff', rerolls: 2, apothecary: true } });
    return { cookie: cookie!, teamId: id };
}

/** A coach that wants to win ugly: block a lot, run at the end zone, end turns now and then. */
function choose(s: MatchState, me: Coach, acts: Action[]): Action {
    const by = (t: string) => acts.filter(a => a.t === t);
    const first = (...ts: string[]) => { for (const t of ts) { const xs = by(t); if (xs.length) return pick(xs); } return null; };
    // set-up: the default formation, then done (setupDone is only offered once the set-up is legal)
    const setupDone = by('setupDone')[0];
    if (setupDone) return setupDone;
    if (by('setupAuto').length) return by('setupAuto')[0]!;
    const forced = first('tossChoice', 'kick', 'touchback', 'reroll', 'chooseDie', 'pushTo', 'followUp', 'apothecary', 'highKick', 'divingTackle', 'intercept');
    if (forced) return forced;
    const carrier = s.ball.carrier ? s.players[s.ball.carrier] : null;
    const goal = me === 'home' ? 0 : 19;
    const top = s.stack[s.stack.length - 1];
    const activeId = top?.kind === 'activation' ? top.playerId : null;
    const steps = by('step') as Extract<Action, { t: 'step' }>[];
    const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
    const moves = (by('activate') as Extract<Action, { t: 'activate' }>[]).filter(a => a.as === 'move');
    // mid-move: the ball carrier runs for the line; anyone else runs for a loose ball
    if (activeId && steps.length) {
        if (carrier?.id === activeId && rnd() < 0.9) return steps.reduce((b, a) => (Math.abs(a.to.y - goal) < Math.abs(b.to.y - goal) ? a : b));
        if (!carrier && s.ball.at && rnd() < 0.9) { const at = s.ball.at; return steps.reduce((b, a) => (dist(a.to, at) < dist(b.to, at) ? a : b)); }
    }
    // start of a choice: move the carrier, or the nearest player to a loose ball
    if (carrier && carrier.team === me) {
        const act = moves.find(a => a.player === carrier.id);
        if (act && rnd() < 0.9) return act;
    }
    if (!carrier && s.ball.at && moves.length && rnd() < 0.7) {
        const at = s.ball.at;
        return moves.reduce((b, a) => (dist(s.players[a.player]!.at!, at) < dist(s.players[b.player]!.at!, at) ? a : b));
    }
    const blocks = [...by('block'), ...(by('activate') as Extract<Action, { t: 'activate' }>[]).filter(a => a.as === 'block' || a.as === 'blitz')];
    if (blocks.length && rnd() < 0.6) return pick(blocks);
    const other = acts.filter(a => a.t !== 'endTurn' && a.t !== 'endActivation');
    if (other.length && rnd() < 0.75) return pick(other);
    return first('endActivation', 'endTurn') ?? pick(acts);
}

interface Bot { seat: Coach; ws: WebSocket; state: MatchState | null; seq: number; busy: boolean }

async function play(matchId: string, cookies: Record<Coach, string>) {
    let actions = 0, errors = 0, last = 0;
    const bots: Record<Coach, Bot> = {} as Record<Coach, Bot>;
    let paused = false;
    let finish!: (s: MatchState) => void;
    const done = new Promise<MatchState>(r => { finish = r; });

    const tick = () => {
        if (paused) return;
        for (const b of Object.values(bots)) {
            const s = b.state;
            if (!s || b.busy || b.ws.readyState !== WebSocket.OPEN) continue;
            if (s.status === 'over') { finish(s); return; }
            const w = awaiting(s);
            if (!w || w.coach !== b.seat) continue;
            const acts = legalActions(s, b.seat);
            if (!acts.length) continue;
            const a = choose(s, b.seat, acts);
            b.busy = true;
            actions++;
            b.ws.send(JSON.stringify({ t: 'act', seq: b.seq, action: a }));
            if (PAUSE_AT && actions === PAUSE_AT) {
                paused = true;
                console.log(`PAUSE after ${actions} actions (half ${s.half}, turn ${Math.max(s.turn.home, s.turn.away)}, ${s.score.home}-${s.score.away}): restart the server now`);
            }
        }
    };

    const connect = (seat: Coach) => new Promise<void>(ok => {
        const ws = new WebSocket(WS, { headers: { cookie: cookies[seat] } });
        const b: Bot = bots[seat] ?? { seat, ws, state: null, seq: 0, busy: false };
        b.ws = ws; b.busy = false; bots[seat] = b;
        ws.on('open', () => ws.send(JSON.stringify({ t: 'join', match: matchId })));
        ws.on('message', raw => {
            const m = JSON.parse(String(raw)) as ServerMsg;
            if (m.t === 'joined') {
                if (m.seat !== seat) throw new Error(`expected seat ${seat}, got ${m.seat}`);
                b.state = m.view as MatchState; b.seq = m.seq; b.busy = false; ok(); setImmediate(tick);
            } else if (m.t === 'update') {
                b.state = m.view as MatchState; b.seq = m.seq; b.busy = false;
                if (m.events.some(e => e.e === 'touchdown')) console.log(`  touchdown! ${b.state.score.home}-${b.state.score.away} (half ${b.state.half})`);
                setImmediate(tick);
            } else if (m.t === 'error') {
                errors++; b.busy = false;
                if (errors < 10) console.log(`  server said: ${m.message}`);
                setImmediate(tick);
            }
        });
        ws.on('close', () => { b.busy = false; });
        ws.on('error', () => {});
    });

    await connect('home'); await connect('away');
    const progress = setInterval(() => {
        const s = bots.home.state!;
        if (actions !== last) console.log(`  ${actions} actions · half ${s.half} turn ${Math.max(s.turn.home, s.turn.away)} · ${s.score.home}-${s.score.away}`);
        last = actions;
    }, 3000);

    if (PAUSE_AT) {
        // wait for the restart: poll health until the server is back after going down
        await new Promise<void>(r => { const i = setInterval(() => { if (paused) { clearInterval(i); r(); } }, 100); });
        let down = false;
        for (;;) {
            const up = await fetch(BASE + '/api/health').then(r => r.ok, () => false);
            if (!up) down = true;
            if (up && down) break;
            await new Promise(r => setTimeout(r, 300));
        }
        console.log('server is back: reconnecting both coaches');
        for (const b of Object.values(bots)) b.ws.terminate();
        paused = false;
        await connect('home'); await connect('away');
    }

    const end = await Promise.race([done, new Promise<null>(r => setTimeout(() => r(null), 600_000))]);
    clearInterval(progress);
    for (const b of Object.values(bots)) b.ws.close();
    return { end, actions, errors };
}

const home = await coach('Jorgen', 'humans', 'Altdorf Reavers', ['Blitzer', 'Blitzer', 'Catcher', 'Thrower', 'Lineman', 'Lineman', 'Lineman', 'Ogre'], [200, 30, 30]);
const away = await coach('Grim', 'orcs', 'Da Krumpaz', ['Orc Blitzer', 'Orc Blitzer', 'Orc Lineman', 'Orc Lineman', 'Goblin Lineman', 'Troll', 'Big Un Blocker', 'Orc Thrower'], [30, 80, 180]);
await http(home.cookie, 'POST', '/api/challenges', { teamId: home.teamId });
const lobby = await new Promise<{ id: string }>(ok => {
    const ws = new WebSocket(WS, { headers: { cookie: away.cookie } });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'lobby' })));
    ws.on('message', raw => { const m = JSON.parse(String(raw)); if (m.t === 'lobby' && m.state.challenges[0]) { ws.close(); ok(m.state.challenges[0]); } });
});
const acc = await http(away.cookie, 'POST', `/api/challenges/${lobby.id}/accept`, { teamId: away.teamId });
const matchId = acc.j.matchId as string;
console.log(`MATCH ${matchId}`);
console.log(JSON.stringify({ matchId, cookies: { home: home.cookie, away: away.cookie } }));
if (process.env.WAIT_FOR_BROWSERS) await new Promise(r => setTimeout(r, Number(process.env.WAIT_FOR_BROWSERS)));

const r = await play(matchId, { home: home.cookie, away: away.cookie });
if (!r.end) { console.log(`NOT FINISHED after ${r.actions} actions`); process.exit(1); }
console.log(`FULL TIME after ${r.actions} actions (${r.errors} rejected): ${r.end.score.home}-${r.end.score.away}`);
const mine = await new Promise<unknown>(ok => {
    const ws = new WebSocket(WS, { headers: { cookie: home.cookie } });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'lobby' })));
    ws.on('message', raw => { const m = JSON.parse(String(raw)); if (m.t === 'lobby') { ws.close(); ok(m.state.mine); } });
});
console.log('LOBBY', JSON.stringify(mine));
process.exit(0);

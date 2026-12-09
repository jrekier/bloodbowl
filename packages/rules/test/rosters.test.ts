// Full games with the five demo rosters (every skill they carry), from the toss to full time.
import { describe, expect, it } from 'vitest';
import { apply, awaiting, endZoneRow, legalActions, newMatch, playerAt, replay, type LoggedAction, type MatchSetup, type RulesetId, type TeamDef } from '../src/index.js';
import dwarfs from '../../shared/src/teams/team-dwarfs.json';
import humans from '../../shared/src/teams/team-humans.json';
import nobility from '../../shared/src/teams/team-imperialnobility.json';
import orcs from '../../shared/src/teams/team-orcs.json';
import skaven from '../../shared/src/teams/team-skaven.json';

type Raw = { name: string; rerolls: number; apothecary?: boolean; players: { name: string; pos: string; ma: number; st: number; ag: number; pa: number | null; av: number; skills: string[] }[] };
const def = (t: Raw): TeamDef => ({
    name: t.name, rerolls: t.rerolls, apothecary: !!t.apothecary,
    players: t.players.map(p => ({ name: p.name, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa ?? null, av: p.av, skills: p.skills })),
});
import races from '../../shared/src/races.json';

/** Test only: the big guys and odd positions the Sevens practice teams leave out, so their traits still get played. */
type RacePos = { pos: string; ma: number; st: number; ag: number; pa: number | null; av: number; skills: string[] };
const pos = (race: string, name: string): RacePos =>
    (races.races as unknown as Record<string, { positions: RacePos[] }>)[race]!.positions.find(p => p.pos === name)!;
const MENAGERIE: Raw = {
    name: 'Menagerie', rerolls: 2, apothecary: true,
    players: ([
        ['humans', 'Ogre'], ['orcs', 'Troll'], ['skaven', 'Rat Ogre'], ['dwarfs', 'Deathroller'], ['dwarfs', 'Troll Slayer'],
        ['imperialnobility', 'Bodyguard'], ['imperialnobility', 'Imperial Thrower'], ['imperialnobility', 'Imperial Retainer'],
        ['humans', 'Halfling Hopeful'], ['orcs', 'Goblin Lineman'], ['dwarfs', 'Dwarf Blitzer'],
    ] as const).map(([r, n], i) => { const p = pos(r, n); return { name: `${n} ${i + 1}`, pos: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: p.skills }; }),
};
const TEAMS = [humans, orcs, dwarfs, skaven, nobility, MENAGERIE] as unknown as Raw[];

function play(seed: string, home: Raw, away: Raw, ruleset: RulesetId = 'bb7') {
    const setup: MatchSetup = { seed, home: def(home), away: def(away), ruleset };
    let { state } = newMatch(setup);
    const log: LoggedAction[] = [];
    let r = 0;
    for (const ch of seed) r = (r * 131 + ch.charCodeAt(0)) >>> 0;
    const rnd = () => (r = (Math.imul(r, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    const seen: Record<string, number> = {};
    for (let i = 0; i < 20000 && state.status === 'play'; i++) {
        const w = awaiting(state);
        expect(w, 'stuck: nobody to act').not.toBeNull();
        const acts = legalActions(state, w!.coach);
        expect(acts.length).toBeGreaterThan(0);
        const top = state.stack[state.stack.length - 1]!;
        let a = acts[Math.floor(rnd() * acts.length)]!;
        if (top.kind === 'setup') {
            const auto = acts.find(x => x.t === 'setupAuto'), done = acts.find(x => x.t === 'setupDone');
            const placed = Object.values(state.players).some(p => p.team === top.coach && p.at);
            a = (top.mode !== 'setup' || placed) && done && rnd() < 0.7 ? done : auto ?? done ?? a;
        } else if (top.kind === 'activation' && state.ball.carrier === top.playerId && rnd() < 0.8) {
            const c = state.players[top.playerId]!;
            const goal = endZoneRow(state, c.team);
            const steps = acts.filter(x => x.t === 'step') as { t: 'step'; to: { x: number; y: number } }[];
            const best = steps.sort((p, q) => Math.abs(p.to.y - goal) - Math.abs(q.to.y - goal))[0];
            if (best && Math.abs(best.to.y - goal) < Math.abs(c.at!.y - goal)) a = best;
        } else if (top.kind === 'turn' && state.ball.carrier && rnd() < 0.7
            && acts.some(x => x.t === 'activate' && x.player === state.ball.carrier && x.as === 'move')) {
            a = { t: 'activate', player: state.ball.carrier, as: 'move' };
        } else if (top.kind === 'turn' || top.kind === 'activation') {
            const fancy = acts.filter(x => x.t !== 'step' && x.t !== 'endTurn' && x.t !== 'endActivation' && x.t !== 'cancelActivation' && !(x.t === 'activate' && x.as === 'move'));
            const end = acts.find(x => x.t === 'endActivation' || x.t === 'endTurn');
            a = end && rnd() < 0.12 ? end : fancy.length && rnd() < 0.5 ? fancy[Math.floor(rnd() * fancy.length)]! : a;
        }
        const res = apply(state, w!.coach, a);
        state = res.state;
        log.push({ coach: w!.coach, action: a });
        for (const e of res.events) seen[e.e] = (seen[e.e] ?? 0) + 1;
        // consistency
        const squares = new Set<string>();
        for (const p of Object.values(state.players)) {
            if (!p.at) continue;
            const k = `${p.at.x},${p.at.y}`;
            expect(squares.has(k), `two players on ${k}`).toBe(false);
            squares.add(k);
        }
        if (state.ball.carrier) {
            const c = state.players[state.ball.carrier]!;
            expect(c.state).toBe('standing');
            expect(c.at).toEqual(state.ball.at);
        }
        void playerAt;
    }
    expect(state.status, `${home.name} v ${away.name} did not finish`).toBe('over');
    expect(JSON.stringify(replay(setup, log))).toBe(JSON.stringify(state));
    return seen;
}

describe('full games with the demo rosters', () => {
    const total: Record<string, number> = {};
    TEAMS.forEach((h, i) => TEAMS.forEach((a, j) => {
        if (i === j) return;
        it(`${h.name} v ${a.name}`, () => {
            const seen = play(`${i}-${j}`, h, a);
            for (const [k, v] of Object.entries(seen)) total[k] = (total[k] ?? 0) + v;
        });
    }));
    it('covered the match flow and the special rules', () => {
        for (const e of ['toss', 'kick', 'kickoffEvent', 'touchdown', 'halfTime', 'gameOver', 'catch', 'foul', 'skill', 'trait', 'blockDice', 'injury'])
            expect(total[e] ?? 0, e).toBeGreaterThan(0);
    });
});

import cDwarfs from '../../shared/src/teams/classic/team-dwarfs.json';
import cHumans from '../../shared/src/teams/classic/team-humans.json';
import cNobility from '../../shared/src/teams/classic/team-imperialnobility.json';
import cOrcs from '../../shared/src/teams/classic/team-orcs.json';
import cSkaven from '../../shared/src/teams/classic/team-skaven.json';

describe('full Classic (11-a-side) games with the practice teams', () => {
    const CLASSIC = [cHumans, cOrcs, cDwarfs, cSkaven, cNobility] as unknown as Raw[];
    const total: Record<string, number> = {};
    CLASSIC.forEach((h, i) => {
        const a = CLASSIC[(i + 1) % CLASSIC.length]!;
        it(`${h.name} v ${a.name}`, () => {
            const seen = play(`classic-${i}`, h, a, 'bb11');
            for (const [k, v] of Object.entries(seen)) total[k] = (total[k] ?? 0) + v;
        });
    });
    it('played the match through: kick-offs, touchdowns, half time', () => {
        for (const e of ['toss', 'kick', 'kickoffEvent', 'touchdown', 'halfTime', 'gameOver', 'blockDice'])
            expect(total[e] ?? 0, e).toBeGreaterThan(0);
    });
});

describe('full Sevens games under the current rules (Spike! Journal 22)', () => {
    const total: Record<string, number> = {};
    TEAMS.forEach((h, i) => {
        const a = TEAMS[(i + 2) % TEAMS.length]!;
        it(`${h.name} v ${a.name}`, () => {
            const seen = play(`sevens-${i}`, h, a, 'bb7');
            for (const [k, v] of Object.entries(seen)) total[k] = (total[k] ?? 0) + v;
        });
    });
    it('played through, with casualties named off the Sevens injury table', () => {
        for (const e of ['toss', 'kick', 'kickoffEvent', 'touchdown', 'halfTime', 'gameOver', 'casualty'])
            expect(total[e] ?? 0, e).toBeGreaterThan(0);
    });
});

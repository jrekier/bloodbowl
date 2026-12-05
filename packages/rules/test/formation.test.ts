// The default formations: legal for every practice team, and each player where his role belongs.
import { describe, expect, it } from 'vitest';
import { apply, legalActions, newMatch, rulesOf, setupErrors, type Coach, type MatchSetup, type MatchState, type Player, type TeamDef } from '../src/index.js';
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
const TEAMS = [humans, orcs, dwarfs, skaven, nobility] as unknown as Raw[];

/** Home wins the toss (coin 1) and kicks or receives; perfect weather (3+4); both teams take the default formation. */
function setUp(home: Raw, away: Raw, homeKicks: boolean): MatchState {
    const setup: MatchSetup = { seed: 'formation', home: def(home), away: def(away) };
    let { state } = newMatch(setup, [1]);
    state = apply(state, 'home', { t: 'tossChoice', kick: homeKicks }, [3, 4]).state;
    const order: Coach[] = homeKicks ? ['home', 'away'] : ['away', 'home'];
    for (const c of order) {
        state = apply(state, c, { t: 'setupAuto' }).state;
        state = apply(state, c, { t: 'setupDone' }).state;
    }
    return state;
}
const fielded = (s: MatchState, c: Coach) => Object.values(s.players).filter(p => p.team === c && p.at);
const depth = (p: Player) => (p.team === 'home' ? p.at!.y - 13 : 6 - p.at!.y);
const line = (s: MatchState, c: Coach) => fielded(s, c).filter(p => depth(p) === 0);
const deepest = (s: MatchState, c: Coach) => fielded(s, c).sort((a, b) => depth(b) - depth(a))[0]!;

describe('default formations', () => {
    for (const t of TEAMS) for (const kicks of [true, false]) {
        it(`${t.name} ${kicks ? 'kicking' : 'receiving'}: legal, three on the line`, () => {
            const opp = TEAMS.find(x => x !== t)!;
            const s = setUp(t, opp, kicks);
            for (const c of ['home', 'away'] as Coach[]) {
                expect(setupErrors(s, c)).toEqual([]);
                expect(fielded(s, c)).toHaveLength(7);
                expect(line(s, c)).toHaveLength(3);
            }
        });
    }

    it('receiving: the ball handler stands deep, catchers and runners wait off the line', () => {
        const s = setUp(humans as unknown as Raw, orcs as unknown as Raw, false);
        expect(deepest(s, 'home').name).toBe('Sam Quick');                       // the Thrower
        expect(line(s, 'home').map(p => p.position)).toEqual(['Lineman', 'Lineman', 'Lineman']);
        expect(line(s, 'home').some(p => p.name === 'Pip Dart')).toBe(false);   // the Catcher
        const dw = setUp(dwarfs as unknown as Raw, orcs as unknown as Raw, false);
        expect(deepest(dw, 'home').name).toBe('Olfin');                          // the Runner (Sure Hands)
    });

    it('kicking: big men on the line, Blitzers free behind it', () => {
        const s = setUp(orcs as unknown as Raw, humans as unknown as Raw, true);
        expect(line(s, 'home').map(p => p.name)).toContain('Ugroth');          // the Big Un
        expect(line(s, 'home').some(p => p.position === 'Orc Blitzer')).toBe(false);
        expect(line(s, 'home').some(p => p.position === 'Goblin Lineman')).toBe(false);
    });

    it('a short-handed team keeps three on the line', () => {
        const setup: MatchSetup = { seed: 'short', home: def(skaven as unknown as Raw), away: def(humans as unknown as Raw) };
        let { state: s } = newMatch(setup, [1]);
        s = apply(s, 'home', { t: 'tossChoice', kick: true }, [3, 4]).state;
        for (const id of ['h1', 'h2', 'h3']) s.players[id]!.state = 'ko';
        s = apply(s, 'home', { t: 'setupAuto' }).state;
        expect(fielded(s, 'home')).toHaveLength(4);
        expect(line(s, 'home')).toHaveLength(3);
    });
});

// ── Classic (11-a-side) ────────────────────────────────────────────────
import cDwarfs from '../../shared/src/teams/classic/team-dwarfs.json';
import cHumans from '../../shared/src/teams/classic/team-humans.json';
import cNobility from '../../shared/src/teams/classic/team-imperialnobility.json';
import cOrcs from '../../shared/src/teams/classic/team-orcs.json';
import cSkaven from '../../shared/src/teams/classic/team-skaven.json';

const CLASSIC = [cHumans, cOrcs, cDwarfs, cSkaven, cNobility] as unknown as Raw[];
/** Home wins the toss (coin 1) and kicks; perfect weather (3+4). Classic pitch: lines on rows 13 (home) and 12 (away). */
function classicAt(home: Raw, away: Raw, homeKicks = true): MatchState {
    const setup: MatchSetup = { seed: 'classic', home: def(home), away: def(away), ruleset: 'bb11' };
    let { state } = newMatch(setup, [1]);
    return apply(state, 'home', { t: 'tossChoice', kick: homeKicks }, [3, 4]).state;
}
const cDepth = (p: Player) => (p.team === 'home' ? p.at!.y - 13 : 12 - p.at!.y);

describe('Classic set-up', () => {
    for (const t of CLASSIC) for (const kicks of [true, false]) {
        it(`${t.name} ${kicks ? 'kicking' : 'receiving'}: eleven on, three on the line between the wide zones, ≤2 per wide zone`, () => {
            let s = classicAt(t, CLASSIC.find(x => x !== t)!, kicks);
            const order: Coach[] = kicks ? ['home', 'away'] : ['away', 'home'];
            for (const c of order) {
                s = apply(s, c, { t: 'setupAuto' }).state;
                expect(setupErrors(s, c)).toEqual([]);
                const on = fielded(s, c);
                expect(on).toHaveLength(11);
                expect(on.filter(p => cDepth(p) === 0 && p.at!.x >= 4 && p.at!.x <= 10).length).toBeGreaterThanOrEqual(3);
                expect(on.filter(p => p.at!.x <= 3).length).toBeLessThanOrEqual(2);
                expect(on.filter(p => p.at!.x >= 11).length).toBeLessThanOrEqual(2);
                expect(on.every(p => cDepth(p) >= 0 && cDepth(p) <= 12)).toBe(true);
                s = apply(s, c, { t: 'setupDone' }).state;
            }
        });
    }

    it('players on the line in a wide zone do not count towards the three', () => {
        let s = classicAt(cHumans as unknown as Raw, cOrcs as unknown as Raw);
        s = apply(s, 'home', { t: 'setupAuto' }).state;
        // move the line's middle man out to the wide zone, still on row 13
        const mid = fielded(s, 'home').find(p => p.at!.y === 13 && p.at!.x === 7)!;
        s = apply(s, 'home', { t: 'setupMove', player: mid.id, to: { x: 1, y: 13 } }).state;
        expect(setupErrors(s, 'home')).toContain('At least 3 on the line of scrimmage, between the wide zones.');
    });

    it('three in one wide zone is too many; the kick must land in the other half', () => {
        let s = classicAt(cSkaven as unknown as Raw, cHumans as unknown as Raw);
        s = apply(s, 'home', { t: 'setupAuto' }).state;
        const back = fielded(s, 'home').filter(p => p.at!.x >= 4 && p.at!.x <= 10 && p.at!.y > 13).slice(0, 2);
        s = apply(s, 'home', { t: 'setupMove', player: back[0]!.id, to: { x: 0, y: 20 } }).state;
        s = apply(s, 'home', { t: 'setupMove', player: back[1]!.id, to: { x: 1, y: 20 } }).state;
        expect(setupErrors(s, 'home')).toContain('No more than 2 in the left wide zone.');
        s = apply(s, 'home', { t: 'setupAuto' }).state;
        s = apply(s, 'home', { t: 'setupDone' }).state;
        s = apply(s, 'away', { t: 'setupAuto' }).state;
        s = apply(s, 'away', { t: 'setupDone' }).state;
        const kicks = legalActions(s, 'home').filter(a => a.t === 'kick') as { t: 'kick'; to: { x: number; y: number } }[];
        expect(kicks.length).toBe(15 * 13);                       // the receiving half: rows 0–12
        expect(kicks.every(k => k.to.y <= 12)).toBe(true);
    });

    it('eight turns a half', () => {
        const s = classicAt(cHumans as unknown as Raw, cOrcs as unknown as Raw);
        expect(rulesOf(s).turnsPerHalf).toBe(8);
        expect(rulesOf(s).cols * rulesOf(s).rows).toBe(15 * 26);
    });
});

describe('kicking formations', () => {
    const all = [...TEAMS.map(t => ['bb7', t] as const), ...CLASSIC.map(t => ['bb11', t] as const)];
    for (const [ruleset, t] of all) {
        it(`${t.name} (${ruleset}): biggest man in the middle of the line, hitters behind it, no ball specialists on the wings`, () => {
            let { state: s } = newMatch({ seed: 'kick', home: def(t), away: def(t), ruleset }, [1]);
            s = apply(s, 'home', { t: 'tossChoice', kick: true }, [3, 4]).state;
            s = apply(s, 'home', { t: 'setupAuto' }).state;
            expect(setupErrors(s, 'home')).toEqual([]);
            const R = rulesOf(s), mid = Math.floor(R.cols / 2);
            const on = fielded(s, 'home');
            const line = on.filter(p => p.at!.y === R.los.home);
            const centre = line.find(p => p.at!.x === mid)!;
            expect(centre.st).toBe(Math.max(...line.map(p => p.st)));
            // the wings of the second row: never a thrower, catcher, runner or Stunty player
            const wings = on.filter(p => p.at!.y === R.los.home + 2 && Math.abs(p.at!.x - mid) >= 3);
            expect(wings).toHaveLength(2);
            for (const w of wings) expect(!w.skills.includes('Block') && w.skills.some(k => ['Pass', 'Catch', 'Sure Hands', 'Stunty'].includes(k)), `${w.name} on a wing`).toBe(false);
            // any Blitzer on the pitch stands in the row just behind the line or on its wings, not deep
            for (const b of on.filter(p => /Blitzer/.test(p.position))) expect(b.at!.y - R.los.home, `${b.name} too deep`).toBeLessThanOrEqual(2);
        });
    }
});

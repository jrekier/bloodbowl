// The default formations: legal for every practice team, and each player where his role belongs.
import { describe, expect, it } from 'vitest';
import { apply, newMatch, setupErrors, type Coach, type MatchSetup, type MatchState, type Player, type TeamDef } from '../src/index.js';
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

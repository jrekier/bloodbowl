// How a team likes to play is read off its players and only tilts the formula every team shares.
import { describe, expect, it } from 'vitest';
import { apply, awaiting, newMatch, RULES_VERSION, viewFor, type MatchState } from '@bb/rules';
import { rosterByKey, ROSTERS, toTeamDef } from '../../shared/src/rosters.js';
import { Bot, characterOf, PLAIN, raceOf } from '../src/index.js';
import { botBrain, playGame } from './harness.js';

const match = (home: string, away: string) => newMatch({ seed: 'c', home: toTeamDef(rosterByKey(home)!), away: toTeamDef(rosterByKey(away)!), ruleset: 'bb7', rules: RULES_VERSION }).state;

describe('team character', () => {
    it('knows each practice team by its players', () => {
        for (const r of ROSTERS) expect(raceOf(match(r.key, 'humans'), 'home'), r.name).toBe(r.race);
    });

    it('elves like the air and open ground, Orcs like hitting, Humans take it as it comes', () => {
        const elves = characterOf(match('elvenunion', 'orcs'), 'home'), orcs = characterOf(match('elvenunion', 'orcs'), 'away');
        expect(elves.air).toBeGreaterThan(orcs.air);
        expect(elves.hurry).toBeGreaterThan(orcs.hurry);
        expect(elves.clear).toBeGreaterThan(orcs.clear);
        expect(orcs.hit).toBeGreaterThan(elves.hit);
        expect(characterOf(match('humans', 'orcs'), 'home')).toBe(PLAIN);
    });

    it('each lines up its own way: Orcs shoulder to shoulder, elves out wide, Humans as the book says', () => {
        const spread = (home: string) => {
            let s = match(home, 'humans'); const b = { home: new Bot('home', 1), away: new Bot('away', 2) };
            for (let i = 0; i < 200; i++) {
                const w = awaiting(s)!, a = b[w.coach].decide(viewFor(s, w.coach) as MatchState);
                if (a.t === 'setupDone' && w.coach === 'home') { const x = Object.values(s.players).filter(p => p.team === 'home' && p.at).map(p => p.at!.x); expect(x.length).toBe(7); return Math.max(...x) - Math.min(...x); }
                s = apply(s, w.coach, a).state;
            }
            throw new Error('never set up');
        };
        expect(spread('orcs')).toBe(4); expect(spread('humans')).toBe(6); expect(spread('elvenunion')).toBe(8);
    });

    it('the elf practice team plays whole games', () => {
        const e = toTeamDef(rosterByKey('elvenunion')!), o = toTeamDef(rosterByKey('orcs')!);
        for (const [h, a] of [[e, o], [o, e]] as const) expect(playGame('hawks', h, a, { home: botBrain('home', 1), away: botBrain('away', 2) }, 30000, 'bb7', RULES_VERSION).finished).toBe(true);
    }, 60_000);
});

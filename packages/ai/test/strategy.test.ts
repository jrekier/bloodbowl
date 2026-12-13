import { newMatch } from '@bb/rules';
import { describe, expect, it } from 'vitest';
import { passOdds } from '../src/ev.js';
import { costOf, replyChance, roleOf, worths } from '../src/strategy.js';
import { def, TEAMS } from './harness.js';

const skaven = TEAMS.find(t => t.name === 'Vermintide')!, dwarfs = TEAMS.find(t => t.name === 'Grudgebearers')!;

describe('what players are worth and what they are for', () => {
    const { state } = newMatch({ seed: 'w', home: def(skaven), away: def(dwarfs), ruleset: 'bb7' });
    const ps = Object.values(state.players);
    const by = (pos: string) => ps.find(p => p.position === pos)!;
    const w = worths(state);

    it('prices players from the race list, earned skills on top', () => {
        expect(costOf(by('Skaven Clanrat'))).toBe(50000);
        expect(costOf(by('Gutter Runner'))).toBe(85000);
        expect(costOf({ ...by('Skaven Clanrat'), skills: [...by('Skaven Clanrat').skills, 'Block'] })).toBe(70000);
    });

    it('linemen are the ones to spend; ball players and stars are not', () => {
        expect(roleOf(by('Skaven Clanrat'))).toBe('line');
        expect(roleOf(by('Gutter Runner'))).toBe('runner');
        expect(roleOf(by('Skaven Thrower'))).toBe('handler');
        expect(w.get(by('Skaven Clanrat').id)!.rel).toBeLessThan(0.8);
        expect(w.get(by('Gutter Runner').id)!.rel).toBeGreaterThan(1.1);
    });

    it('worth is relative to the team: the Dwarfs risk their linemen before their runner', () => {
        expect(w.get(by('Dwarf Lineman').id)!.rel).toBeLessThan(w.get(by('Dwarf Runner').id)!.rel);
    });

    it('a touchdown early leaves them time to answer; on the last turns it does not', () => {
        expect(replyChance(state, 0)).toBe(0);
        expect(replyChance(state, 1)).toBeLessThan(0.1);
        expect(replyChance(state, 4)).toBeGreaterThan(replyChance(state, 2));
    });
});

describe('pass odds', () => {
    it('add up, and an open short pass from a thrower is likely to be caught', () => {
        const { state } = newMatch({ seed: 'p', home: def(skaven), away: def(dwarfs), ruleset: 'bb7' });
        const s = structuredClone(state);
        const home = Object.values(s.players).filter(p => p.team === 'home');
        const thrower = home.find(p => p.position === 'Skaven Thrower')!, runner = home.find(p => p.position === 'Gutter Runner')!;
        for (const p of Object.values(s.players)) p.at = null;
        thrower.at = { x: 5, y: 10 }; thrower.state = 'standing';
        runner.at = { x: 5, y: 7 }; runner.state = 'standing';
        const o = passOdds(s, thrower.id, runner.at)!;
        expect(o.intercepted).toBe(0);
        expect(o.complete + o.intercepted + o.loose).toBeCloseTo(1, 6);
        expect(o.complete).toBeGreaterThan(0.75);
    });
});

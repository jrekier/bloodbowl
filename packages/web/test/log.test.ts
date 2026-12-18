// The log draws a d6 wherever a line says "rolled N" (LogText.tsx). Every event that carries a d6 must say so, and
// rolls on other dice (D8 bounce, D16 casualty, D3) must not, or they'd be drawn as a d6.
import { describe, expect, it } from 'vitest';
import { newMatch, type GameEvent } from '@bb/rules';
import { describe as line, describeAll } from '../src/text';

const { state: s } = newMatch({
    seed: 'log', ruleset: 'bb7',
    home: { name: 'Home', rerolls: 1, players: [{ name: 'Aldo', position: 'Lineman', ma: 6, st: 3, ag: 3, pa: 4, av: 9 }] },
    away: { name: 'Away', rerolls: 1, players: [{ name: 'Grukk', position: 'Lineman', ma: 5, st: 3, ag: 3, pa: 4, av: 10 }] },
}, [1], { quickStart: true });
const text = (ev: GameEvent) => line(ev, s)?.text ?? '';
const d6s = (t: string) => [...t.matchAll(/[Rr]olled (\d+)/g)].map(m => +m[1]!);

describe('every d6 in the log is drawn as a die', () => {
    const cases: [GameEvent, number[]][] = [
        [{ e: 'roll', test: 'dodge', player: 'h1', die: 4, target: 3, mod: 0, ok: true }, [4]],
        [{ e: 'pass', player: 'h1', to: { x: 1, y: 1 }, range: 'Quick', die: 5, target: 3, result: 'accurate' }, [5]],
        [{ e: 'intercept', player: 'a1', die: 2, target: 6, ok: false }, [2]],
        [{ e: 'throwMate', player: 'h1', missile: 'a1', to: { x: 1, y: 1 }, die: 6, target: 4, result: 'superb' }, [6]],
        [{ e: 'trait', player: 'h1', trait: 'Loner', die: 3, target: 4, ok: false }, [3]],
        [{ e: 'argue', player: 'h1', die: 6, ok: true } as GameEvent, [6]],
        [{ e: 'argue', player: 'h1', die: 1, ok: false } as GameEvent, [1]],
        [{ e: 'bribe', player: 'h1', die: 4, ok: true } as GameEvent, [4]],
        [{ e: 'bribe', player: 'h1', die: 1, ok: false } as GameEvent, [1]],
        [{ e: 'alwaysHungry', player: 'h1', die: 3, missile: 'a1' }, [3]],
        [{ e: 'alwaysHungry', player: 'h1', die: 1, eatDie: 4, eaten: false, missile: 'a1' }, [1, 4]],
        [{ e: 'alwaysHungry', player: 'h1', die: 1, eatDie: 1, eaten: true, missile: 'a1' }, [1, 1]],
        [{ e: 'koRecovery', player: 'h1', die: 3, ok: true, mod: 1 }, [3]],
        [{ e: 'regeneration', player: 'h1', die: 5, ok: true }, [5]],
        [{ e: 'breathe', player: 'h1', target: 'a1', die: 4, mod: -1, result: 'none' }, [4]],
        [{ e: 'vomit', player: 'h1', target: 'a1', die: 2, ok: true }, [2]],
        [{ e: 'explosion', at: { x: 1, y: 1 }, hit: ['a1'], missed: ['h1'], dice: [5, 2] }, [5, 2]],
        [{ e: 'explosion', at: { x: 1, y: 1 }, hit: ['a1', 'h1'], missed: [], dice: [4] }, [4]],
        [{ e: 'roll', test: 'dodge', player: 'h1', die: 2, target: 5, mod: 0, ok: false, bonus: { skill: 'Break Tackle', amount: 2, used: false } }, [2]],
        [{ e: 'roll', test: 'dodge', player: 'h1', die: 3, target: 5, mod: 0, ok: true, bonus: { skill: 'Break Tackle', amount: 2, used: true } }, [3]],
        // skills and inducements put the d6 in their detail
        [{ e: 'skill', player: 'h1', skill: 'Pro', detail: 'rolled 4 — reroll' }, [4]],
    ];
    for (const [ev, dice] of cases)
        it(`${ev.e}${'die' in ev ? ` (${ev.die})` : ''}`, () => expect(d6s(text(ev))).toEqual(dice));

    it('the explosion names who was hit full on and who rolled what', () => {
        expect(text({ e: 'explosion', at: { x: 1, y: 1 }, hit: ['a1', 'h1'], missed: [], dice: [4] }))
            .toBe('BOOM! The bomb goes off: Grukk takes it full on; Aldo rolled 4 (hit).');
    });

    it('D8s, the kick distance and casualties are drawn tokens, not words', () => {
        expect(text({ e: 'ballBounce', from: { x: 1, y: 1 }, to: { x: 1, y: 2 }, die: 7 })).toBe('Ball bounces {d8:7}.');
        // the lower of two d6 counts: the higher is drawn faded (on a tie, the second)
        expect(text({ e: 'kick', kicker: 'home', aim: { x: 1, y: 1 }, spot: { x: 1, y: 4 }, dir: 8, dist: 3, d6s: [6, 3] }))
            .toBe('The kick scatters 3 squares {d8:8} {d6:6~}{d6:3}.');
        expect(text({ e: 'kick', kicker: 'home', aim: { x: 1, y: 1 }, spot: { x: 1, y: 3 }, dir: 8, dist: 2, d6s: [2, 2] })).toContain('{d6:2}{d6:2~}');
        expect(text({ e: 'casualty', player: 'h1', result: 'dead', die: 16 })).toBe('Aldo: {cas:dead}');
        // classic apothecary: both rolls, the one not kept faded
        expect(text({ e: 'apothecary', player: 'h1', result: 'cas', die: 16, first: 'si', second: 'dead', now: 'si' })).toBe('Apothecary: Aldo {cas:si} {cas:dead~}');
        expect(text({ e: 'apothecary', player: 'h1', result: 'cas', die: 4, first: 'dead', second: 'bh', now: 'reserve' }))
            .toBe('Apothecary: Aldo {cas:dead~} {cas:bh} — back to the reserves.');
        expect(text({ e: 'apothecary', player: 'h1', result: 'cas' })).toBe('Apothecary: Aldo back to the reserves.');
    });

    it('lines that only repeat a neighbour are folded in', () => {
        const all = describeAll([
            { e: 'weather', weather: 'Perfect Conditions' },
            { e: 'kickoffEvent', event: 'Changing Weather', dice: [4, 4], detail: 'It stays Perfect Conditions. The ball drifts further in the air.', drift: [1, 2, 3] },
            { e: 'ballBounce', from: { x: 1, y: 1 }, to: { x: 0, y: 1 }, die: 4 },
            { e: 'touchback' },
        ], s).map(l => l.text);
        expect(all).toEqual([
            'Kick-off: Changing Weather (4+4). It stays Perfect Conditions. The ball drifts further in the air. {d8:1}{d8:2}{d8:3}',
            'Ball bounces {d8:4} — touchback!',
        ]);
    });

    it('other dice are not written as "rolled", so they are not drawn as a d6', () => {
        expect(d6s(text({ e: 'ballBounce', die: 7 } as GameEvent))).toEqual([]);
        expect(d6s(text({ e: 'casualty', player: 'h1', result: 'sh', die: 12 }))).toEqual([]);
        expect(d6s(text({ e: 'heat', die: 2, players: [] }))).toEqual([]);
    });
});

describe('rules named in the log can be opened', () => {
    const rules = (ev: GameEvent) => line(ev, s)?.rules ?? [];
    it('names the rule behind a roll, its re-roll and its bonus, in reading order', () => {
        expect(rules({ e: 'roll', test: 'dodge', player: 'h1', die: 4, target: 3, mod: 0, ok: true, reroll: 'Dodge' }))
            .toEqual([['Dodge', 'Dodging'], ['Dodge', 'Dodge']]);
        expect(rules({ e: 'roll', test: 'rush', player: 'h1', die: 2, target: 2, mod: 0, ok: true, reroll: 'team' })).toEqual([['Rush', 'Rush']]);
        expect(rules({ e: 'roll', test: 'dodge', player: 'h1', die: 3, target: 5, mod: 0, ok: true, bonus: { skill: 'Break Tackle', amount: 2, used: true } }))
            .toEqual([['Dodge', 'Dodging'], ['Break Tackle', 'Break Tackle']]);
    });
    it('names skills, traits, special actions and the weather', () => {
        expect(rules({ e: 'skill', player: 'h1', skill: 'Pro', detail: 'rolled 4 — reroll' })).toEqual([['Pro', 'Pro']]);
        expect(rules({ e: 'trait', player: 'h1', trait: 'Loner', die: 3, target: 4, ok: false })).toEqual([['Loner', 'Loner']]);
        expect(rules({ e: 'stab', player: 'h1', target: 'a1' })).toEqual([['stabs', 'Stab']]);
        expect(rules({ e: 'weather', weather: 'Pouring Rain' })).toEqual([['Pouring Rain', 'Pouring Rain']]);
    });
});

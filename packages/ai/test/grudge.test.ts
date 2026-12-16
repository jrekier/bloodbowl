// The training match: Trash Pandas (Skaven) against the Kneecap Smashers (Dwarfs, Bribery and Corruption, a
// Deathroller, Sneaky Git, Lone Fouler) with a purse of Bribes. Whole games, bot against bot, must run to full time
// through the referee prompts and the Secret Weapon's end-of-drive Bribes.
import { describe, expect, it } from 'vitest';
import { apply, awaiting, newMatch, type GameEvent, type MatchState } from '@bb/rules';
import kneecap from '../../shared/src/teams/league/kneecap-smashers.json';
import pandas from '../../shared/src/teams/league/trash-pandas.json';
import { Bot } from '../src/index.js';
import { def } from './harness.js';

function game(seed: string) {
    const home = def(pandas as never);
    const away = { ...def(kneecap as never), specialRules: ["Brawlin' Brutes", 'Bribery and Corruption'], bribes: 5 };
    let { state } = newMatch({ seed, ruleset: 'bb7', home, away });
    const bots = { home: new Bot('home', 1), away: new Bot('away', 2) };
    const events: GameEvent[] = [];
    for (let n = 0; n < 6000; n++) {
        const w = awaiting(state);
        if (!w) break;
        const r = apply(state, w.coach, bots[w.coach].decide(state));
        state = r.state; events.push(...r.events);
    }
    return { state: state as MatchState, events };
}

describe('Trash Pandas against the Kneecap Smashers', () => {
    it('plays to full time, the Dwarfs fouling and bribing', () => {
        let fouls = 0, bribes = 0, swBribes = 0;
        for (const seed of ['grudge-1', 'grudge-2', 'grudge-3']) {
            const { state, events } = game(seed);
            expect(state.status).toBe('over');
            fouls += events.filter(e => e.e === 'foul').length;
            bribes += events.filter(e => e.e === 'bribe').length;
            swBribes += events.filter(e => e.e === 'bribe' && e.secretWeapon).length;
        }
        expect(fouls).toBeGreaterThan(0);
        expect(bribes).toBeGreaterThan(0);
        expect(swBribes).toBeGreaterThan(0);
    }, 240_000);
});

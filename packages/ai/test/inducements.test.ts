// Whole games with every inducement bought, both formats: bot against bot, and random coaches (who try every action,
// Desperate Measures, spells and all). They must reach full time, and replay to the same state.
import { describe, expect, it } from 'vitest';
import { apply, awaiting, newMatch, replay, type Action, type Coach, type LoggedAction, type MatchSetup, type RulesetId, type TeamDef } from '@bb/rules';
import { Bot } from '../src/index.js';
import { CLASSIC_TEAMS, def, randomBrain, TEAMS, type Brain } from './harness.js';

const everything = (ruleset: RulesetId): TeamDef['inducements'] => ruleset === 'bb11'
    ? { prayers: 3, cheerleaders: 2, assistantCoaches: 2, mascot: 1, weatherMage: 1, kegs: 2, extraTraining: 1, wanderingApothecaries: 2, chef: 1, biasedReferee: 1, bugman: 1, wizard: 1 }
    : { prayers: 2, cheerleaders: 2, assistantCoaches: 2, kegs: 2, extraTraining: 1, wanderingApothecaries: 1, chef: 1, desperateMeasures: 5 };

function game(seed: string, ruleset: RulesetId, brains: (c: Coach) => Brain) {
    const teams = ruleset === 'bb11' ? CLASSIC_TEAMS : TEAMS;
    const home = { ...def(teams[0]!), inducements: everything(ruleset), bribes: 2, journeyman: { name: 'J', position: 'Lineman', ma: 6, st: 3, ag: 3, pa: 4, av: 9 } };
    const away = { ...def(teams[1]!), inducements: everything(ruleset), bribes: 1 };
    const setup: MatchSetup = { seed, home, away, ruleset };
    let { state } = newMatch(setup);
    const log: LoggedAction[] = [];
    const b = { home: brains('home'), away: brains('away') };
    for (let n = 0; n < 20000; n++) {
        const w = awaiting(state);
        if (!w) break;
        const action: Action = b[w.coach].decide(state);
        state = apply(state, w.coach, action).state;
        log.push({ coach: w.coach, action });
    }
    return { state, setup, log };
}

describe('every inducement, whole games', () => {
    for (const ruleset of ['bb7', 'bb11'] as RulesetId[]) {
        it(`${ruleset}: bot against bot reaches full time`, () => {
            for (const seed of ['i1', 'i2']) {
                const { state } = game(`${ruleset}-${seed}`, ruleset, c => new Bot(c, seed.length));
                expect(state.status).toBe('over');
            }
        }, 120_000);
        it(`${ruleset}: random coaches reach full time, and the game replays the same`, () => {
            for (const seed of ['r1', 'r2', 'r3', 'r4']) {
                const { state, setup, log } = game(`${ruleset}-${seed}`, ruleset, c => randomBrain(c, seed.charCodeAt(1) * (c === 'home' ? 7 : 13)));
                expect(state.status).toBe('over');
                expect(JSON.stringify(replay(setup, log))).toBe(JSON.stringify(state));
            }
        }, 120_000);
    }
});

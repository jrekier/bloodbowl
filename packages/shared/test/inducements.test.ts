import { describe, expect, it } from 'vitest';
import { autoPicks, inducementList, mercCost, pettyCash, picksCost, withInducements, type Picks } from '../src/index.js';

const keys = (r: 'bb7' | 'bb11', race: string, specialRules?: string[]) => inducementList(r, { race, specialRules }).map(d => d.key);

describe('the inducement lists', () => {
    it('Classic (BB2025): the common list, prices from the book and FAQ', () => {
        const l = inducementList('bb11', { race: 'humans' });
        expect(keys('bb11', 'humans')).toEqual(['prayers', 'assistantCoaches', 'cheerleaders', 'mascot', 'weatherMage', 'kegs', 'bribes', 'extraTraining',
            'wanderingApothecaries', 'chef', 'biasedReferee', 'bugman', 'mercenaries', 'wizard']);
        expect(l.find(d => d.key === 'prayers')).toMatchObject({ max: 3, cost: 25_000 });
        expect(l.find(d => d.key === 'bribes')).toMatchObject({ max: 3, cost: 100_000 });
        expect(l.find(d => d.key === 'chef')).toMatchObject({ cost: 300_000 });
    });
    it('Sevens (Spike! Journal 22): its own shorter list, its own prices', () => {
        expect(keys('bb7', 'orcs')).toEqual(['cheerleaders', 'assistantCoaches', 'kegs', 'prayers', 'extraTraining', 'bribes', 'wanderingApothecaries', 'chef', 'desperateMeasures']);
        const l = inducementList('bb7', { race: 'orcs' });
        expect(l.find(d => d.key === 'extraTraining')).toMatchObject({ max: 6, cost: 125_000 });
        expect(l.find(d => d.key === 'prayers')).toMatchObject({ max: 2, cost: 5_000 });
    });
    it('team special rules open up or cheapen some', () => {
        const dwarfs = inducementList('bb11', { race: 'dwarfs' });
        expect(dwarfs.find(d => d.key === 'bribes')).toMatchObject({ max: 6, cost: 50_000, because: 'Bribery and Corruption' });
        expect(dwarfs.find(d => d.key === 'biasedReferee')).toMatchObject({ cost: 80_000 });
        expect(inducementList('bb7', { race: 'dwarfs' }).find(d => d.key === 'bribes')).toMatchObject({ max: 2, cost: 50_000 });
        expect(keys('bb11', 'necromantic', ['Master of Undeath'])).toContain('mortuaryAssistant');
        expect(keys('bb11', 'necromantic', ['Master of Undeath'])).not.toContain('wanderingApothecaries');
        expect(keys('bb11', 'snotling', ['Low Cost Linemen'])).toContain('riotousRookies');
    });
});

describe('buying', () => {
    const list = inducementList('bb11', { race: 'humans' });
    const picks: Picks = { n: { bribes: 1, prayers: 2, extraTraining: 1 }, mercs: [{ pos: 'Blitzer', skill: 'Dodge' }] };
    it('costs add up, Mercenaries at their price + 30,000 (+50,000 for a skill)', () => {
        expect(mercCost(85_000, 'Dodge')).toBe(165_000);
        expect(picksCost(list, picks, 'humans')).toBe(100_000 + 50_000 + 100_000 + 165_000);
    });
    it('go into the TeamDef: Bribes, the rest as inducements, Mercenaries as players with Loner (4+)', () => {
        const def = withInducements({ name: 'T', rerolls: 2, players: [] }, list, picks, 'humans');
        expect(def.bribes).toBe(1);
        expect(def.inducements).toEqual({ prayers: 2, extraTraining: 1 });
        expect(def.players[0]).toMatchObject({ position: 'Blitzer', loner: 4, mercenary: true });
        expect(def.players[0]!.skills).toEqual(['Block', 'Tackle', 'Loner', 'Dodge']);
    });
    it('petty cash: the difference, what the favourite spent, and up to 50,000 of the underdog\'s treasury', () => {
        expect(pettyCash({ home: 900_000, away: 1_000_000 }, { home: 80_000, away: 40_000 }, 30_000)).toEqual({ home: 180_000, away: 40_000, underdog: 'home' });
        expect(pettyCash({ home: 900_000, away: 900_000 }, {}).underdog).toBeNull();
    });
    it('the computer shops within its purse', () => {
        const p = autoPicks(list, 260_000);
        expect(picksCost(list, p, 'humans')).toBeLessThanOrEqual(260_000);
        expect(p.n.extraTraining).toBe(2);
    });
});

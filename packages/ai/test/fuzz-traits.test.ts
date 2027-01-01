// Any legal move, whatever it is: players loaded with every trait at random, both formats, played by dice. Nothing may
// throw, leave a coach with no move, or put two players in one square; and the match survives JSON at every step.
import { describe, expect, it } from 'vitest';
import { apply, awaiting, legalActions, newMatch, RULES_VERSION, type MatchSetup } from '@bb/rules';
import { SKILLS_IN_PLAY } from '../../shared/src/races.js';

const EXTRA = ['Drunkard', 'Pick-me-up', 'Bloodlust (2+)', 'Bloodlust (3+)', 'Hypnotic Gaze', 'Fumblerooski', 'Hail Mary Pass', 'My Ball', 'Cloud Burster',
    'Trickster', 'Ball & Chain', 'Chainsaw', 'Swoop', 'Monstrous Mouth', 'Squig Rage', 'Squig Restraint', 'Plague Ridden', 'Tentacles', 'Leader', 'Bullseye', 'Lethal Flight', 'Pile Driver', 'Quick Foul', 'Saboteur', 'Violent Innovator'];

describe('every trait at once', () => {
    it('random matches run to the end of their budget without a hitch', () => {
        const met = new Map<string, number>();
        const all = [...new Set([...SKILLS_IN_PLAY, ...EXTRA])];
        for (let g = 0; g < 60; g++) {
            let n = 3000 + g * 7919;
            const rnd = (k: number) => { n = (Math.imul(n, 1103515245) + 12345) >>> 0; return Math.floor((n / 2 ** 32) * k); };
            const team = (name: string) => ({
                name, rerolls: 3, apothecary: g % 2 === 0, specialRules: ['Masters of Undeath'],
                journeyman: { name: 'J', position: 'Thrall Lineman', ma: 6, st: 3, ag: 3, pa: 4, av: 8, skills: [] },
                players: Array.from({ length: 11 }, (_, i) => ({
                    name: `${name}${i}`, position: i % 3 ? 'Thrall Lineman' : 'Vampire Blitzer', ma: 4 + rnd(5), st: 2 + rnd(4), ag: 2 + rnd(3), pa: 2 + rnd(4), av: 8 + rnd(3),
                    skills: [...new Set([...(i === 0 ? ['Throw Team-Mate'] : i === 1 ? ['Right Stuff', 'Swoop'] : i === 2 ? ['Fumblerooski'] : []), ...Array.from({ length: 3 }, () => all[rnd(all.length)]!), EXTRA[rnd(EXTRA.length)]!, EXTRA[rnd(EXTRA.length)]!])],
                })),
            });
            const setup: MatchSetup = { seed: `fuzz3-${g}`, home: team('H'), away: team('A'), ruleset: g % 4 === 3 ? 'bb11' : 'bb7', rules: RULES_VERSION };
            let { state } = newMatch(setup);
            for (let i = 0; i < 1500 && state.status === 'play'; i++) {
                const w = awaiting(state);
                expect(w, `game ${g} step ${i}: nobody to act`).not.toBeNull();
                const acts = legalActions(state, w!.coach);
                expect(acts.length, `game ${g} step ${i}: ${w!.prompt}`).toBeGreaterThan(0);
                // ends of turns less often, so things happen; set-ups by the button
                const auto = acts.find(a => a.t === 'setupAuto'), done = acts.find(a => a.t === 'setupDone');
                // the new moves for choice, when there are any
                const odd = acts.filter(x => ['gaze', 'saw', 'chomp', 'chain', 'bite', 'leaveBall', 'swoop', 'trickster', 'pileDriver', 'saboteur', 'throwMate', 'toMove'].includes(x.t) || (x.t === 'throw' && x.hail)
                    || (x.t === 'activate' && ['gaze', 'chain', 'block', 'ttm', 'pass'].includes(x.as)));
                const rest = acts.filter(a => a.t !== 'endTurn' && a.t !== 'cancelActivation');
                const a = w!.prompt === 'setup' ? (i % 2 && done ? done : auto ?? done ?? acts[rnd(acts.length)]!) : odd.length && rnd(3) === 0 ? odd[rnd(odd.length)]! : rest.length && rnd(12) ? rest[rnd(rest.length)]! : acts[rnd(acts.length)]!;
                const r = apply(JSON.parse(JSON.stringify(state)), w!.coach, a);
                state = r.state;
                for (const e of r.events) { const k = e.e === 'skill' ? e.skill : e.e === 'roll' && e.trait ? e.trait : e.e === 'raised' ? (e.plague ? 'plague' : 'undead') : e.e; met.set(k, (met.get(k) ?? 0) + 1); }
                const seen = new Set<string>();
                for (const p of Object.values(state.players)) if (p.at) {
                    const k = `${p.at.x},${p.at.y}`;
                    expect(seen.has(k), `game ${g} step ${i} after ${JSON.stringify(a)}: two players on ${k}`).toBe(false);
                    seen.add(k);
                }
                if (state.ball.carrier) expect(state.players[state.ball.carrier]!.at, `game ${g} step ${i} after ${JSON.stringify(a)}: a carrier off the pitch`).toEqual(state.ball.at);
            }
        }
        // …and the new rules did come up
        for (const k of ['Pick-me-up', 'Bloodlust', 'bite', 'gaze', 'Fumblerooski', 'Trickster', 'chain', 'saw', 'Swoop', 'chomp', 'Squig Rage', 'tentacles', 'lashOut', 'Leader', 'Bullseye', 'Pile Driver', 'Saboteur'])
            expect(met.get(k) ?? 0, k).toBeGreaterThan(0);
        if (process.env.FUZZ) console.log(JSON.stringify([...met].sort((a, b) => b[1] - a[1])));
    }, 120_000);
});

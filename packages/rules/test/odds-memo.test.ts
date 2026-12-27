// Block odds are remembered by what they depend on (odds.ts, oddsKey): asked in any order, two blocks that differ in a
// skill, the chooser or the ball must not get each other's answer.
import { expect, it } from 'vitest';
import { blockOdds, faceOutcome, faceValue } from '../src/odds.js';
import type { BlockFace, Coach, Player } from '../src/types.js';

const FACES: BlockFace[] = ['ATT_DOWN', 'BOTH_DOWN', 'PUSH', 'PUSH', 'STUMBLE', 'POW'];
const pl = (id: string, team: Coach, skills: string[]) => ({ id, team, skills }) as unknown as Player;
const sets = (k: string[]) => k.reduce<string[][]>((a, s) => [...a, ...a.map(x => [...x, s])], [[]]);

it('two dice, every mix of the skills that matter', () => {
    for (const as of sets(['Block', 'Wrestle', 'Tackle'])) for (const ds of sets(['Block', 'Wrestle', 'Dodge']))
        for (const chooser of ['home', 'away'] as const) for (const carrier of ['a', 'd', null]) {
            const a = pl('a', 'home', as), d = pl('d', 'away', ds);
            let down = 0, fall = 0, ev = 0;
            for (const f of FACES) for (const g of FACES) {
                const v = [faceValue(f, a, d, carrier), faceValue(g, a, d, carrier)];
                const best = chooser === 'home' ? Math.max(...v) : Math.min(...v);
                const o = faceOutcome(v[0] === best ? f : g, a, d);
                down += o.defDown ? 1 : 0; fall += o.attDown ? 1 : 0; ev += best;
            }
            const got = blockOdds(a, d, 2, chooser, carrier);
            expect(got.pDefDown).toBeCloseTo(down / 36, 10);
            expect(got.pAttDown).toBeCloseTo(fall / 36, 10);
            expect(got.ev).toBeCloseTo(ev / 36, 10);
        }
});

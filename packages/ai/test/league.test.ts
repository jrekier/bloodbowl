// The league teams whose team rules came in with the 2025 rosters (Swarming, Bombardier, Masters of Undeath, Team
// Captain): bot against bot, to the end, under the current rules.
import { describe, expect, it } from 'vitest';
import { RULES_VERSION } from '@bb/rules';
import { rosterByKey, toTeamDef } from '../../shared/src/rosters.js';
import { botBrain, playGame } from './harness.js';

describe('league teams, bot v bot', () => {
    it('Kaboom Kompany (Swarming, bombs) and The Jackson Seven (Masters of Undeath) play whole games', () => {
        const k = toTeamDef(rosterByKey('kaboom-kompany')!), j = toTeamDef(rosterByKey('jackson-seven')!), e = toTeamDef(rosterByKey('emirettes')!);
        for (const [i, [h, a]] of ([[k, j], [j, k], [k, e], [e, j]] as const).entries()) {
            const r = playGame(`league-${i}`, h, a, { home: botBrain('home', i), away: botBrain('away', i + 9) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);
});

import { describe, expect, it } from 'vitest';
import { changes } from '../src/stats';
import { LEAGUE_ROSTERS, leagueRostersFor, rosterByKey, ROSTERS, rostersFor, toTeamDef } from '../src/rosters';

describe('league teams', () => {
    it('are kept apart from the stock practice teams', () => {
        expect(LEAGUE_ROSTERS.map(r => r.key)).toEqual([
            'kneecap-smashers', 'trash-pandas', 'hashuts-hazelnuts', 'kaboom-kompany', 'emirettes', 'jackson-seven', 'khorne-ychons', 'inherited-wealth',
        ]);
        expect(ROSTERS.some(r => r.key === 'kneecap-smashers')).toBe(false);
        expect(rostersFor('bb7')).toBe(ROSTERS);
        expect(leagueRostersFor('bb7')).toBe(LEAGUE_ROSTERS);
        expect(leagueRostersFor('bb11')).toEqual([]);
        expect(rosterByKey('trash-pandas')?.name).toBe('Trash Pandas');   // older matches still find them by key
    });

    it('get their positions’ looks when the file has no sprites, team-mates taking turns', () => {
        const dwarfs = rosterByKey('kneecap-smashers')!;
        expect(dwarfs.players.every(p => p.sprite?.sheet)).toBe(true);
        const linemen = dwarfs.players.filter(p => p.pos === 'Dwarf Lineman').map(p => JSON.stringify(p.sprite));
        expect(new Set(linemen).size).toBe(linemen.length);
    });

    it('play with their experience: injuries and gained skills as on the sheet', () => {
        const dwarfs = rosterByKey('kneecap-smashers')!;
        const grimnir = dwarfs.players.find(p => p.name === 'Grimnir')!;
        expect(changes(dwarfs.race, grimnir.pos, grimnir).trend.ma).toBe(-1);
        expect(toTeamDef(dwarfs).specialRules).toContain('Bribery and Corruption');
        expect(toTeamDef(dwarfs).players.find(p => p.name === 'Bardak')!.skills).toContain('Lone Fouler');
    });

    it('every league team plays: Sevens-sized, real positions or profiles, sensible numbers', () => {
        for (const r of LEAGUE_ROSTERS) {
            const d = toTeamDef(r);
            expect(d.players.length, r.name).toBeGreaterThanOrEqual(6);
            expect(d.players.length, r.name).toBeLessThanOrEqual(11);
            for (const p of r.players) {
                const c = changes(r.race, p.pos, p, r.profiles?.[p.pos]);
                expect(c.base, `${r.name}: ${p.name} (${p.pos})`).not.toBeNull();
                expect(p.sprite?.sheet, p.name).toBeTruthy();
            }
        }
    });

    it('a race the app has no roster for still shows injuries and gained skills, and carries its own team rules', () => {
        const snots = rosterByKey('kaboom-kompany')!;
        const jinx = snots.players.find(p => p.name === 'Jinx')!;
        expect(changes(snots.race, jinx.pos, jinx, snots.profiles?.[jinx.pos]).extra).toEqual(['Cannoneer']);
        expect(toTeamDef(snots).specialRules).toContain('Bribery and Corruption');
        const necro = rosterByKey('jackson-seven')!;
        const bone = necro.players.find(p => p.name === 'Bone Jovi')!;
        expect(changes(necro.race, bone.pos, bone, necro.profiles?.[bone.pos]).trend.ma).toBe(-1);
        expect(snots.players.find(p => p.name === 'Waaaaaagon')!.sprite.sheet).toBe('/assets/sprites/snotling.gif');   // its own Pump Wagon
    });
});

describe('league sprites', () => {
    it('the four new races wear their own sheets, and every sheet exists', async () => {
        const { existsSync } = await import('node:fs');
        const own = { 'hashuts-hazelnuts': 'chaosdwarf', 'kaboom-kompany': 'snotling', 'jackson-seven': 'necromantic', 'khorne-ychons': 'khorne' } as const;
        for (const [key, race] of Object.entries(own))
            for (const p of rosterByKey(key)!.players) expect(p.sprite.sheet, `${key}: ${p.name}`).toBe(`/assets/sprites/${race}.gif`);
        for (const r of LEAGUE_ROSTERS) for (const p of r.players)
            expect(existsSync(new URL(`../../web/public${p.sprite.sheet}`, import.meta.url)), p.sprite.sheet).toBe(true);
    });

    it('team-mates of a position wear different figures where the sheet has several', () => {
        const zombies = rosterByKey('jackson-seven')!.players.filter(p => p.pos === 'Zombie Lineman').map(p => p.sprite.base.y);
        expect(new Set(zombies).size).toBe(zombies.length);
    });
});

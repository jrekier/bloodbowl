import { describe, expect, it } from 'vitest';
import { changes } from '../src/stats';
import { lineUp } from '@bb/rules';
import { RACES } from '../src/races';
import { CLASSIC_ROSTERS, LEAGUE_ROSTERS, leagueRostersFor, rosterByKey, ROSTERS, rostersFor, toTeamDef } from '../src/rosters';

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
        // Grimnir is the ★ Veteran: his MA −1 comes with the role, it isn't an injury
        expect(grimnir.veteran).toBe(true);
        expect(changes(dwarfs.race, grimnir.pos, grimnir).trend.ma).toBe(0);
        expect(toTeamDef(dwarfs).players.find(p => p.name === 'Grimnir')!.veteran).toBe(true);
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

    it('the league sheets agree with the race rosters (Chaos Dwarf, Snotling, Necromantic Horror, Khorne)', () => {
        for (const r of LEAGUE_ROSTERS) {
            for (const [pos, pr] of Object.entries(r.profiles ?? {})) {
                const d = RACES[r.race]?.positions.find(x => x.pos === pos);
                expect(d, `${r.name}: ${pos}`).toBeDefined();
                expect([d!.ma, d!.st, d!.ag, d!.pa, d!.av], `${r.name}: ${pos}`).toEqual([pr.ma, pr.st, pr.ag, pr.pa, pr.av]);
                expect(d!.skills.map(k => (k === 'Loner' ? 'Loner' : k)).sort(), `${r.name}: ${pos}`).toEqual([...pr.skills].sort());
                // Low Cost Linemen: the sheet shows the Snotling Lineman's value as 0
                if (pr.cost !== undefined && !(pr.lineman && r.specialRules?.includes('Low Cost Linemen'))) expect(d!.cost, `${r.name}: ${pos}`).toBe(pr.cost);
                expect(!!d!.lineman, `${r.name}: ${pos}`).toBe(!!pr.lineman);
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
        expect(bone.veteran).toBe(true);
        expect(changes(necro.race, bone.pos, bone, necro.profiles?.[bone.pos]).trend.ma).toBe(0);
        expect(snots.players.find(p => p.name === 'Waaaaaagon')!.sprite.sheet).toBe('/assets/sprites/snotling.gif');   // its own Pump Wagon
    });
});

describe('journeymen and Veterans', () => {
    it('every team brings a free Lineman template for when it is short, its race’s or its own profile', () => {
        for (const r of LEAGUE_ROSTERS) {
            if (r.key === 'kaboom-kompany' || r.key === 'jackson-seven' || r.key === 'khorne-ychons' || r.key === 'hashuts-hazelnuts' || RACES[r.race])
                expect(toTeamDef(r).journeyman?.position, r.name).toBeTruthy();
        }
        expect(toTeamDef(rosterByKey('kneecap-smashers')!).journeyman).toMatchObject({ position: 'Dwarf Lineman', ma: 4, st: 3 });
        expect(toTeamDef(rosterByKey('jackson-seven')!).journeyman?.position).toBe('Zombie Lineman');
    });

    it('the short teams line up seven: Kneecap Smashers and the Emirettes get a journeyman', () => {
        for (const key of ['kneecap-smashers', 'emirettes']) {
            const ps = lineUp(toTeamDef(rosterByKey(key)!), 'bb7');
            expect(ps.length, key).toBe(7);
            expect(ps[6]).toMatchObject({ journeyman: true, loner: 5 });
            expect(ps[6]!.skills).toContain('Loner');
        }
        expect(lineUp(toTeamDef(rosterByKey('kneecap-smashers')!), 'bb7-v1').length).toBe(6);   // old replays are untouched
    });

    it('one Veteran per team on the sheets, and Loner (3+) on the Emirettes’ Ogre', () => {
        for (const r of LEAGUE_ROSTERS) expect(r.players.filter(p => p.veteran).length, r.name).toBeLessThanOrEqual(1);
        expect(rosterByKey('emirettes')!.players.find(p => p.name === 'Ruk Bloodbreath')!.loner).toBe(3);
        expect(toTeamDef(rosterByKey('emirettes')!).players.find(p => p.name === 'Ruk Bloodbreath')!.loner).toBe(3);
    });

    it('the practice teams name their Veteran too', () => {
        for (const r of ROSTERS) expect(r.players.filter(p => p.veteran).length, r.name).toBe(1);
        for (const r of CLASSIC_ROSTERS) expect(r.players.filter(p => p.veteran).length, r.name).toBe(0);   // Classic has no Veteran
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

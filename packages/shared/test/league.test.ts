import { describe, expect, it } from 'vitest';
import { changes } from '../src/stats';
import { LEAGUE_ROSTERS, leagueRostersFor, rosterByKey, ROSTERS, rostersFor, toTeamDef } from '../src/rosters';

describe('league teams', () => {
    it('are kept apart from the stock practice teams', () => {
        expect(LEAGUE_ROSTERS.map(r => r.key)).toEqual(['kneecap-smashers', 'trash-pandas']);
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
});

// Rosters as the Designer's Commentary of November 2026 leaves them (Bretonnians, the Goblin Lineman).
import { describe, expect, it } from 'vitest';
import { journeymanPosition, RACES, raceLeague, SKILLS, SKILLS_IN_PLAY } from '../src/races';
import { inducementList } from '../src/inducements';

describe('Bretonnians (after the 9 Dec 2026 update)', () => {
    const b = RACES.bretonnian!;
    const pos = (n: string) => b.positions.find(p => p.pos === n)!;
    it('Grail Knight ST 4 at 100,000; Knight Catcher with Hit and Run at 90,000', () => {
        expect(pos('Grail Knight')).toMatchObject({ ma: 7, st: 4, ag: 3, pa: 4, av: 10, cost: 100_000, limit: 2, skills: ['Block', 'Dauntless', 'Steady Footing'] });
        expect(pos('Bretonnian Knight Catcher')).toMatchObject({ ma: 7, st: 3, cost: 90_000, skills: ['Catch', 'Dauntless', 'Hit and Run', 'Nerves of Steel'] });
        expect(pos('Bretonnian Knight Thrower')).toMatchObject({ pa: 3, cost: 80_000, skills: ['Dauntless', 'Nerves of Steel', 'Pass'] });
        expect(pos('Bretonnian Squire')).toMatchObject({ lineman: true, limit: 16, cost: 50_000, av: 8, skills: ['Wrestle'] });
    });
    it('every position has its looks from the sheet, and every skill is known and in play', () => {
        for (const p of b.positions) {
            expect(p.sprites.length, p.pos).toBeGreaterThan(0);
            for (const sp of p.sprites) expect(sp.sheet).toBe('/assets/sprites/bretonnian.png');
            for (const k of p.skills) { expect(SKILLS, k).toContain(k); expect(SKILLS_IN_PLAY.has(k), k).toBe(true); }
        }
    });
});

it('the Orc Goblin Lineman passes on 4+', () => {
    expect(RACES.orcs!.positions.find(p => p.pos === 'Goblin Lineman')!.pa).toBe(4);
});

describe('Shambling Undead', () => {
    const u = RACES.undead!;
    const pos = (n: string) => u.positions.find(p => p.pos === n)!;
    it('the BB2025 roster (untouched by the Nov 2026 commentary)', () => {
        expect(pos('Zombie Lineman')).toMatchObject({ lineman: true, limit: 16, cost: 40_000, ma: 4, st: 3, ag: 4, pa: 6, av: 9, skills: ['Eye Gouge', 'Regeneration', 'Unsteady'] });
        expect(pos('Skeleton Lineman')).toMatchObject({ lineman: true, limit: 16, cost: 40_000, ma: 5, av: 8, skills: ['Regeneration', 'Thick Skull'] });
        expect(pos('Ghoul Runner')).toMatchObject({ limit: 2, cost: 75_000, ma: 7, ag: 3, pa: 3, av: 8, skills: ['Dodge', 'Regeneration'] });
        expect(pos('Wight Blitzer')).toMatchObject({ limit: 2, cost: 95_000, ma: 6, pa: 5, av: 9, skills: ['Block', 'Regeneration', 'Tackle', 'Thick Skull'] });
        expect(pos('Mummy')).toMatchObject({ limit: 2, cost: 125_000, ma: 3, st: 5, ag: 5, pa: 6, av: 10, skills: ['Mighty Blow', 'Regeneration'] });
        expect(u.specialRules).toEqual(['Masters of Undeath']);
        expect(u.noApothecary).toBe(true);
        expect(raceLeague('undead')).toBe('Sylvanian Spotlight');
    });
    it('the dead rise as Zombies, and journeymen are Zombies', () => {
        expect(journeymanPosition('undead')!.pos).toBe('Zombie Lineman');
    });
    it('every position has a look, and every skill is in play', () => {
        for (const p of u.positions) {
            expect(p.sprites.length, p.pos).toBeGreaterThan(0);
            for (const k of p.skills) expect(SKILLS_IN_PLAY.has(k), k).toBe(true);
        }
        expect(pos('Mummy').sprites[0]!.sheet).toBe('/assets/sprites/undead.png');
    });
});

describe('Wood Elves', () => {
    const w = RACES.woodelf!;
    const pos = (n: string) => w.positions.find(p => p.pos === n)!;
    it('the BB2025 roster', () => {
        expect(pos('Wood Elf Lineman')).toMatchObject({ lineman: true, limit: 16, cost: 65_000, ma: 7, st: 3, ag: 2, pa: 3, av: 8, skills: [] });
        expect(pos('Wood Elf Thrower')).toMatchObject({ limit: 2, cost: 85_000, pa: 2, skills: ['Pass', 'Safe Pair of Hands'] });
        expect(pos('Wood Elf Catcher')).toMatchObject({ limit: 2, cost: 90_000, ma: 8, st: 2, skills: ['Catch', 'Dodge', 'Sprint'] });
        expect(pos('Wardancer')).toMatchObject({ limit: 2, cost: 130_000, ma: 8, skills: ['Block', 'Dodge', 'Leap'] });
        expect(pos('Loren Forest Treeman')).toMatchObject({ limit: 1, cost: 120_000, ma: 2, st: 6, ag: 5, pa: 5, av: 11,
            skills: ['Loner', 'Mighty Blow', 'Stand Firm', 'Strong Arm', 'Take Root', 'Thick Skull', 'Throw Team-Mate'] });
        expect(w.specialRules).toEqual([]);
        expect(raceLeague('woodelf')).toBe('Elven Kingdoms League');
    });
    it('every position has a look, and every skill is known and in play', () => {
        for (const p of w.positions) {
            expect(p.sprites.length, p.pos).toBeGreaterThan(0);
            for (const k of p.skills) { expect(SKILLS, k).toContain(k); expect(SKILLS_IN_PLAY.has(k), k).toBe(true); }
        }
        expect(pos('Loren Forest Treeman').sprites[0]!.sheet).toBe('/assets/sprites/halfling.png');
    });
});

describe('Halflings', () => {
    const h = RACES.halflings!;
    const pos = (n: string) => h.positions.find(p => p.pos === n)!;
    it('the BB2025 roster (no change in the Nov 2026 commentary: its Hopeful and Treeman errata are for the Old World Alliance)', () => {
        expect(pos('Halfling Hopeful')).toMatchObject({ lineman: true, limit: 16, cost: 30_000, ma: 5, st: 2, ag: 3, pa: 4, av: 7, skills: ['Dodge', 'Right Stuff', 'Stunty'] });
        expect(pos('Halfling Hefty')).toMatchObject({ limit: 2, cost: 50_000, pa: 3, av: 8, skills: ['Dodge', 'Fend', 'Stunty'] });
        expect(pos('Halfling Catcher')).toMatchObject({ limit: 2, cost: 55_000, skills: ['Catch', 'Dodge', 'Right Stuff', 'Sprint', 'Stunty'] });
        expect(pos('Altern Forest Treeman')).toMatchObject({ limit: 2, cost: 120_000, ma: 2, st: 6, ag: 5, pa: 5, av: 11,
            skills: ['Mighty Blow', 'Stand Firm', 'Strong Arm', 'Take Root', 'Thick Skull', 'Throw Team-Mate', 'Timmm-ber!'] });
        expect(pos('Altern Forest Treeman').skills).not.toContain('Loner');
        expect(raceLeague('halflings')).toBe('Halfling Thimble Cup');
        expect(journeymanPosition('halflings')!.pos).toBe('Halfling Hopeful');
    });
    it('every position has a look from the sheet, and every skill is known and in play', () => {
        for (const p of h.positions) {
            expect(p.sprites.length, p.pos).toBeGreaterThan(0);
            for (const sp of p.sprites) expect(sp.sheet).toBe('/assets/sprites/halfling.png');
            for (const k of p.skills) { expect(SKILLS, k).toContain(k); expect(SKILLS_IN_PLAY.has(k), k).toBe(true); }
        }
    });
    it('their Master Chef costs 100,000 (300,000 for anyone else)', () => {
        const chef = (race: string) => inducementList('bb11', { race, specialRules: [] }).find(i => i.key === 'chef')!.cost;
        expect(chef('halflings')).toBe(100_000);
        expect(chef('humans')).toBe(300_000);
    });
});

describe('Lizardmen', () => {
    const l = RACES.lizardmen!;
    const pos = (n: string) => l.positions.find(p => p.pos === n)!;
    it('the BB2025 roster (untouched by the Nov 2026 commentary)', () => {
        expect(pos('Skink Lineman')).toMatchObject({ lineman: true, limit: 16, cost: 60_000, ma: 8, st: 2, ag: 3, pa: 4, av: 8, skills: ['Dodge', 'Stunty'] });
        expect(pos('Chameleon Skink')).toMatchObject({ limit: 2, cost: 70_000, ma: 7, pa: 3, skills: ['Dodge', 'On the Ball', 'Shadowing', 'Stunty'] });
        expect(pos('Saurus Blocker')).toMatchObject({ limit: 6, cost: 90_000, ma: 6, st: 4, ag: 5, pa: 6, av: 10, skills: ['Juggernaut', 'Unsteady'] });
        expect(pos('Kroxigor')).toMatchObject({ limit: 1, cost: 140_000, st: 5, pa: 6, skills: ['Bone Head', 'Loner', 'Mighty Blow', 'Prehensile Tail', 'Thick Skull'] });
        expect(l.specialRules).toEqual([]);
        expect(raceLeague('lizardmen')).toBe('Lustrian Superleague');
    });
    it('every position has a look from the sheet, and every skill is known and in play', () => {
        for (const p of l.positions) {
            expect(p.sprites.length, p.pos).toBeGreaterThan(0);
            for (const sp of p.sprites) expect(sp.sheet).toBe('/assets/sprites/lizardmen.png');
            for (const k of p.skills) { expect(SKILLS, k).toContain(k); expect(SKILLS_IN_PLAY.has(k), k).toBe(true); }
        }
    });
});

describe('Amazons', () => {
    const am = RACES.amazon!;
    const pos = (n: string) => am.positions.find(p => p.pos === n)!;
    it('the BB2025 roster (untouched by the Nov 2026 commentary)', () => {
        expect(pos('Eagle Warrior')).toMatchObject({ lineman: true, limit: 16, cost: 50_000, ma: 6, st: 3, ag: 3, pa: 4, av: 8, skills: ['Dodge'] });
        expect(pos('Python Warrior')).toMatchObject({ limit: 2, cost: 80_000, pa: 3, skills: ['Dodge', 'On the Ball', 'Pass', 'Safe Pass'] });
        expect(pos('Piranha Warrior')).toMatchObject({ limit: 2, cost: 90_000, ma: 7, skills: ['Dodge', 'Hit and Run', 'Jump Up'] });
        expect(pos('Jaguar Warrior')).toMatchObject({ limit: 2, cost: 110_000, st: 4, av: 9, skills: ['Defensive', 'Dodge'] });
        expect(raceLeague('amazon')).toBe('Lustrian Superleague');
    });
    it('every position has a look from the sheet, and every skill is known and in play', () => {
        for (const p of am.positions) {
            expect(p.sprites.length, p.pos).toBeGreaterThan(0);
            for (const sp of p.sprites) expect(sp.sheet).toBe('/assets/sprites/amazon.png');
            for (const k of p.skills) { expect(SKILLS, k).toContain(k); expect(SKILLS_IN_PLAY.has(k), k).toBe(true); }
        }
    });
});

describe('Black Orcs', () => {
    const b = RACES.blackorc!;
    const pos = (n: string) => b.positions.find(p => p.pos === n)!;
    it('the BB2025 roster (untouched by the Nov 2026 commentary)', () => {
        expect(pos('Goblin Bruiser')).toMatchObject({ lineman: true, limit: 16, cost: 45_000, ma: 6, st: 2, ag: 3, pa: 4, av: 8, skills: ['Dodge', 'Right Stuff', 'Stunty', 'Thick Skull'] });
        expect(pos('Black Orc')).toMatchObject({ limit: 6, cost: 90_000, ma: 4, st: 4, ag: 4, pa: 5, av: 10, skills: ['Brawler', 'Grab'] });
        expect(pos('Trained Troll')).toMatchObject({ limit: 1, cost: 115_000, st: 5,
            skills: ['Always Hungry', 'Mighty Blow', 'Projectile Vomit', 'Really Stupid', 'Regeneration', 'Throw Team-Mate'] });
        expect(pos('Trained Troll').skills).not.toContain('Loner');
        expect(b.specialRules).toEqual(['Bribery and Corruption', "Brawlin' Brutes"]);
        expect(raceLeague('blackorc')).toBe('Badlands Brawl');
    });
    it('every position has a look from their own sheet, and every skill is known and in play', () => {
        for (const p of b.positions) {
            expect(p.sprites.length, p.pos).toBeGreaterThan(0);
            for (const sp of p.sprites) expect(sp.sheet).toBe('/assets/sprites/blackorc.png');
            for (const k of p.skills) { expect(SKILLS, k).toContain(k); expect(SKILLS_IN_PLAY.has(k), k).toBe(true); }
        }
    });
    it('Bribery and Corruption: bribes at 50,000', () => {
        const bribe = inducementList('bb11', { race: 'blackorc', specialRules: b.specialRules }).find(i => i.key === 'bribes');
        expect(bribe?.cost).toBe(50_000);
    });
});

describe('Chaos Chosen', () => {
    const c = RACES.chaoschosen!;
    const pos = (n: string) => c.positions.find(p => p.pos === n)!;
    it('the BB2025 roster (untouched by the Nov 2026 commentary)', () => {
        expect(pos('Beastman Lineman')).toMatchObject({ lineman: true, limit: 16, cost: 55_000, ma: 6, st: 3, ag: 3, pa: 3, av: 9, skills: ['Horns', 'Thick Skull'] });
        expect(pos('Chaos Chosen')).toMatchObject({ limit: 4, cost: 100_000, ma: 5, st: 4, pa: 5, av: 10, skills: ['Arm Bar'] });
        expect(pos('Chaos Troll')).toMatchObject({ bigGuy: true, cost: 115_000, skills: ['Always Hungry', 'Loner', 'Mighty Blow', 'Projectile Vomit', 'Really Stupid', 'Regeneration', 'Throw Team-Mate'] });
        expect(pos('Chaos Ogre')).toMatchObject({ bigGuy: true, cost: 140_000, skills: ['Bone Head', 'Loner', 'Mighty Blow', 'Thick Skull', 'Throw Team-Mate'] });
        expect(pos('Minotaur')).toMatchObject({ bigGuy: true, cost: 150_000, ma: 5, pa: 6, av: 9, skills: ['Frenzy', 'Horns', 'Loner', 'Mighty Blow', 'Thick Skull', 'Unchannelled Fury'] });
        expect(c.bigGuys).toBe(1);
        expect(c.specialRules).toEqual(['Favoured of...']);
        expect(raceLeague('chaoschosen')).toBe('Chaos Clash');
    });
    it('every position has a look, and every skill is known and in play', () => {
        for (const p of c.positions) {
            expect(p.sprites.length, p.pos).toBeGreaterThan(0);
            for (const k of p.skills) { expect(SKILLS, k).toContain(k); expect(SKILLS_IN_PLAY.has(k), k).toBe(true); }
        }
        expect(pos('Minotaur').sprites[0]!.sheet).toBe('/assets/sprites/chaoschosen.png');
    });
});

describe('Chaos Renegades', () => {
    const c = RACES.chaosrenegade!;
    const pos = (n: string) => c.positions.find(p => p.pos === n)!;
    it('the BB2025 roster, with the Ogre as the Nov 2025 and Nov 2026 errata leave him', () => {
        expect(pos('Renegade Lineman')).toMatchObject({ lineman: true, limit: 16, cost: 50_000, ma: 6, st: 3, ag: 3, pa: 4, av: 9, skills: ['Animosity'] });
        expect(pos('Renegade Goblin')).toMatchObject({ limit: 1, cost: 40_000, st: 2, av: 8, skills: ['Animosity', 'Dodge', 'Right Stuff', 'Stunty'] });
        expect(pos('Renegade Human Thrower')).toMatchObject({ cost: 75_000, pa: 3, skills: ['Animosity', 'Pass', 'Sure Hands'] });
        expect(pos('Renegade Dark Elf')).toMatchObject({ cost: 65_000, ag: 2, pa: 3 });
        expect(pos('Renegade Ogre')).toMatchObject({ bigGuy: true, cost: 140_000, loner: 3, skills: ['Bone Head', 'Loner', 'Mighty Blow', 'Thick Skull', 'Throw Team-Mate'] });
        expect(c.positions.filter(p => p.bigGuy).map(p => p.pos)).toEqual(['Renegade Troll', 'Renegade Ogre', 'Renegade Minotaur', 'Renegade Rat Ogre']);
        expect(c.positions.filter(p => p.bigGuy && p.pos !== 'Renegade Ogre').every(p => p.loner === undefined)).toBe(true);
        expect(c.bigGuys).toBe(3);
        expect(c.specialRules).toEqual(['Favoured of...']);
        expect(raceLeague('chaosrenegade')).toBe('Chaos Clash');
    });
    it('every position has a look, and every skill is known and in play', () => {
        for (const p of c.positions) {
            expect(p.sprites.length, p.pos).toBeGreaterThan(0);
            for (const k of p.skills) { expect(SKILLS, k).toContain(k); expect(SKILLS_IN_PLAY.has(k), k).toBe(true); }
        }
        expect(pos('Renegade Lineman').sprites).toHaveLength(5);
        expect(pos('Renegade Rat Ogre').sprites[0]!.sheet).toBe('/assets/sprites/skaven.gif');
    });
});

describe('Dark Elves', () => {
    const c = RACES.darkelf!;
    const pos = (n: string) => c.positions.find(p => p.pos === n)!;
    it('the BB2025 roster (no change in the Nov 2026 commentary)', () => {
        expect(pos('Dark Elf Lineman')).toMatchObject({ lineman: true, limit: 16, cost: 65_000, ma: 6, st: 3, ag: 2, pa: 3, av: 9, skills: [] });
        expect(pos('Dark Elf Runner')).toMatchObject({ limit: 2, cost: 80_000, ma: 7, av: 8, skills: ['Dump-off', 'Punt'] });
        expect(pos('Dark Elf Assassin')).toMatchObject({ limit: 2, cost: 90_000, pa: 4, av: 8, skills: ['Hit and Run', 'Shadowing', 'Stab'] });
        expect(pos('Dark Elf Blitzer')).toMatchObject({ limit: 2, cost: 105_000, av: 9, skills: ['Block'] });
        expect(pos('Witch Elf')).toMatchObject({ limit: 2, cost: 110_000, pa: 4, av: 8, skills: ['Dodge', 'Frenzy', 'Jump Up'] });
        expect(c.specialRules).toEqual([]);
        expect(raceLeague('darkelf')).toBe('Elven Kingdoms League');
    });
    it('every position has a look, and every skill is known and in play', () => {
        for (const p of c.positions) {
            expect(p.sprites.length, p.pos).toBeGreaterThan(0);
            for (const k of p.skills) { expect(SKILLS, k).toContain(k); expect(SKILLS_IN_PLAY.has(k), k).toBe(true); }
            expect(p.sprites.every(s => s.sheet === '/assets/sprites/darkelf.png')).toBe(true);
        }
    });
});

describe('Old World Alliance', () => {
    const c = RACES.oldworldalliance!;
    const pos = (n: string) => c.positions.find(p => p.pos === n)!;
    it('the BB2025 roster with the Nov 2026 commentary (Halfling Hopeful 0-3, Treeman Loner 4+)', () => {
        expect(pos('Human Lineman')).toMatchObject({ lineman: true, limit: 16, cost: 50_000, ma: 6, st: 3, ag: 3, pa: 4, av: 9, skills: [] });
        expect(pos('Halfling Hopeful')).toMatchObject({ lineman: true, limit: 3, cost: 30_000, ma: 5, st: 2, av: 7, skills: ['Dodge', 'Right Stuff', 'Stunty'] });
        expect(pos('Dwarf Lineman')).toMatchObject({ lineman: true, limit: 3, cost: 70_000, ma: 4, ag: 4, pa: 5, av: 10, skills: ['Block', 'Defensive', 'Thick Skull'] });
        expect(pos('Human Catcher')).toMatchObject({ limit: 1, cost: 75_000, ma: 8, av: 8, skills: ['Catch', 'Dodge'] });
        expect(pos('Human Thrower')).toMatchObject({ limit: 1, cost: 75_000, pa: 3, skills: ['Pass', 'Sure Hands'] });
        expect(pos('Dwarf Runner')).toMatchObject({ limit: 1, cost: 80_000, ma: 6, ag: 3, skills: ['Sprint', 'Sure Hands', 'Thick Skull'] });
        expect(pos('Human Blitzer')).toMatchObject({ limit: 1, cost: 85_000, ma: 7, skills: ['Block', 'Tackle'] });
        expect(pos('Dwarf Blitzer')).toMatchObject({ limit: 1, cost: 100_000, ma: 5, pa: 4, av: 10, skills: ['Block', 'Diving Tackle', 'Tackle', 'Thick Skull'] });
        expect(pos('Troll Slayer')).toMatchObject({ limit: 1, cost: 95_000, av: 9, skills: ['Block', 'Dauntless', 'Frenzy', 'Hatred (Troll)', 'Thick Skull'] });
        expect(pos('Ogre')).toMatchObject({ bigGuy: true, loner: 3, limit: 1, cost: 140_000, st: 5 });
        expect(pos('Altern Forest Treeman')).toMatchObject({ bigGuy: true, limit: 1, cost: 120_000, ma: 2, st: 6, av: 11 });
        expect(pos('Altern Forest Treeman').loner).toBeUndefined();
        expect(pos('Altern Forest Treeman').skills).toContain('Loner');
        expect(c.bigGuys).toBe(1);
        expect(c.specialRules).toEqual([]);
        expect(raceLeague('oldworldalliance')).toBe('Old World Classic');
    });
    it('every position has a look, and every skill is known and in play', () => {
        for (const p of c.positions) {
            expect(p.sprites.length, p.pos).toBeGreaterThan(0);
            for (const k of p.skills) { expect(SKILLS, k).toContain(k); expect(SKILLS_IN_PLAY.has(k), k).toBe(true); }
        }
        expect(pos('Human Lineman').sprites).toHaveLength(6);
        expect(pos('Altern Forest Treeman').sprites[0]!.sheet).toBe('/assets/sprites/halfling.png');
        expect(pos('Altern Forest Treeman').sprites).toHaveLength(1);   // Tourplay's look: leafy head, ball in hand
        expect(pos('Human Catcher').sprites[0]!.base.y).toBe(193);          // the one with the ball raised
        expect(pos('Human Thrower').sprites[0]!.base.y).toBe(166);
    });
});

describe('Ogres', () => {
    it('Loner (3+) for the Ogres of the Humans, Imperial Nobility, Old World Alliance and Chaos Renegades; 4+ for the Chaos Chosen one (bloodbowlbase, Nov 2026)', () => {
        const ogre = (race: string, pos: string) => RACES[race]!.positions.find(p => p.pos === pos)!;
        for (const [race, pos] of [['humans', 'Ogre'], ['imperialnobility', 'Ogre'], ['oldworldalliance', 'Ogre'], ['chaosrenegade', 'Renegade Ogre']] as const)
            expect(ogre(race, pos).loner, race).toBe(3);
        expect(ogre('chaoschosen', 'Chaos Ogre').loner).toBeUndefined();
        expect(ogre('chaoschosen', 'Chaos Ogre').skills).toContain('Loner');
    });
});

describe('Ogres (the team)', () => {
    const c = RACES.ogre!;
    const pos = (n: string) => c.positions.find(p => p.pos === n)!;
    it('the BB2025 roster', () => {
        expect(pos('Gnoblar Lineman')).toMatchObject({ lineman: true, limit: 16, cost: 15_000, ma: 5, st: 1, ag: 3, pa: 4, av: 6, skills: ['Dodge', 'Right Stuff', 'Side Step', 'Stunty', 'Titchy'] });
        expect(pos('Ogre Blocker')).toMatchObject({ limit: 5, cost: 140_000, ma: 5, st: 5, ag: 4, pa: 5, av: 10, skills: ['Bone Head', 'Mighty Blow', 'Thick Skull', 'Throw Team-Mate'] });
        expect(pos('Ogre Runt Punter')).toMatchObject({ limit: 1, cost: 145_000, pa: 4, skills: ['Bone Head', 'Kick Team-Mate', 'Mighty Blow', 'Thick Skull'] });
        expect(c.positions.every(p => !p.skills.includes('Loner') && p.loner === undefined && !p.bigGuy)).toBe(true);
        expect(c.bigGuys).toBeUndefined();
        expect(c.noApothecary).toBeUndefined();
        expect(c.specialRules).toEqual(["Brawlin' Brutes", 'Low Cost Linemen']);
        expect(raceLeague('ogre')).toBe('Badlands Brawl');
    });
    it('every position has a look, and every skill is known and in play', () => {
        for (const p of c.positions) {
            expect(p.sprites.length, p.pos).toBeGreaterThan(0);
            for (const k of p.skills) { expect(SKILLS, k).toContain(k); expect(SKILLS_IN_PLAY.has(k), k).toBe(true); }
            expect(p.sprites.every(s => s.sheet === '/assets/sprites/ogre.png')).toBe(true);
        }
        expect(pos('Gnoblar Lineman').sprites).toHaveLength(24);
        expect(pos('Ogre Blocker').sprites).toHaveLength(12);
    });
});

describe('Underworld Denizens', () => {
    const c = RACES.underworld!;
    const pos = (n: string) => c.positions.find(p => p.pos === n)!;
    it('the BB2025 roster', () => {
        expect(pos('Goblin Lineman')).toMatchObject({ lineman: true, limit: 16, cost: 40_000, ma: 6, st: 2, ag: 3, pa: 4, av: 8, skills: ['Dodge', 'Right Stuff', 'Stunty'] });
        expect(pos('Snotling Lineman')).toMatchObject({ lineman: true, limit: 6, cost: 15_000, ma: 5, st: 1, av: 6, skills: ['Dodge', 'Insignificant', 'Right Stuff', 'Side Step', 'Stunty', 'Titchy'] });
        expect(pos('Skaven Clanrat')).toMatchObject({ lineman: true, limit: 3, cost: 50_000, ma: 7, av: 8, skills: ['Animosity (Goblin)'] });
        expect(pos('Skaven Thrower')).toMatchObject({ limit: 1, cost: 80_000, pa: 2, skills: ['Animosity (Goblin)', 'Pass', 'Sure Hands'] });
        expect(pos('Gutter Runner')).toMatchObject({ limit: 1, cost: 85_000, ma: 9, st: 2, ag: 2, skills: ['Animosity (Goblin)', 'Dodge', 'Stab'] });
        expect(pos('Skaven Blitzer')).toMatchObject({ limit: 1, cost: 90_000, ma: 8, av: 9, skills: ['Animosity (Goblin)', 'Block', 'Strip Ball'] });
        expect(pos('Troll')).toMatchObject({ bigGuy: true, limit: 1, cost: 115_000, ma: 4, st: 5, ag: 5, pa: 5, av: 10 });
        expect(pos('Rat Ogre')).toMatchObject({ bigGuy: true, limit: 1, cost: 150_000, ma: 6, st: 5, ag: 4, pa: 6, av: 9 });
        expect(c.bigGuys).toBe(1);
        expect(c.noApothecary).toBeUndefined();
        expect(c.specialRules).toEqual(['Bribery and Corruption']);
        expect(raceLeague('underworld')).toBe('Underworld Challenge');
        expect(journeymanPosition('underworld')!.pos).toBe('Goblin Lineman');
    });
    it('every position has a look, and every skill is known and in play', () => {
        for (const p of c.positions) {
            expect(p.sprites.length, p.pos).toBeGreaterThan(0);
            for (const k of p.skills) { expect(SKILLS, k).toContain(k); expect(SKILLS_IN_PLAY.has(k), k).toBe(true); }
        }
        expect(pos('Goblin Lineman').sprites).toHaveLength(6);
        expect(pos('Troll').sprites[0]!.sheet).toBe('/assets/sprites/underworld.gif');
    });
});

describe('Tomb Kings', () => {
    const c = RACES.tombkings!;
    const pos = (n: string) => c.positions.find(p => p.pos === n)!;
    it('the BB2025 roster', () => {
        expect(pos('Skeleton Lineman')).toMatchObject({ lineman: true, limit: 16, cost: 40_000, ma: 5, st: 3, ag: 4, pa: 6, av: 8, skills: ['Regeneration', 'Thick Skull'] });
        expect(pos('Tomb Kings Thrower')).toMatchObject({ limit: 2, cost: 65_000, ma: 6, st: 3, ag: 4, pa: 3, av: 9, skills: ['Pass', 'Regeneration', 'Sure Hands', 'Thick Skull'] });
        expect(pos('Tomb Kings Blitzer')).toMatchObject({ limit: 2, cost: 85_000, ma: 6, pa: 5, av: 9, skills: ['Block', 'Regeneration', 'Thick Skull'] });
        expect(pos('Tomb Guardian')).toMatchObject({ limit: 4, cost: 115_000, ma: 4, st: 5, ag: 5, pa: 6, av: 10, skills: ['Brawler', 'Decay', 'Regeneration'] });
        expect(c.noApothecary).toBe(true);
        expect(c.specialRules).toEqual(['Masters of Undeath']);
        expect(raceLeague('tombkings')).toBe('Sylvanian Spotlight');
        expect(journeymanPosition('tombkings')!.pos).toBe('Skeleton Lineman');
    });
    it('every position has a look, and every skill is known and in play', () => {
        for (const p of c.positions) {
            expect(p.sprites.length, p.pos).toBeGreaterThan(0);
            expect(p.sprites.every(s => s.sheet === '/assets/sprites/tombkings.gif')).toBe(true);
            for (const k of p.skills) { expect(SKILLS, k).toContain(k); expect(SKILLS_IN_PLAY.has(k), k).toBe(true); }
        }
    });
});

describe('Slann', () => {
    const c = RACES.slann!;
    const pos = (n: string) => c.positions.find(p => p.pos === n)!;
    it('the NAF roster for BB2025 (Regulations for Tournaments 2026)', () => {
        expect(pos('Slann Lineman')).toMatchObject({ lineman: true, limit: 16, cost: 60_000, ma: 6, st: 3, ag: 3, pa: 4, av: 9, skills: ['Pogo'] });
        expect(pos('Slann Catcher')).toMatchObject({ limit: 2, cost: 80_000, ma: 7, st: 2, ag: 2, pa: 3, av: 8, skills: ['Diving Catch', 'On the Ball', 'Pogo', 'Very Long Legs'] });
        expect(pos('Slann Blitzer')).toMatchObject({ limit: 2, cost: 100_000, ma: 7, st: 3, ag: 3, pa: 4, av: 9, skills: ['Diving Tackle', 'Hit and Run', 'Jump Up', 'Pogo'] });
        expect(pos('Kroxigor')).toMatchObject({ limit: 1, cost: 140_000, ma: 6, st: 5, ag: 5, pa: 6, av: 10, skills: ['Bone Head', 'Loner', 'Mighty Blow', 'Prehensile Tail', 'Thick Skull'] });
        expect(c.noApothecary).toBeUndefined();
        expect(c.specialRules).toEqual([]);
        expect(raceLeague('slann')).toBe('Lustrian Superleague');
    });
    it('every position has a look, and every skill is known and in play', () => {
        for (const p of c.positions) {
            expect(p.sprites.length, p.pos).toBeGreaterThan(0);
            expect(p.sprites.every(s => s.sheet === '/assets/sprites/slann.gif')).toBe(true);
            for (const k of p.skills) { expect(SKILLS, k).toContain(k); expect(SKILLS_IN_PLAY.has(k), k).toBe(true); }
        }
    });
});

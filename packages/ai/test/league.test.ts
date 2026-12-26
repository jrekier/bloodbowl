// The league teams whose team rules came in with the 2025 rosters (Swarming, Bombardier, Masters of Undeath, Team
// Captain): bot against bot, to the end, under the current rules.
import { describe, expect, it } from 'vitest';
import { RULES_VERSION } from '@bb/rules';
import { rosterByKey, toTeamDef } from '../../shared/src/rosters.js';
import { RACES } from '../../shared/src/races.js';
import { botBrain, playGame } from './harness.js';

describe('league teams, bot v bot', () => {
    it('Kaboom Kompany (Swarming, bombs) and The Jackson Seven (Masters of Undeath) play whole games', () => {
        const k = toTeamDef(rosterByKey('kaboom-kompany')!), j = toTeamDef(rosterByKey('jackson-seven')!), e = toTeamDef(rosterByKey('emirettes')!);
        for (const [i, [h, a]] of ([[k, j], [j, k], [k, e], [e, j]] as const).entries()) {
            const r = playGame(`league-${i}`, h, a, { home: botBrain('home', i), away: botBrain('away', i + 9) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('a Bretonnian team (Steady Footing, Hit and Run, Nerves of Steel) plays whole games', () => {
        const pos = (n: string) => RACES.bretonnian!.positions.find(p => p.pos === n)!;
        const pick = ['Grail Knight', 'Grail Knight', 'Bretonnian Knight Catcher', 'Bretonnian Knight Thrower', 'Bretonnian Squire', 'Bretonnian Squire', 'Bretonnian Squire'];
        const brets = { name: 'Brionne Barons', rerolls: 1, players: pick.map((n, i) => { const p = pos(n); return { name: `B${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills] }; }) };
        const k = toTeamDef(rosterByKey('khorne-ychons')!);
        for (const [i, [h, a]] of ([[brets, k], [k, brets]] as const).entries()) {
            const r = playGame(`brets-${i}`, h, a, { home: botBrain('home', i), away: botBrain('away', i + 3) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Shambling Undead (Masters of Undeath, Mummies) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills] }; }) };
        };
        const und = { ...team('undead', 'Grave Diggers', ['Mummy', 'Wight Blitzer', 'Ghoul Runner', 'Ghoul Runner', 'Zombie Lineman', 'Zombie Lineman', 'Skeleton Lineman']),
            specialRules: ['Masters of Undeath'], journeyman: { name: 'Journeyman', position: 'Zombie Lineman', ma: 4, st: 3, ag: 4, pa: 6, av: 9, skills: ['Eye Gouge', 'Regeneration', 'Unsteady'] } };
        const brets = team('bretonnian', 'Brionne Barons', ['Grail Knight', 'Grail Knight', 'Bretonnian Knight Catcher', 'Bretonnian Knight Thrower', 'Bretonnian Squire', 'Bretonnian Squire', 'Bretonnian Squire']);
        for (const [i, [h, a]] of ([[und, brets], [brets, und]] as const).entries()) {
            const r = playGame(`undead-${i}`, h, a, { home: botBrain('home', i + 20), away: botBrain('away', i + 30) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Chaos Chosen (a Minotaur, Arm Bar, Horns) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills] }; }) };
        };
        const chosen = { ...team('chaoschosen', 'Skull Splitters', ['Minotaur', 'Chaos Chosen', 'Chaos Chosen', 'Beastman Lineman', 'Beastman Lineman', 'Beastman Lineman', 'Beastman Lineman']),
            specialRules: ['Favoured of Khorne'] };
        const orcs = { ...team('blackorc', 'Iron Gits', ['Trained Troll', 'Black Orc', 'Black Orc', 'Goblin Bruiser', 'Goblin Bruiser', 'Goblin Bruiser', 'Goblin Bruiser']),
            specialRules: ['Bribery and Corruption', "Brawlin' Brutes"] };
        for (const [i, [h, a]] of ([[chosen, orcs], [orcs, chosen]] as const).entries()) {
            const r = playGame(`chaoschosen-${i}`, h, a, { home: botBrain('home', i + 140), away: botBrain('away', i + 150) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Underworld Denizens (Animosity towards Goblins) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills], ...(p.loner ? { loner: p.loner } : {}) }; }) };
        };
        const ud = { ...team('underworld', 'Warpstone Wanderers', ['Troll', 'Skaven Blitzer', 'Gutter Runner', 'Skaven Thrower', 'Goblin Lineman', 'Goblin Lineman', 'Snotling Lineman']), specialRules: ['Bribery and Corruption'] };
        const humans = { ...team('humans', 'Reikland Rovers', ['Ogre', 'Blitzer', 'Blitzer', 'Catcher', 'Thrower', 'Lineman', 'Lineman']), specialRules: [] };
        for (const [i, [h, a]] of ([[ud, humans], [humans, ud]] as const).entries()) {
            const r = playGame(`underworld-${i}`, h, a, { home: botBrain('home', i + 240), away: botBrain('away', i + 250) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Tomb Kings (Decay, Masters of Undeath) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills], ...(p.loner ? { loner: p.loner } : {}) }; }) };
        };
        const tk = { ...team('tombkings', 'Dust Devils', ['Tomb Guardian', 'Tomb Guardian', 'Tomb Kings Blitzer', 'Tomb Kings Thrower', 'Skeleton Lineman', 'Skeleton Lineman', 'Skeleton Lineman']), specialRules: ['Masters of Undeath'] };
        const ud = { ...team('underworld', 'Warpstone Wanderers', ['Rat Ogre', 'Skaven Blitzer', 'Gutter Runner', 'Skaven Clanrat', 'Goblin Lineman', 'Goblin Lineman', 'Snotling Lineman']), specialRules: ['Bribery and Corruption'] };
        for (const [i, [h, a]] of ([[tk, ud], [ud, tk]] as const).entries()) {
            const r = playGame(`tombkings-${i}`, h, a, { home: botBrain('home', i + 260), away: botBrain('away', i + 270) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Norse (Drunkard, Pick-me-up) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills], ...(p.loner ? { loner: p.loner } : {}) }; }) };
        };
        const us = { ...team('norse', 'Oxstain Raiders', ['Yhetee', 'Ulfwerener', 'Norse Berserker', 'Valkyrie', 'Norse Raider', 'Norse Raider', 'Beer Boar']), specialRules: ['Favoured of Khorne'] };
        const them = { ...team('humans', 'Reikland Rovers', ['Ogre', 'Blitzer', 'Blitzer', 'Catcher', 'Thrower', 'Lineman', 'Lineman']), specialRules: [] };
        for (const [i, [h, a]] of ([[us, them], [them, us]] as const).entries()) {
            const r = playGame(`norse-${i}`, h, a, { home: botBrain('home', i + 300), away: botBrain('away', i + 310) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Vampires (Bloodlust, Hypnotic Gaze) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills], ...(p.loner ? { loner: p.loner } : {}) }; }) };
        };
        const us = { ...team('vampire', 'Drakfang Thirsters', ['Vargheist', 'Vampire Blitzer', 'Vampire Thrower', 'Vampire Runner', 'Thrall Lineman', 'Thrall Lineman', 'Thrall Lineman', 'Thrall Lineman']), specialRules: ['Masters of Undeath'] };
        const them = { ...team('norse', 'Oxstain Raiders', ['Yhetee', 'Ulfwerener', 'Norse Berserker', 'Valkyrie', 'Norse Raider', 'Norse Raider', 'Beer Boar']), specialRules: ['Favoured of Khorne'] };
        for (const [i, [h, a]] of ([[us, them], [them, us]] as const).entries()) {
            const r = playGame(`vampire-${i}`, h, a, { home: botBrain('home', i + 320), away: botBrain('away', i + 330) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Elven Union (Fumblerooski, Hail Mary Pass) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills], ...(p.loner ? { loner: p.loner } : {}) }; }) };
        };
        const us = { ...team('elvenunion', 'Celebrant Hawks', ['Elf Blitzer', 'Elf Blitzer', 'Elf Catcher', 'Elf Thrower', 'Elf Lineman', 'Elf Lineman', 'Elf Lineman']), specialRules: [] };
        const them = { ...team('vampire', 'Drakfang Thirsters', ['Vargheist', 'Vampire Blitzer', 'Vampire Thrower', 'Vampire Runner', 'Thrall Lineman', 'Thrall Lineman', 'Thrall Lineman', 'Thrall Lineman']), specialRules: ['Masters of Undeath'] };
        for (const [i, [h, a]] of ([[us, them], [them, us]] as const).entries()) {
            const r = playGame(`elvenunion-${i}`, h, a, { home: botBrain('home', i + 340), away: botBrain('away', i + 350) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('High Elves (Cloud Burster, My Ball) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills], ...(p.loner ? { loner: p.loner } : {}) }; }) };
        };
        const us = { ...team('highelf', 'Galadrieth Gladiators', ['Dragon Prince', 'Dragon Prince', 'White Lion', 'Phoenix Warrior', 'High Elf Lineman', 'High Elf Lineman', 'High Elf Lineman']), specialRules: [] };
        const them = { ...team('elvenunion', 'Celebrant Hawks', ['Elf Blitzer', 'Elf Blitzer', 'Elf Catcher', 'Elf Thrower', 'Elf Lineman', 'Elf Lineman', 'Elf Lineman']), specialRules: [] };
        for (const [i, [h, a]] of ([[us, them], [them, us]] as const).entries()) {
            const r = playGame(`highelf-${i}`, h, a, { home: botBrain('home', i + 360), away: botBrain('away', i + 370) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Gnomes (Trickster, My Ball) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills], ...(p.loner ? { loner: p.loner } : {}) }; }) };
        };
        const us = { ...team('gnome', 'Glimdwarrow Groundhogs', ['Altern Forest Treeman', 'Gnome Beastmaster', 'Gnome Illusionist', 'Gnome Illusionist', 'Woodland Fox', 'Gnome Lineman', 'Gnome Lineman', 'Gnome Lineman']), specialRules: [] };
        const them = { ...team('highelf', 'Galadrieth Gladiators', ['Dragon Prince', 'Dragon Prince', 'White Lion', 'Phoenix Warrior', 'High Elf Lineman', 'High Elf Lineman', 'High Elf Lineman']), specialRules: [] };
        for (const [i, [h, a]] of ([[us, them], [them, us]] as const).entries()) {
            const r = playGame(`gnome-${i}`, h, a, { home: botBrain('home', i + 380), away: botBrain('away', i + 390) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Goblins (Ball & Chain, Chainsaw, Swoop) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills], ...(p.loner ? { loner: p.loner } : {}) }; }) };
        };
        const us = { ...team('goblin', 'Lowdown Rats', ['Trained Troll', 'Fanatic', 'Looney', 'Doom Diver', '\'Ooligan', 'Pogoer', 'Bomma', 'Goblin Lineman', 'Goblin Lineman']), specialRules: ['Bribery and Corruption'] };
        const them = { ...team('gnome', 'Glimdwarrow Groundhogs', ['Altern Forest Treeman', 'Gnome Beastmaster', 'Gnome Illusionist', 'Gnome Illusionist', 'Woodland Fox', 'Gnome Lineman', 'Gnome Lineman', 'Gnome Lineman']), specialRules: [] };
        for (const [i, [h, a]] of ([[us, them], [them, us]] as const).entries()) {
            const r = playGame(`goblin-${i}`, h, a, { home: botBrain('home', i + 400), away: botBrain('away', i + 410) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Night Goblins (Squig Rage, Monstrous Mouth) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills], ...(p.loner ? { loner: p.loner } : {}) }; }) };
        };
        const us = { ...team('nightgoblin', 'Moonface Meanies', ['Trained Troll', 'Cave Squig', 'Squig Wrangler', 'Squig Hopper', 'Squig Herder', 'Night Goblin Lineman', 'Night Goblin Lineman', 'Night Goblin Lineman']), specialRules: ['Bribery and Corruption'] };
        const them = { ...team('goblin', 'Lowdown Rats', ['Trained Troll', 'Fanatic', 'Looney', 'Doom Diver', '\'Ooligan', 'Pogoer', 'Bomma', 'Goblin Lineman', 'Goblin Lineman']), specialRules: ['Bribery and Corruption'] };
        for (const [i, [h, a]] of ([[us, them], [them, us]] as const).entries()) {
            const r = playGame(`nightgoblin-${i}`, h, a, { home: botBrain('home', i + 420), away: botBrain('away', i + 430) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Nurgle (Plague Ridden, Tentacles) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills], ...(p.loner ? { loner: p.loner } : {}) }; }) };
        };
        const us = { ...team('nurgle', 'Nurgle\'s Rotters', ['Rotspawn', 'Bloater', 'Bloater', 'Pestigor', 'Rotter', 'Rotter', 'Rotter']), specialRules: ['Favoured of Nurgle', 'Brawlin\' Brutes'] };
        const them = { ...team('nightgoblin', 'Moonface Meanies', ['Trained Troll', 'Cave Squig', 'Squig Wrangler', 'Squig Hopper', 'Squig Herder', 'Night Goblin Lineman', 'Night Goblin Lineman', 'Night Goblin Lineman']), specialRules: ['Bribery and Corruption'] };
        for (const [i, [h, a]] of ([[us, them], [them, us]] as const).entries()) {
            const r = playGame(`nurgle-${i}`, h, a, { home: botBrain('home', i + 440), away: botBrain('away', i + 450) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Slann (Pogo, Very Long Legs, On the Ball) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills], ...(p.loner ? { loner: p.loner } : {}) }; }) };
        };
        const sl = { ...team('slann', 'Lustrian Leapers', ['Kroxigor', 'Slann Blitzer', 'Slann Catcher', 'Slann Catcher', 'Slann Lineman', 'Slann Lineman', 'Slann Lineman']), specialRules: [] };
        const tk = { ...team('tombkings', 'Dust Devils', ['Tomb Guardian', 'Tomb Guardian', 'Tomb Kings Blitzer', 'Tomb Kings Thrower', 'Skeleton Lineman', 'Skeleton Lineman', 'Skeleton Lineman']), specialRules: ['Masters of Undeath'] };
        for (const [i, [h, a]] of ([[sl, tk], [tk, sl]] as const).entries()) {
            const r = playGame(`slann-${i}`, h, a, { home: botBrain('home', i + 280), away: botBrain('away', i + 290) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Ogres (Gnoblars, Titchy, Kick Team-mate on the roster) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills], ...(p.loner ? { loner: p.loner } : {}) }; }) };
        };
        const ogres = { ...team('ogre', 'Gutbusters', ['Ogre Runt Punter', 'Ogre Blocker', 'Ogre Blocker', 'Gnoblar Lineman', 'Gnoblar Lineman', 'Gnoblar Lineman', 'Gnoblar Lineman']),
            specialRules: ["Brawlin' Brutes", 'Low Cost Linemen'] };
        const owa = { ...team('oldworldalliance', 'Altdorf Allies', ['Ogre', 'Troll Slayer', 'Dwarf Blitzer', 'Human Catcher', 'Halfling Hopeful', 'Human Lineman', 'Human Lineman']), specialRules: [] };
        for (const [i, [h, a]] of ([[ogres, owa], [owa, ogres]] as const).entries()) {
            const r = playGame(`ogre-${i}`, h, a, { home: botBrain('home', i + 220), away: botBrain('away', i + 230) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Old World Alliance (an Ogre at Loner 3+, a Troll Slayer against a Trained Troll) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills], ...(p.loner ? { loner: p.loner } : {}) }; }) };
        };
        const owa = { ...team('oldworldalliance', 'Altdorf Allies', ['Ogre', 'Troll Slayer', 'Dwarf Blitzer', 'Human Catcher', 'Halfling Hopeful', 'Human Lineman', 'Human Lineman']), specialRules: [] };
        const orcs = { ...team('blackorc', 'Iron Gits', ['Trained Troll', 'Black Orc', 'Black Orc', 'Goblin Bruiser', 'Goblin Bruiser', 'Goblin Bruiser', 'Goblin Bruiser']),
            specialRules: ['Bribery and Corruption', "Brawlin' Brutes"] };
        for (const [i, [h, a]] of ([[owa, orcs], [orcs, owa]] as const).entries()) {
            const r = playGame(`oldworldalliance-${i}`, h, a, { home: botBrain('home', i + 200), away: botBrain('away', i + 210) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Dark Elves (Dump-off, Stab, Shadowing, Hit and Run) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills] }; }) };
        };
        const elves = { ...team('darkelf', 'Naggaroth Nightmares', ['Dark Elf Runner', 'Dark Elf Assassin', 'Witch Elf', 'Dark Elf Blitzer', 'Dark Elf Lineman', 'Dark Elf Lineman', 'Dark Elf Lineman']), specialRules: [] };
        const orcs = { ...team('blackorc', 'Iron Gits', ['Trained Troll', 'Black Orc', 'Black Orc', 'Goblin Bruiser', 'Goblin Bruiser', 'Goblin Bruiser', 'Goblin Bruiser']),
            specialRules: ['Bribery and Corruption', "Brawlin' Brutes"] };
        for (const [i, [h, a]] of ([[elves, orcs], [orcs, elves]] as const).entries()) {
            const r = playGame(`darkelf-${i}`, h, a, { home: botBrain('home', i + 180), away: botBrain('away', i + 190) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Chaos Renegades (Animosity, three Big Guys) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills], ...(p.loner ? { loner: p.loner } : {}) }; }) };
        };
        const renegades = { ...team('chaosrenegade', 'Turncoats', ['Renegade Ogre', 'Renegade Human Thrower', 'Renegade Skaven', 'Renegade Goblin', 'Renegade Lineman', 'Renegade Lineman', 'Renegade Lineman']),
            specialRules: ['Favoured of Undivided'] };
        const chosen = { ...team('chaoschosen', 'Skull Splitters', ['Minotaur', 'Chaos Chosen', 'Chaos Chosen', 'Beastman Lineman', 'Beastman Lineman', 'Beastman Lineman', 'Beastman Lineman']),
            specialRules: ['Favoured of Khorne'] };
        for (const [i, [h, a]] of ([[renegades, chosen], [chosen, renegades]] as const).entries()) {
            const r = playGame(`chaosrenegade-${i}`, h, a, { home: botBrain('home', i + 160), away: botBrain('away', i + 170) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Black Orcs (Grab, Brawler, a Trained Troll, bribes) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills] }; }) };
        };
        const orcs = { ...team('blackorc', 'Iron Gits', ['Trained Troll', 'Black Orc', 'Black Orc', 'Goblin Bruiser', 'Goblin Bruiser', 'Goblin Bruiser', 'Goblin Bruiser']),
            specialRules: ['Bribery and Corruption', "Brawlin' Brutes"] };
        const amazons = team('amazon', 'Jungle Cats', ['Jaguar Warrior', 'Piranha Warrior', 'Python Warrior', 'Eagle Warrior', 'Eagle Warrior', 'Eagle Warrior', 'Eagle Warrior']);
        for (const [i, [h, a]] of ([[orcs, amazons], [amazons, orcs]] as const).entries()) {
            const r = playGame(`blackorc-${i}`, h, a, { home: botBrain('home', i + 120), away: botBrain('away', i + 130) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Amazons (Safe Pass, On the Ball, Hit and Run) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills] }; }) };
        };
        const amazons = team('amazon', 'Jungle Cats', ['Jaguar Warrior', 'Piranha Warrior', 'Python Warrior', 'Eagle Warrior', 'Eagle Warrior', 'Eagle Warrior', 'Eagle Warrior']);
        const lizards = team('lizardmen', 'Temple Guard', ['Kroxigor', 'Saurus Blocker', 'Chameleon Skink', 'Chameleon Skink', 'Skink Lineman', 'Skink Lineman', 'Skink Lineman']);
        for (const [i, [h, a]] of ([[amazons, lizards], [lizards, amazons]] as const).entries()) {
            const r = playGame(`amazon-${i}`, h, a, { home: botBrain('home', i + 100), away: botBrain('away', i + 110) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Lizardmen (On the Ball, Juggernaut, the Kroxigor) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills] }; }) };
        };
        const lizards = team('lizardmen', 'Temple Guard', ['Kroxigor', 'Saurus Blocker', 'Chameleon Skink', 'Chameleon Skink', 'Skink Lineman', 'Skink Lineman', 'Skink Lineman']);
        const humans = team('humans', 'Reik Rovers', ['Thrower', 'Catcher', 'Blitzer', 'Lineman', 'Lineman', 'Lineman', 'Lineman']);
        for (const [i, [h, a]] of ([[lizards, humans], [humans, lizards]] as const).entries()) {
            const r = playGame(`lizardmen-${i}`, h, a, { home: botBrain('home', i + 80), away: botBrain('away', i + 90) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Halflings (Treemen throwing Hopefuls, Timmm-ber!) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills] }; }) };
        };
        const halflings = team('halflings', 'Shire Stompers', ['Altern Forest Treeman', 'Halfling Hefty', 'Halfling Catcher', 'Halfling Hopeful', 'Halfling Hopeful', 'Halfling Hopeful', 'Halfling Hopeful']);
        const elves = team('woodelf', 'Loren Leapers', ['Loren Forest Treeman', 'Wardancer', 'Wood Elf Thrower', 'Wood Elf Catcher', 'Wood Elf Lineman', 'Wood Elf Lineman', 'Wood Elf Lineman']);
        for (const [i, [h, a]] of ([[halflings, elves], [elves, halflings]] as const).entries()) {
            const r = playGame(`halflings-${i}`, h, a, { home: botBrain('home', i + 60), away: botBrain('away', i + 70) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);

    it('Wood Elves (Leap, Take Root, Safe Pair of Hands) play whole games', () => {
        const team = (race: string, name: string, pick: string[]) => {
            const pos = (n: string) => RACES[race]!.positions.find(p => p.pos === n)!;
            return { name, rerolls: 2, players: pick.map((n, i) => { const p = pos(n); return { name: `${name[0]}${i + 1}`, position: p.pos, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, skills: [...p.skills] }; }) };
        };
        const elves = team('woodelf', 'Loren Leapers', ['Loren Forest Treeman', 'Wardancer', 'Wood Elf Thrower', 'Wood Elf Catcher', 'Wood Elf Lineman', 'Wood Elf Lineman', 'Wood Elf Lineman']);
        const dead = { ...team('undead', 'Grave Diggers', ['Mummy', 'Wight Blitzer', 'Ghoul Runner', 'Zombie Lineman', 'Zombie Lineman', 'Skeleton Lineman', 'Skeleton Lineman']),
            specialRules: ['Masters of Undeath'], journeyman: { name: 'Journeyman', position: 'Zombie Lineman', ma: 4, st: 3, ag: 4, pa: 6, av: 9, skills: ['Eye Gouge', 'Regeneration', 'Unsteady'] } };
        for (const [i, [h, a]] of ([[elves, dead], [dead, elves]] as const).entries()) {
            const r = playGame(`woodelf-${i}`, h, a, { home: botBrain('home', i + 40), away: botBrain('away', i + 50) }, 30000, 'bb7', RULES_VERSION);
            expect(r.finished, `${h.name} v ${a.name}`).toBe(true);
        }
    }, 120_000);
});

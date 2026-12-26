// The last eight teams, row by row as their pages on bloodbowlbase.ru have them (26 Dec 2026; the Designer's Commentary of
// November 2026 changes none): quantity | position (keywords) | MA | ST | AG | PA | AV | skills | Primary | Secondary | cost.
import { describe, expect, it } from 'vitest';
import { CATEGORY_LETTER, journeymanPosition, RACES, raceLeague, SKILL_ACCESS, SKILLS, SKILLS_IN_PLAY } from '../src/index.js';

interface Team { league: string; rules: string[]; noApothecary?: true; rows: string }
const TEAMS: Record<string, Team> = {
    norse: { league: 'Old World Classic', rules: ['Favoured of Khorne'], rows: `
        0-16|Norse Raider (Lineman, Human)|6|3|3+|4+|8+|• Block• Drunkard• Thick Skull• Unsteady|G|A P S|50K
        0-2|Beer Boar (Special, Animal)|5|1|3+|-|6+|• Dodge• No Ball• Pick-me-up• Stunty• Titchy||A|20K
        0-2|Norse Berserker (Blitzer, Human)|6|3|3+|5+|8+|• Block• Frenzy• Jump Up|G S|A P|90K
        0-2|Valkyrie (Catcher, Human, Thrower)|7|3|3+|3+|8+|• Catch• Dauntless• Pass• Strip Ball|A G P|S|95K
        0-2|Ulfwerener (Blocker, Human)|6|4|4+|6+|9+|• Frenzy• Unsteady|G S|A|105K
        0-1|Yhetee (Big Guy, Yhetee)|5|5|4+|6+|9+|• Claws• Disturbing Presence• Frenzy• Loner (4+)• Unchannelled Fury|S|A G|140K` },
    vampire: { league: 'Sylvanian Spotlight', rules: ['Masters of Undeath'], rows: `
        0-16|Thrall Lineman (Human, Lineman, Thrall)|6|3|3+|4+|8+||G|A S|40K
        0-2|Vampire Runner (Runner, Undead, Vampire)|8|3|2+|3+|8+|• Bloodlust (2+)• Hypnotic Gaze• Regeneration|A G|P S|100K
        0-2|Vampire Thrower (Thrower, Undead, Vampire)|6|4|2+|2+|9+|• Bloodlust (2+)• Hypnotic Gaze• Pass• Regeneration|A G P|S|110K
        0-2|Vampire Blitzer (Blitzer, Undead, Vampire)|6|4|2+|4+|9+|• Bloodlust (3+)• Hypnotic Gaze• Juggernaut• Regeneration|A G S||110K
        0-1|Vargheist (Big Guy, Undead, Vampire)|5|5|4+|6+|10+|• Bloodlust (3+)• Claws• Frenzy• Loner (4+)• Regeneration|S|A G|150K` },
    elvenunion: { league: 'Elven Kingdoms League', rules: [], rows: `
        0-16|Elf Lineman (Lineman, Elf)|6|3|2+|3+|8+|• Fumblerooski|A G|S|65K
        0-2|Elf Thrower (Thrower, Elf)|6|3|2+|2+|8+|• Hail Mary Pass• Pass|A G P|S|75K
        0-2|Elf Catcher (Catcher, Elf)|8|3|2+|4+|8+|• Catch• Diving Catch• Nerves of Steel|A G|S|100K
        0-2|Elf Blitzer (Blitzer, Elf)|7|3|2+|3+|9+|• Block• Sidestep|A G|P S|115K` },
    highelf: { league: 'Elven Kingdoms League', rules: [], rows: `
        0-16|High Elf Lineman (Lineman, Elf)|6|3|2+|3+|9+||A G|S|65K
        0-2|Phoenix Warrior (Thrower, Elf)|6|3|2+|2+|9+|• Cloud Burster• Pass• Safe Pass|A G P|S|90K
        0-2|Dragon Prince (Blitzer, Elf, Runner)|8|3|2+|4+|9+|• Block• My Ball• Steady Footing|A G|S|110K
        0-2|White Lion (Blitzer, Elf)|7|3|2+|3+|9+|• Claws• Wrestle|A G|P S|110K` },
    gnome: { league: 'Halfling Thimble Cup', rules: [], rows: `
        0-16|Gnome Lineman (Lineman, Gnome)|5|2|3+|4+|7+|• Jump Up• Right Stuff• Stunty• Wrestle|A|G S D|40K
        0-2|Woodland Fox (Runner, Animal)|7|2|2+|-|6+|• Dodge• My Ball• Sidestep• Stunty|-|A|50K
        0-2|Gnome Illusionist (Special, Gnome)|5|2|3+|3+|7+|• Jump Up• Stunty• Trickster• Wrestle|A P|G D|50K
        0-2|Gnome Beastmaster (Blocker, Gnome)|5|2|3+|4+|8+|• Guard• Jump Up• Stunty• Wrestle|A|D G S|55K
        0-2|Altern Forest Treeman (Big Guy, Treeman)|2|6|5+|5+|11+|• Mighty Blow• Stand Firm• Strong Arm• Take Root• Thick Skull• Throw Team-mate• Timmm-ber!|S|A G P|120K` },
    goblin: { league: 'Badlands Brawl', rules: ['Bribery and Corruption'], rows: `
        0-16|Goblin Lineman (Goblin, Lineman)|6|2|3+|4+|8+|• Dodge• Right Stuff• Stunty|A D|G P S|40K
        0-1|Looney (Goblin, Special)|6|2|3+|-|8+|• Chainsaw• No Ball• Secret Weapon• Stunty|D|A G S|40K
        0-1|Bomma (Goblin, Special)|6|2|3+|4+|8+|• Bombardier• Dodge• Secret Weapon• Stunty|D P|A G S|45K
        0-1|'Ooligan (Goblin, Special)|6|2|3+|5+|8+|• Dirty Player (+1)• Disturbing Presence• Dodge• Right Stuff• Stunty• Taunt|A D|G S|60K
        0-1|Doom Diver (Goblin, Special)|6|2|3+|6+|8+|• Dodge• Right Stuff• Stunty• Swoop|A|D G S|65K
        0-1|Fanatic (Goblin, Special)|3|7|3+|-|8+|• Ball & Chain• No Ball• Secret Weapon• Stunty|D S|A G|70K
        0-1|Pogoer (Goblin, Special)|7|2|3+|4+|8+|• Dodge• Pogo• Stunty|A|D G S|75K
        0-2|Trained Troll (Big Guy, Troll)|4|5|5+|5+|10+|• Always Hungry• Mighty Blow• Projectile Vomit• Really Stupid• Regeneration• Throw Team-mate|S|A G P|115K` },
    nightgoblin: { league: 'Underworld Challenge', rules: ['Bribery and Corruption'], rows: `
        0-16|Night Goblin Lineman (Goblin, Lineman)|6|2|3+|4+|8+|• Dodge• Right Stuff• Shadowing• Stunty• Taunt|A D|G P S|45K
        0-2|Squig Herder (Goblin, Special)|6|2|3+|5+|8+|• Dodge• Disturbing Presence• Fend• Squig Restraint• Stunty|A D|G P S|55K
        0-2|Squig Hopper (Goblin, Special, Squig)|7|3|3+|4+|8+|• Dodge• Jump Up• Monstrous Mouth• Pogo• Squig Rage|A D|G P S|80K
        0-2|Squig Wrangler (Goblin, Special, Squig)|3|7|3+|-|8+|• Ball & Chain• No Ball• Squig Rage• Stunty|D S|A G|70K
        0-2|Cave Squig (Special, Squig)|6|4|3+|-|9+|• Frenzy• Jump Up• Monstrous Mouth• No Ball• Pogo• Squig Rage|-|A D G S|85K
        0-1|Trained Troll (Big Guy, Troll)|4|5|5+|5+|10+|• Always Hungry• Mighty Blow• Projectile Vomit• Really Stupid• Regeneration• Throw Team-mate|S|A G P|115K` },
    nurgle: { league: 'Chaos Clash', rules: ["Favoured of Nurgle", "Brawlin' Brutes"], noApothecary: true, rows: `
        0-16|Rotter (Lineman, Human)|5|3|4+|6+|9+|• Decay• Plague Ridden|G M D|A S|40K
        0-2|Pestigor (Runner, Beastman)|6|3|3+|4+|9+|• Horns• Plague Ridden• Regeneration• Steady Footing• Thick Skull|G M S|A P D|70K
        0-4|Bloater (Blocker, Human)|4|4|4+|6+|10+|• Disturbing Presence• Foul Appearance• Plague Ridden• Regeneration• Stand Firm• Unsteady|G M S|A D|110K
        0-1|Rotspawn (Big Guy, Spawn)|4|5|5+|6+|10+|• Disturbing Presence• Foul Appearance• Loner (4+)• Mighty Blow• Pick-me-up• Plague Ridden• Really Stupid• Regeneration• Tentacles|S|G M D|140K` },
};
/** The page's spellings that the app has otherwise. */
const SPELT: Record<string, string> = { Sidestep: 'Side Step', 'Throw Team-mate': 'Throw Team-Mate', 'Loner (4+)': 'Loner', 'Dirty Player (+1)': 'Dirty Player' };
const letters = (s: string) => s.replace(/[ -]/g, '');

for (const [race, t] of Object.entries(TEAMS)) describe(race, () => {
    const r = RACES[race]!;
    const rows = t.rows.trim().split('\n').map(l => l.trim().split('|'));
    it('the roster', () => {
        expect(r.positions.map(p => p.pos)).toEqual(rows.map(c => c[1]!.replace(/ \(.*\)$/, '')));
        for (const [i, c] of rows.entries()) {
            const p = r.positions[i]!, n = (s: string) => (s === '-' ? null : Number(s.replace('+', '')));
            expect({ limit: p.limit, ma: p.ma, st: p.st, ag: p.ag, pa: p.pa, av: p.av, cost: p.cost, lineman: !!p.lineman }, p.pos)
                .toEqual({ limit: Number(c[0]!.split('-')[1]), ma: n(c[2]!), st: n(c[3]!), ag: n(c[4]!), pa: n(c[5]!), av: n(c[6]!), cost: parseInt(c[10]!) * 1000, lineman: /\(.*Lineman/.test(c[1]!) });
            expect(p.skills, p.pos).toEqual(c[7]!.split('•').map(s => s.trim()).filter(Boolean).map(s => SPELT[s] ?? s).sort());
            expect(SKILL_ACCESS[race]![p.pos], p.pos).toEqual([letters(c[8]!), letters(c[9]!)]);
        }
        expect(r.specialRules).toEqual(t.rules);
        expect(r.noApothecary).toBe(t.noApothecary);
        expect(raceLeague(race)).toBe(t.league);
        expect(journeymanPosition(race)!.pos).toBe(r.positions[0]!.pos);
        for (const [a, b] of Object.values(SKILL_ACCESS[race]!)) for (const l of a + b) expect(Object.values(CATEGORY_LETTER)).toContain(l);
    });
    it('every position has its look, and every skill is known and in play', () => {
        for (const p of r.positions) {
            expect(p.sprites.length, p.pos).toBeGreaterThan(0);
            for (const k of p.skills) { expect(SKILLS, k).toContain(k); expect(SKILLS_IN_PLAY.has(k), k).toBe(true); }
        }
    });
});

it('Vampires: the horned figures throw, the ones in big shoulder armour blitz (as on Tourplay)', () => {
    const ys = (n: string) => RACES.vampire!.positions.find(p => p.pos === n)!.sprites.map(s => s.base.y);
    expect(ys('Vampire Thrower').every(y => y >= 452 && y < 531)).toBe(true);
    expect(ys('Vampire Blitzer').every(y => y >= 391 && y < 452)).toBe(true);
});

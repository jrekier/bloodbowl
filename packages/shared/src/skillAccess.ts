// Which skill categories each position may learn from (BB2025 rosters, as on bloodbowlbase.ru, with the Designer's
// Commentary of November 2026: the Ogres of the Humans, Imperial Nobility and Old World Alliance lose Mutation as
// Secondary; the Orc Big Un Blocker has Strength as Primary and General as Secondary). Letters: G General, A Agility,
// S Strength, P Passing, D Devious, M Mutation. Kept apart from races.json so that file's hand formatting stays.

import type { SkillCategory } from './skills.js';

export type Learnable = Exclude<SkillCategory, 'trait'>;
export const CATEGORY_LETTER: Record<Learnable, string> = { general: 'G', agility: 'A', strength: 'S', passing: 'P', devious: 'D', mutation: 'M' };
export const CATEGORY_NAME: Record<Learnable, string> = { general: 'General', agility: 'Agility', strength: 'Strength', passing: 'Passing', devious: 'Devious', mutation: 'Mutation' };
const BY_LETTER = Object.fromEntries(Object.entries(CATEGORY_LETTER).map(([k, v]) => [v, k as Learnable])) as Record<string, Learnable>;

/** race → position → [Primary, Secondary] as letters. */
export const SKILL_ACCESS: Record<string, Record<string, [string, string]>> = {
    humans: { 'Halfling Hopeful': ['A', 'GSD'], 'Lineman': ['G', 'ASD'], 'Catcher': ['GA', 'SPD'], 'Thrower': ['GP', 'ASD'], 'Blitzer': ['GS', 'AD'], 'Ogre': ['S', 'GA'] },
    orcs: { 'Goblin Lineman': ['AD', 'GSP'], 'Orc Lineman': ['GS', 'AD'], 'Orc Thrower': ['GP', 'ASD'], 'Orc Blitzer': ['GS', 'AD'], 'Big Un Blocker': ['S', 'GAD'], 'Troll': ['S', 'GAP'] },
    skaven: { 'Skaven Clanrat': ['GD', 'ASM'], 'Skaven Thrower': ['GP', 'ASDM'], 'Gutter Runner': ['GAD', 'SM'], 'Skaven Blitzer': ['GS', 'ADM'], 'Rat Ogre': ['S', 'GAM'] },
    dwarfs: { 'Dwarf Lineman': ['GD', 'S'], 'Dwarf Runner': ['GP', 'AS'], 'Dwarf Blitzer': ['GS', 'P'], 'Troll Slayer': ['GS', 'D'], 'Deathroller': ['SD', 'G'] },
    imperialnobility: { 'Imperial Retainer': ['G', 'AS'], 'Imperial Thrower': ['GP', 'AS'], 'Noble Blitzer': ['GA', 'SP'], 'Bodyguard': ['GS', 'A'], 'Ogre': ['S', 'GA'] },
    chaosdwarf: { 'Hobgoblin Lineman': ['D', 'GAS'], 'Hobgoblin Sneaky Stabba': ['GD', 'AS'], 'Chaos Dwarf Blocker': ['GS', 'ADM'], 'Chaos Dwarf Flamesmith': ['GS', 'ADM'], 'Bull Centaur': ['GS', 'ADM'], 'Minotaur': ['SM', 'GA'] },
    snotling: { 'Snotling Lineman': ['AD', 'G'], 'Fun-hoppa': ['AD', 'G'], 'Stilty Runna': ['AD', 'G'], 'Fungus Flinga': ['APD', 'G'], 'Pump Wagon': ['SD', 'GA'], 'Trained Troll': ['S', 'GAP'] },
    necromantic: { 'Zombie Lineman': ['GD', 'AS'], 'Ghoul Runner': ['GA', 'SPD'], 'Wraith': ['GS', 'AD'], 'Flesh Golem': ['GS', 'AD'], 'Werewolf': ['GA', 'SPD'] },
    khorne: { 'Bloodborn Marauder': ['GM', 'ASD'], 'Khorngor': ['GSM', 'APD'], 'Bloodseeker': ['GSM', 'AD'], 'Bloodspawn': ['SM', 'GA'] },
    bretonnian: { 'Bretonnian Squire': ['G', 'AS'], 'Bretonnian Knight Thrower': ['GP', 'AS'], 'Bretonnian Knight Catcher': ['GA', 'S'], 'Grail Knight': ['GS', 'A'] },
    undead: { 'Zombie Lineman': ['GD', 'AS'], 'Skeleton Lineman': ['G', 'ASD'], 'Ghoul Runner': ['GA', 'SPD'], 'Wight Blitzer': ['GS', 'AD'], 'Mummy': ['S', 'GA'] },
    woodelf: { 'Wood Elf Lineman': ['GA', 'S'], 'Wood Elf Thrower': ['GAP', 'S'], 'Wood Elf Catcher': ['GA', 'SP'], 'Wardancer': ['GA', 'SP'], 'Loren Forest Treeman': ['S', 'GA'] },
    halflings: { 'Halfling Hopeful': ['A', 'GSD'], 'Halfling Hefty': ['AP', 'GSD'], 'Halfling Catcher': ['A', 'GSD'], 'Altern Forest Treeman': ['S', 'GAPD'] },
    lizardmen: { 'Skink Lineman': ['A', 'GSPD'], 'Chameleon Skink': ['AP', 'GSD'], 'Saurus Blocker': ['GS', 'A'], 'Kroxigor': ['S', 'GA'] },
    amazon: { 'Eagle Warrior': ['G', 'AS'], 'Python Warrior': ['GP', 'AS'], 'Piranha Warrior': ['GA', 'S'], 'Jaguar Warrior': ['GS', 'A'] },
    blackorc: { 'Goblin Bruiser': ['AD', 'GSP'], 'Black Orc': ['GS', 'AD'], 'Trained Troll': ['S', 'GAP'] },
    chaosrenegade: { 'Renegade Lineman': ['GDM', 'AS'], 'Renegade Goblin': ['ADM', 'GP'], 'Renegade Orc': ['GDM', 'AS'], 'Renegade Skaven': ['GDM', 'AS'], 'Renegade Dark Elf': ['GADM', 'S'], 'Renegade Human Thrower': ['GPDM', 'AS'], 'Renegade Troll': ['S', 'GAPM'], 'Renegade Ogre': ['S', 'GAM'], 'Renegade Minotaur': ['S', 'GAM'], 'Renegade Rat Ogre': ['S', 'GAM'] },
    oldworldalliance: { 'Human Lineman': ['G', 'AS'], 'Halfling Hopeful': ['A', 'GS'], 'Human Catcher': ['GA', 'SP'], 'Dwarf Lineman': ['GD', 'S'], 'Human Thrower': ['GP', 'AS'], 'Dwarf Runner': ['GP', 'AS'], 'Human Blitzer': ['GS', 'A'], 'Dwarf Blitzer': ['GS', 'P'], 'Troll Slayer': ['GS', 'A'], 'Ogre': ['S', 'GA'], 'Altern Forest Treeman': ['S', 'GAP'] },
    ogre: { 'Gnoblar Lineman': ['AD', 'G'], 'Ogre Blocker': ['S', 'GAPD'], 'Ogre Runt Punter': ['SP', 'GAD'] },
    underworld: { 'Goblin Lineman': ['ADM', 'GSP'], 'Snotling Lineman': ['ADM', 'G'], 'Skaven Clanrat': ['GDM', 'AS'], 'Skaven Thrower': ['GPM', 'ASD'], 'Gutter Runner': ['GADM', 'S'], 'Skaven Blitzer': ['GSM', 'AP'], 'Troll': ['SM', 'GAP'], 'Rat Ogre': ['SM', 'GA'] },
    tombkings: { 'Skeleton Lineman': ['G', 'ASD'], 'Tomb Kings Thrower': ['GP', 'ASD'], 'Tomb Kings Blitzer': ['GS', 'AD'], 'Tomb Guardian': ['S', 'GA'] },
    slann: { 'Slann Lineman': ['G', 'AS'], 'Slann Catcher': ['GA', 'SP'], 'Slann Blitzer': ['GAS', 'P'], 'Kroxigor': ['S', 'GA'] },
    norse: { 'Norse Raider': ['G', 'APS'], 'Beer Boar': ['', 'A'], 'Norse Berserker': ['GS', 'AP'], 'Valkyrie': ['AGP', 'S'], 'Ulfwerener': ['GS', 'A'], 'Yhetee': ['S', 'AG'] },
    vampire: { 'Thrall Lineman': ['G', 'AS'], 'Vampire Runner': ['AG', 'PS'], 'Vampire Thrower': ['AGP', 'S'], 'Vampire Blitzer': ['AGS', ''], 'Vargheist': ['S', 'AG'] },
    elvenunion: { 'Elf Lineman': ['AG', 'S'], 'Elf Thrower': ['AGP', 'S'], 'Elf Catcher': ['AG', 'S'], 'Elf Blitzer': ['AG', 'PS'] },
    highelf: { 'High Elf Lineman': ['AG', 'S'], 'Phoenix Warrior': ['AGP', 'S'], 'Dragon Prince': ['AG', 'S'], 'White Lion': ['AG', 'PS'] },
    gnome: { 'Gnome Lineman': ['A', 'GSD'], 'Woodland Fox': ['', 'A'], 'Gnome Illusionist': ['AP', 'GD'], 'Gnome Beastmaster': ['A', 'DGS'], 'Altern Forest Treeman': ['S', 'AGP'] },
    goblin: { 'Goblin Lineman': ['AD', 'GPS'], 'Looney': ['D', 'AGS'], 'Bomma': ['DP', 'AGS'], '\'Ooligan': ['AD', 'GS'], 'Doom Diver': ['A', 'DGS'], 'Fanatic': ['DS', 'AG'], 'Pogoer': ['A', 'DGS'], 'Trained Troll': ['S', 'AGP'] },
    nightgoblin: { 'Night Goblin Lineman': ['AD', 'GPS'], 'Squig Herder': ['AD', 'GPS'], 'Squig Hopper': ['AD', 'GPS'], 'Squig Wrangler': ['DS', 'AG'], 'Cave Squig': ['', 'ADGS'], 'Trained Troll': ['S', 'AGP'] },
    nurgle: { 'Rotter': ['GMD', 'AS'], 'Pestigor': ['GMS', 'APD'], 'Bloater': ['GMS', 'AD'], 'Rotspawn': ['S', 'GMD'] },
    darkelf: { 'Dark Elf Lineman': ['GA', 'SD'], 'Dark Elf Runner': ['GAP', 'SD'], 'Dark Elf Assassin': ['AD', 'GS'], 'Dark Elf Blitzer': ['GA', 'SPD'], 'Witch Elf': ['GA', 'SD'] },
    chaoschosen: { 'Beastman Lineman': ['GM', 'ASPD'], 'Chaos Chosen': ['GSM', 'AD'], 'Chaos Troll': ['SM', 'GAP'], 'Chaos Ogre': ['SM', 'GA'], 'Minotaur': ['SM', 'GA'] },
};

/** A position's Primary and Secondary categories (empty when unknown, e.g. a custom race). */
export function skillAccess(race: string, position: string): { primary: Learnable[]; secondary: Learnable[] } {
    const a = SKILL_ACCESS[race]?.[position];
    const cats = (s = '') => [...s].map(l => BY_LETTER[l]).filter((c): c is Learnable => !!c);
    return { primary: cats(a?.[0]), secondary: cats(a?.[1]) };
}

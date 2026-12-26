// A few words about each race for coaches choosing one: how it plays, how hard it is to coach, and the players it is
// known for. Our own judgement for Sevens (the rulebook doesn't label races this way), agreed with the group's coach.

export type RaceStyle = 'Bash' | 'Agile' | 'Balanced' | 'Stunty' | 'Mixed bag';
export type RaceDifficulty = 'Easy' | 'Medium' | 'Hard';
export interface RaceGuide {
    style: RaceStyle;
    /** A word more about the style, when it helps ("Dodge everywhere"). */
    note?: string;
    difficulty: RaceDifficulty;
    /** The players the race is known for. */
    notable: string[];
}

export const RACE_GUIDE: Record<string, RaceGuide> = {
    amazon: { style: 'Balanced', note: 'Dodge everywhere', difficulty: 'Easy', notable: ['Jaguar Warriors', 'Piranha Warriors'] },
    blackorc: { style: 'Bash', difficulty: 'Medium', notable: ['Black Orcs', 'Trained Troll'] },
    bretonnian: { style: 'Balanced', difficulty: 'Medium', notable: ['Grail Knights'] },
    chaoschosen: { style: 'Bash', difficulty: 'Easy', notable: ['Chaos Chosen', 'Minotaur'] },
    chaosdwarf: { style: 'Bash', difficulty: 'Easy', notable: ['Chaos Dwarf Blockers', 'Bull Centaurs'] },
    chaosrenegade: { style: 'Mixed bag', difficulty: 'Hard', notable: ['One of everything'] },
    darkelf: { style: 'Agile', difficulty: 'Medium', notable: ['Witch Elves', 'Dark Elf Blitzers'] },
    dwarfs: { style: 'Bash', difficulty: 'Easy', notable: ['Dwarf Blitzers', 'Troll Slayers', 'Deathroller'] },
    halflings: { style: 'Stunty', difficulty: 'Hard', notable: ['Altern Forest Treemen'] },
    humans: { style: 'Balanced', difficulty: 'Easy', notable: ['Blitzers', 'Ogre'] },
    imperialnobility: { style: 'Balanced', difficulty: 'Medium', notable: ['Bodyguards', 'Noble Blitzers'] },
    khorne: { style: 'Bash', note: 'Frenzy', difficulty: 'Medium', notable: ['Bloodseekers', 'Bloodspawn'] },
    lizardmen: { style: 'Balanced', note: 'speed and strength', difficulty: 'Medium', notable: ['Saurus Blockers', 'Kroxigor'] },
    necromantic: { style: 'Balanced', difficulty: 'Medium', notable: ['Werewolves', 'Flesh Golems'] },
    ogre: { style: 'Bash', difficulty: 'Hard', notable: ['Ogre Blockers'] },
    oldworldalliance: { style: 'Mixed bag', difficulty: 'Medium', notable: ['Dwarfs', 'Ogre', 'Treeman'] },
    orcs: { style: 'Bash', difficulty: 'Easy', notable: ['Big Un Blockers', 'Orc Blitzers'] },
    undead: { style: 'Bash', difficulty: 'Easy', notable: ['Mummies', 'Wight Blitzers'] },
    skaven: { style: 'Agile', note: 'speed', difficulty: 'Medium', notable: ['Gutter Runners', 'Rat Ogre'] },
    snotling: { style: 'Stunty', difficulty: 'Hard', notable: ['Pump Wagons', 'Trained Trolls'] },
    norse: { style: 'Bash', note: 'Block everywhere, thin armour', difficulty: 'Easy', notable: ['Ulfwereners', 'Yhetee', 'Beer Boars'] },
    vampire: { style: 'Agile', note: 'they must feed on their Thralls', difficulty: 'Hard', notable: ['Vampire Blitzers', 'Vampire Throwers', 'Vargheist'] },
    elvenunion: { style: 'Agile', note: 'the passing game', difficulty: 'Medium', notable: ['Elf Catchers', 'Elf Blitzers'] },
    highelf: { style: 'Agile', note: 'elves in proper armour', difficulty: 'Easy', notable: ['Dragon Princes', 'White Lions', 'Phoenix Warriors'] },
    gnome: { style: 'Stunty', note: 'tricks, foxes and trees', difficulty: 'Hard', notable: ['Gnome Illusionists', 'Woodland Foxes', 'Altern Forest Treemen'] },
    goblin: { style: 'Stunty', note: 'Secret Weapons and bribes', difficulty: 'Hard', notable: ['Fanatic', 'Looney', 'Doom Diver', 'Trained Trolls'] },
    nightgoblin: { style: 'Stunty', note: 'squigs, which bite anyone', difficulty: 'Hard', notable: ['Cave Squigs', 'Squig Hoppers', 'Squig Wranglers'] },
    nurgle: { style: 'Bash', note: 'slow, foul and hard to shift', difficulty: 'Medium', notable: ['Bloaters', 'Rotspawn', 'Pestigors'] },
    slann: { style: 'Agile', note: 'they bound over everyone; a NAF roster, not GW’s', difficulty: 'Hard', notable: ['Slann Blitzers', 'Slann Catchers', 'Kroxigor'] },
    tombkings: { style: 'Bash', difficulty: 'Medium', notable: ['Tomb Guardians', 'Tomb Kings Blitzers'] },
    underworld: { style: 'Mixed bag', note: 'Goblins and Skaven', difficulty: 'Hard', notable: ['Gutter Runner', 'Skaven Blitzer', 'Troll or Rat Ogre'] },
    woodelf: { style: 'Agile', difficulty: 'Medium', notable: ['Wardancers', 'Loren Forest Treeman'] },
};
export const raceGuide = (race: string): RaceGuide | undefined => RACE_GUIDE[race];

// Race data for building teams: positions, costs, limits, sprites, and the
// Sevens price list. Ported from v1 (bbauth/public/roster-defs.js).
// Limits are reference data: the builder warns, it never blocks.

import data from './races.json' with { type: 'json' };
import type { RulesetId } from '@bb/rules';
import type { RGB, SpriteRef } from './rosters.js';

export interface PositionDef {
    pos: string; ma: number; st: number; ag: number; pa: number | null; av: number;
    skills: string[]; cost: number; limit: number; sprites: SpriteRef[];
    /** The Lineman keyword: may be the Sevens Veteran; the 0-16 one is where journeymen come from. */
    lineman?: boolean;
    /** One of the Big Guys a team may take only so many of between them (`RaceDef.bigGuys`). */
    bigGuy?: boolean;
    /** Loner (N+) when it isn't the usual 4+ (the Chaos Renegade Ogre: 3+). */
    loner?: number;
}
export interface RaceDef {
    specialRules: string[]; colour: RGB; min: number; max: number; positions: PositionDef[];
    /** The team may not hire an Apothecary (Necromantic Horror). */
    noApothecary?: boolean;
    /** How many Big Guys (positions marked `bigGuy`) the team may have between them (Chaos Chosen: a single one; Chaos Renegades: three). */
    bigGuys?: number;
}

/** "Favoured of…": the team picks one of these when it is drafted (Chaos Chosen). */
export const FAVOUR_RULE = 'Favoured of...';
export const FAVOURS = ['Undivided', 'Khorne', 'Nurgle', 'Slaanesh', 'Tzeentch'] as const;

export const RACES = data.races as unknown as Record<string, RaceDef>;
export const RACE_KEYS = Object.keys(RACES);
export const RACE_NAMES: Record<string, string> = {
    humans: 'Humans', orcs: 'Orcs', skaven: 'Skaven', dwarfs: 'Dwarfs', imperialnobility: 'Imperial Nobility',
    chaosdwarf: 'Chaos Dwarfs', snotling: 'Snotlings', necromantic: 'Necromantic Horror', khorne: 'Khorne',
    bretonnian: 'Bretonnians', undead: 'Shambling Undead', woodelf: 'Wood Elves', halflings: 'Halflings', lizardmen: 'Lizardmen', amazon: 'Amazons', blackorc: 'Black Orcs', chaoschosen: 'Chaos Chosen', chaosrenegade: 'Chaos Renegades', darkelf: 'Dark Elves',
    oldworldalliance: 'Old World Alliance', ogre: 'Ogres', underworld: 'Underworld Denizens', tombkings: 'Tomb Kings', slann: 'Slann', nurgle: 'Nurgle', nightgoblin: 'Night Goblins', goblin: 'Goblins', gnome: 'Gnomes', highelf: 'High Elves', elvenunion: 'Elven Union', vampire: 'Vampires', norse: 'Norse',
};
/** The leagues of BB2025: how the rulebook groups the teams. The team browser files each race under its league. */
export const LEAGUES = ['Old World Classic', 'Badlands Brawl', 'Chaos Clash', 'Elven Kingdoms League', 'Halfling Thimble Cup',
    'Lustrian Superleague', 'Sylvanian Spotlight', 'Underworld Challenge', 'Woodland League', 'Worlds Edge Superleague'] as const;
const RACE_LEAGUE: Record<string, string> = {
    humans: 'Old World Classic', imperialnobility: 'Old World Classic', bretonnian: 'Old World Classic', oldworldalliance: 'Old World Classic',
    orcs: 'Badlands Brawl', chaosdwarf: 'Badlands Brawl',
    ogre: 'Badlands Brawl',              // or the Worlds Edge Superleague
    skaven: 'Underworld Challenge', snotling: 'Underworld Challenge', underworld: 'Underworld Challenge',
    dwarfs: 'Worlds Edge Superleague', necromantic: 'Sylvanian Spotlight', undead: 'Sylvanian Spotlight', tombkings: 'Sylvanian Spotlight', khorne: 'Chaos Clash',
    darkelf: 'Elven Kingdoms League',
    woodelf: 'Elven Kingdoms League',      // or the Woodland League: the coach picks one
    halflings: 'Halfling Thimble Cup',     // or the Woodland League
    norse: 'Old World Classic',      // or Chaos Clash (then Favoured of Khorne)
    vampire: 'Sylvanian Spotlight',
    elvenunion: 'Elven Kingdoms League',
    highelf: 'Elven Kingdoms League',
    gnome: 'Halfling Thimble Cup',      // or the Woodland League
    goblin: 'Badlands Brawl',      // or the Underworld Challenge
    nightgoblin: 'Underworld Challenge',
    nurgle: 'Chaos Clash',
    slann: 'Lustrian Superleague',         // the NAF's roster (NAF Regulations for Tournaments 2026), not one of GW's
    lizardmen: 'Lustrian Superleague', amazon: 'Lustrian Superleague',
    blackorc: 'Badlands Brawl', chaoschosen: 'Chaos Clash', chaosrenegade: 'Chaos Clash',
};
/** A race's league: from the table above, else from a league named among its special rules. */
export function raceLeague(race: string): string | undefined {
    return RACE_LEAGUE[race] ?? RACES[race]?.specialRules.find(r => (LEAGUES as readonly string[]).includes(r));
}

/** A race at a glance, for the team browser: the fastest and strongest it can field, and its cheapest Lineman. */
export function raceGlance(race: string): { positions: number; maxMa: number; maxSt: number; lineman?: number; bigGuys: string[] } {
    const ps = RACES[race]?.positions ?? [];
    const line = ps.filter(p => p.lineman).sort((a, b) => b.limit - a.limit)[0];
    return {
        positions: ps.length,
        maxMa: Math.max(0, ...ps.map(p => p.ma)),
        maxSt: Math.max(0, ...ps.map(p => p.st)),
        lineman: line?.cost,
        bigGuys: ps.filter(p => p.st >= 5).map(p => p.pos),
    };
}

export const SKILLS: string[] = data.skills;
export const COLOURS = data.colours as { name: string; rgb: RGB }[];
export const PLAYER_NAMES = data.names as Record<string, string[]>;
export const SPECIAL_RULES = data.specialRules as Record<string, string>;

/** Sevens: 600,000 to draft with. */
export const BUDGET: number = data.budget;
/** Sevens re-rolls: a flat 100,000 for every team. */
export const REROLL_COST: number = data.rerollCost;
export const STAFF_COSTS = data.staffCosts as { cheerleader: number; assistantCoach: number; dedicatedFan: number; apothecary: number };
export const STAFF_LIMITS = data.staffLimits as { rerolls: number; cheerleaders: number; assistantCoaches: number; fanFactor: number; fanFactorMin: number; apothecary: number };

/** Classic (BB2025): what a re-roll costs each team at the draft (Slann: the NAF's roster). Staff is cheaper than in Sevens. */
const CLASSIC_REROLL: Record<string, number> = {
    amazon: 60, blackorc: 60, bretonnian: 60, chaoschosen: 50, chaosdwarf: 70, chaosrenegade: 70, darkelf: 50, dwarfs: 60, elvenunion: 50, gnome: 50, goblin: 60,
    halflings: 60, highelf: 50, humans: 50, imperialnobility: 60, khorne: 60, lizardmen: 70, necromantic: 70, nightgoblin: 70, norse: 60, nurgle: 60, ogre: 70,
    oldworldalliance: 70, orcs: 60, undead: 70, skaven: 50, slann: 50, snotling: 70, tombkings: 60, underworld: 70, vampire: 60, woodelf: 50,
};
/** The price list of a draft, by format. */
export function prices(race: string, format: RulesetId) {
    return format !== 'bb11' ? { reroll: REROLL_COST, ...STAFF_COSTS }
        : { reroll: (CLASSIC_REROLL[race] ?? 60) * 1000, cheerleader: 10_000, assistantCoach: 10_000, dedicatedFan: 5_000, apothecary: 50_000 };
}

/** Skills the rules engine acts on. The rest can be given to a player but do nothing yet. */
export const SKILLS_IN_PLAY = new Set([
    'Block', 'Dodge', 'Sure Hands', 'Pass', 'Catch', 'Tackle', 'Strip Ball', 'Frenzy', 'Mighty Blow', 'Juggernaut', 'Wrestle',
    'Stab', 'Regeneration', 'Thick Skull', 'Stand Firm', 'Sprint', 'Sure Feet', 'Stunty', 'Loner', 'Bone Head', 'Really Stupid',
    'Right Stuff', 'Break Tackle', 'Always Hungry', 'Projectile Vomit', 'Throw Team-Mate', 'Kick Team-Mate', 'Animal Savagery', 'Prehensile Tail',
    'Dauntless', 'Dirty Player', 'No Ball', 'Secret Weapon', 'Fend', 'Give and Go', 'Pro', 'Diving Tackle',
    'Sneaky Git', 'Lone Fouler',
    'Guard', 'Defensive', 'Claws', 'Iron Hard Skin', 'Side Step', 'Titchy', 'Horns', 'Cannoneer', 'Unchannelled Fury',
    'Foul Appearance', 'Arm Bar', 'Jump Up', 'Eye Gouge', 'Multiple Block', 'Diving Catch', 'Shadowing',
    'Bombardier',
    'Taunt', 'Hatred (Troll)', 'Brawler', 'Breathe Fire', 'Disturbing Presence', 'Pogo',
    'Nerves of Steel', 'Steady Footing', 'Hit and Run',
    'Leap', 'Safe Pair of Hands', 'Strong Arm', 'Take Root', 'Timmm-ber!',
    'On the Ball', 'Safe Pass', 'Grab', 'Animosity', 'Animosity (Goblin)', 'Decay', 'Very Long Legs', 'Dump-off', 'Punt',
    'Drunkard', 'Pick-me-up',
    'Bloodlust (2+)', 'Hypnotic Gaze', 'Bloodlust (3+)',
    'Fumblerooski', 'Hail Mary Pass',
    'Cloud Burster', 'My Ball',
    'Trickster',
    'Chainsaw', 'Swoop', 'Ball & Chain',
    'Squig Restraint', 'Monstrous Mouth', 'Squig Rage',
    'Plague Ridden', 'Tentacles',
    'Kick', 'Accurate', 'Leader', 'Bullseye', 'Big Hand', 'Extra Arms', 'Two Heads', 'Lethal Flight', 'Pile Driver', 'Put the Boot In', 'Quick Foul', 'Saboteur', 'Violent Innovator',
    // Unsteady: may not Secure the Ball. Insignificant is a drafting limit, nothing to do in a match.
    'Unsteady', 'Insignificant',
]);

/** Team special rules the rules engine acts on. */
export const SPECIAL_RULES_IN_PLAY = new Set(['Bribery and Corruption', 'Team Captain', 'Swarming', 'Masters of Undeath', 'Master of Undeath']);
/** Team special rules with nothing to do on the pitch (league play, Star Player eligibility): nothing missing in a match. */
export const SPECIAL_RULES_OFF_PITCH = new Set(["Brawlin' Brutes", 'Low Cost Linemen', 'Favoured of Hashut', 'Favoured of Khorne',
    'Favoured of...', 'Favoured of Undivided', 'Favoured of Nurgle', 'Favoured of Slaanesh', 'Favoured of Tzeentch',
    'Old World Classic', 'Underworld Challenge', 'Badlands Brawl', 'Chaos Clash', 'Sylvanian Spotlight']);
/** Special rules that change what a team may buy as inducements (cheaper Bribes, a Mortuary Assistant…). */
export const SPECIAL_RULES_FOR_INDUCEMENTS = new Set(['Bribery and Corruption', 'Masters of Undeath', 'Master of Undeath', 'Favoured of Nurgle', 'Low Cost Linemen', 'Halfling Thimble Cup']);

/** Bribes as an inducement: 100k each, up to 3 (Sevens 2); Bribery and Corruption teams pay 50k and may take up to 6 (Sevens 2). */
export function bribeTerms(race: string, specialRules?: string[], ruleset: string = 'bb11'): { cost: number; max: number; corrupt: boolean } {
    const corrupt = !!(specialRules ?? RACES[race]?.specialRules)?.includes('Bribery and Corruption');
    const sevens = ruleset !== 'bb11';
    return corrupt ? { cost: 50_000, max: sevens ? 2 : 6, corrupt } : { cost: 100_000, max: sevens ? 2 : 3, corrupt };
}

export const position = (race: string, pos: string) => RACES[race]?.positions.find(p => p.pos === pos);

/** Where a short team's free journeymen come from: the race's 0-16 Lineman position. */
export function journeymanPosition(race: string): PositionDef | undefined {
    const ps = RACES[race]?.positions ?? [];
    return ps.filter(p => p.lineman).sort((a, b) => b.limit - a.limit)[0];
}

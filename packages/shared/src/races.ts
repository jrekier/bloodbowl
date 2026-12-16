// Race data for building teams: positions, costs, limits, sprites, and the
// Sevens price list. Ported from v1 (bbauth/public/roster-defs.js).
// Limits are reference data: the builder warns, it never blocks.

import data from './races.json' with { type: 'json' };
import type { RGB, SpriteRef } from './rosters.js';

export interface PositionDef {
    pos: string; ma: number; st: number; ag: number; pa: number | null; av: number;
    skills: string[]; cost: number; limit: number; sprites: SpriteRef[];
    /** The Lineman keyword: may be the Sevens Veteran; the 0-16 one is where journeymen come from. */
    lineman?: boolean;
}
export interface RaceDef {
    specialRules: string[]; colour: RGB; min: number; max: number; positions: PositionDef[];
    /** The team may not hire an Apothecary (Necromantic Horror). */
    noApothecary?: boolean;
}

export const RACES = data.races as unknown as Record<string, RaceDef>;
export const RACE_KEYS = Object.keys(RACES);
export const RACE_NAMES: Record<string, string> = {
    humans: 'Humans', orcs: 'Orcs', skaven: 'Skaven', dwarfs: 'Dwarfs', imperialnobility: 'Imperial Nobility',
    chaosdwarf: 'Chaos Dwarfs', snotling: 'Snotlings', necromantic: 'Necromantic Horror', khorne: 'Khorne',
    bretonnian: 'Bretonnians',
};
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

/** Skills the rules engine acts on. The rest can be given to a player but do nothing yet. */
export const SKILLS_IN_PLAY = new Set([
    'Block', 'Dodge', 'Sure Hands', 'Pass', 'Catch', 'Tackle', 'Strip Ball', 'Frenzy', 'Mighty Blow', 'Juggernaut', 'Wrestle',
    'Stab', 'Regeneration', 'Thick Skull', 'Stand Firm', 'Sprint', 'Sure Feet', 'Stunty', 'Loner', 'Bone Head', 'Really Stupid',
    'Right Stuff', 'Break Tackle', 'Always Hungry', 'Projectile Vomit', 'Throw Team-Mate', 'Animal Savagery', 'Prehensile Tail',
    'Dauntless', 'Dirty Player', 'No Ball', 'Secret Weapon', 'Fend', 'Give and Go', 'Pro', 'Diving Tackle',
    'Sneaky Git', 'Lone Fouler',
    'Guard', 'Defensive', 'Claws', 'Iron Hard Skin', 'Side Step', 'Titchy', 'Horns', 'Cannoneer', 'Unchannelled Fury',
    'Foul Appearance', 'Arm Bar', 'Jump Up', 'Eye Gouge', 'Multiple Block', 'Diving Catch', 'Shadowing',
    'Bombardier',
    'Taunt', 'Hatred (Troll)', 'Brawler', 'Breathe Fire', 'Disturbing Presence', 'Pogo',
    'Nerves of Steel', 'Steady Footing', 'Hit and Run',
    // Unsteady: may not Secure the Ball. Insignificant is a drafting limit, nothing to do in a match.
    'Unsteady', 'Insignificant',
]);

/** Team special rules the rules engine acts on. */
export const SPECIAL_RULES_IN_PLAY = new Set(['Bribery and Corruption', 'Team Captain', 'Swarming', 'Masters of Undeath', 'Master of Undeath']);
/** Team special rules with nothing to do on the pitch (league play, Star Player eligibility): nothing missing in a match. */
export const SPECIAL_RULES_OFF_PITCH = new Set(["Brawlin' Brutes", 'Low Cost Linemen', 'Favoured of Hashut', 'Favoured of Khorne',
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

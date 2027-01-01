// Skill categories as in the Third Season (2025) rulebook, and the short marks the pitch shows for a skill
// a player has learned on top of his position's. Traits can't be learned; anything not in a table counts as one.

export type SkillCategory = 'general' | 'agility' | 'strength' | 'passing' | 'devious' | 'mutation' | 'trait';

const BY_CATEGORY: Record<Exclude<SkillCategory, 'trait'>, string[]> = {
    general: ['Block', 'Dauntless', 'Fend', 'Frenzy', 'Kick', 'Pro', 'Steady Footing', 'Strip Ball', 'Sure Hands', 'Tackle', 'Taunt', 'Wrestle'],
    agility: ['Catch', 'Diving Catch', 'Diving Tackle', 'Dodge', 'Defensive', 'Hit and Run', 'Jump Up', 'Leap', 'Safe Pair of Hands', 'Side Step', 'Sprint', 'Sure Feet'],
    strength: ['Arm Bar', 'Brawler', 'Break Tackle', 'Bullseye', 'Grab', 'Guard', 'Juggernaut', 'Mighty Blow', 'Multiple Block', 'Stand Firm', 'Strong Arm', 'Thick Skull',
        'Piling On'],   // a Strength skill until 2020; still on some imported rosters
    passing: ['Accurate', 'Cannoneer', 'Cloud Burster', 'Dump-off', 'Give and Go', 'Hail Mary Pass', 'Leader', 'Nerves of Steel', 'On the Ball', 'Pass', 'Punt', 'Safe Pass'],
    devious: ['Dirty Player', 'Eye Gouge', 'Fumblerooski', 'Lethal Flight', 'Lone Fouler', 'Pile Driver', 'Put the Boot In', 'Quick Foul', 'Saboteur', 'Shadowing', 'Sneaky Git', 'Violent Innovator'],
    mutation: ['Big Hand', 'Claws', 'Disturbing Presence', 'Extra Arms', 'Foul Appearance', 'Horns', 'Iron Hard Skin', 'Monstrous Mouth', 'Prehensile Tail', 'Tentacles', 'Two Heads', 'Very Long Legs'],
};

const CATEGORY = new Map<string, SkillCategory>();
for (const [cat, names] of Object.entries(BY_CATEGORY)) for (const n of names) CATEGORY.set(n, cat as SkillCategory);

/** The Skill Table (2025 rulebook): each category's twelve skills in table order. Roll 2D6 one after the other: the first
 * picks the half (1–3, 4–6), the second the row. */
export function skillTable(cat: Exclude<SkillCategory, 'trait'>): string[] { return BY_CATEGORY[cat].slice(0, 12); }
export function skillFromRoll(cat: Exclude<SkillCategory, 'trait'>, first: number, second: number): string {
    return skillTable(cat)[(first <= 3 ? 0 : 6) + Math.max(1, Math.min(6, second)) - 1]!;
}
/** Elite skills: a player who gains one is worth 10,000 more (2025 rulebook). */
export const ELITE_SKILLS = ['Block', 'Dodge', 'Guard', 'Mighty Blow'];

/** Every skill in the 2025 skill tables (traits aren't learnable, so they aren't here). */
export const learnableSkills = (): string[] => [...CATEGORY.keys()];

/** The skill's category; anything not in a skill table (Loner, Stab, Right Stuff…) is a trait. */
export const skillCategory = (skill: string): SkillCategory => CATEGORY.get(skill) ?? 'trait';

/** Skills only for a player with one of these traits (2025 rulebook and its FAQ). */
const NEEDS: Record<string, string[]> = {
    'Bullseye': ['Throw Team-Mate', 'Kick Team-Mate'],
    'Strong Arm': ['Throw Team-Mate', 'Kick Team-Mate'],
    'Lethal Flight': ['Right Stuff'],
    'Saboteur': ['Secret Weapon'],
    // a trait that gives him a Special Action
    'Violent Innovator': ['Ball & Chain', 'Bombardier', 'Breathe Fire', 'Chainsaw', 'Hypnotic Gaze', 'Kick Team-Mate', 'Projectile Vomit', 'Stab'],
};
/** What can't go together on one player. */
const CLASH: [string, string[]][] = [
    ['Frenzy', ['Grab', 'Hit and Run', 'Multiple Block']],
    ['Pogo', ['Leap']],
    ['Ball & Chain', ['Diving Tackle', 'Eye Gouge', 'Frenzy', 'Grab', 'Hit and Run', 'Leap', 'Multiple Block', 'On the Ball', 'Shadowing', 'Steady Footing']],
];
/** Why a player with these skills and traits can't have this one too (null when he can). */
export function skillBarred(skill: string, has: readonly string[]): string | null {
    const needs = NEEDS[skill];
    if (needs && !needs.some(n => has.includes(n))) return needs.length > 2 ? `${skill} is only for players with a Special Action of their own.` : `${skill} is only for players with ${needs.join(' or ')}.`;
    const foe = CLASH.flatMap(([a, bs]) => (skill === a ? bs : bs.includes(skill) ? [a] : [])).find(x => has.includes(x));
    return foe ? `${skill} and ${foe} can’t go together.` : null;
}

/** Where the initials would make two skills look alike. */
const ABBR: Record<string, string> = { Taunt: 'Tn', Leader: 'Ld', 'Multiple Block': 'Mu' };

/** Two letters for the pitch: "Bl" for Block, "MB" for Mighty Blow, "NS" for Nerves of Steel. */
export function skillAbbr(skill: string): string {
    if (ABBR[skill]) return ABBR[skill];
    const words = skill.replace(/\(.*\)/, '').split(/[\s-]+/).filter(w => /^[A-Z]/.test(w));
    return words.length > 1 ? words.slice(0, 2).map(w => w[0]).join('') : (words[0] ?? skill).slice(0, 2);
}

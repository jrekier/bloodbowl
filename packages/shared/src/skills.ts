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

/** Where the initials would make two skills look alike. */
const ABBR: Record<string, string> = { Taunt: 'Tn', Leader: 'Ld', 'Multiple Block': 'Mu' };

/** Two letters for the pitch: "Bl" for Block, "MB" for Mighty Blow, "NS" for Nerves of Steel. */
export function skillAbbr(skill: string): string {
    if (ABBR[skill]) return ABBR[skill];
    const words = skill.replace(/\(.*\)/, '').split(/[\s-]+/).filter(w => /^[A-Z]/.test(w));
    return words.length > 1 ? words.slice(0, 2).map(w => w[0]).join('') : (words[0] ?? skill).slice(0, 2);
}

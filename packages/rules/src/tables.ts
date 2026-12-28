// Texts and tables a screen may want without the match engine. Import nothing from the engine here: the web app's first
// page uses these, and would carry the whole engine with them.

import type { Measure, Prayer, Weather } from './types.js';

/** What each Prayer does, in a line (for the screen). */
export const PRAYER_TEXT: Record<Prayer, string> = {
    'Treacherous Trapdoor': 'The trapdoors creak open: whoever steps on one falls through on a 1.',
    'Friends with the Ref': 'Arguing the call works on a 5 or a 6.',
    'Stiletto': 'A random player of thine gains Stab.',
    'Iron Man': 'One player of thy choice gets +1 AV.',
    'Knuckle Dusters': 'One player of thy choice gains Mighty Blow.',
    'Bad Habits': 'D3 random opponents gain Loner (2+).',
    'Greasy Cleats': 'A random opponent loses 1 MA.',
    'Blessing of Nuffle': 'A random player of thine gains Pro.',
    'Moles Under the Pitch': 'Their players are −1 to Rush.',
    'Perfect Passing': 'Completions are worth 2 SPP (no SPP in the app yet).',
    'Dazzling Catching': 'Catches from a pass earn 1 SPP (no SPP in the app yet).',
    'Fan Interaction': 'A casualty in the crowd earns the pusher 2 SPP (no SPP in the app yet).',
    'Fouling Frenzy': 'A casualty from a foul earns 2 SPP (no SPP in the app yet).',
    'Throw a Rock': 'Once, at the start of a turn: a rock at a random opponent, down on a 4+.',
    'Under Scrutiny': 'Their fouls that break armour get the fouler sent off.',
    'Intensive Training': 'A random player of thine learns a skill of thy choice.',
};

/** What each Desperate Measure does. */
export const MEASURE_TEXT: Record<Measure, string> = {
    'You Dope!': 'Once, after set-up: +1 ST or AG for one player for the game (a 1–2 at the end of each drive they play and they pass out).',
    'Razzle-dazzle': 'Once: a player who has just Blocked may take a Move action too, or one who has just moved may Block.',
    'Hangover': 'One of their players misses the first drive.',
    'Grudge Match': 'Once: a Foul, even if the team has fouled already this turn, that cannot get the fouler sent off.',
    'Set Piece': 'Once: a Pass that is accurate on a 2+ and caught on a 2+.',
    'Sports Espionage': 'Once, after a turnover: two more team re-rolls.',
    'Discarded Banana Skin': 'Once: an opponent who steps next to one of thy players slips over (Placed Prone, their action ends).',
    'Magic Scroll': 'A free Sports-Wizard.',
};

/** The Weather table, 2D6. */
const WEATHER: Record<number, Weather> = { 2: 'Sweltering Heat', 3: 'Very Sunny', 11: 'Pouring Rain', 12: 'Blizzard' };
export const weatherFor = (total: number): Weather => WEATHER[Math.max(2, Math.min(12, total))] ?? 'Perfect Conditions';

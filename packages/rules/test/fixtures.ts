import type { MatchSetup, TeamDef } from '../src/index.js';

const lineman = (name: string, team: 'h' | 'o') => team === 'h'
    ? { name, position: 'Lineman', ma: 6, st: 3, ag: 3, pa: 4, av: 9 }
    : { name, position: 'Lineman', ma: 5, st: 3, ag: 3, pa: 4, av: 10 };

export const REAVERS: TeamDef = {
    name: 'Reavers', rerolls: 2,
    players: [
        lineman('Aldo', 'h'),
        { name: 'Jorgen', position: 'Blitzer', ma: 7, st: 3, ag: 3, pa: 4, av: 9, skills: ['Block', 'Tackle'] },
        lineman('Bruno', 'h'),
        { name: 'Kurt', position: 'Catcher', ma: 8, st: 2, ag: 3, pa: 4, av: 8, skills: ['Catch', 'Dodge'] },
        { name: 'Lukas', position: 'Thrower', ma: 6, st: 3, ag: 3, pa: 2, av: 9, skills: ['Sure Hands', 'Pass'] },
        lineman('Max', 'h'),
        lineman('Otto', 'h'),
        lineman('Ulf', 'h'),
    ],
};

export const WARBOSSES: TeamDef = {
    name: 'Warbosses', rerolls: 2,
    players: [
        lineman('Grukk', 'o'),
        { name: 'Ugroth', position: 'Blitzer', ma: 6, st: 3, ag: 3, pa: 4, av: 10, skills: ['Block'] },
        lineman('Drukk', 'o'),
        lineman('Azog', 'o'),
        { name: 'Snaga', position: 'Thrower', ma: 5, st: 3, ag: 3, pa: 3, av: 9, skills: ['Sure Hands', 'Pass'] },
        lineman('Bolg', 'o'),
        lineman('Lugz', 'o'),
    ],
};

export const setup = (seed = 'test', patch?: (s: MatchSetup) => void): MatchSetup => {
    const s: MatchSetup = { seed, home: structuredClone(REAVERS), away: structuredClone(WARBOSSES) };
    patch?.(s);
    return s;
};

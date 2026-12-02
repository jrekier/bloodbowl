// Seeded, serialisable PRNG (sfc32). Its 4-word state lives in MatchState.rng
// and never leaves the server, so a coach cannot predict the next die.
// Tests can force dice through ctx.forced.

import type { MatchState } from './types.js';

export function seedRng(seed: string): [number, number, number, number] {
    // xmur3 string hash → four 32-bit words
    let h = 1779033703 ^ seed.length;
    for (let i = 0; i < seed.length; i++) {
        h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
        h = (h << 13) | (h >>> 19);
    }
    const next = () => {
        h = Math.imul(h ^ (h >>> 16), 2246822507);
        h = Math.imul(h ^ (h >>> 13), 3266489909);
        return (h ^= h >>> 16) >>> 0;
    };
    return [next(), next(), next(), next()];
}

function sfc32(s: [number, number, number, number]): number {
    let [a, b, c, d] = s;
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    const t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    const out = (t + d) | 0;
    c = (c + out) | 0;
    s[0] = a >>> 0; s[1] = b >>> 0; s[2] = c >>> 0; s[3] = d >>> 0;
    return (out >>> 0) / 4294967296;
}

export interface Ctx {
    events: import('./types.js').GameEvent[];
    /** Dice to use before the PRNG — tests only. */
    forced: number[];
}

export function roll(state: MatchState, ctx: Ctx, sides = 6): number {
    const f = ctx.forced.shift();
    if (f !== undefined) {
        if (!Number.isInteger(f) || f < 1 || f > sides) throw new Error(`forced die ${f} is not a d${sides}`);
        return f;
    }
    return 1 + Math.floor(sfc32(state.rng) * sides);
}

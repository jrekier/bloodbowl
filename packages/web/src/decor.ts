// Mess and ceremony: what the match leaves on the turf, and the proclamations
// the heralds bellow when something happens. Derived from rules events only.

import type { GameEvent, Sq } from '@bb/rules';

export interface Scar { at: Sq; kind: 'divot' | 'blood' | 'goo'; n: number }

const MAX_SCARS = 80;

/** Divots where players hit the turf, blood where they didn't get up, vomit where a Troll was involved. */
export function addScars(prev: Scar[], events: GameEvent[]): Scar[] {
    const out = [...prev];
    let n = prev.length ? prev[prev.length - 1]!.n + 1 : 1;
    const pos = new Map<string, Sq>();
    for (const e of events) {
        if (e.e === 'knockedDown' && e.at) { pos.set(e.player, e.at); out.push({ at: e.at, kind: 'divot', n: n++ }); }
        if (e.e === 'injury' && !e.crowd && e.result !== 'stunned') {
            const at = e.at ?? pos.get(e.player);
            if (at) out.push({ at, kind: 'blood', n: n++ });
        }
    }
    if (events.some(e => e.e === 'vomit' && e.ok)) {
        const last = [...events].reverse().find(e => e.e === 'injury' || e.e === 'knockedDown') as { at?: Sq } | undefined;
        if (last?.at) out.push({ at: last.at, kind: 'goo', n: n++ });
    }
    return out.slice(-MAX_SCARS);
}

/** Deterministic little random from an integer (for shapes and quips). */
export function hash(n: number) {
    let x = (n * 2654435761) >>> 0;
    x ^= x >>> 15; x = Math.imul(x, 2246822519) >>> 0; x ^= x >>> 13;
    return (x >>> 0) / 4294967296;
}

export interface Proclamation { title: string; quip: string; tone: 'glory' | 'shame' | 'gore' }

const Q = {
    td: ['Huzzah! The crowd riots in approval.', 'Glory! Somewhere a minstrel weeps with joy.', 'Into the end zone, as the prophecy foretold.', 'Let the bells of the cathedral ring. Loudly.'],
    turnover: ['Shame upon thy house.', 'The jesters shall sing of this. Mockingly.', 'Thy ancestors avert their gaze.', 'A most ignoble blunder.'],
    cas: ['Fetch the apothecary. And a bucket.', 'He shall not be walking that one off.', 'The crowd demands more. They always do.', 'A fine day for the surgeon\'s guild.'],
    ko: ['He sleepeth like a babe.', 'Seeing stars, and possibly angels.', 'Out cold, like a tavern drunkard.'],
    intercept: ['Thievery most foul!', 'Snatched from the very air!', 'A gift from the gods. The wrong gods.'],
    fumble: ['Butterfingers!', 'The ball hath a will of its own.', 'Greased by sorcery, surely.'],
    sentOff: ['The referee hath been insufficiently bribed.', 'Banished from the field, in disgrace!', 'The ref saw. Curse his eyes.'],
    eaten: ['Nom.', 'Well. He looked tasty.', 'Chew thoroughly, as Mother said.'],
    kickoff: ['Let the carnage commence!', 'May the gods have mercy. They shan\'t.'],
    conceded: ['They have fled the field, tails betwixt their legs.', 'Cowardice! The crowd pelts them with turnips.', 'Run away! Run away!'],
    gameOver: ['The final horn soundeth!', 'And so ends another glorious bloodbath.'],
    dead: ['Lay him in the cold ground. With his boots on.', 'The Undertakers\' Guild sends its thanks.', 'Gone to the great dugout in the sky.'],
    skill: ['Practice maketh… something.', 'The coach is astonished. So is the player.', 'A miracle of training, or of luck.'],
    offer: ['A scout from the big leagues waves a purse.', 'Fame calls. And gold. Mostly gold.'],
};
const pick = (list: string[], n: number) => list[Math.floor(hash(n) * list.length)]!;
export type QuipKind = keyof typeof Q;
/** A herald's line for a moment, the same each time for the same `n`. */
export const quip = (kind: QuipKind, n: number) => pick(Q[kind], n);

/** The most remarkable thing in a batch of events, if anything deserves a herald. */
export function proclaim(events: GameEvent[], salt: number): Proclamation | null {
    const has = (f: (e: GameEvent) => boolean) => events.some(f);
    if (has(e => e.e === 'conceded')) return { title: 'Conceded!', quip: pick(Q.conceded, salt), tone: 'shame' };
    if (has(e => e.e === 'gameOver')) return { title: 'Full Time!', quip: pick(Q.gameOver, salt), tone: 'glory' };
    if (has(e => e.e === 'touchdown')) return { title: 'Touchdown!', quip: pick(Q.td, salt), tone: 'glory' };
    if (has(e => e.e === 'injury' && e.result === 'cas')) return { title: 'Casualty!', quip: pick(Q.cas, salt), tone: 'gore' };
    if (has(e => e.e === 'alwaysHungry' && !!e.eaten)) return { title: 'Devoured!', quip: pick(Q.eaten, salt), tone: 'gore' };
    if (has(e => e.e === 'sentOff')) return { title: 'Sent Off!', quip: pick(Q.sentOff, salt), tone: 'shame' };
    if (has(e => e.e === 'intercept' && e.ok)) return { title: 'Intercepted!', quip: pick(Q.intercept, salt), tone: 'shame' };
    if (has(e => e.e === 'injury' && e.result === 'ko')) return { title: 'Knocked Out!', quip: pick(Q.ko, salt), tone: 'gore' };
    if (has(e => e.e === 'turnover')) {
        const fumble = has(e => (e.e === 'pass' && e.result === 'fumble') || (e.e === 'roll' && e.test === 'pickup' && !e.ok) || (e.e === 'roll' && e.test === 'catch' && !e.ok));
        return fumble ? { title: 'Fumble!', quip: pick(Q.fumble, salt), tone: 'shame' } : { title: 'Turnover!', quip: pick(Q.turnover, salt), tone: 'shame' };
    }
    if (has(e => e.e === 'kick')) return { title: 'Kick-off!', quip: pick(Q.kickoff, salt), tone: 'glory' };
    return null;
}

/** A class that shrinks a long team name a step or two, so it fits the space kept for it on two lines. */
export function nameFit(name: string | undefined): string {
    const n = (name ?? '').length;
    return n > 28 ? ' xlong' : n > 17 ? ' long' : '';
}

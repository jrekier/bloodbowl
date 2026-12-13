// Expected value of a pass: what can happen to the ball between the throw and the catch, each outcome with its chance.
// The coach weighs these against what each outcome is worth (strategy.ts: touchdowns), so a pass is tried whenever
// its gains outweigh its risks, not only when it clears a fixed bar.

import { has, interceptChance, passPreview, teamRerollReady, type MatchState, type Sq } from '@bb/rules';

export interface PassOdds {
    /** Caught by the team-mate we aimed at. */
    complete: number;
    /** Caught by one of theirs on the way. */
    intercepted: number;
    /** On the ground (fumbled, wide, dropped): a turnover, the ball loose near the target or the thrower. */
    loose: number;
    /** Of the loose ball, the share that ends at the thrower's feet (a fumble). */
    fumbleShare: number;
    dist: number;
}

/**
 * The pass from where the thrower stands to the team-mate on `to`. The throw is re-rolled with Pass, or with the team
 * re-roll when it's free; the catch with Catch, or with the team re-roll if the throw didn't need it. One of theirs in
 * the corridor tries to intercept (they send their best), accurate or not.
 */
export function passOdds(s: MatchState, passerId: string, to: Sq): PassOdds | null {
    const passer = s.players[passerId];
    const pp = passPreview(s, passerId, to);
    if (!passer || !pp.receiver || pp.pCatch === null) return null;
    const recv = s.players[pp.receiver]!;
    const acc = pp.pAccurate, fum = pp.pFumble;
    const proSkill = has(passer, 'Pass');
    const teamRR = teamRerollReady(s, passer.team);
    // the catch: pCatch already includes Catch; the team re-roll helps when it's still in hand
    const c1 = pp.pCatch;
    const cWithRR = has(recv, 'Catch') ? c1 : c1 + (1 - c1) * c1;
    // throw: first roll, then a re-roll if allowed
    const pAccFirst = acc;
    let pAccSecond = 0, pFumble = fum;
    const rrLeftAfterFirst = teamRR;
    let rrLeftAfterSecond = teamRR;
    if (proSkill || teamRR) {
        pAccSecond = (1 - acc) * acc;
        pFumble = (1 - acc) * fum;
        if (!proSkill) rrLeftAfterSecond = false;
    }
    const catchAfter = (rr: boolean) => (rr ? cWithRR : c1);
    // interception: the best of theirs in the corridor gets one try
    let pInt = 0;
    for (const id of pp.interceptors) pInt = Math.max(pInt, interceptChance(s, id, true).p);
    const caught = pAccFirst * catchAfter(rrLeftAfterFirst) + pAccSecond * catchAfter(rrLeftAfterSecond);
    const complete = (1 - pInt) * caught;
    const intercepted = pInt * (1 - pFumble);
    const loose = Math.max(0, 1 - complete - intercepted);
    return { complete, intercepted, loose, fumbleShare: loose > 0 ? Math.min(1, ((1 - pInt) * pFumble) / loose) : 0, dist: pp.dist };
}

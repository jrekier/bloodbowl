// Block odds: what a block is likely to do, given who picks the die. Shared by the planner's
// approach squares (the app) and the computer coach.

import { has } from './board.js';
import type { BlockFace, Coach, Player } from './types.js';

const FACES: BlockFace[] = ['ATT_DOWN', 'BOTH_DOWN', 'PUSH', 'PUSH', 'STUMBLE', 'POW'];

export interface FaceOutcome { attDown: boolean; defDown: boolean }

/** What one face does, with the skills that change it. */
export function faceOutcome(face: BlockFace, att: Player, def: Player): FaceOutcome {
    switch (face) {
        case 'ATT_DOWN': return { attDown: true, defDown: false };
        case 'PUSH': return { attDown: false, defDown: false };
        case 'POW': return { attDown: false, defDown: true };
        case 'STUMBLE': return { attDown: false, defDown: !(has(def, 'Dodge') && !has(att, 'Tackle')) };
        case 'BOTH_DOWN': {
            if (has(att, 'Wrestle') || has(def, 'Wrestle')) return { attDown: false, defDown: true };   // both prone, no turnover: roughly a knock-down
            return { attDown: !has(att, 'Block'), defDown: !has(def, 'Block') };
        }
    }
}

/** How good a face is for the attacking side (higher is better). */
export function faceValue(face: BlockFace, att: Player, def: Player, carrier: string | null): number {
    const o = faceOutcome(face, att, def);
    let v = 0;
    if (o.defDown) v += 1 + (carrier === def.id ? 1.5 : 0);
    if (o.attDown) v -= 1.6 + (carrier === att.id ? 2 : 0);    // a turnover costs the rest of the turn
    if (face === 'PUSH' && carrier === def.id) v += 0.2;
    return v;
}

/** `pBoth`: both of them down, counted in the other two as well. */
export interface BlockOdds { pAttDown: number; pDefDown: number; pBoth?: number; ev: number }

/** Block odds already worked out. They depend only on what `oddsKey` packs, and the computer coach asks thousands of times a turn. */
const KNOWN = new Map<number, BlockOdds>();
/** Everything faceOutcome and faceValue look at. A skill they start reading must be added here too. */
const oddsKey = (att: Player, def: Player, n: number, chooser: Coach, carrier: string | null) =>
    (has(att, 'Wrestle') || has(def, 'Wrestle') ? 1 : 0) | (has(att, 'Block') ? 2 : 0) | (has(def, 'Block') ? 4 : 0)
    | (has(def, 'Dodge') && !has(att, 'Tackle') ? 8 : 0) | (chooser === att.team ? 16 : 0)
    | (carrier === att.id ? 32 : 0) | (carrier === def.id ? 64 : 0) | (n << 7);

/** Every way n dice can land, the chooser picking the face best for his side. */
export function blockOdds(att: Player, def: Player, n: number, chooser: Coach, carrier: string | null): BlockOdds {
    const key = oddsKey(att, def, n, chooser, carrier);
    let o = KNOWN.get(key);
    if (!o) KNOWN.set(key, o = workOut(att, def, n, chooser, carrier));
    return { ...o };
}

function workOut(att: Player, def: Player, n: number, chooser: Coach, carrier: string | null): BlockOdds {
    let pa = 0, pd = 0, both = 0, ev = 0, total = 0;
    const rec = (k: number, faces: BlockFace[]) => {
        if (k === n) {
            const vals = faces.map(f => faceValue(f, att, def, carrier));
            const pickIdx = vals.indexOf(chooser === att.team ? Math.max(...vals) : Math.min(...vals));
            const o = faceOutcome(faces[pickIdx]!, att, def);
            total++;
            if (o.attDown) pa++;
            if (o.defDown) pd++;
            if (o.attDown && o.defDown) both++;
            ev += vals[pickIdx]!;
            return;
        }
        for (const f of FACES) rec(k + 1, [...faces, f]);
    };
    rec(0, []);
    return { pAttDown: pa / total, pDefDown: pd / total, pBoth: both / total, ev: ev / total };
}

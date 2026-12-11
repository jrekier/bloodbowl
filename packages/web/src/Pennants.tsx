// The pennants: the Prayers to Nuffle and Desperate Measures each team rolled before the game, hung up on the screen
// when the match starts. One pennant per roll, in the team's colour: an emblem, the name, and what it did. They drop
// in one after another with a little swing. The engine rolled them (state.extras[coach].rolls): this only shows them.

import type { Coach, MatchState, NuffleRoll } from '@bb/rules';
import { emblem } from './emblems';
import { css, type RGB } from './kits';

export type TeamRoll = NuffleRoll & { coach: Coach };

/** Every roll made before this match, home's first. */
export const pregameRolls = (s: MatchState): TeamRoll[] =>
    (['home', 'away'] as Coach[]).flatMap(c => (s.extras?.[c]?.rolls ?? []).map(r => ({ ...r, coach: c })));

// shown once per match, so a reload doesn't show them all again
const hash = (t: string) => { let h = 5381; for (let i = 0; i < t.length; i++) h = (Math.imul(h, 33) ^ t.charCodeAt(i)) >>> 0; return h.toString(36); };
export const pennantsKey = (s: MatchState, rolls: TeamRoll[]) => `bb.pennants.${hash(JSON.stringify(rolls) + s.teams.home.name + s.teams.away.name)}`;
export const pennantsSeen = (key: string) => { try { return localStorage.getItem(key) === '1'; } catch { return false; } };
export const markPennantsSeen = (key: string) => { try { localStorage.setItem(key, '1'); } catch { /* private mode */ } };

/** What fits on a pennant. The full rules are in the log and the turn panel. */
const SHORT: Record<string, string> = {
    'Treacherous Trapdoor': 'Step on a trapdoor and fall through on a 1.', 'Friends with the Ref': 'Arguing the call works on a 5 or 6.',
    'Stiletto': 'A random player gains Stab.', 'Iron Man': 'One player gets +1 AV.', 'Knuckle Dusters': 'One player gains Mighty Blow.',
    'Bad Habits': 'D3 opponents gain Loner (2+).', 'Greasy Cleats': 'An opponent loses 1 MA.', 'Blessing of Nuffle': 'A random player gains Pro.',
    'Moles Under the Pitch': 'Their rushes are at −1.', 'Perfect Passing': 'Completions are worth 2 SPP.', 'Dazzling Catching': 'Catches earn 1 SPP.',
    'Fan Interaction': 'Crowd casualties earn 2 SPP.', 'Fouling Frenzy': 'Foul casualties earn 2 SPP.', 'Throw a Rock': 'Once: a rock at an opponent, down on 4+.',
    'Under Scrutiny': 'Their fouls that break armour are seen.', 'Intensive Training': 'A player learns a skill of thy choice.',
    'You Dope!': 'Once: +1 ST or AG for a player… who may pass out.', 'Razzle-dazzle': 'Once: a player takes a second action.',
    'Hangover': 'One of theirs misses the first drive.', 'Grudge Match': 'Once: a foul the ref never sees.', 'Set Piece': 'Once: a pass thrown and caught on 2+.',
    'Sports Espionage': 'Once, after a turnover: two re-rolls.', 'Discarded Banana Skin': 'Once: trip an opponent stepping up.', 'Magic Scroll': 'A free Sports-Wizard.',
};
/** Prayers that went on random players: the pennant names them ("Sam Quick gains Stab for the game."). */
const NAMES_PLAYERS = new Set(['Stiletto', 'Blessing of Nuffle', 'Bad Habits', 'Greasy Cleats']);

/** Light team colours get dark lettering. */
const light = ([r, g, b]: RGB) => 0.299 * r + 0.587 * g + 0.114 * b > 165;

function Pennant({ roll, colour, i }: { roll: TeamRoll; colour: RGB; i: number }) {
    const name = roll.results[roll.results.length - 1]!;
    const text = (NAMES_PLAYERS.has(name) && roll.detail) || SHORT[name] || roll.detail;
    return (
        <div className={`pn ${roll.table}${light(colour) ? ' light' : ''}`} style={{ ['--team' as string]: css(colour), ['--i' as string]: i }}>
            <div className="pn-cloth"><div className="pn-in">
                <div className="pn-kind">{roll.table === 'prayer' ? 'Prayer to Nuffle' : 'Desperate Measure'}</div>
                <div className="pn-medal"><svg viewBox="0 0 48 48" aria-hidden="true" dangerouslySetInnerHTML={{ __html: emblem(name, `${roll.coach}${i}`) }} /></div>
                <div className="pn-name">{name}</div>
                <div className="pn-desc">{text}</div>
            </div></div>
        </div>
    );
}

export function Pennants({ s, rolls, colours, onClose }: { s: MatchState; rolls: TeamRoll[]; colours: Record<Coach, RGB>; onClose: () => void }) {
    let i = 0;
    return (
        <div className="pn-overlay" role="dialog" aria-label="Prayers and Desperate Measures for this match" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
            <div className="pn-show">
                <div className="pn-head">Nuffle has heard thee</div>
                <div className="pn-sub">Prayers and Desperate Measures for this match</div>
                {(['home', 'away'] as Coach[]).filter(c => rolls.some(r => r.coach === c)).map(c => (
                    <div className="pn-team" key={c}>
                        <div className="pn-team-h"><i style={{ background: css(colours[c]) }} />{s.teams[c].name}</div>
                        <div className="pn-rope">{rolls.filter(r => r.coach === c).map(r => <Pennant key={i} roll={r} colour={colours[c]} i={i++} />)}</div>
                    </div>
                ))}
                <div className="pn-foot"><button className="btn pri" onClick={onClose}>To the pitch!</button></div>
            </div>
        </div>
    );
}

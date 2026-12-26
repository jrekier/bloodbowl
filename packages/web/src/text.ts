// Turns kernel events into play-by-play lines.

import { rulesOf, type ActivationKind, type BlockFace, type Casualty, type Coach, type GameEvent, type MatchState, type Sq, type Weather } from '@bb/rules';

export interface LogLine {
    text: string;
    /** turn: a new turn or drive; act: a player starts an action (the lines after it belong to him);
     *  td / turnover: drawn as bands; bad / good: red or green ink. */
    kind?: 'turn' | 'act' | 'bad' | 'good' | 'td' | 'turnover';
    /** Whose turn, action or touchdown: the log marks it in the team's colour. */
    team?: Coach;
    act?: ActivationKind;
    /** Player names in the text, set in bold. */
    names?: string[];
    /** Rules named in the text, in the order they appear: [the words as written, the rule they open]. */
    rules?: [string, string][];
    /** Block dice: the log draws these faces after `lead` (the text before them), then `after`. */
    faces?: BlockFace[];
    lead?: string;
    after?: string;
}

/** What each weather does to play (Core Rules, Weather Table). */
export const WEATHER_EFFECT: Record<Weather, string> = {
    'Sweltering Heat': 'At the end of each drive D3 players from each side collapse and miss the next one.',
    'Very Sunny': '−1 to passes and Throw Team-Mate.',
    'Perfect Conditions': '',
    'Pouring Rain': '−1 to pick up, catch or intercept the ball.',
    'Blizzard': 'Rushes fail on a 1 or 2; only Quick or Short passes.',
};

export const ACT_LABEL: Record<ActivationKind, string> = {
    move: 'Move', block: 'Block', blitz: 'Blitz', pass: 'Pass', handoff: 'Hand-off', foul: 'Foul', ttm: 'Throw team-mate', ktm: 'Kick team-mate', secure: 'Secure the ball', bomb: 'Throw bomb', punt: 'Punt', gaze: 'Hypnotic Gaze', chain: 'Ball & Chain',
};

const FACE: Record<BlockFace, string> = {
    ATT_DOWN: 'Attacker Down', BOTH_DOWN: 'Both Down', PUSH: 'Push', STUMBLE: 'Stumble', POW: 'POW',
};
export const faceLabel = (f: BlockFace) => FACE[f];
/** Net modifier on an armour or injury roll (assists, Mighty Blow, Dirty Player, Arm Bar…), signed. */
const modText = (mod: number) => (mod > 0 ? `+${mod}` : mod < 0 ? `−${-mod}` : '');
const needed =(target: number, mod: number) => `${Math.min(6, Math.max(2, target - mod))}+`;
const TEST: Record<string, string> = { rush: 'Rush', dodge: 'Dodge', pickup: 'Pick-up', catch: 'Catch', standUp: 'Stand up', landing: 'Landing', trait: 'Trait', pro: 'Pro', jump: 'Jump' };

const CAS: Record<Casualty, string> = { bh: 'Badly Hurt', sh: 'Seriously Hurt', si: 'Serious Injury', li: 'Lasting Injury', dead: 'Dead' };
export const casualtyName = (c: Casualty) => CAS[c];

// Tokens the log draws as pictures (LogText.tsx): a D8 as a triangle, a d6 as a die, a casualty as a badge.
// `dim`: a roll that didn't count (the higher kick die, the casualty the apothecary didn't keep).
const d8 = (n: number) => `{d8:${n}}`;
const d6 = (n: number, dim = false) => `{d6:${n}${dim ? '~' : ''}}`;
const cas = (c: Casualty, dim = false) => `{cas:${c}${dim ? '~' : ''}}`;

/** All the lines for a batch of events, with the ones that only repeat a neighbour folded in. */
export function describeAll(events: GameEvent[], s: MatchState): LogLine[] {
    const out: LogLine[] = [];
    events.forEach((ev, i) => {
        const next = events[i + 1], prev = events[i - 1];
        // Changing Weather: the kick-off line already names the new weather, so its effect goes there
        if (ev.e === 'weather' && next?.e === 'kickoffEvent' && next.event === 'Changing Weather') return;
        const l = describe(ev, s);
        if (!l) return;
        if (ev.e === 'kickoffEvent' && prev?.e === 'weather' && ev.event === 'Changing Weather' && WEATHER_EFFECT[prev.weather] && rulesOf(s).weatherEffects)
            l.text += ` ${WEATHER_EFFECT[prev.weather]}`;
        // a kicked ball out of play: say so on the kick or bounce line that sent it there
        const last = out[out.length - 1];
        if (ev.e === 'touchback' && !ev.player && last && (prev?.e === 'ballBounce' || prev?.e === 'kick')) {
            last.text = `${last.text.replace(/\.$/, '')} — touchback!`;
            return;
        }
        out.push(l);
    });
    return out;
}

export function describe(ev: GameEvent, s: MatchState): LogLine | null {
    const names: string[] = [];
    const n = (id: string) => { const name = s.players[id]?.name ?? id; if (!names.includes(name)) names.push(name); return name; };
    const l = line(ev, s, n);
    if (!l) return null;
    if (names.length) l.names = names;
    const rules = ruleMentions(ev, l.text);
    if (rules.length) l.rules = rules;
    return l;
}

/** The basic rule behind a roll line's label ("Dodge 3+" is a dodge, not the Dodge skill). */
const TEST_RULE: Record<string, string> = { Rush: 'Rush', Dodge: 'Dodging', Jump: 'Jump', 'Secure the ball': 'Secure the Ball' };

/** Rules a log line names, so the log can open them: the skill or trait used, a re-roll's source, the weather… */
function ruleMentions(ev: GameEvent, text: string): [string, string][] {
    const out: [string, string][] = [];
    let from = 0;                                   // in reading order: the same words may name two rules ("Dodge 3+ … (Dodge)")
    const add = (shown: string, rule = shown) => {
        const at = text.indexOf(shown, from);
        if (at < 0) return;
        out.push([shown, rule]);
        from = at + shown.length;
    };
    switch (ev.e) {
        case 'roll': {
            if (ev.trait) add(ev.trait);
            else { const label = ev.secure ? 'Secure the ball' : TEST[ev.test]; if (label && TEST_RULE[label]) add(label, TEST_RULE[label]); }
            if (ev.reroll && ev.reroll !== 'team') add(ev.reroll, ev.reroll === 'Veteran' ? 'Sevens Veteran' : ev.reroll);
            if (ev.bonus) add(ev.bonus.skill);
            break;
        }
        case 'pass': if (ev.reroll && ev.reroll !== 'team') add(ev.reroll); break;
        case 'trait': add(ev.trait); break;
        case 'skill': add(ev.skill, ev.skill === 'Veteran' ? 'Sevens Veteran' : ev.skill); break;
        case 'weather': add(ev.weather); break;
        case 'heat': add('Sweltering Heat'); break;
        case 'raised': add(ev.plague ? 'Plague Ridden' : 'Masters of Undeath'); break;
        case 'saw': add('chainsaw', 'Chainsaw'); break;
        case 'chomp': add('chomps', 'Monstrous Mouth'); break;
        case 'gaze': add('gaze', 'Hypnotic Gaze'); break;
        case 'bite': add('Bloodlust', 'Bloodlust (2+)'); break;
        case 'chain': add('chain', 'Ball & Chain'); break;
        case 'tentacles': add('Tentacles'); break;
        case 'regeneration': add('regenerates', 'Regeneration'); break;
        case 'stab': add('stabs', 'Stab'); break;
        case 'breathe': add('breathes fire', 'Breathe Fire'); break;
        case 'vomit': add('vomits', 'Projectile Vomit'); break;
        case 'alwaysHungry': add(ev.eatDie ? 'gets hungry' : 'resists a snack', 'Always Hungry'); break;
        case 'turnover': add('Turnover'); break;
        case 'inducement': add(ev.what.replace(/^Prayer: /, '')); add('Regeneration'); break;
    }
    return out;
}

function line(ev: GameEvent, s: MatchState, n: (id: string) => string): LogLine | null {
    const team = (c: 'home' | 'away') => s.teams[c].name;
    switch (ev.e) {
        case 'turnStart': return { text: `Turn ${ev.turn} · ${team(ev.coach)}${ev.turn === 1 ? ` · half ${ev.half}` : ''}`, kind: 'turn', team: ev.coach };
        case 'turnEnd': return null;
        case 'cancelActivation': return { text: `${n(ev.player)} thinks better of it (${ACT_LABEL[ev.as]} cancelled).` };
        case 'activate': return { text: `${n(ev.player)} — ${ACT_LABEL[ev.as]}`, kind: 'act', act: ev.as, team: s.players[ev.player]?.team };
        case 'standUp': return { text: `${n(ev.player)} stands up.` };
        case 'move': return null;
        case 'roll': return {
            text: `${ev.trait ?? (ev.secure ? 'Secure the ball' : TEST[ev.test])} ${needed(ev.target, ev.mod)}: rolled ${ev.die}${ev.reroll ? ` (${ev.reroll === 'team' ? 'team reroll' : ev.reroll})` : ''}${bonusText(ev.bonus, ev.die + ev.mod)} — ${ev.ok ? 'made it' : 'failed'}.`,
            kind: ev.ok ? undefined : 'bad',
        };
        case 'blockDice': {
            const lead = `${n(ev.att)} blocks ${n(ev.def)}:`, after = ev.chooser !== s.players[ev.att]?.team ? ' (defender picks)' : '';
            return { text: `${lead} ${ev.dice.map(faceLabel).join(' · ')}${after}`, lead, faces: ev.dice, after };
        }
        case 'blockChoice': return { text: `→ ${faceLabel(ev.face)}`, lead: '→', faces: [ev.face], after: ` ${faceLabel(ev.face)}` };
        case 'push': return ev.to ? null : { text: `${n(ev.player)} is pushed into the crowd!`, kind: 'bad' };
        case 'followUp': return { text: `${n(ev.player)} follows up.` };
        case 'knockedDown': return { text: `${n(ev.player)} goes down.`, kind: 'bad' };
        case 'armour': return { text: `Armour ${ev.dice[0]}+${ev.dice[1]}${modText(ev.mod)}: ${ev.broken ? 'broken!' : 'holds.'}` };
        case 'injury': return { text: `Injury ${ev.dice[0]}+${ev.dice[1]}${modText(ev.mod)}: ${ev.result === 'stunned' ? (ev.crowd ? 'stunned — to the reserves' : 'stunned') : ev.result === 'ko' ? "KO'd" : 'casualty!'}`, kind: 'bad' };
        case 'ballBounce': return { text: `Ball bounces ${d8(ev.die)}.` };
        case 'throwIn': return { text: 'The crowd throws the ball back in.' };
        case 'punt': return { text: `${n(ev.player)} punts the ball: ${ev.dirDie} for the direction, ${ev.distDie} square${ev.distDie > 1 ? 's' : ''}${ev.out ? ', into the crowd!' : '.'}`, ...(ev.out ? { kind: 'bad' as const } : {}) };
        case 'ballLands': return null;
        case 'explosion': {
            if (ev.crowd) return { text: 'The bomb goes off in the crowd.' };
            // the square's player is hit outright; each one beside it rolled a D6 (`dice`, in order), hit on 4+
            const centre = ev.hit.length > ev.dice.filter(d => d >= 4).length ? ev.hit[0]! : null;
            const hits = ev.hit.filter(id => id !== centre), misses = [...ev.missed];
            const beside = ev.dice.map(d => `${n((d >= 4 ? hits : misses).shift()!)} rolled ${d}${d >= 4 ? ' (hit)' : ''}`);
            return {
                text: centre || beside.length
                    ? `BOOM! The bomb goes off${centre ? `: ${n(centre)} takes it full on` : ''}${beside.length ? `${centre ? '; ' : ': '}${beside.join(', ')}` : ''}.`
                    : 'BOOM! The bomb goes off with no one near.',
                kind: ev.hit.length ? 'bad' : undefined,
            };
        }
        case 'pickUp': return { text: `${n(ev.player)} picks up the ball.`, kind: 'good' };
        case 'catch': return { text: `${n(ev.player)} catches the ball.`, kind: 'good' };
        case 'teamReroll': return { text: `${team(ev.coach)} use a team reroll.` };
        case 'turnover': return { text: `Turnover — ${ev.reason}.`, kind: 'turnover', team: ev.coach };
        case 'touchdown': return { text: `Touchdown ${team(ev.coach)}! ${n(ev.player)} scores.`, kind: 'td', team: ev.coach };
        case 'pass': return { text: `${n(ev.player)} throws a ${ev.range.toLowerCase()} pass (${ev.target}+): rolled ${ev.die}${ev.reroll ? ` (${ev.reroll === 'team' ? 'team reroll' : 'Pass'})` : ''} — ${ev.result}.`, kind: ev.result === 'accurate' ? 'good' : 'bad' };
        case 'scatter': return null;
        case 'intercept': return { text: `${n(ev.player)} tries to intercept (${ev.target}+): rolled ${ev.die} — ${ev.ok ? 'INTERCEPTED!' : 'misses.'}`, kind: ev.ok ? 'bad' : undefined };
        case 'handoff': return { text: `${n(ev.player)} hands off to ${n(ev.to)}.` };
        case 'foul': return { text: `${n(ev.player)} puts the boot into ${n(ev.target)}!` };
        case 'sentOff': return ev.secretWeapon
            ? { text: `The referee has had enough of ${n(ev.player)}'s secret weapon — sent off!`, kind: 'bad' }
            : { text: `The referee saw that — ${n(ev.player)} is sent off!`, kind: 'bad' };
        case 'argue': return ev.ok
            ? { text: `${n(ev.player)} argues the call: rolled ${ev.die} — the ref relents, they stay. The turn still ends.`, kind: 'good' }
            : { text: `${n(ev.player)} argues the call: rolled ${ev.die} — the ref won't hear it.${ev.banned ? ' No more arguing this game.' : ''}`, kind: 'bad' };
        case 'bribe': return ev.ok && ev.secretWeapon
            ? { text: `A purse changes hands: rolled ${ev.die} — the ref saw nothing. ${n(ev.player)} will be back next drive.`, kind: 'good' }
            : ev.ok
            ? { text: `A purse changes hands: rolled ${ev.die} — the ref saw nothing. ${n(ev.player)} stays, no turnover.`, kind: 'good' }
            : { text: `The ref pockets the bribe: rolled ${ev.die} — and sends ${n(ev.player)} off anyway.`, kind: 'bad' };
        case 'casualty': return { text: `${n(ev.player)}: ${cas(ev.result)}${ev.decay ? ` (rolled ${ev.die}, +1 for Decay)` : ''}`, kind: 'bad' };
        case 'alwaysHungry': return {
            text: ev.eaten ? `${n(ev.player)} gets hungry (rolled ${ev.die})… rolled ${ev.eatDie} — and EATS ${n(ev.missile)}!`
                : ev.eatDie ? `${n(ev.player)} gets hungry (rolled ${ev.die}); rolled ${ev.eatDie} — ${n(ev.missile)} squirms free (fumble).`
                : `${n(ev.player)} resists a snack: rolled ${ev.die}.`,
            kind: ev.eaten || ev.eatDie ? 'bad' : undefined,
        };
        case 'throwMate': return { text: `${n(ev.player)} ${ev.kick ? 'kicks' : 'throws'} ${n(ev.missile)} (${ev.target}+): rolled ${ev.die} — ${ev.result}.`, kind: ev.result === 'fumble' ? 'bad' : ev.result === 'superb' ? 'good' : undefined };
        case 'crashLanding': return { text: `${n(ev.missile)} crash-lands on ${n(ev.onto)}!`, kind: 'bad' };
        case 'toss': return ev.kick === undefined ? { text: ev.extra && ev.rolls ? `Roll-off for extra time, ${ev.rolls[0]} against ${ev.rolls[1]}: ${team(ev.winner)} win it.` : `${team(ev.winner)} win the toss.` } : { text: `${team(ev.winner)} choose to ${ev.kick ? 'kick' : 'receive'}.` };
        case 'weather': return { text: `Weather: ${ev.weather}.${WEATHER_EFFECT[ev.weather] && rulesOf(s).weatherEffects ? ` ${WEATHER_EFFECT[ev.weather]}` : ''}` };
        case 'heat': return {
            text: `Sweltering Heat (D3: ${ev.die}): ${ev.players.length ? `${ev.players.map(n).join(', ')} collapse${ev.players.length === 1 ? 's' : ''} in the heat and miss${ev.players.length === 1 ? 'es' : ''} the next drive.` : 'nobody collapses.'}`,
            kind: ev.players.length ? 'bad' : undefined,
        };
        case 'saw': return { text: `${n(ev.player)} swings the chainsaw at ${n(ev.target)}: rolled ${ev.die}${ev.ok ? '.' : ' — it kicks back!'}`, kind: ev.ok ? undefined : 'bad' };
        case 'chomp': return { text: `${n(ev.player)} chomps at ${n(ev.target)}: rolled ${ev.die} — ${ev.ok ? 'got him! He can\'t leave his square.' : 'thin air.'}`, kind: ev.ok ? 'good' : undefined };
        case 'gaze': return { text: `${n(ev.player)} fixes ${n(ev.target)} with his gaze: rolled ${ev.die} — ${ev.ok ? 'entranced (Distracted).' : 'no effect.'}`, kind: ev.ok ? 'good' : undefined };
        case 'bite': return ev.target ? { text: `Bloodlust: ${n(ev.player)} bites ${n(ev.target)}!`, kind: 'bad' } : { text: `Bloodlust: ${n(ev.player)} finds nobody to bite and stands Distracted.`, kind: 'bad' };
        case 'chain': return { text: `${n(ev.player)} swings with the chain: rolled ${ev.die}.` };
        case 'tentacles': return { text: `Tentacles: ${n(ev.player)} grabs at ${n(ev.target)}: rolled ${ev.die}, ${ev.total} in all — ${ev.held ? 'held fast, his action is over.' : 'he slips free.'}`, kind: ev.held ? 'bad' : undefined };
        case 'raised': if (ev.plague) return { text: `Plague Ridden: ${n(ev.from)} succumbs, and shuffles back as ${n(ev.player)} in the reserves.` };
            return { text: `Masters of Undeath: ${n(ev.from)} won't stay dead. They rise as ${n(ev.player)} and join the reserves.` };
        case 'journeyman': return { text: `${n(ev.player)} signs on for the match: a journeyman to make up the numbers (free, Loner).` };
        case 'driveStart': return { text: `New drive — ${team(ev.kicker)} kick.`, kind: 'turn', team: ev.kicker };
        case 'kick': {
            // the distance: one d6, or the lower of two (the higher drawn faded; on a tie, the second)
            const [a, b] = ev.d6s ?? [];
            const dice = a === undefined ? '' : b === undefined ? ` ${d6(a)}` : ` ${d6(a, a > b)}${d6(b, b >= a)}`;
            return { text: `The kick scatters ${ev.dist} square${ev.dist === 1 ? '' : 's'} ${d8(ev.dir)}${dice}.` };
        }
        case 'kickoffEvent': return { text: `Kick-off: ${ev.event} (${ev.dice[0]}+${ev.dice[1]}). ${ev.detail}${ev.drift ? ` ${ev.drift.map(d8).join('')}` : ''}`, kind: 'good' };
        case 'touchback': return { text: ev.player ? `Touchback: ${n(ev.player)} gets the ball.` : 'Touchback!' };
        case 'koRecovery': return { text: `${n(ev.player)} ${ev.ok ? 'comes round' : 'is still out cold'} (rolled ${ev.die}${ev.mod ? ` +${ev.mod}` : ''}).` };
        case 'inducement': return { text: `${team(ev.coach)} · ${ev.what}${ev.detail ? ` — ${ev.detail}` : ''}`, kind: ev.good ? 'good' : undefined, team: ev.coach };
        case 'trait': return { text: `${n(ev.player)}: ${ev.trait} ${ev.target}+ — rolled ${ev.die}${ev.ok ? '' : ', reroll wasted'}.`, kind: ev.ok ? undefined : 'bad' };
        case 'lashOut': return { text: `${n(ev.player)} lashes out at ${n(ev.target)}!`, kind: 'bad' };
        case 'skill': return { text: `${n(ev.player)}: ${ev.skill}${ev.detail ? ` — ${ev.detail}` : ''}.` };
        case 'apothecary': {
            const now = ev.now ?? 'reserve';                // sevens: always patched up, back to the reserves
            const kept: Casualty | undefined = now === 'reserve' ? 'bh' : now === 'stunned' ? undefined : now;
            // classic: both Casualty Rolls, the one not kept faded (a tie keeps the first)
            const both = ev.first && ev.second ? ` ${cas(ev.first, kept === ev.second && ev.first !== ev.second)} ${cas(ev.second, !(kept === ev.second && ev.first !== ev.second))}` : '';
            return {
                text: now === 'stunned' ? `Apothecary: ${n(ev.player)} is stunned but stays on the pitch.`
                    : `Apothecary: ${n(ev.player)}${both}${now === 'reserve' ? `${both ? ' —' : ''} back to the reserves.` : !both && kept ? ` ${cas(kept)}` : ''}`,
                kind: 'good',
            };
        }
        case 'regeneration': return { text: `${n(ev.player)} regenerates? Rolled ${ev.die} — ${ev.ok ? 'yes, back to the reserves' : 'no'}.`, kind: ev.ok ? 'good' : undefined };
        case 'stab': return { text: `${n(ev.player)} stabs ${n(ev.target)}!` };
        case 'breathe': return {
            text: `${n(ev.player)} breathes fire at ${n(ev.target)}: rolled ${ev.die}${ev.mod ? ` ${ev.mod}` : ''} — ${ev.result === 'self' ? 'it blows back — they go down themselves!' : ev.result === 'none' ? 'a puff of smoke, nothing more.' : ev.result === 'prone' ? `${n(ev.target)} hits the dirt.` : `${n(ev.target)} is knocked flat!`}`,
            kind: ev.result === 'self' ? 'bad' : ev.result === 'none' ? undefined : 'good',
        };
        case 'vomit': return { text: `${n(ev.player)} vomits: rolled ${ev.die} — ${ev.ok ? `all over ${n(ev.target)}` : 'all over themselves'}.` };
        case 'halfTime': return { text: 'Half time.', kind: 'turn' };
        case 'conceded': return { text: `${team(ev.coach)} concede the match.`, kind: 'turn' };
        case 'extraTime': return { text: 'All square at full time: extra time! Re-rolls stay as they are.', kind: 'turn' };
        case 'penalties': return { text: `Still level: penalties! ${ev.rolls.map(([h, a]) => `${h}–${a}`).join(', ')}. ${team(ev.winner)} win the shoot-out.`, kind: 'turn' };
        case 'gameOver': return { text: `Full time: ${ev.score.home}–${ev.score.away}${ev.winner ? `, ${team(ev.winner)} through on penalties` : ''}.`, kind: 'turn' };
    }
}

/** An arrow for a facing (one square towards an End Zone or a sideline), as the pitch is drawn: upright on a phone, on its side on a desktop. */
export const arrowTo = (d: Sq, desktop: boolean) => desktop ? (d.y < 0 ? '←' : d.y > 0 ? '→' : d.x < 0 ? '↑' : '↓') : (d.x < 0 ? '←' : d.x > 0 ? '→' : d.y < 0 ? '↑' : '↓');
/** That facing in words, for `team`. */
export const facing = (d: Sq, team: 'home' | 'away') => d.y === 0 ? 'sideline' : (d.y < 0) === (team === 'home') ? 'downfield' : 'back';
export const sqName = (q: Sq) => `${String.fromCharCode(65 + q.x)}${q.y + 1}`;
export const pct = (p: number) => `${Math.round(p * 100)}%`;
export const neededLabel = needed;

/** "+2 Break Tackle", or why it wasn't spent: the coach should see the bonus was counted either way. */
function bonusText(b: { skill: string; amount: number; used: boolean } | undefined, base: number): string {
    if (!b) return '';
    return b.used ? `, +${b.amount} ${b.skill}` : ` (${b.skill} +${b.amount} makes ${base + b.amount}, not enough, so kept for later)`;
}

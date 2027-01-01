// The computer coaches at the server: they play their side of online matches, and do a coach's other business in a
// league (inducements, the post-game). The thinking is @bb/ai, the same coach as in Practice; it sees only what a coach
// sees (`viewFor`), never the dice to come.

import { Bot } from '@bb/ai';
import { awaiting, legalActions, viewFor, type Action, type Coach, type MatchState } from '@bb/rules';
import { advanceError, hireCost, mainLineman, newPlayerName, SEVENS_BANNED_SKILLS, skillAccess, skillTable, SKILLS_IN_PLAY, type EntryBody, type Team } from '@bb/shared';

/** Coach names for the computers: they can't be signed in to, and a person can't take them. */
export const BOT_NAMES = ['Clockwork Karl', 'Brass Brunhilde', 'Cogsworth', 'Tin Tilda', 'Old Gearbeard', 'The Abacus', 'Madame Springs', 'Rattle and Hum', 'Steam Otto', 'Copper Greta', 'Sir Ratchet', 'Wind-up Wilhelm'];
export const MAX_BOTS = BOT_NAMES.length;

interface Seats { state: MatchState; users: Record<Coach, string | null>; watched: boolean }
export interface RunnerDeps {
    isBot: (user: string) => boolean;
    /** A match being played, or null (over, gone). */
    match: (id: string) => Seats | null;
    /** Play an action for a side: stored and sent out like a person's. Throws when it isn't legal. */
    act: (id: string, coach: Coach, action: Action) => void;
}

/**
 * Plays the computers' moves. Against a person, each move comes after a beat, so that he can follow. Matches between two
 * computers share one line: a decision at a time, with a breath between, so the server stays quick for people.
 */
export class BotRunner {
    private bots = new Map<string, Bot>();
    private timers = new Map<string, NodeJS.Timeout>();
    private line: string[] = [];
    private running = false;
    private closed = false;
    constructor(private d: RunnerDeps) {}

    /** Whose move the computer should make here, if any. */
    private seat(m: Seats): Coach | null {
        const w = m.state.status === 'over' ? null : awaiting(m.state), u = w && m.users[w.coach];
        return w && u && this.d.isBot(u) ? w.coach : null;
    }
    private decide(id: string, m: Seats, c: Coach): Action {
        const key = `${id}:${c}`;
        let bot = this.bots.get(key);
        if (!bot) { bot = new Bot(c, [...key].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7)); this.bots.set(key, bot); }
        return bot.decide(viewFor(m.state, c) as MatchState);
    }
    /** One decision, played. A coach that trips over himself ends his turn (or takes the first thing allowed) rather than hang the match. */
    private play(id: string, m: Seats, c: Coach, a: Action) {
        try { this.d.act(id, c, a); } catch (e) {
            console.error(`match ${id}: the computer's ${a.t} failed:`, e);
            const legal = legalActions(m.state, c);
            const b = legal.find(x => x.t === 'endActivation') ?? legal.find(x => x.t === 'endTurn') ?? legal[0];
            if (b) this.d.act(id, c, b);
        }
    }

    /** Something moved in this match (or it has just begun): if the computer is to move, he will. */
    poke(id: string) {
        if (this.closed || this.timers.has(id)) return;
        const m = this.d.match(id);
        if (!m || m.state.status === 'over') { this.bots.delete(`${id}:home`); this.bots.delete(`${id}:away`); return; }
        const c = this.seat(m);
        if (!c) return;
        if ((['home', 'away'] as const).every(x => m.users[x] && this.d.isBot(m.users[x]!))) {
            if (!this.line.includes(id)) this.line.push(id);
            this.run();
            return;
        }
        let a: Action | null = null;
        try { a = this.decide(id, m, c); } catch (e) { console.error(`match ${id}: the computer could not decide:`, e); }
        const top = m.state.stack[m.state.stack.length - 1], seq = m.state.seq;
        const wait = !a ? 300 : a.t === 'step' ? 230 : a.t === 'activate' || a.t === 'endTurn' ? 650 : top?.kind === 'setup' ? 300 : 550;
        this.timers.set(id, setTimeout(() => {
            this.timers.delete(id);
            const now = this.d.match(id);
            if (!now || now.state.status === 'over') return;
            if (now.state.seq !== seq) { this.poke(id); return; }       // a concession, say
            this.play(id, now, c, a ?? { t: 'endTurn' });
            this.poke(id);
        }, wait));
    }

    private run() {
        if (this.running) return;
        this.running = true;
        const next = () => {
            const id = this.line.shift();
            if (this.closed || id === undefined) { this.running = false; return; }
            let watched = false;
            try {
                const m = this.d.match(id), c = m && this.seat(m);
                if (m && c) { watched = m.watched; this.play(id, m, c, this.decide(id, m, c)); this.line.push(id); } else this.poke(id);
            } catch (e) { console.error(`match ${id}: the computers are stuck:`, e); }
            setTimeout(next, watched ? 150 : 4);
        };
        setTimeout(next, 4);
    }

    close() { this.closed = true; for (const t of this.timers.values()) clearTimeout(t); this.timers.clear(); }
}

// ── after a game ────────────────────────────────────────────────────────

/** What the computer likes its players to learn, best first; then anything that does something in play. */
const WANTED = ['Block', 'Guard', 'Mighty Blow', 'Dodge', 'Tackle', 'Wrestle', 'Stand Firm', 'Side Step', 'Sure Hands', 'Claws', 'Catch', 'Pass', 'Fend', 'Accurate', 'Break Tackle', 'Sure Feet', 'Jump Up', 'Juggernaut', 'Strip Ball', 'Dauntless'];
/** How little the computer thinks of a skill (0: the best). */
export const skillWorth = (k: string) => { const i = WANTED.indexOf(k); return (i < 0 ? WANTED.length : i) + (SKILLS_IN_PLAY.has(k) ? 0 : 100); };
/** Sevens: the player who gains a Primary skill, and the three skills the D3 picks from (null: nobody can). */
export function pickAdvance(t: Team, hurt: Set<string>): { player: string; category: string; options: string[] } | null {
    const worth = skillWorth;
    let best: { player: string; category: string; options: string[]; score: number } | null = null;
    for (const p of t.players) {
        if (hurt.has(p.pid)) continue;
        for (const cat of skillAccess(t.race, p.position).primary) {
            const can = skillTable(cat).filter(k => !SEVENS_BANNED_SKILLS.includes(k) && !advanceError(t, p.pid, k, 'primary', true)).sort((a, b) => worth(a) - worth(b));
            if (can.length < 3) continue;
            const options = can.slice(0, 3);
            // good skills on a good man who has few: each new skill makes an offer from a professional team likelier
            const score = options.reduce((a, k) => a + worth(k), 0) + p.extra.length * 25 - p.cost / 10_000;
            if (!best || score < best.score) best = { player: p.pid, category: cat, options, score };
        }
    }
    return best && { player: best.player, category: best.category, options: best.options };
}

/** A short team hires linemen while the treasury pays for them (up to `want` players). */
export function refill(t: Team, hired: number, want: number, rnd: () => number): EntryBody[] {
    const line = mainLineman(t.race), cost = hireCost(t.race, line.pos), out: EntryBody[] = [], names = t.players.map(p => p.name);
    for (let n = t.players.length, gold = t.treasury; n < want && gold >= cost; n++, gold -= cost) {
        const name = newPlayerName(t.race, line.pos, names, rnd);
        names.push(name);
        out.push({ kind: 'hire', pid: `p${hired + out.filter(b => b.kind === 'hire').length + 1}`, position: line.pos, name, sprite: n }, { kind: 'treasury', delta: -cost });
    }
    return out;
}

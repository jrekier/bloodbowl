// Messages between the browser and the server (JSON over one WebSocket, plus a few HTTP calls).

import type { Action, Coach, GameEvent, MatchSetup, MatchView } from '@bb/rules';
import type { Roster } from './rosters.js';

export type Seat = Coach | 'spectator';

/** Everything the match screen needs besides the state: the two teams as drawn, and who's who. */
export interface MatchInfo {
    id: string;
    rosters: Record<Coach, Roster>;
    coaches: Record<Coach, string | null>;   // usernames (null for link-only matches)
    setup: Omit<MatchSetup, 'seed'>;
    /** The league game (or friendly) this match is played for: its game page holds the post-game. */
    gameId?: string;
}

export interface Me { username: string }

/** A match as listed in the lobby. */
export interface MatchSummary {
    id: string;
    home: { coach: string | null; team: string; race: string };
    away: { coach: string | null; team: string; race: string };
    score: [number, number];
    half: number;
    turn: number;
    awaiting: string | null;                 // username whose decision it is
    status: 'live' | 'over';
    conceded?: 'home' | 'away' | null;      // the side that gave up, if it ended that way
    updated: number;
}

export interface Challenge {
    id: string;
    coach: string;
    teamId: string;
    team: string;
    race: string;
    tv: number;
    created: number;
    /** 'bb7' Sevens or 'bb11' Classic (11-a-side). */
    ruleset: 'bb7' | 'bb11';
    /** Played in the app, or on the table (a friendly with the companion). */
    mode?: 'app' | 'table';
}

export interface ChatLine { id: number; user: string; text: string; at: number }

/** Something waiting on the coach, from any league, friendly or match: what to do, where, and the page that does it. */
export interface Todo {
    kind: 'move' | 'prep' | 'table' | 'postgame' | 'agree' | 'confirm' | 'dispute' | 'answer' | 'fixture' | 'approve';
    href: string;
    /** What to do ("Confirm the result"). */
    title: string;
    /** Which game or team ("Grudgebearers v Rat Pack · 2 – 1"). */
    detail: string;
    /** The league's name, "Friendly" or "Match". */
    where: string;
    /** The logos to show: both teams of a game, or the one team. */
    races: string[];
    at: number;
}

export interface LobbyState {
    online: { username: string; playing: boolean }[];
    challenges: Challenge[];
    mine: MatchSummary[];                    // my matches, newest first
    live: MatchSummary[];                    // everyone's matches in progress
    chat: ChatLine[];
    /** My friendlies on the table (league games with no league), newest first. */
    /** Everything waiting on me, most pressing first. */
    todo?: Todo[];
    friendlies?: { id: string; home: { team: string; race: string; coach: string }; away: { team: string; race: string; coach: string }; score: [number, number]; status: string; updated: number }[];
}

export type ClientMsg =
    | { t: 'join'; match: string; token?: string }
    | { t: 'act'; seq: number; action: Action }
    | { t: 'lobby' }
    | { t: 'chat'; text: string };

export type ServerMsg =
    | { t: 'joined'; info: MatchInfo; seat: Seat; view: MatchView; events: GameEvent[]; seq: number }
    | { t: 'update'; view: MatchView; events: GameEvent[]; seq: number }
    | { t: 'lobby'; state: LobbyState }
    | { t: 'chat'; line: ChatLine }
    | { t: 'error'; message: string };

/** Something a player reported from inside a league match, with the move it was at. */
export interface MatchReport {
    id: number; matchId: string; gameId: string | null; title: string;
    user: string; text: string; seq: number; half: number; turn: number; at: number;
    /** The match has ended: its replay file may be downloaded. */
    over: boolean;
}

export interface CreateMatchRequest { home: string; away: string }
export interface CreateMatchResponse { id: string; tokens: Record<Coach, string> }

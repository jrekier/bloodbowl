// Messages between the browser and the match server (JSON over WebSocket).

import type { Action, Coach, GameEvent, MatchSetup, MatchView } from '@bb/rules';

export type Seat = Coach | 'spectator';

export interface MatchInfo { id: string; homeKey: string; awayKey: string; setup: Omit<MatchSetup, 'seed'> }

export type ClientMsg =
    | { t: 'join'; match: string; token?: string }
    | { t: 'act'; seq: number; action: Action };

export type ServerMsg =
    | { t: 'joined'; info: MatchInfo; seat: Seat; view: MatchView; events: GameEvent[]; seq: number }
    | { t: 'update'; view: MatchView; events: GameEvent[]; seq: number }
    | { t: 'error'; message: string };

export interface CreateMatchRequest { home: string; away: string }
export interface CreateMatchResponse { id: string; tokens: Record<Coach, string> }

// A league game as the herald tells it: the two teams' banners hung either side of the iron score plaque, a small
// score bug that stays on top while scrolling, and the Chronicle of this Match: one parchment scroll, newest first,
// in chapters (after the game, each half, before the game), each team's deeds on its own side under its wax seal,
// the herald's quip beside the great moments.

import { rulesOf } from '@bb/rules';
import { describeEvent, FIXABLE, gp, raceName, SIDES, standing, struckBy, teamRoster, teamValue, weatherFor, type GameView, type LoggedEvent, type Side, type SpriteRef, type TableEvent } from '@bb/shared';
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { nameFit, quip, type QuipKind } from './decor';
import { css, light, LOGOS } from './kits';
import { link } from './nav';
import { Sprite } from './Shell';

const other = (s: Side): Side => (s === 'home' ? 'away' : 'home');

// ── icons (drawn here, 24×24) ───────────────────────────────────────────

type IconName = 'ball' | 'helmet' | 'cross' | 'tomb' | 'rocket' | 'target' | 'flag' | 'watch' | 'crowd' | 'purse' | 'sun' | 'kick' | 'hands'
    | 'shield' | 'deflect' | 'whistle' | 'star' | 'coin' | 'quill' | 'ko' | 'die' | 'door' | 'trophy' | 'hit' | 'fall' | 'fist' | 'cleats' | 'offer' | 'catch' | 'intercept' | 'dice' | 'sack';
const PATHS: Record<IconName, ReactNode | ((id: string) => ReactNode)> = {
    intercept: <><path transform="translate(-0.4 9.6) scale(.58)" d="M12,12ZM9.05,18.95l-4-4Q4.98,15.9 5.01,16.93T5.2,18.75q0.58,0.18 1.74,0.23q1.16,0.05 2.11-0.03Zm2.4-0.4q1.47-0.32 2.65-0.93t2.05-1.48Q17,15.3 17.6,14.14t0.95-2.64L12.5,5.45Q11.08,5.8 9.93,6.41T7.9,7.9T6.41,9.94T5.45,12.55l6,6ZM9.9,15.5L8.5,14.1l5.6-5.6l1.4,1.4L9.9,15.5Zm9.05-6.4q0.1-0.97 0.06-2.03Q18.98,6.02 18.8,5.25Q18.23,5.05 17.06,5T14.95,5.05l4,4.05ZM7.75,21q-1.42,0-2.6-0.21T3.7,20.3Q3.43,20 3.21,18.8T3,16.15q0-2.97 0.9-5.51T6.45,6.45T10.68,3.9T16.25,3q1.45,0 2.61,0.21T20.3,3.7Q20.58,4 20.79,5.2T21,7.9q0,2.93-0.9,5.46t-2.55,4.19q-1.63,1.63-4.2,2.54T7.75,21Z"/><path d="M8.6 9V7.2a4.4 4.4 0 0 1 8.8 0v4.3" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round"/><path d="M14 10.8h6.8l-3.4 4.4z"/></>,   // the touchdown ball (Material Symbols sports_football) and the pass turned back
    catch: id => <><mask id={id}><rect width="24" height="24" fill="#fff"/><path transform="translate(7.2 6.2) scale(.74)" d="M9 22c-3-.6-5-3.2-5-6.2V10a1.5 1.5 0 0 1 3 0v3.5h.6V4.5a1.5 1.5 0 0 1 3 0v8.2h.6V3a1.5 1.5 0 0 1 3 0v9.7h.6V5a1.5 1.5 0 0 1 3 0v10.5c0 3.8-2.7 6.5-6.3 6.5z" fill="#000" stroke="#000" strokeWidth="3" strokeLinejoin="round"/></mask><g mask={`url(#${id})`}><path transform="translate(1 0.5) scale(.62)" d="M12,12ZM9.05,18.95l-4-4Q4.98,15.9 5.01,16.93T5.2,18.75q0.58,0.18 1.74,0.23q1.16,0.05 2.11-0.03Zm2.4-0.4q1.47-0.32 2.65-0.93t2.05-1.48Q17,15.3 17.6,14.14t0.95-2.64L12.5,5.45Q11.08,5.8 9.93,6.41T7.9,7.9T6.41,9.94T5.45,12.55l6,6ZM9.9,15.5L8.5,14.1l5.6-5.6l1.4,1.4L9.9,15.5Zm9.05-6.4q0.1-0.97 0.06-2.03Q18.98,6.02 18.8,5.25Q18.23,5.05 17.06,5T14.95,5.05l4,4.05ZM7.75,21q-1.42,0-2.6-0.21T3.7,20.3Q3.43,20 3.21,18.8T3,16.15q0-2.97 0.9-5.51T6.45,6.45T10.68,3.9T16.25,3q1.45,0 2.61,0.21T20.3,3.7Q20.58,4 20.79,5.2T21,7.9q0,2.93-0.9,5.46t-2.55,4.19q-1.63,1.63-4.2,2.54T7.75,21Z"/></g><path transform="translate(7.2 6.2) scale(.74)" d="M9 22c-3-.6-5-3.2-5-6.2V10a1.5 1.5 0 0 1 3 0v3.5h.6V4.5a1.5 1.5 0 0 1 3 0v8.2h.6V3a1.5 1.5 0 0 1 3 0v9.7h.6V5a1.5 1.5 0 0 1 3 0v10.5c0 3.8-2.7 6.5-6.3 6.5z"/></>,   // the touchdown ball (Material Symbols sports_football) caught by an open hand
    offer: <path d="M11,13q0.43,0 0.71-0.29Q12,12.43 12,12t-0.29-0.71T11,11t-0.71,0.29T10,12t0.29,0.71T11,13ZM7,21V19l6-1V6.88Q13,6.5 12.78,6.2T12.2,5.85L7,5V3l5.5,0.9q1.1,0.2 1.8,1.03T15,6.85v12.8L7,21ZM3,21V19H5V5Q5,4.15 5.59,3.57T7,3H17q0.85,0 1.43,0.57T19,5V19h2v2H3Zm4-2H17V5H7V19Z" />,   // Material Symbols "door_open" (Google, Apache 2.0)
    cleats: <path d="M5.55,22.03q-0.8,0-1.54-0.3T2.7,20.83L2.53,20.65q-0.23-0.2-0.29-0.5T2.3,19.58L7.15,7.2q0.2-0.5 0.69-0.76Q8.33,6.18 8.85,6.3L10.3,6.57q0.43,0.1 0.81-0.06t0.66-0.44q0.35-0.38 0.46-0.79q0.11-0.41-0.01-0.84L12.1,4.07q-0.13-0.4-0.04-0.81t0.39-0.71l1.07-1.07q0.43-0.45 1.06-0.45t1.06,0.43l4.53,4.6q0.55,0.57 0.56,1.36T20.23,8.77L20.7,9.25q0.15,0.17 0.26,0.36T21.08,10q0,0.17-0.08,0.35q-0.07,0.17-0.27,0.38q-0.3,0.28-0.71,0.29T19.3,10.73l-0.45-0.47l-0.7,0.72l0.45,0.45q0.27,0.28 0.27,0.7t-0.27,0.7q-0.3,0.28-0.71,0.29q-0.41,0.01-0.71-0.29L16.73,12.4l-2.8,2.85l0.43,0.4q0.3,0.3 0.3,0.71q0,0.41-0.3,0.71q-0.3,0.28-0.71,0.29t-0.71-0.29l-0.4-0.43l-0.7,0.73l0.4,0.4q0.27,0.28 0.27,0.7t-0.27,0.7q-0.3,0.27-0.71,0.29q-0.41,0.01-0.71-0.29L10.4,18.8L9.7,19.5l0.4,0.38q0.27,0.3 0.27,0.71T10.1,21.3q-0.3,0.27-0.71,0.29T8.68,21.3l-0.4-0.4Q7.7,21.48 7.01,21.75T5.55,22.03ZM4.13,14.95q0.13-0.28 0.2-0.49T4.4,14.25l-0.55,1.4q0,0 0.09-0.21t0.19-0.49Zm0.98-2.5q0.13-0.28 0.2-0.49t0.07-0.21l-0.55,1.4q0,0 0.09-0.21T5.1,12.45Zm0.97-2.5Q6.2,9.67 6.28,9.48q0.08-0.2 0.08-0.2L5.8,10.65q0,0 0.09-0.21T6.08,9.95ZM5.55,20q0.42,0 0.79-0.15T6.98,19.4L18.75,7.45L14.6,3.22l-0.5,0.5q0.3,1 0.11,1.95T13.2,7.45Q12.55,8.1 11.7,8.41T9.93,8.52L8.9,8.32L8.28,9.85l0.57,0.2q0.28,0.13 0.4,0.4T9.28,11q-0.1,0.3-0.38,0.45T8.33,11.48l-0.6-0.22L7.3,12.35l0.47,0.17q0.28,0.13 0.41,0.4q0.14,0.28 0.04,0.55q-0.1,0.3-0.39,0.44T7.25,13.93l-0.5-0.17l-0.42,1.1L6.73,15Q7,15.13 7.13,15.39t0.03,0.54q-0.1,0.3-0.39,0.45T6.18,16.4l-0.4-0.15l-1.35,3.4q0.25,0.18 0.54,0.26T5.55,20Zm6.05-8.4Z" />,   // Material Symbols "shoe_cleats" (Google, Apache 2.0)
    fist: id => <><mask id={id}><rect width="24" height="24" fill="#fff"/><path d="M5 12.3c2.6-.7 5.2.1 6.8 1.9l-1.3 1.2c-1.2-1.2-3.2-1.8-5.5-1.3z" fill="#000"/><path d="M8.6 6.5v5M12.2 5.5v6M15.8 6.5v5" stroke="#000" strokeWidth=".7"/></mask><g mask={`url(#${id})`}><rect x="5" y="6" width="3.6" height="7" rx="1.8"/><rect x="8.6" y="5" width="3.6" height="8" rx="1.8"/><rect x="12.2" y="5" width="3.6" height="8" rx="1.8"/><rect x="15.8" y="6" width="3.4" height="7" rx="1.7"/><path d="M5 11h14.2v3c0 3.9-3 7-6.8 7h-.4C8 21 5 18 5 14.5z"/></g></>,
    fall: <><circle cx="18.5" cy="14.5" r="2.4"/><path d="M15.5 15.5L8.5 13M10 13.5l-4.5-3.5M10.5 14l-3 4.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"/><path d="M3 20h18" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/><path d="M13 7l1.5-2.5M17 8l2.5-2M9.5 8L9 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></>,
    hit: <><path d="M12 1.5l2.2 5.6 5.4-2.7-2 5.7 5.9 1.4-5.2 3 3.8 4.7-6-.6.4 6-4.5-4-4.5 4 .4-6-6 .6 3.8-4.7-5.2-3 5.9-1.4-2-5.7 5.4 2.7z"/></>,
    ball: <path d="M12,12ZM9.05,18.95l-4-4Q4.98,15.9 5.01,16.93T5.2,18.75q0.58,0.18 1.74,0.23q1.16,0.05 2.11-0.03Zm2.4-0.4q1.47-0.32 2.65-0.93t2.05-1.48Q17,15.3 17.6,14.14t0.95-2.64L12.5,5.45Q11.08,5.8 9.93,6.41T7.9,7.9T6.41,9.94T5.45,12.55l6,6ZM9.9,15.5L8.5,14.1l5.6-5.6l1.4,1.4L9.9,15.5Zm9.05-6.4q0.1-0.97 0.06-2.03Q18.98,6.02 18.8,5.25Q18.23,5.05 17.06,5T14.95,5.05l4,4.05ZM7.75,21q-1.42,0-2.6-0.21T3.7,20.3Q3.43,20 3.21,18.8T3,16.15q0-2.97 0.9-5.51T6.45,6.45T10.68,3.9T16.25,3q1.45,0 2.61,0.21T20.3,3.7Q20.58,4 20.79,5.2T21,7.9q0,2.93-0.9,5.46t-2.55,4.19q-1.63,1.63-4.2,2.54T7.75,21Z" />,   // Material Symbols "sports_football" (Google, Apache 2.0)
    helmet: <path fillRule="evenodd" d="M13.5,12A1.5,1.5 0 0,0 12,13.5A1.5,1.5 0 0,0 13.5,15A1.5,1.5 0 0,0 15,13.5A1.5,1.5 0 0,0 13.5,12M13.5,3C18.19,3 22,6.58 22,11C22,12.62 22,14 21.09,16C17,16 16,20 12.5,20C10.32,20 9.27,18.28 9.05,16H9L8.24,16L6.96,20.3C6.81,20.79 6.33,21.08 5.84,21H3A1,1 0 0,1 2,20A1,1 0 0,1 3,19V16A1,1 0 0,1 2,15A1,1 0 0,1 3,14H6.75L7.23,12.39C6.72,12.14 6.13,12 5.5,12H5.07L5,11C5,6.58 8.81,3 13.5,3M5,16V19H5.26L6.15,16H5Z" />,   // Material Design Icons "football-helmet" (Pictogrammers, Apache 2.0)
    cross: <><path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/></>,
    tomb: <path d="M6 21V10a6 6 0 0 1 12 0v11zM11 9h2v2h2v2h-2v4h-2v-4H9v-2h2z" fillRule="evenodd" />,
    rocket: <><path d="M3 20q4-14 15-14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeDasharray="2.2 2.2" strokeLinecap="round"/><circle cx="19" cy="4.5" r="2.4"/><path d="M15.5 8.5l4-1 2.5 3-1.4 1.1-1.6-1.9-1 .3 1.5 4.5-1.7.6-1.6-4.4-1.9 1.3-1-1.4z"/></>,
    target: <><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="2" /><circle cx="12" cy="12" r="3" /></>,
    flag: <path d="M5 21V3h2v1h12l-3 4.5L19 13H7v8zM9 6v2h2V6zm2 2v2h2V8zm-2 2v2h2v-2zm4-4v2h2V6zm2 2v2h2V8zm-2 2v2h2v-2z" fillRule="evenodd" />,
    watch: <><circle cx="12" cy="13.5" r="7.5" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M10 2h4v2h-4zM11 9h2v5h-2z" /></>,
    crowd: <path d="M12 6a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM5.5 8a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm13 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM7 18c0-3 2.2-5 5-5s5 2 5 5zM1.5 17c0-2.5 1.7-4 4-4 .7 0 1.3.1 1.8.4C6.5 14.4 6 15.6 6 17zm21 0c0-2.5-1.7-4-4-4-.7 0-1.3.1-1.8.4.8 1 1.3 2.2 1.3 3.6z" />,
    purse: <path d="M9 3h6l-1.5 3h-3zM8 7h8c3 3 5 6 5 9a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5c0-3 2-6 5-9z" />,
    sun: <><circle cx="12" cy="12" r="4.5" /><path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3M4.6 4.6l2.1 2.1M17.3 17.3l2.1 2.1M4.6 19.4l2.1-2.1M17.3 6.7l2.1-2.1" stroke="currentColor" strokeWidth="2" /></>,
    kick: <path d="M4 20c3-1 5-4 6-8l2-6 4 1-2 6c3 0 6 1 7 3l-1 2H9c-2 0-3 1-5 2zM15 3a2 2 0 1 1 0 .1z" />,
    hands: <><path d="M9 22c-3-.6-5-3.2-5-6.2V10a1.5 1.5 0 0 1 3 0v3.5h.6V4.5a1.5 1.5 0 0 1 3 0v8.2h.6V3a1.5 1.5 0 0 1 3 0v9.7h.6V5a1.5 1.5 0 0 1 3 0v10.5c0 3.8-2.7 6.5-6.3 6.5z"/></>,
    shield: <><path d="M12 2l8 3v6c0 5-3.5 9-8 11-4.5-2-8-6-8-11V5z"/></>,
    deflect: <><path d="M4 4h4v16H4zM10 12l9-7v4h3v6h-3v4z"/></>,
    whistle: <path d="M11,19q-2.5,0-4.25-1.75T5,13q0-0.28 0.03-0.55T5.1,11.9q-0.13,0.05-0.3,0.08T4.5,12q-1.05,0-1.78-0.73T2,9.5T2.69,7.72T4.43,7Q5.25,7 5.91,7.46Q6.58,7.93 6.85,8.65Q7.68,7.9 8.74,7.45T11,7H22v4H17v2q0,2.5-1.75,4.25T11,19ZM5.21,10.21Q5.5,9.92 5.5,9.5q0-0.43-0.29-0.71T4.5,8.5q-0.42,0-0.71,0.29T3.5,9.5q0,0.42 0.29,0.71T4.5,10.5t0.71-0.29Zm8.26,5.26Q14.5,14.45 14.5,13t-1.02-2.48T11,9.5T8.53,10.52T7.5,13t1.03,2.47T11,16.5t2.48-1.03Zm-1.06-1.06Q13,13.83 13,13t-0.59-1.41T11,11q-0.82,0-1.41,0.59Q9,12.18 9,13t0.59,1.41T11,15t1.41-0.59ZM11,13Z" />,   // Material Symbols "sports" (Google, Apache 2.0)
    star: <path d="M12 2l2.6 6.6L21 9l-5 4.4 1.6 6.9L12 17l-5.6 3.3L8 13.4 3 9l6.4-.4z" />,
    coin: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5.5" fill="none" stroke="var(--parch)" strokeWidth="1.5" /></>,
    quill: <path d="M20 2c-8 1-12 6-13 12l-3 7 2 1 3-6c6-1 10-6 11-14zM9 14c1-4 4-7 7-9" />,
    ko: id => <><mask id={id}><rect width="24" height="24" fill="#fff"/><g stroke="#000" strokeWidth="1.6" strokeLinecap="round"><path d="M8 11.5l2.6 2.6m0-2.6L8 14.1M13.4 11.5l2.6 2.6m0-2.6l-2.6 2.6M9 18h6"/></g></mask><circle cx="12" cy="14.5" r="7.5" mask={`url(#${id})`}/><path d="M4 2.5l.7 1.6 1.7.2-1.3 1.1.4 1.7L4 6.2l-1.5.9.4-1.7L1.6 4.3l1.7-.2zM12 0.8l.6 1.3 1.4.2-1 1 .2 1.4L12 4l-1.2.7.2-1.4-1-1 1.4-.2zM20 2.5l.7 1.6 1.7.2-1.3 1.1.4 1.7-1.5-.9-1.5.9.4-1.7-1.3-1.1 1.7-.2z"/></>,
    die: <><rect x="3" y="3" width="18" height="18" rx="4" /><circle cx="8" cy="8" r="1.6" fill="var(--parch)" /><circle cx="16" cy="16" r="1.6" fill="var(--parch)" /><circle cx="12" cy="12" r="1.6" fill="var(--parch)" /></>,
    door: <><rect x="7" y="3" width="10" height="15" rx="1.5" transform="rotate(10 12 10.5)"/></>,
    // two dice tumbling, outlined (a re-roll); the front one hides a corner of the one behind
    dice: <>
        <g transform="rotate(16 15.5 8.5)"><rect x="10" y="3" width="11" height="11" rx="2.6" fill="none" stroke="currentColor" strokeWidth="1.9" /><circle cx="13" cy="6" r="1.15" /><circle cx="18" cy="6" r="1.15" /><circle cx="18" cy="11" r="1.15" /></g>
        <g transform="rotate(-14 8.5 15)"><rect x="2.5" y="9" width="12" height="12" rx="2.8" fill="var(--tk-bg, var(--parch2))" stroke="currentColor" strokeWidth="1.9" /><circle cx="5.8" cy="12.3" r="1.2" /><circle cx="11.2" cy="12.3" r="1.2" /><circle cx="8.5" cy="15" r="1.2" /><circle cx="5.8" cy="17.7" r="1.2" /><circle cx="11.2" cy="17.7" r="1.2" /></g>
    </>,
    // a sack of coin, tied at the neck (a Bribe)
    sack: <>
        <path d="M8.3 2.6c1.2.6 2.4.5 3.7 0 1.3.5 2.5.6 3.7 0l-1.5 3.3H9.8z" />
        <path d="M9.4 6.9h5.2c4 2.8 6.9 6.6 6.9 10 0 3.1-3 4.6-9.5 4.6S2.5 20 2.5 16.9c0-3.4 2.9-7.2 6.9-10z" />
        <path d="M14.3 12.4c-.4-.8-1.3-1.2-2.3-1.2-1.3 0-2.2.6-2.2 1.5 0 2 4.6 1 4.6 3.1 0 .9-1 1.6-2.4 1.6-1.1 0-2-.5-2.5-1.3M12 9.9v1.3M12 17.4v1.3" fill="none" stroke="var(--tk-bg, var(--parch2))" strokeWidth="1.5" strokeLinecap="round" />
    </>,
    trophy: <path d="M7 3h10v2h4v3a5 5 0 0 1-5 5 5 5 0 0 1-3 2.5V18h3v3H8v-3h3v-2.5A5 5 0 0 1 8 13a5 5 0 0 1-5-5V5h4zm0 4H5v1a3 3 0 0 0 2 2.8zm10 0v3.8A3 3 0 0 0 19 8V7z" fillRule="evenodd" />,
};
export function Icon({ name, size = 22, className = '' }: { name: IconName; size?: number; className?: string }) {
    const id = useId();   // a mask of its own: two of the same icon on a page never share one
    const p = PATHS[name];
    return <svg className={`gi ${className}`} viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden>{typeof p === 'function' ? p(`gi${id.replace(/:/g, '')}`) : p}</svg>;
}

/** A die face (D6), or a plain number for other dice. */
function Face({ n, sides = 6 }: { n: number; sides?: number }) {
    if (sides !== 6 || n < 1 || n > 6) return <span className="die-n">{n}</span>;
    const P: Record<number, [number, number][]> = { 1: [[12, 12]], 2: [[7, 7], [17, 17]], 3: [[7, 7], [12, 12], [17, 17]], 4: [[7, 7], [17, 7], [7, 17], [17, 17]], 5: [[7, 7], [17, 7], [12, 12], [7, 17], [17, 17]], 6: [[7, 6], [17, 6], [7, 12], [17, 12], [7, 18], [17, 18]] };
    return <svg className="die-face" viewBox="0 0 24 24" width={20} height={20} aria-label={String(n)}><rect x="1" y="1" width="22" height="22" rx="5" />{P[n]!.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="2.3" />)}</svg>;
}
const Dice = ({ d, sides }: { d: number[]; sides?: number }) => <span className="dice-row">{d.map((n, i) => <Face key={i} n={n} sides={sides} />)}</span>;

// ── what the chronicle is made of ───────────────────────────────────────

type Chapter = 'pre' | 'h1' | 'h2' | 'et' | 'post';
const CHAPTER: Record<Chapter, string> = { pre: 'Before the Game', h1: 'The First Half', h2: 'The Second Half', et: 'Extra Time', post: 'After the Game' };
const halfChapter = (half: number | undefined): Chapter => ((half ?? 1) >= 3 ? 'et' : (half ?? 1) >= 2 ? 'h2' : 'h1');
interface Who { num: string; name: string; pos: string; sprite?: SpriteRef }
interface Line {
    key: string;
    /** From an app match: where in its replay. */
    ev?: number;
    chapter: Chapter;
    side?: Side;                 // a team's deed (else told across the middle)
    icon: IconName;
    title: ReactNode;
    sub?: ReactNode;
    who?: Who;
    minute?: number;
    turn?: string;               // "T7"
    strike?: number;             // the log entry a coach may strike out
    edit?: number;               // …or correct
    fixed?: boolean;             // corrected since
    restore?: number;            // a struck entry: the strike that a tap takes back
    great?: boolean;             // illuminated
    quip?: string;               // the herald's
    body?: ReactNode;
}

const CAS: Record<string, string> = { bh: 'badly hurt', sh: 'seriously hurt', si: 'seriously injured', li: 'a lasting injury', dead: 'DEAD' };
const POST = new Set(['mvp', 'postFans', 'advance', 'advancePick', 'randomPlayer', 'skillRoll', 'drafted', 'keep']);

export function useFeed(g: GameView) {
    const rosters = { home: teamRoster(g.teams.home), away: teamRoster(g.teams.away) };
    const tph = rulesOf({ ruleset: g.ruleset }).turnsPerHalf;
    const who = (side: Side, pid?: string, name?: string): Who => {
        const i = g.teams[side].players.findIndex(p => p.pid === pid);
        const p = g.teams[side].players[i];
        return p ? { num: `#${i + 1}`, name: p.name, pos: p.position, sprite: rosters[side].players[i]?.sprite } : { num: '', name: name ?? '?', pos: 'journeyman' };
    };
    const own = g.log.filter(e => e.id > 0 && e.at > 0);
    const start = own.length ? Math.min(...own.map(e => e.at)) : 0;
    // every entry in its place: as last corrected, or crossed out (with the strike that a tap undoes)
    const struck = struckBy(g.log);
    const current = new Map(standing(g.log).map(e => [e.id, e]));
    const T = (s: Side) => g.teams[s].name;
    const lines: Line[] = [];
    const score = { home: 0, away: 0 };
    let kicked = false, ended = false, lastAt = 0, firstKick = true;
    const Q = (k: QuipKind, id: number) => quip(k, id * 7 + g.id.length);
    for (const raw of g.log) {
        if (raw.body.k === 'void' || raw.body.k === 'fix') continue;
        // play has begun once a kick-off is logged, the turn marker moves, or an entry carries a turn (an app match
        // logs its kick-offs as notes; a table game may skip the kick-off table and just start the turns)
        if (raw.body.k === 'kickoff' || raw.body.k === 'endTurn' || (raw.turn ?? 0) > 0) kicked = true;
        if (struck.has(raw.id)) {
            if (raw.body.k !== 'endTurn') lines.push({ key: `x${raw.id}`, chapter: ended ? 'post' : !kicked ? 'pre' : halfChapter(raw.half), icon: 'quill', title: describeEvent(raw.body, g.teams, g.ruleset), restore: struck.get(raw.id) });
            continue;
        }
        const e = current.get(raw.id) ?? raw;
        const b = e.body as TableEvent;
        const post = POST.has(b.k) || ended;
        if (b.k === 'kickoff') kicked = true;
        const chapter: Chapter = post ? 'post' : !kicked ? 'pre' : halfChapter(e.half);
        const base = {
            key: `e${e.id}`, chapter, ...(e.ev !== undefined && ['td', 'cas', 'interception', 'sentOff', 'ttm'].includes(b.k) ? { ev: e.ev } : {}), strike: e.id > 0 ? e.id : undefined, edit: e.id > 0 && FIXABLE.has(b.k) ? e.id : undefined, fixed: 'fixed' in e && !!e.fixed,
            minute: e.at > 0 && start ? Math.floor((e.at - start) / 60_000) : undefined,
            turn: e.half && e.turn && !post ? (e.half >= 3 ? `ET${e.turn}` : `T${(e.half - 1) * tph + e.turn}`) : undefined,
        };
        const add = (l: Partial<Line> & Pick<Line, 'icon' | 'title'>) => lines.push({ ...base, ...l });
        switch (b.k) {
            case 'fans': add({ icon: 'crowd', title: <>{T(b.side)}: fan factor <b>{b.d3 + b.dedicated}</b></>, sub: <>D3 <b>{b.d3}</b> + {b.dedicated} dedicated fans</> }); break;
            case 'weather': add({ icon: 'sun', title: <>The heavens send <b>{weatherFor(b.dice[0] + b.dice[1])}</b></>, body: <Dice d={b.dice} /> }); break;
            case 'toss': add({ icon: 'coin', title: <>{T(b.kicking)} shall kick{(e.half ?? 1) >= 3 ? ' in extra time' : ''}</> }); break;
            case 'penalties': {
                const won = (s: Side) => b.rolls.filter(([h, a]) => (s === 'home' ? h > a : a > h)).length;
                add({ side: b.winner, icon: 'trophy', title: <>Penalties: <b>{won('home')} – {won('away')}</b></>, sub: <>{b.rolls.map(([h, a]) => `${h}–${a}`).join(' · ')}</>, who: undefined, great: true, quip: Q('td', e.id) });
                add({ side: b.winner, icon: 'flag', title: <>{T(b.winner)} go through</> });
                break;
            }
            case 'kickoff': {
                const ev = describeEvent(b, g.teams, g.ruleset).replace(/^Kick-off: /, '').replace(/ \(\d+\+\d+\)\.$/, '');
                add({ icon: 'whistle', title: <>Kick-off: <b>{ev}</b></>, body: <Dice d={b.dice} />, ...(firstKick ? { quip: Q('kickoff', e.id) } : {}) });
                firstKick = false;
                break;
            }
            case 'endTurn': break;
            case 'td':
                score[b.side] += 1;
                add({ side: b.side, icon: 'ball', title: <>Touchdown! <span className="cl-score">{score.home}–{score.away}</span></>, who: who(b.side, b.player, b.name), great: true, quip: Q('td', e.id) });
                break;
            case 'cas': {
                // told twice: the injury on the hurt player's side, and (if someone caused it) the casualty as his deed on
                // the other side, with the casualties caused so far
                const v = other(b.side), vic = who(v, b.victim, b.victimName), dead = b.result === 'dead' && !b.saved;
                const fate = <span className={`cl-cas ${b.saved ? 'bh' : b.result}`}>{CAS[b.result]}{b.saved ? ', patched up by the apothecary' : ''}</span>;
                const by = b.player || b.name ? who(b.side, b.player, b.name) : null;
                const how = b.how === 'foul' ? 'fouled' : b.how === 'crowd' ? 'pushed into the crowd' : b.how === 'block' ? 'blocked' : 'injured, nobody to blame';
                add({
                    side: v, icon: dead ? 'tomb' : 'cross', who: vic, great: dead, ...(by ? {} : { quip: Q(dead ? 'dead' : 'cas', e.id) }),
                    title: <>{dead ? 'Slain!' : 'Carried off'}</>,
                    sub: <>{fate}{by ? <>, {how} by <b>{by.name}</b> ({T(b.side)})</> : <>, {how}</>}</>,
                });
                if (by) add({
                    key: `e${e.id}-by`, side: b.side, icon: b.how === 'foul' ? 'cleats' : 'helmet', who: by, great: true, quip: Q(dead ? 'dead' : 'cas', e.id),
                    title: <>{dead ? 'Slain!' : 'Casualty!'}</>,
                    sub: <>{how[0]!.toUpperCase() + how.slice(1)} <b>{vic.name}</b>{vic.num ? ` ${vic.num}` : ''} ({T(v)}): {fate}</>,
                });
                break;
            }
            case 'ko': { const v = other(b.side); add({ side: v, icon: 'ko', title: 'Knocked out', who: who(v, b.victim, b.victimName) }); break; }
            case 'completion': add({ side: b.side, icon: 'catch', title: 'Completion', sub: 'An accurate pass, caught', who: who(b.side, b.player, b.name) }); break;
            case 'interception': add({ side: b.side, icon: 'intercept', title: 'Intercepted!', who: who(b.side, b.player, b.name), great: true, quip: Q('intercept', e.id) }); break;
            case 'deflection': add({ side: b.side, icon: 'deflect', title: 'A pass deflected', who: who(b.side, b.player, b.name) }); break;
            case 'ttm': add({ side: b.side, icon: 'rocket', title: 'A superb throw', sub: 'Team-mate flung, landing true', who: who(b.side, b.player, b.name) }); break;
            case 'sentOff': add({ side: b.side, icon: 'whistle', title: 'Sent off!', who: who(b.side, b.player, b.name), quip: Q('sentOff', e.id) }); break;
            case 'note': add({ ...(b.side ? { side: b.side } : {}), icon: b.dice?.length ? 'die' : 'quill', title: b.text, body: b.dice?.length ? <Dice d={b.dice} /> : undefined }); break;
            case 'concede': add({ side: b.side, icon: 'flag', title: `${T(b.side)} concede`, great: true, quip: Q('conceded', e.id) }); ended = true; break;
            case 'mvp': add({ side: b.side, icon: 'trophy', title: 'Most Valuable Player', who: who(b.side, b.player, b.name), great: true }); break;
            case 'postFans': {
                const d = g.report.dedicatedFans[b.side];
                add({ icon: 'crowd', title: <>{T(b.side)}’s dedicated fans: {d === undefined ? '…' : d > 0 ? 'one more' : d < 0 ? 'one fewer' : 'as before'}</>, body: <Face n={b.die} /> });
                break;
            }
            case 'randomPlayer': add({ side: b.side, icon: 'die', title: 'Chosen by the dice', sub: 'for a Secondary skill', who: who(b.side, b.player, b.name) }); break;
            case 'skillRoll': add({
                side: b.side, icon: 'die', title: <>Rolls on the {b.category} table</>, who: who(b.side, b.player, b.name),
                // two rolls of 2D6, one skill each: the pairs apart, then the skills to choose from
                sub: <><span className="cl-dice">{[0, 2].map(i => <Dice key={i} d={b.dice.slice(i, i + 2)} />)}</span><span className="cl-opts">{b.options.map((o, i) => <Fragment key={o}>{i > 0 && <i> or </i>}<b>{o}</b></Fragment>)}</span></>,
            }); break;
            case 'advance': add({
                side: b.side, icon: 'star', title: <>Learns <b>{b.skill}</b></>, who: who(b.side, b.player, b.name), great: true, quip: Q('skill', e.id),
                sub: <>{b.cat === 'primary' ? 'Primary' : 'Secondary'}{b.options ? <> · from {b.options.join(', ')}</> : null}{b.d3 ? <> · D3 <b>{b.d3}</b></> : null}</>,
            }); break;
            // a player rolled for who gets no offer is kept in the log (he isn't rolled for twice) but not told
            case 'drafted': if (b.die > b.skills) break; add({ side: b.side, icon: 'offer', title: 'An offer from the big leagues!', sub: <><Face n={b.die} /> against {b.skills} new skill{b.skills === 1 ? '' : 's'}</>, who: who(b.side, b.player, b.name), ...(b.die <= b.skills ? { quip: Q('offer', e.id) } : {}) }); break;
            case 'keep': add({ side: b.side, icon: b.kept ? 'purse' : 'offer', title: b.kept ? 'Paid to stay' : 'Leaves the team', who: who(b.side, b.player) }); break;
            case 'clock': add({ icon: 'watch', title: describeEvent(b, g.teams, g.ruleset) }); break;
            default: break;
        }
        if (e.at > 0 && !POST.has(b.k)) lastAt = e.at;
    }
    const over = g.state ? g.state.step === 'postgame' || g.state.step === 'done' : g.matchOver;
    if (over) {
        // the final horn goes between the last play and the post-game
        const at = lines.findIndex(l => l.chapter === 'post');
        const horn: Line = { key: 'end', chapter: 'post', icon: 'flag', title: <>The final horn: <b>{g.report.score.home} – {g.report.score.away}</b>{g.report.penalties ? <>, {T(g.report.penalties.winner)} on penalties</> : null}</>, sub: lastAt ? `at ${clock(lastAt)}` : undefined, quip: quip('gameOver', g.id.length), great: true };
        if (at < 0) lines.push(horn); else lines.splice(at, 0, horn);
        const w = g.report.winnings;
        if (w) lines.push({ key: 'winnings', chapter: 'post', icon: 'purse', title: 'Winnings', body: <span className="cl-pair">{SIDES.map(s => <span key={s}>{T(s)} <b>+{gp(w[s])}</b></span>)}</span> });
    }
    lines.unshift({
        key: 'start', chapter: 'pre', icon: 'watch', title: <>The teams take the field{start ? <> at {clock(start)}</> : null}</>,
        body: <span className="cl-pair">{SIDES.map(s => <span key={s}>{T(s)}: TV {gp(teamValue(g.teams[s], g.ruleset))}, {gp(g.teams[s].treasury)} in the coffers, {g.teams[s].fans} dedicated fans</span>)}</span>,
    });
    return { lines: lines.reverse(), start, lastAt };
}

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const hms = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

// ── the heraldic stand-off ──────────────────────────────────────────────

/** A team's banner hung from its pole: its colours, gold trim, its badge as the device. */
function Banner({ g, side }: { g: GameView; side: Side }) {
    const t = g.teams[side];
    return (
        <div className={`hb ${side}`}>
            <div className="hb-pole" />
            <div className={`hb-cloth ${light(t.colour) ? 'light' : ''}`} style={{ backgroundColor: css(t.colour) }}>
                {LOGOS[t.race] && <img src={LOGOS[t.race]} alt="" />}
            </div>
            <a className={"hb-name" + nameFit(t.name)} {...link(`/teams/${t.id}`)}>{t.name}</a>
            <div className="hb-sub">{raceName(t.race)} · {g.coaches[side]}{g.me.side === side ? ' (thee)' : ''}</div>
        </div>
    );
}

export function GameHeader({ g, feed }: { g: GameView; feed: ReturnType<typeof useFeed> }) {
    const ref = useRef<HTMLDivElement>(null);
    const [compact, setCompact] = useState(false);
    const [now, setNow] = useState(Date.now());
    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        const io = new IntersectionObserver(([e]) => setCompact(!e!.isIntersecting), { threshold: 0 });
        io.observe(el);
        return () => io.disconnect();
    }, []);
    const s = g.state;
    const running = !!s && s.step !== 'postgame' && s.step !== 'done' && feed.start > 0;
    useEffect(() => { if (!running) return; const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, [running]);
    const r = g.report, score = s ? s.score : r.score;
    const tph = rulesOf({ ruleset: g.ruleset }).turnsPerHalf;
    const tally = (n: number) => (n ? n : '–');
    const dead = (x: Side) => r.injuries.filter(i => i.side === x && i.result === 'dead').length;
    const hurt = (x: Side) => r.injuries.filter(i => i.side === x && i.result !== 'dead').length;
    const when = !s ? (g.matchOver ? (r.penalties ? 'After penalties' : 'Full time') : 'Played in the app')
        : s.step === 'postgame' || s.step === 'done' ? (s.conceded ? `${g.teams[s.conceded].name} conceded` : r.penalties ? 'After penalties' : 'Full time')
        : s.step === 'penalties' ? 'Penalties'
        : s.step === 'play' && s.acting ? (s.extra ? `Extra time · turn ${s.turns[s.acting]}` : `Half ${s.half} · turn ${(s.half - 1) * tph + s.turns[s.acting]}`)
        : s.extra ? 'Extra time'
        : s.step === 'halfTime' ? 'Half time' : s.turns.home + s.turns.away === 0 && s.half === 1 ? 'Before kick-off' : `Half ${s.half} · kick-off`;
    const weather = s?.weather ?? null;
    return (
        <>
            <div className="gh" ref={ref}>
                <div className="gh-top">
                    <a className="gh-back" {...link(g.friendly ? '/' : `/leagues/${g.leagueId}`)}>← {g.friendly ? 'Home' : g.leagueName}</a>
                    <span className="gh-where">{g.playoff ? <b className="gh-stage">{g.playoff}</b> : g.friendly ? <b className="gh-stage">Friendly</b> : null}{g.ruleset === 'bb7' ? 'Sevens' : 'Classic'} · {g.mode === 'app' ? 'in the app' : 'on the table'}</span>
                </div>
                <div className="gh-stand">
                    <Banner g={g} side="home" />
                    <div className="gh-plaque">
                        <div className="gp-score">{score.home}<span>–</span>{score.away}</div>
                        <div className="gp-when">{when}</div>
                        <div className="gp-who">{s?.step === 'play' && s.acting ? <>{g.teams[s.acting].name} to play</> : '\u00a0'}</div>
                        {weather && <div className="gp-wx"><Icon name="sun" size={15} /> {weather}</div>}
                        <div className="gp-tally" title="Casualties caused · hurt · dead">
                            <span>{tally(r.cas.home)}</span><Icon name="helmet" size={17} /><span>{tally(r.cas.away)}</span>
                            <span>{tally(hurt('home'))}</span><Icon name="cross" size={17} /><span>{tally(hurt('away'))}</span>
                            <span>{tally(dead('home'))}</span><Icon name="tomb" size={17} /><span>{tally(dead('away'))}</span>
                        </div>
                        {feed.start > 0 && (running ? now : feed.lastAt || now) - feed.start < 12 * 3600_000 && <div className="gp-clock">{hms((running ? now : feed.lastAt || now) - feed.start)}</div>}
                    </div>
                    <Banner g={g} side="away" />
                </div>
            </div>
            <div className={`gh-compact ${compact ? 'show' : ''}`}>
                <div className="bug">
                    {SIDES.flatMap(x => {
                        const t = g.teams[x];
                        const team = <div key={x} className={`bug-team ${x} ${light(t.colour) ? 'light' : ''}`} style={{ background: css(t.colour) }}>{LOGOS[t.race] && <img className="logo" src={LOGOS[t.race]} alt="" />}<span className="bug-name">{t.name}</span></div>;
                        return x === 'home' ? [team, <div key="score" className="bug-score">{score.home}<span className="dash">–</span>{score.away}</div>] : [team];
                    })}
                </div>
            </div>
        </>
    );
}

// ── the chronicle ───────────────────────────────────────────────────────

const STATUS: Record<string, [string, string]> = {
    live: ['In play', 'The scribes are writing.'], submitted: ['Result submitted', ''], disputed: ['Result disputed', ''], confirmed: ['Result confirmed', ''],
};
export function StatusBanner({ g }: { g: GameView }) {
    const [t, sub] = g.mode === 'app' && g.status === 'live' && !g.matchId ? ['Before the match', 'The coaches count their gold.'] : STATUS[g.status]!;
    return (
        <div className={`g-status ${g.status}`}>
            <b>{t}</b> <span>{g.status === 'submitted' ? `by ${g.submittedBy}, awaiting the other coach` : g.status === 'confirmed' ? `by ${g.confirmedBy}${g.friendly ? ': a friendly, nothing carries over' : ', and sealed in the ledgers'}` : g.status === 'disputed' ? g.dispute : sub}</span>
        </div>
    );
}

/** A wax seal in the team's colour, its deed's mark pressed into it. */
function Seal({ colour, icon }: { colour: [number, number, number]; icon: IconName }) {
    return (
        <span className="seal" style={{ '--wax': css(colour) } as React.CSSProperties}>
            <svg viewBox="0 0 40 40" className="seal-wax" aria-hidden><path d="M20 1.5l3.2 2.6 4-.9 2.1 3.5 4 .8.4 4.1 3.4 2.3-1.3 3.9 1.9 3.6-2.8 3 .3 4.1-3.8 1.6-1.2 3.9-4.1.2-2.5 3.3-3.6-1.9-3.6 1.9-2.5-3.3-4.1-.2-1.2-3.9-3.8-1.6.3-4.1-2.8-3 1.9-3.6-1.3-3.9 3.4-2.3.4-4.1 4-.8 2.1-3.5 4 .9z" /></svg>
            <Icon name={icon} size={18} className={`seal-mark ${light(colour) ? 'dark' : ''}`} />
        </span>
    );
}

export function Feed({ g, feed, strike, edit }: { g: GameView; feed: ReturnType<typeof useFeed>; strike?: (id: number) => void; edit?: (id: number) => void }) {
    let chapter: Chapter | null = null;
    return (
        <div className="chron-scroll">
            <h2 className="chron-title">The Chronicle of this Match</h2>
            {feed.lines.map(l => {
                const head = l.chapter !== chapter ? <h3 className="chron-chap">{CHAPTER[l.chapter]}</h3> : null;
                chapter = l.chapter;
                if (l.restore) return (
                    <Fragment key={l.key}>
                        {head}
                        <div className="cl struck"><s>{l.title}</s>{strike && <button className="link" onClick={() => strike(l.restore!)}>Restore</button>}</div>
                    </Fragment>
                );
                const x = (strike && l.strike) || (edit && l.edit) ? (
                    <span className="cl-tools">
                        {edit && l.edit && <button title="Correct it" onClick={() => edit(l.edit!)}>✎</button>}
                        {strike && l.strike && <button title="Strike it out" onClick={() => strike(l.strike!)}>×</button>}
                    </span>
                ) : null;
                const replay = l.ev !== undefined && g.matchId && g.matchOver ? <span className="cl-tools"><a className="cl-replay" title="Watch it again" aria-label="Watch it again" {...link(`/m/${g.matchId}/replay?ev=${l.ev}`)}>▶</a></span> : null;
                const fixedMark = l.fixed ? <span className="cl-fixed"> (corrected)</span> : null;
                const when = (l.turn || l.minute !== undefined) && <span className="cl-when">{l.turn}{l.turn && l.minute !== undefined ? ' · ' : ''}{l.minute !== undefined ? `${l.minute}′` : ''}</span>;
                if (!l.side) return (
                    <Fragment key={l.key}>
                        {head}
                        <div className={`cl mid ${l.great ? 'great' : ''}`}>
                            <div className="cl-title"><Icon name={l.icon} size={17} className="cl-ico" /> {l.title}{fixedMark}</div>
                            {l.sub && <div className="cl-sub">{l.sub}</div>}
                            {l.body && <div className="cl-body">{l.body}</div>}
                            {l.quip && <div className="cl-quip">“{l.quip}”</div>}
                            {when}{replay}{x}
                        </div>
                    </Fragment>
                );
                const t = g.teams[l.side];
                return (
                    <Fragment key={l.key}>
                        {head}
                        <div className={`cl side ${l.side} ${l.great ? 'great' : ''}`}>
                            <Seal colour={t.colour} icon={l.icon} />
                            <div className="cl-text">
                                <div className="cl-title">{l.title}{fixedMark}</div>
                                {l.who && (
                                    <div className="cl-who">
                                        {l.who.sprite && <Sprite sprite={l.who.sprite} colour={t.colour} height={26} />}
                                        <b>{l.who.name}</b> <span>{l.who.num ? `${l.who.num}, ` : ''}{l.who.pos}</span>
                                    </div>
                                )}
                                {l.sub && <div className="cl-sub">{l.sub}</div>}
                                {l.body}
                                {l.quip && <div className="cl-quip">“{l.quip}”</div>}
                            </div>
                            {when}{replay}{x}
                        </div>
                    </Fragment>
                );
            })}
        </div>
    );
}

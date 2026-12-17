// The board. Pure rendering + raw pointer events; Match decides what they mean.
// Orientation 'v' (phone): home attacks up, row 0 at the top.
// Orientation 'h' (desktop): the same pitch turned sideways, row 0 on the left.

import { onPitch, prayer, rulesOf, trapdoors, type Coach, type HasRules, type KickFrame, type MatchState, type Sq, type Weather } from '@bb/rules';
import { memo, useEffect, useRef, type ReactNode } from 'react';
import { LIFT, registerPitch, useDrag } from './drag';
import { hash, type Scar } from './decor';
import { Sky } from './Sky';
import { spriteUrl, useSpritesReady } from './sprites';
import { css, light, rosterPlayer, type RGB, type Roster } from './kits';
import { changes, skillAbbr, skillCategory } from '@bb/shared';
import { contextFromTouch } from './touch';

export type Orientation = 'v' | 'h';

export interface Overlay {
    at: Sq;
    kind: 'reach' | 'marked' | 'rush' | 'path' | 'dest' | 'sel' | 'target' | 'push' | 'band0' | 'band1' | 'band2' | 'band3';
}
export interface Badge { at: Sq; text: string; tone: 'gold' | 'white' | 'red' }

interface Props {
    state: MatchState;
    rosters: Record<Coach, Roster>;
    colours: Record<Coach, RGB>;
    orientation: Orientation;
    cell: number;
    overlays: Overlay[];
    badges: Badge[];
    dots: Sq[];
    dimmed: Set<string>;          // player ids drawn faded (already acted)
    scars?: Scar[];
    onSquare: (q: Sq, how: 'tap' | 'context' | 'long') => void;
    onHover?: (q: Sq | null) => void;
    /** Set-up: which players can be dragged, where they may land, and how a drag starts. */
    drag?: { can: (id: string) => boolean; ok: (id: string, q: Sq) => boolean; start: (e: React.PointerEvent, id: string) => void };
    children?: ReactNode;         // extra layers positioned in pitch pixels (the wheel)
    /** Draw this weather instead of the match's (debug). */
    weather?: Weather;
}

/** Pitch size in px for this match's ruleset (Sevens 11 × 20, Classic 15 × 26). */
export const pitchSize = (s: HasRules, o: Orientation, cell: number) => {
    const { cols, rows } = rulesOf(s);
    return o === 'v' ? { w: cols * cell, h: rows * cell } : { w: rows * cell, h: cols * cell };
};

export const toPx = (q: Sq, o: Orientation, cell: number) =>
    o === 'v' ? { left: q.x * cell, top: q.y * cell } : { left: q.y * cell, top: q.x * cell };

function fromPx(s: HasRules, px: number, py: number, o: Orientation, cell: number): Sq | null {
    const a = Math.floor(px / cell), b = Math.floor(py / cell);
    const q = o === 'v' ? { x: a, y: b } : { x: b, y: a };
    const { cols, rows } = rulesOf(s);
    return q.x >= 0 && q.x < cols && q.y >= 0 && q.y < rows ? q : null;
}

const OVERLAY_STYLE: Record<Overlay['kind'], React.CSSProperties> = {
    reach:  { background: 'rgba(255,244,214,.20)', margin: 2, borderRadius: 4 },
    marked: { background: 'rgba(255,244,214,.12)', boxShadow: 'inset 0 0 0 2px rgba(200,36,28,.95)', margin: 2, borderRadius: 4 },
    rush:   { border: '2px dashed rgba(255,244,214,.6)', margin: 2, borderRadius: 4 },
    path:   { background: 'rgba(232,184,58,.28)', borderRadius: 5 },
    dest:   { border: '2.5px dashed #E8B83A', borderRadius: 6 },
    sel:    { border: '2.5px solid #E8B83A', borderRadius: 6, boxShadow: '0 0 0 2px rgba(42,26,13,.7), 0 0 10px rgba(232,184,58,.6)' },
    target: { border: '2.5px solid #D2281E', borderRadius: 6, boxShadow: '0 0 0 2px rgba(42,26,13,.6)' },
    push:   { border: '2.5px solid #E8B83A', background: 'rgba(232,184,58,.28)', borderRadius: 6 },
    band0:  { background: 'rgba(255,226,140,.34)' },
    band1:  { background: 'rgba(255,226,140,.22)' },
    band2:  { background: 'rgba(255,226,140,.13)' },
    band3:  { background: 'rgba(255,226,140,.06)' },
};

// ── the turf: a baked texture (tools/textures/gen.py) with the team colours painted on the end zones ──

const ASSET = '/assets/pitch/';

/** The weather's mark on the turf (tools/textures/weather.py): snow and ice, scorched grass, puddles, the glare of the sun. */
const WX: Partial<Record<Weather, string>> = { Blizzard: 'blizzard', 'Sweltering Heat': 'heat', 'Pouring Rain': 'rain', 'Very Sunny': 'sunny' };

const Turf = memo(function Turf({ cell, o, home, away, W, H, classic, weather }: { cell: number; o: Orientation; home: string; away: string; W: number; H: number; classic: boolean; weather: Weather | null }) {
    const w = W * cell, h = H * cell;
    const vw = o === 'h' ? h : w, vh = o === 'h' ? w : h;
    const grid: string[] = [];
    for (let x = 1; x < W; x++) grid.push(`M${x * cell} 0V${h}`);
    for (let y = 1; y < H; y++) grid.push(`M0 ${y * cell}H${w}`);
    // the baked end zones are chequered light and dark: the light checks take the team colour
    const tint = classic ? 0.6 : 0.85;
    return (
        <>
            <img className="turf" src={`${ASSET}turf-${o}${classic ? '-11' : ''}.webp`} width={vw} height={vh} alt="" draggable={false} />
            {weather && WX[weather] && (
                // baked portrait: turned onto its side like the end zones below for the landscape pitch
                <img className="turf wx" src={`${ASSET}wx-${WX[weather]}${classic ? '-11' : ''}.webp`} alt="" draggable={false}
                     style={{ width: w, height: h, right: 'auto', bottom: 'auto', transformOrigin: '0 0', transform: o === 'h' ? 'matrix(0,1,1,0,0,0)' : undefined }} />
            )}
            <svg className="turf" width={vw} height={vh} viewBox={`0 0 ${vw} ${vh}`} aria-hidden="true">
                <g transform={o === 'h' ? 'matrix(0 1 1 0 0 0)' : undefined}>
                    <rect y={0} width={w} height={cell} fill={away} style={{ mixBlendMode: 'color' }} opacity={tint} />
                    <rect y={0} width={w} height={cell} fill={away} style={{ mixBlendMode: 'multiply' }} opacity={0.18} />
                    <rect y={h - cell} width={w} height={cell} fill={home} style={{ mixBlendMode: 'color' }} opacity={tint} />
                    <rect y={h - cell} width={w} height={cell} fill={home} style={{ mixBlendMode: 'multiply' }} opacity={0.18} />
                    <path d={grid.join('')} stroke={classic ? 'rgba(10,20,5,.2)' : 'rgba(10,20,5,.11)'} strokeWidth={1} />
                </g>
            </svg>
        </>
    );
});

const SPRITES = { blood: 6, goo: 3, divot: 4 } as const;

/** Skills learned on top of the position's: small marks up the bottom-left corner, coloured by category.
 *  Two letters on big squares, plain dots on small ones; past three, the last mark becomes "+n". */
function SkillPips({ skills, cell }: { skills: string[]; cell: number }) {
    if (!skills.length) return null;
    const big = cell >= 36;
    const shown = skills.length > 3 ? skills.slice(0, 2) : skills;
    const more = skills.length - shown.length;
    const h = big ? Math.max(12, Math.round(cell * 0.22)) : Math.max(7, Math.round(cell * 0.23));
    const size: React.CSSProperties = big ? { height: h, minWidth: h + 3, fontSize: h - 3 } : { width: h, height: h };
    return (
        <span className={`skill-pips${big ? '' : ' small'}`} aria-label={`Learned: ${skills.join(', ')}`}>
            {shown.map(s => <span key={s} className={`skill-pip ${skillCategory(s)}`} style={size}>{big ? skillAbbr(s) : null}</span>)}
            {more > 0 && <span className="skill-pip more" style={size}>{big ? `+${more}` : null}</span>}
        </span>
    );
}

/** Sprite height in px at this cell size: one scale for everyone, but never much wider than a square. */
export function spriteHeight(sprite: { base: { w: number; h: number }; armour: { w: number; h: number } } | undefined, cell: number) {
    const nh = sprite ? Math.max(sprite.base.h, sprite.armour.h) : REF_H;
    const nw = sprite ? Math.max(sprite.base.w, sprite.armour.w) : 25;
    return cell * Math.min(SCALE / REF_H, MAX_W / nw) * nh;
}

/** A human Lineman's sprite (26 px tall) is drawn at SCALE of a square; everyone else in proportion. */
const REF_H = 26, SCALE = 0.82, MAX_W = 1.06;

/** Treacherous Trapdoor: the hatches show on the turf only once the prayer is in play (sprite: tools/textures/gen.py).
 *  The sprite is portrait, transposed for the landscape pitch like the turf. */
function Trapdoors({ at, cell, o }: { at: Sq[]; cell: number; o: Orientation }) {
    return (
        <div className="turf">
            {at.map(q => {
                const { left, top } = toPx(q, o, cell);
                return <img key={`${q.x},${q.y}`} src={`${ASSET}trapdoor.webp`} alt="" draggable={false}
                            style={{ position: 'absolute', left, top, width: cell, height: cell, transform: o === 'h' ? 'matrix(0,1,1,0,0,0)' : undefined }} />;
            })}
        </div>
    );
}

/** The mess the match leaves behind: divots, blood, the odd puddle of Troll vomit. */
function ScarLayer({ scars, cell, o }: { scars: Scar[]; cell: number; o: Orientation }) {
    return (
        <div className="turf">
            {scars.map(sc => {
                const v = Math.floor(hash(sc.n * 7919 + 3) * SPRITES[sc.kind]);
                const size = cell * (sc.kind === 'divot' ? 1.15 : 1.4) * (0.85 + hash(sc.n * 13) * 0.3);
                const lx = sc.at.x + 0.5 + (hash(sc.n * 5) - 0.5) * 0.4, ly = sc.at.y + 0.5 + (hash(sc.n * 7) - 0.5) * 0.4;
                const [px, py] = o === 'h' ? [ly * cell, lx * cell] : [lx * cell, ly * cell];
                return (
                    <img key={sc.n} src={`${ASSET}${sc.kind}-${v}.webp`} alt="" draggable={false}
                         style={{ position: 'absolute', left: px - size / 2, top: py - size / 2, width: size, height: size, transform: `rotate(${Math.floor(hash(sc.n * 11) * 360)}deg)` }} />
                );
            })}
        </div>
    );
}

export function Pitch(p: Props) {
    useSpritesReady();
    const { state, orientation: o, cell } = p;
    const size = pitchSize(state, o, cell);
    const press = useRef<{ t: number; q: Sq; fired: boolean } | null>(null);
    const el = useRef<HTMLDivElement>(null);
    const dragging = useDrag();
    const dragOn = dragging?.active ? dragging : null;
    useEffect(() => {
        registerPitch((x, y) => {
            const r = el.current?.getBoundingClientRect();
            if (!r || x < r.left || x >= r.right || y < r.top || y >= r.bottom) return null;
            return fromPx(state, x - r.left, y - r.top, o, cell);
        });
        return () => registerPitch(null);
    }, [o, cell, state.ruleset]);   // eslint-disable-line react-hooks/exhaustive-deps

    const sqAt = (e: React.PointerEvent | React.MouseEvent) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        return fromPx(state, e.clientX - r.left, e.clientY - r.top, o, cell);
    };

    const bg: React.CSSProperties = { width: size.w, height: size.h };

    const ball = state.ball;
    const kick = state.stack.find(f => f.kind === 'kick') as KickFrame | undefined;
    const airSpot = kick?.spot && onPitch(state, kick.spot) ? kick.spot : null;
    return (
        <div
            className="pitch"
            ref={el}
            style={bg}
            onPointerDown={e => {
                const q = sqAt(e);
                if (!q || e.button !== 0) return;
                const rec = { t: window.setTimeout(() => { rec.fired = true; p.onSquare(q, 'long'); }, 450), q, fired: false };
                press.current = rec;
            }}
            onPointerUp={e => {
                const rec = press.current;
                press.current = null;
                if (!rec) return;
                clearTimeout(rec.t);
                if (rec.fired) return;
                const q = sqAt(e);
                if (q) p.onSquare(q, 'tap');
            }}
            onPointerLeave={() => { if (press.current) { clearTimeout(press.current.t); press.current = null; } p.onHover?.(null); }}
            onPointerMove={e => {
                if (press.current) { const q = sqAt(e); if (!q || q.x !== press.current.q.x || q.y !== press.current.q.y) { clearTimeout(press.current.t); press.current = null; } }
                if (e.pointerType === 'mouse') p.onHover?.(sqAt(e));
            }}
            onPointerCancel={() => { if (press.current && !press.current.fired) clearTimeout(press.current.t); press.current = null; }}
            onContextMenu={e => { e.preventDefault(); if (contextFromTouch(e)) return; const q = sqAt(e); if (q) p.onSquare(q, 'context'); }}
        >
            <Turf cell={cell} o={o} home={css(p.colours.home)} away={css(p.colours.away)} W={rulesOf(state).cols} H={rulesOf(state).rows} classic={rulesOf(state).id === 'bb11'} weather={p.weather ?? state.weather} />
            {(prayer(state, 'home', 'Treacherous Trapdoor') || prayer(state, 'away', 'Treacherous Trapdoor')) && <Trapdoors at={trapdoors(state)} cell={cell} o={o} />}
            {p.scars && p.scars.length > 0 && <ScarLayer scars={p.scars} cell={cell} o={o} />}

            {p.overlays.map((ov, i) => {
                const { left, top } = toPx(ov.at, o, cell);
                const s = OVERLAY_STYLE[ov.kind];
                const m = (s.margin as number) ?? 0;
                return <div key={i} style={{ position: 'absolute', left: left + m, top: top + m, width: cell - 2 * m, height: cell - 2 * m, boxSizing: 'border-box', ...s, margin: 0 }} />;
            })}

            {Object.values(state.players)
                .filter(pl => pl.at)
                .map(pl => ({ pl, ...toPx(pl.at!, o, cell) }))
                .sort((a, b) => a.top - b.top || a.left - b.left)          // further down the screen = in front
                .map(({ pl, left, top }) => {
                const r = rosterPlayer(p.rosters[pl.team], pl);
                const url = r ? spriteUrl(r.sprite, p.colours[pl.team]) : undefined;
                const down = pl.state === 'prone' || pl.state === 'stunned';
                // One scale for everyone, so an Ogre stands a head taller than a Lineman and a Goblin shorter.
                const h = spriteHeight(r?.sprite, cell);
                const learned = changes(p.rosters[pl.team].race, pl.position, pl, p.rosters[pl.team].profiles?.[pl.position]).extra;   // profiles: league races not in races.json
                return (
                    <div key={pl.id} className="token" style={{ left, top, width: cell, height: cell, opacity: dragOn?.id === pl.id ? 0.28 : p.dimmed.has(pl.id) ? 0.5 : 1 }}>
                        {url
                            ? <img className="px" src={url} alt={pl.name} style={{ height: h, transform: down ? `rotate(${pl.state === 'stunned' ? -90 : 90}deg)` : undefined, filter: pl.state === 'stunned' ? 'saturate(.5) brightness(.85)' : undefined }} />
                            : <span className={`token-fallback ${light(p.colours[pl.team]) ? 'light' : ''}`} style={{ background: css(p.colours[pl.team]) }}>{pl.name[0]}</span>}
                        <SkillPips skills={learned} cell={cell} />
                        {pl.state === 'stunned' && <span className="token-tag">S</span>}
                        {pl.distracted && <span className="token-tag dz">zz</span>}
                        {ball.carrier === pl.id && <span className="ball carried" style={{ width: cell * 0.3, height: cell * 0.3 }} />}
                    </div>
                );
            })}

            {p.drag && Object.values(state.players).filter(pl => pl.at && p.drag!.can(pl.id)).map(pl => {
                const { left, top } = toPx(pl.at!, o, cell);
                return <div key={`drag-${pl.id}`} className="drag-handle" style={{ left, top, width: cell, height: cell }} onPointerDown={e => p.drag!.start(e, pl.id)} />;
            })}

            {dragOn?.over && p.drag?.ok(dragOn.id, dragOn.over) && (() => {
                const { left, top } = toPx(dragOn.over, o, cell);
                return <div className="drop-target" style={{ left, top, width: cell, height: cell }} />;
            })()}

            {dragOn && (() => {
                const pl = state.players[dragOn.id];
                if (!pl) return null;
                const r = rosterPlayer(p.rosters[pl.team], pl);
                const url = r ? spriteUrl(r.sprite, p.colours[pl.team]) : undefined;
                if (!url) return null;
                const h = spriteHeight(r?.sprite, cell) * (dragOn.touch ? 1.4 : 1.15);
                const feet = dragOn.touch ? dragOn.y - LIFT * 0.45 : dragOn.y + h * 0.4;
                return <img className="px drag-ghost" src={url} alt="" style={{ left: dragOn.x, top: feet - h, height: h }} />;
            })()}

            {ball.at && !ball.carrier && (() => {
                const { left, top } = toPx(ball.at, o, cell);
                const d = cell * 0.36;
                return <span className="ball" style={{ left: left + (cell - d) / 2, top: top + (cell - d) / 2, width: d, height: d }} />;
            })()}

            {/* the kick-off in the air (High Kick, Charge!, Quick Snap…): a shadow where it will come down, the ball above it */}
            {!ball.at && !ball.carrier && airSpot && (() => {
                const { left, top } = toPx(airSpot, o, cell);
                const d = cell * 0.36;
                return (
                    <span className="ball-air" title="The ball comes down here">
                        <span className="ball-ring" style={{ left: left + 2, top: top + 2, width: cell - 4, height: cell - 4 }} />
                        <span className="ball-shadow" style={{ left: left + cell * 0.22, top: top + cell * 0.6, width: cell * 0.56, height: cell * 0.22 }} />
                        <span className="ball airborne" style={{ left: left + (cell - d) / 2, top: top + (cell - d) / 2 - cell * 0.12, width: d, height: d }} />
                    </span>
                );
            })()}

            {p.dots.map((q, i) => {
                const { left, top } = toPx(q, o, cell);
                const d = Math.max(8, cell * 0.26);
                return <span key={i} className="dot" style={{ left: left + (cell - d) / 2, top: top + (cell - d) / 2, width: d, height: d }} />;
            })}

            {p.badges.map((b, i) => {
                const { left, top } = toPx(b.at, o, cell);
                return <span key={i} className={`badge ${b.tone}${cell < 32 ? ' tiny' : ''}`} style={{ left: left + cell * 0.5, top: top - (cell < 32 ? 5 : 7) }}>{b.text}</span>;
            })}

            <WeatherLayer weather={p.weather ?? state.weather} cell={cell} />
            {p.children}
        </div>
    );
}

/** Over the players: snow or rain falling toward the pitch (Sky.tsx); a shimmer in the heat, a glare in the sun. */
const WeatherLayer = memo(function WeatherLayer({ weather, cell }: { weather: Weather | null; cell: number }) {
    const kind = weather && WX[weather];
    if (!kind) return null;
    return (
        <div className={`sky ${kind}`} aria-hidden="true">
            {kind === 'blizzard' && <Sky kind="snow" cell={cell} />}
            {kind === 'rain' && <Sky kind="rain" cell={cell} />}
        </div>
    );
});

// Block dice faces, drawn for this app as woodcut prints (64 × 64): each shape filled in the face's colour
// (currentColor: red for Attacker Down, green for Stumble and POW, ink otherwise), edged in ink, with the details
// cut out in paper. A cracked skull (attacker down), two skulls knocking heads (both down), a pointing hand (push),
// the hand pointing into a burst (stumble: down, unless he has Dodge), and a burst with "POW" (down).

import type { BlockFace } from '@bb/rules';

const PAPER = '#FBF3DE';
const INK = '#2A1A0D';
// every shape: filled in the face's colour (currentColor), edged in ink, details cut out in paper — a woodcut print
const CUT = { fill: 'currentColor', stroke: INK, strokeWidth: 2.4, strokeLinejoin: 'round', strokeLinecap: 'round' } as const;
const NICK = { fill: 'none', stroke: PAPER, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const LINE = { fill: 'none', stroke: INK, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/** The skull, 64 × 64: cranium and jaw in one piece, eyes, nose and teeth cut out, a crack and a shine. */
function Skull({ crack = true }: { crack?: boolean }) {
    return (
        <>
            <path {...CUT} d="M32 6.5C17.5 6.5 9 16.5 9 29c0 7.6 3.8 12.8 9 15.8v6.2c0 3 2.2 5.2 5.2 5.2h17.6c3 0 5.2-2.2 5.2-5.2v-6.2c5.2-3 9-8.2 9-15.8C55 16.5 46.5 6.5 32 6.5Z" />
            <path fill={PAPER} d="M17.6 30.2c0-4 3-6.6 6.6-6.6s6.4 2.8 6 6.4c-.4 3.8-3.4 6.4-6.8 6.4-3.4 0-5.8-2.4-5.8-6.2ZM46.4 30.2c0-4-3-6.6-6.6-6.6s-6.4 2.8-6 6.4c.4 3.8 3.4 6.4 6.8 6.4 3.4 0 5.8-2.4 5.8-6.2Z" />
            <path fill={PAPER} d="M32 37.6l-3.4 6.2c-.4.8.2 1.6 1 1.6h4.8c.8 0 1.4-.8 1-1.6Z" />
            <path {...NICK} strokeWidth={2.2} d="M26.6 47.6v7.4M32 47.6v8M37.4 47.6v7.4" />
            {crack && <path {...NICK} strokeWidth={1.8} d="M36.5 7.4l-2.8 6.2 3.6 3.6-2.6 5.4" />}
            <path {...NICK} strokeWidth={2.4} opacity={0.45} d="M14.6 23.4c1.6-6 6-10.4 12.2-11.8" />
        </>
    );
}

/** A four-pointed spark, centred on x, y. */
const Spark = ({ x, y, r = 5, fill = '#E0AC3A' }: { x: number; y: number; r?: number; fill?: string }) =>
    <path transform={`translate(${x} ${y}) scale(${r / 5})`} d="M0-5L1.3-1.3 5 0 1.3 1.3 0 5-1.3 1.3-5 0-1.3-1.3Z" fill={fill} stroke={INK} strokeWidth={1.2 * 5 / r} strokeLinejoin="round" />;

const BURST = 'M32.0 3.0L37.0 13.2L45.5 8.6L45.8 18.2L57.5 17.2L50.8 27.0L58.5 32.0L50.8 37.0L56.7 46.2L45.8 45.8L45.5 55.4L37.0 50.8L32.0 61.0L27.0 50.8L18.8 54.9L18.2 45.8L6.5 46.8L13.2 37.0L5.0 32.0L13.2 27.0L7.8 18.0L18.2 18.2L18.2 8.2L27.0 13.2Z';

/** The pointing hand (a manicule): cuff, fist, one long finger. */
function Hand() {
    return (
        <>
            <rect {...CUT} x="3.5" y="20.5" width="12" height="23" rx="2" />
            <path {...NICK} strokeWidth={1.8} d="M8 24v15.6M11.6 24v15.6" />
            <path {...CUT} d="M15.5 23.6c5.2-2.2 10.4-3.2 15.6-2.2h22.6c4.8 0 4.8 6.6 0 6.6H37.4c3.6 1.4 3 6-1 6.2 3.2 1.4 2.8 5.6-1.2 5.8 2.6 1.6 1.4 5-2.2 5H19.6c-2.4 0-4.1-1.7-4.1-3.8Z" />
            <path {...NICK} strokeWidth={1.9} d="M22.8 28.6c4-.5 7.2.3 9.4 2.4M33.6 33.8h-8M32.6 39.4h-7.6" />
            <path {...NICK} strokeWidth={1.4} opacity={0.6} d="M40 23.8h11" />
        </>
    );
}

const ICONS: Record<BlockFace, JSX.Element> = {
    ATT_DOWN: <Skull />,
    // two skulls knocking heads, a spark where they meet
    BOTH_DOWN: (
        <>
            <g transform="translate(19 38) rotate(17) scale(.66) translate(-32 -31)"><Skull crack={false} /></g>
            <g transform="translate(45 38) rotate(-17) scale(.66) translate(-32 -31)"><Skull crack={false} /></g>
            <Spark x={32} y={14} r={7} />
            <path {...LINE} strokeWidth={1.8} d="M22 8l2.8 2.6M42 8l-2.8 2.6M32 2.6v2.8" />
        </>
    ),
    PUSH: (
        <g transform="translate(0 2)">
            <Hand />
            <path {...LINE} strokeWidth={2} d="M58.5 15.5l3.5-3M59 40.5l3.5 3M60 28h3" />
        </g>
    ),
    // the hand pointing him into a burst: pushed, and down unless he has Dodge
    STUMBLE: (
        <>
            <path transform="translate(26 1.5) scale(.62)" d={BURST} {...CUT} strokeWidth={3.6} />
            <path transform="translate(26 1.5) scale(.62)" d="M32 23l2.2 6.6 6.8.2-5.4 4.2 2 6.6L32 36.6l-5.6 4 2-6.6-5.4-4.2 6.8-.2Z" fill={PAPER} />
            <g transform="translate(-4 15) scale(.95)"><Hand /></g>
        </>
    ),
    POW: (
        <>
            <path d={BURST} {...CUT} strokeWidth={2.6} />
            <text x="32.5" y="37.6" textAnchor="middle" transform="rotate(-10 32 32)" fill={PAPER} stroke={INK} strokeWidth={1.6} paintOrder="stroke"
                  style={{ fontFamily: 'var(--display)', fontSize: 15, letterSpacing: '-.01em' }}>POW</text>
        </>
    ),
};

/** A line of flavour for each face (shown on hover). */
export const FACE_FLAVOUR: Record<BlockFace, string> = {
    ATT_DOWN: 'Alas!', BOTH_DOWN: 'Heads, meet heads', PUSH: 'Begone, knave', STUMBLE: 'Down, unless nimble', POW: 'Down he goes!',
};

export function DieFace({ face, size = 50 }: { face: BlockFace; size?: number }) {
    return <svg className="die-face" viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">{ICONS[face]}</svg>;
}

// ── miniatures for the match log (16 × 16, about 17 px on screen) ─────────────────────────────
// The same ideas reduced to one bold shape each, so they still read at the size of a word:
// a red skull, two skulls, the pointing hand, the hand into a green burst, a green burst — coloured as the big dice.

const MINI_SKULL = 'M8 3.1c-2.6 0-4.4 1.8-4.4 4.1 0 1.5.8 2.5 1.8 3.1v1.6c0 .6.4 1 1 1h3.2c.6 0 1-.4 1-1v-1.6c1-.6 1.8-1.6 1.8-3.1 0-2.3-1.8-4.1-4.4-4.1Z';
const MINI_BURST = 'M8 2.3l1.3 3 2.9-1.6-.9 3.2 3.1.9-2.9 1.4 1.7 2.8-3.2-.6-.4 3.2L8 12.2l-1.6 2.4-.4-3.2-3.2.6 1.7-2.8-2.9-1.4 3.1-.9-.9-3.2 2.9 1.6Z';

const MiniSkull = ({ t, red }: { t?: string; red?: boolean }) => (
    <g transform={t}>
        <path className={red ? 'bd-red' : 'bd-ink'} d={MINI_SKULL} strokeWidth={0.9} strokeLinejoin="round" />
        <circle className="bd-paper" cx="6.3" cy="7.3" r="1.25" /><circle className="bd-paper" cx="9.7" cy="7.3" r="1.25" />
        <path className="bd-paper" d="M8 8.9l-.7 1.1h1.4Z" />
    </g>
);
const MiniHand = ({ t }: { t?: string }) => (
    <g transform={t}>
        <rect className="bd-ink" x="2.4" y="5.6" width="2.3" height="5.8" rx=".6" />
        <path className="bd-ink" d="M5.2 6.1c1.1-.5 2.3-.7 3.4-.6h4.7c1.1 0 1.1 2 0 2H9.6c.9.3.8 1.6-.2 1.6.8.3.7 1.4-.3 1.4.6.3.3 1.3-.6 1.3H5.2Z" />
    </g>
);
const MiniBurst = ({ t }: { t?: string }) => <path transform={t} className="bd-green" d={MINI_BURST} strokeWidth={1} strokeLinejoin="round" />;

const MINI: Record<BlockFace, JSX.Element> = {
    ATT_DOWN: <MiniSkull red />,
    BOTH_DOWN: <><MiniSkull t="translate(.6 3) scale(.6)" /><MiniSkull t="translate(5.8 3) scale(.6)" /></>,
    PUSH: <MiniHand />,
    STUMBLE: <><MiniHand t="translate(-.6 1.2) scale(.8)" /><MiniBurst t="translate(8.3 2.2) scale(.44)" /></>,
    POW: <MiniBurst t="translate(1.2 1.2) scale(.85)" />,
};

/** A block die the size of a word, for the log. */
export function MiniBlockDie({ face, label }: { face: BlockFace; label: string }) {
    return (
        <svg className="log-d6 log-bd" viewBox="0 0 16 16" role="img" aria-label={label}>
            <title>{label}</title>
            <rect x="0.9" y="0.9" width="14.2" height="14.2" rx="3.2" className="log-d6-body" />
            {MINI[face]}
        </svg>
    );
}

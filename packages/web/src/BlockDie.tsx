// Block dice faces, drawn for this app in the woodcut style of the rest of it (64 × 64, inked in currentColor
// on the die's parchment): a cracked skull (attacker down), two skulls knocking heads (both down), a pointing hand
// (push), the hand pointing into a burst (stumble: down, unless he has Dodge), and a burst with "POW" (down).

import type { BlockFace } from '@bb/rules';

const PAPER = '#F3E8CC';
const INK = { stroke: 'currentColor', strokeLinejoin: 'round', strokeLinecap: 'round' } as const;

function Skull() {
    return (
        <>
            <path d="M32 8C19 8 11 17 11 28c0 7 4 12 9 15v7c0 3 2 5 5 5h14c3 0 5-2 5-5v-7c5-3 9-8 9-15C53 17 45 8 32 8Z" fill={PAPER} strokeWidth={3.2} {...INK} />
            <ellipse cx="24" cy="29" rx="6" ry="5.6" fill="currentColor" />
            <ellipse cx="40" cy="29" rx="6" ry="5.6" fill="currentColor" />
            <path d="M32 35l-3.2 5.4h6.4Z" fill="currentColor" />
            <path d="M27 47v8M32 47v8M37 47v8M22 47h20" fill="none" strokeWidth={2.2} {...INK} />
            <path d="M34 8.5l-2.5 6 3.2 3.4-2.4 5.2" fill="none" strokeWidth={1.8} {...INK} />
            <path d="M45 16l3 3M47.5 21l3 2.6M48 26.5l3.4 2M44 37l3 2M41 41l2.6 2.4" strokeWidth={1.5} {...INK} />
        </>
    );
}

const Star = ({ x, y, s = 1 }: { x: number; y: number; s?: number }) =>
    <path transform={`translate(${x} ${y}) scale(${s})`} d="M0-5L1.4-1.4 5 0 1.4 1.4 0 5-1.4 1.4-5 0-1.4-1.4Z" fill="currentColor" />;

const BURST = 'M32 5L36 17L45 9L44 21L56 19L48 28L59 33L47 37L54 47L42 45L42 57L34 48L27 58L25 46L13 51L19 40L7 36L18 30L9 21L21 22L19 10L28 18Z';
function Burst({ word, size }: { word: string; size: number }) {
    return (
        <>
            <path d={BURST} fill={PAPER} strokeWidth={3} {...INK} />
            <path d="M6 8l5 5M58 8l-5 5M6 56l5-5M58 56l-5-5" strokeWidth={1.8} {...INK} />
            <text x="32" y={32 + size * 0.36} textAnchor="middle" fill="#A3201A" style={{ fontFamily: 'var(--display)', fontSize: size }}>{word}</text>
        </>
    );
}

function Hand() {
    return (
        <>
            <path d="M4 21h12v22H4Z" fill={PAPER} strokeWidth={3.4} {...INK} />
            <path d="M7.8 23.5v17M12 23.5v17" strokeWidth={1.6} {...INK} />
            <path d="M16 24c5-2 10-3 15-2h22c4 0 4.6 5.4 0 5.6L36 28c3 1.4 2.6 5-1 5.6 3 1.2 2.6 4.8-1.2 5.2 2.6 1.4 1.4 4.6-2 4.6H20c-2.4 0-4-1.4-4-3.4Z" fill={PAPER} strokeWidth={3.4} {...INK} />
            <path d="M23 28.5c4-.4 7 .4 9 2.2M33 33.6h-8M32.6 38.8h-8" fill="none" strokeWidth={2} {...INK} />
            <path d="M39 24.2h11" strokeWidth={1.6} {...INK} />
        </>
    );
}

const ICONS: Record<BlockFace, JSX.Element> = {
    ATT_DOWN: <Skull />,
    BOTH_DOWN: (
        <>
            <g transform="translate(-2 19) rotate(-14) scale(.66)"><Skull /></g>
            <g transform="translate(24 9) rotate(14) scale(.66)"><Skull /></g>
            <Star x={31} y={9} /><Star x={23} y={3} s={0.6} /><Star x={40} y={2} s={0.6} />
        </>
    ),
    PUSH: (
        <>
            <Hand />
            <path d="M56 14l4-3M57 50l4 3" strokeWidth={1.6} {...INK} />
        </>
    ),
    // the hand pointing him into a burst: pushed, and down unless he has Dodge
    STUMBLE: (
        <>
            <path transform="translate(28 6.5) scale(.6)" d={BURST} fill={PAPER} strokeWidth={4.6} {...INK} />
            <path d="M31 5l2.4 2.4M63 5l-2.4 2.4M31 45l2.4-2.4M63 45l-2.4-2.4" strokeWidth={1.6} {...INK} />
            <g transform="translate(-4 7) scale(.84)"><Hand /></g>
        </>
    ),
    POW: <Burst word="POW" size={16} />,
};

/** A line of flavour for each face (shown on hover). */
export const FACE_FLAVOUR: Record<BlockFace, string> = {
    ATT_DOWN: 'Alas!', BOTH_DOWN: 'Heads, meet heads', PUSH: 'Begone, knave', STUMBLE: 'Down, unless nimble', POW: 'Down he goes!',
};

export function DieFace({ face, size = 50 }: { face: BlockFace; size?: number }) {
    return <svg className="die-face" viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">{ICONS[face]}</svg>;
}

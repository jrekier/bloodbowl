// Touch screens fire a `contextmenu` event of their own at the end of a long press (Chrome for
// Android does, about half a second in). We already treat a long press as ours (the wheel, a
// player's card), so that late event must not count as a right-click: it would close the wheel
// the long press has just opened. Only a mouse's contextmenu is a right-click.

let lastPointer = 'mouse';
if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', e => { lastPointer = e.pointerType || 'mouse'; }, { capture: true, passive: true });
}

/** True when this contextmenu event came from a finger or pen rather than a mouse's right button. */
export function contextFromTouch(e: { nativeEvent: Event }): boolean {
    const t = (e.nativeEvent as PointerEvent).pointerType;   // Chrome sends contextmenu as a PointerEvent
    return (t || lastPointer) !== 'mouse';
}

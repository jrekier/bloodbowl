import { useEffect } from 'react';

/** Keep the phone's screen on during a game (beside the pitch, or while the other coach thinks). */
export function useWakeLock(on: boolean) {
    useEffect(() => {
        if (!on || !('wakeLock' in navigator)) return;
        let lock: { release: () => Promise<void> } | null = null;
        const get = () => { (navigator as unknown as { wakeLock: { request: (t: string) => Promise<typeof lock> } }).wakeLock.request('screen').then(l => { lock = l; }, () => {}); };
        get();
        const again = () => { if (document.visibilityState === 'visible') get(); };
        document.addEventListener('visibilitychange', again);
        return () => { document.removeEventListener('visibilitychange', again); lock?.release().catch(() => {}); };
    }, [on]);
}

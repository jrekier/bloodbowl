// A very small router: the path is the state; links push history.

import { useEffect, useState } from 'react';

export function usePath() {
    const [path, setPath] = useState(location.pathname + location.search);
    useEffect(() => {
        const f = () => setPath(location.pathname + location.search);
        addEventListener('popstate', f);
        return () => removeEventListener('popstate', f);
    }, []);
    return path;
}

export const go = (to: string) => { history.pushState(null, '', to); dispatchEvent(new PopStateEvent('popstate')); scrollTo(0, 0); };

/** A link that navigates without reloading (and still opens in a new tab with a modifier). */
export const link = (to: string) => ({
    href: to,
    onClick: (e: React.MouseEvent) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        go(to);
    },
});

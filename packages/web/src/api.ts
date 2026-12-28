// Calls to the server's HTTP API, and who is signed in.

import type { Me } from '@bb/shared';
import { useCallback, useEffect, useState } from 'react';

export class ApiError extends Error { constructor(message: string, public status: number) { super(message); } }

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    let r: Response;
    try {
        r = await fetch(path, {
            method, credentials: 'same-origin',
            headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
            body: body !== undefined ? JSON.stringify(body) : undefined,
        });
    } catch {
        throw new ApiError('The ravens could not reach the server.', 0);
    }
    const j = await r.json().catch(() => ({})) as { error?: string };
    if (!r.ok) throw new ApiError(j.error ?? 'Something went wrong.', r.status);
    return j as T;
}

/** undefined while asking, null when signed out. */
export function useMe() {
    const [me, setMe] = useState<Me | null | undefined>(undefined);
    useEffect(() => {
        api<Me>('GET', '/api/me').then(setMe, () => setMe(null));
    }, []);
    const signOut = useCallback(async () => {
        await api('POST', '/api/auth/logout').catch(() => {});
        setMe(null);
    }, []);
    return { me, setMe, signOut };
}

/** The address of the live connection (the lobby and online matches). */
export function wsUrl() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    return `${proto}://${location.host}/ws`;
}

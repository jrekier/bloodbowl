// Passwords (scrypt, from node:crypto: no dependency) and session cookies.

import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export async function hashPassword(pw: string) {
    const salt = randomBytes(16);
    const key = await scrypt(pw, salt, 64);
    return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function checkPassword(pw: string, stored: string) {
    const [, s, k] = stored.split('$');
    if (!s || !k) return false;
    const want = Buffer.from(k, 'base64');
    const got = await scrypt(pw, Buffer.from(s, 'base64'), want.length);
    return timingSafeEqual(want, got);
}

export const COOKIE = 'bb_session';

export function readCookie(req: IncomingMessage, name = COOKIE): string | null {
    for (const part of (req.headers.cookie ?? '').split(';')) {
        const [k, ...v] = part.trim().split('=');
        if (k === name) return decodeURIComponent(v.join('='));
    }
    return null;
}

/** Secure only over https (Railway sets x-forwarded-proto), so plain localhost still works. */
export function sessionCookie(req: IncomingMessage, token: string | null) {
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return token
        ? `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure}`
        : `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

export const validUsername = (u: unknown): u is string => typeof u === 'string' && /^[A-Za-z0-9_\- ]{3,20}$/.test(u) && u.trim() === u;
export const validPassword = (p: unknown): p is string => typeof p === 'string' && p.length >= 8 && p.length <= 200;

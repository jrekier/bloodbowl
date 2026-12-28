// Parts of the app that are loaded when first needed.

const KEY = 'bb-reloaded-at';

/**
 * Load a file of the app. A new version on the server replaces the old files, so a page opened before it can ask for one
 * that is gone: reload then, to get the new version. Once only: if it fails again right after, let the error through.
 */
export function orReload<T>(load: () => Promise<T>): Promise<T> {
    return load().catch((e: unknown) => {
        try {
            if (Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < 10_000) throw e;
            sessionStorage.setItem(KEY, String(Date.now()));
        } catch { throw e; }
        location.reload();
        return new Promise<T>(() => { /* the page is on its way out */ });
    });
}

(function (root) {
    const DB = "wattpilot-local-v1";
    const conflict = () => new Error("Local data changed in another operation or tab. Reload the saved state and try again.");

    function open() {
        return new Promise((resolve, reject) => {
            let settled = false;
            const request = indexedDB.open(DB, 1);
            const timer = setTimeout(() => { settled = true; reject(new Error("Local storage did not open. Close other app tabs and retry.")); }, 5000);
            request.onupgradeneeded = () => request.result.createObjectStore("state");
            request.onsuccess = () => {
                clearTimeout(timer);
                if (settled) { request.result.close(); return; }
                request.result.onversionchange = () => request.result.close();
                resolve(request.result);
            };
            request.onerror = request.onblocked = () => {
                settled = true;
                clearTimeout(timer);
                reject(new Error("Local storage is unavailable or blocked. No changes were saved."));
            };
        });
    }

    async function transaction(mode, update, key = "active") {
        const db = await open();
        try {
            return await new Promise((resolve, reject) => {
                const tx = db.transaction("state", mode);
                const store = tx.objectStore("state");
                const profile = store.get("active");
                const request = key === "active" ? profile : store.get(key);
                let result, failure;
                request.onsuccess = () => {
                    try {
                        const scope = profile.result?.scope;
                        result = update(request.result, profile.result);
                        if (mode === "readwrite") {
                            if (key === "active" && scope !== result.scope) store.delete("live");
                            store.put(result, key);
                        }
                    } catch (error) { failure = error; tx.abort(); }
                };
                tx.oncomplete = () => resolve(result);
                tx.onabort = tx.onerror = () => reject(failure || new Error("Local storage write failed. Previous data has been kept."));
            });
        } finally { db.close(); }
    }

    function empty(defaults) {
        return { schema: 1, scope: crypto.randomUUID(), revision: 0, settingsRevision: 0,
            key: "", reconnectPending: false, settings: defaults, data: null, bundle: null, fetchedAt: "", pendingCalculation: false, forecast: null };
    }
    function matches(current, expected) {
        return !!current && current.scope === expected.scope && current.revision === expected.revision;
    }
    async function ensure(defaults) {
        const saved = await read();
        if (saved) {
            if (saved.schema !== 1) throw new Error("This local data needs a newer app. It has not been changed.");
            return saved;
        }
        return transaction("readwrite", (current) => {
            if (current && current.schema !== 1) throw new Error("This local data needs a newer app. It has not been changed.");
            return current || empty(defaults);
        });
    }
    const read = () => transaction("readonly", (current) => current);
    // Compare and write in the same IndexedDB transaction across every tab.
    const change = (expected, update) => transaction("readwrite", (current) => {
        if (!matches(current, expected)) throw conflict();
        const next = update(current);
        next.revision = current.revision + 1;
        return next;
    });
    const replace = (expected, defaults, key = "") => change(expected, () => ({ ...empty(defaults), key }));

    // A separate revision keeps remembering a charger independent of history sync.
    function liveRecord(saved, profile, scope) {
        if (!scope || profile?.scope !== scope) throw conflict();
        return saved?.scope === scope ? saved : { scope, revision: 0 };
    }
    const readLive = scope => transaction("readonly", (saved, profile) => liveRecord(saved, profile, scope), "live");
    const saveLive = (expected, credentials) => transaction("readwrite", (saved, profile) => {
        const current = liveRecord(saved, profile, expected.scope);
        if (!matches(current, expected)) throw conflict();
        // Keep the revision after forgetting so a late sign-in cannot restore it.
        const next = { scope: current.scope, revision: current.revision + 1 };
        if (credentials) {
            next.serial = credentials.serial;
            next.secret = credentials.secret;
        }
        return next;
    }, "live");
    root.WattpilotOfflineStorage = { ensure, read, change, replace, matches, readLive, saveLive };
})(globalThis);

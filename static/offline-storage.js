(function () {
    function open() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open("wattpilot-offline-v1", 1);
            request.onupgradeneeded = () => {
                request.result.createObjectStore("snapshots", { keyPath: "key" });
                request.result.createObjectStore("metadata", { keyPath: "key" });
            };
            request.onsuccess = () => {
                request.result.onversionchange = () => request.result.close();
                resolve(request.result);
            };
            request.onerror = () => reject(request.error);
            request.onblocked = () => reject(new Error("Local storage is blocked by another tab."));
        });
    }

    async function read() {
        const database = await open();
        try {
            return await new Promise((resolve, reject) => {
                const transaction = database.transaction(["snapshots", "metadata"], "readonly");
                const entries = transaction.objectStore("snapshots").getAll();
                const scope = transaction.objectStore("metadata").get("activeScope");
                transaction.oncomplete = () => resolve((entries.result || [])
                    .filter((item) => item.cacheScope === scope.result?.value));
                transaction.onabort = transaction.onerror = () => reject(transaction.error);
            });
        } finally {
            database.close();
        }
    }

    async function save(snapshot, scope = snapshot.cacheScope) {
        const database = await open();
        try {
            return await new Promise((resolve, reject) => {
                const transaction = database.transaction(["snapshots", "metadata"], "readwrite");
                const store = transaction.objectStore("snapshots");
                const metadata = transaction.objectStore("metadata");
                const activeScope = metadata.get("activeScope");
                let saved = snapshot;
                activeScope.onsuccess = () => {
                    if (activeScope.result?.value !== scope) store.clear();
                    metadata.put({ key: "activeScope", value: scope });
                    if (!snapshot) return;
                    const key = `${scope}:${snapshot.date}`;
                    const existing = store.get(key);
                    existing.onsuccess = () => {
                        if (Date.parse(existing.result?.dataUpdatedAt) > Date.parse(snapshot.dataUpdatedAt)) {
                            saved = existing.result;
                        } else {
                            store.put({ ...snapshot, key });
                        }
                    };
                };
                transaction.oncomplete = () => resolve(saved);
                transaction.onabort = transaction.onerror = () => reject(transaction.error);
            });
        } finally {
            database.close();
        }
    }

    async function clear() {
        const database = await open();
        try {
            await new Promise((resolve, reject) => {
                const transaction = database.transaction(["snapshots", "metadata"], "readwrite");
                transaction.objectStore("snapshots").clear();
                transaction.objectStore("metadata").clear();
                transaction.oncomplete = resolve;
                transaction.onabort = transaction.onerror = () => reject(transaction.error);
            });
        } finally {
            database.close();
        }
    }

    window.WattpilotOfflineStorage = { read, save, clear };
})();

(function () {
    const month = document.getElementById("data-freshness")?.dataset.month;
    if (!month) return;

    fetch(`/offline-snapshot?date=${encodeURIComponent(month)}`, {
        cache: "no-store",
        credentials: "same-origin",
        signal: AbortSignal.timeout(10000),
    }).then((response) => {
        if (!response.ok) throw new Error(`Snapshot request returned HTTP ${response.status}`);
        return response.json();
    }).then((snapshot) => {
        if (snapshot.error) return;
        const request = indexedDB.open("wattpilot-offline-v1", 1);
        request.onupgradeneeded = () => {
            request.result.createObjectStore("snapshots", { keyPath: "key" });
            request.result.createObjectStore("metadata", { keyPath: "key" });
        };
        request.onsuccess = () => {
            const database = request.result;
            const transaction = database.transaction(["snapshots", "metadata"], "readwrite");
            const snapshots = transaction.objectStore("snapshots");
            const metadata = transaction.objectStore("metadata");
            const activeScope = metadata.get("activeScope");
            activeScope.onsuccess = () => {
                if (activeScope.result && activeScope.result.value !== snapshot.cacheScope) snapshots.clear();
                metadata.put({ key: "activeScope", value: snapshot.cacheScope });
                snapshots.put({ ...snapshot, key: `${snapshot.cacheScope}:${snapshot.date}` });
            };
            transaction.oncomplete = () => database.close();
            transaction.onerror = () => database.close();
        };
        request.onerror = () => console.warn("Unable to open local dashboard storage", request.error);
    }).catch((error) => console.warn("Unable to save the offline dashboard snapshot", error));
})();

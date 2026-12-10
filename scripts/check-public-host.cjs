const routes = [
    ["/", "dashboard"], ["/dashboard", "dashboard"], ["/charts", "charts"],
    ["/settings", "settings"], ["/info", "info"], ["/offline-shell", "dashboard"],
];
const retired = ["/refresh", "/data-status", "/offline-snapshot", "/download", "/settings/fetch-price"];
const SHELL = "12";

// Thrown while the previous revision still answers, e.g. right after a deployment switches traffic.
class OldShellError extends Error {}

async function checkPublicHost(input, fetchRequest = fetch) {
    const base = new URL(input);
    if (!["http:", "https:"].includes(base.protocol) || base.username || base.password ||
        base.pathname !== "/" || base.search || base.hash) {
        throw new Error("Provide only the public HTTP(S) origin, without credentials, paths or query parameters.");
    }
    let defaults;
    const checked = [];
    async function request(path, options = {}) {
        let response;
        try {
            response = await fetchRequest(new URL(path, base), {
                ...options, redirect: "manual", credentials: "omit", signal: AbortSignal.timeout(45000),
            });
        } catch {
            throw new Error(`${path}: the public host could not be reached. No browser data was changed.`);
        }
        if (response.status === 401 || response.status === 403 || (response.status >= 300 && response.status < 400)) {
            throw new Error(`${path}: HTTP ${response.status}. The host is blocking anonymous access or redirecting to sign-in. Complete the verified legacy authentication migration; do not clear browser data.`);
        }
        return response;
    }
    for (const [path, page] of routes) {
        const response = await request(path);
        if (response.status !== 200 || !response.headers.get("Content-Type")?.includes("text/html")) {
            throw new Error(`${path}: expected an identity-free generation-${SHELL} HTML shell (HTTP ${response.status}).`);
        }
        const shell = response.headers.get("X-Wattpilot-App-Shell");
        if (shell !== SHELL) {
            throw new OldShellError(`${path}: expected shell generation ${SHELL}, got ${shell || "none"}. The previous revision may still be serving.`);
        }
        const html = await response.text();
        if (!new RegExp(`<main\\b[^>]*\\sdata-page="${page}"`).test(html)) throw new Error(`${path}: returned the wrong public page.`);
        if (path === "/") {
            const settings = /<script id="default-settings" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
            if (!settings) throw new Error("/: public default settings are missing.");
            defaults = JSON.parse(settings[1]);
        }
        checked.push(path);
    }
    for (const path of ["/service-worker.js", `/static/app-v${SHELL}/navigation.js`]) {
        const response = await request(path);
        if (response.status !== 200 || !/(javascript|ecmascript)/i.test(response.headers.get("Content-Type") || "")) {
            throw new Error(`${path}: expected a public JavaScript asset (HTTP ${response.status}).`);
        }
        checked.push(path);
    }
    for (const path of retired) {
        const response = await request(path);
        if (response.status !== 410) throw new Error(`${path}: old shared-data route is not retired (HTTP ${response.status}). Do not disable authentication.`);
        checked.push(path);
    }
    const response = await request("/api/calculate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Wattpilot-Request": "1", Origin: base.origin },
        body: JSON.stringify({ data: { columns: [{ key: "energy", caption: "Synthetic energy" }], data: [] }, settings: defaults }),
    });
    if (response.status !== 200 || !response.headers.get("Content-Type")?.includes("application/json") ||
        !response.headers.get("Cache-Control")?.includes("no-store")) {
        throw new Error(`/api/calculate: expected an uncached synthetic calculation (HTTP ${response.status}).`);
    }
    const result = await response.json();
    if (result.schema !== 1 || !result.views || !Array.isArray(result.charts) || !Array.isArray(result.data?.data) ||
        result.data.data.length !== 0 || !Object.keys(result.views).length) {
        throw new Error("/api/calculate: invalid synthetic calculation response.");
    }
    checked.push("/api/calculate");
    return { origin: base.origin, checked };
}

// Retries only while an older shell answers; every other failure is reported immediately.
async function waitForPublicHost(input, { timeoutMs = 300000, intervalMs = 15000, fetchRequest = fetch,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now } = {}) {
    const deadline = now() + timeoutMs;
    for (;;) {
        try {
            return await checkPublicHost(input, fetchRequest);
        } catch (error) {
            if (!(error instanceof OldShellError) || now() + intervalMs > deadline) throw error;
            console.log(`${error.message} Retrying in ${Math.round(intervalMs / 1000)} s.`);
            await sleep(intervalMs);
        }
    }
}

module.exports = { checkPublicHost, waitForPublicHost };
if (require.main === module) {
    waitForPublicHost(process.argv[2]).then((result) => {
        console.log(`Public host verified: ${result.origin} (${result.checked.length} checks, synthetic calculation only).`);
    }).catch((error) => { console.error(error.message); process.exitCode = 1; });
}

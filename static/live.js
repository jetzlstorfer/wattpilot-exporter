// Read-only Wattpilot V2 cloud stream. The only outbound frame answers the
// charger's challenge. Never retain a full status frame: it includes private settings.
window.WattpilotLive = (() => {
    const encoder = new TextEncoder();
    const hex = (bytes) => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    const digest = async (text) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text))));

    async function deriveSecret(serial, password) {
        const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
        // V2 uses the first 32 base64 characters, i.e. the first 24 derived bytes.
        const bits = await crypto.subtle.deriveBits({
            name: "PBKDF2", salt: encoder.encode(serial), iterations: 100000, hash: "SHA-512",
        }, key, 192);
        return btoa(String.fromCharCode(...new Uint8Array(bits)));
    }

    async function authenticate(secret, { token1, token2 }) {
        const token3 = hex(crypto.getRandomValues(new Uint8Array(16)));
        const hash = await digest(token3 + token2 + await digest(token1 + secret));
        return { type: "auth", token3, hash };
    }

    const powerSources = ["ws", "wb", "wg", "wo"];
    const sources = ["whs", "whb", "whg", "who", ...powerSources];
    const fields = ["car", "wh", "nrg", ...sources];
    const reading = value => Number.isFinite(value) && value >= 0 ? value : null;

    function merge(previous, status) {
        const next = { ...previous };
        if ("car" in status) next.car = Number.isInteger(status.car) ? status.car : null;
        if ("wh" in status) next.wh = reading(status.wh);
        // The meter can drift backwards by a fraction of a Wh between samples.
        const restarted = previous.wh > 0 && (next.wh == null || next.wh === 0 || next.wh < previous.wh - 1);
        if (restarted || (previous.car === 1 && next.car > 1)) {
            for (const key of sources) delete next[key];
            if (!("wh" in status)) delete next.wh;
            delete next.power;
        } else if (previous.car === 2 && next.car !== 2) {
            for (const key of powerSources) delete next[key];
            delete next.power;
        }
        for (const key of sources) {
            if (key in status) next[key] = reading(status[key]);
        }
        if ("nrg" in status) next.power = Array.isArray(status.nrg) ? reading(status.nrg[11]) : null;
        next.share = next.wh > 0 && next.whs != null && next.whs <= next.wh ? next.whs / next.wh : null;
        return next;
    }

    return (serial, password, onReading, onError, { secret, onAuthenticated } = {}) => {
        if (typeof serial !== "string" || !/^[A-Za-z0-9]{4,32}$/.test(serial) || (!password && !secret)) {
            return onError("Enter your charger serial number and password.");
        }
        if (secret && (typeof secret !== "string" || !/^[A-Za-z0-9+/]{32}$/.test(secret))) {
            return onError("Saved sign-in is invalid. Forget this charger and sign in again.");
        }
        const remembered = !!secret;
        if (!window.crypto?.subtle) return onError("Open the exporter over HTTPS or localhost to connect.");
        let socket, timer, closed = false, phase = "hello", partial = false, values;
        function close() {
            if (closed) return;
            closed = true;
            password = secret = "";
            values = null;
            clearTimeout(timer);
            socket?.close();
        }
        function fail(message) {
            if (closed) return;
            close();
            onError(message);
        }
        const unavailable = () => fail("Wattpilot unavailable. Check the serial number and cloud connection, then reconnect.");
        try {
            socket = new WebSocket(`wss://app.wattpilot.io/app/${serial}?version=1.2.9`);
        } catch {
            return onError("This browser blocked the Wattpilot connection. Reload the app and try again.");
        }
        socket.binaryType = "arraybuffer";
        timer = setTimeout(unavailable, 25000);
        socket.onerror = socket.onclose = unavailable;
        socket.onmessage = async ({ data }) => {
            if (closed) return;
            let msg;
            try {
                msg = JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data));
            } catch {
                return fail("Could not read the Wattpilot response. Reconnect to try again.");
            }
            if (msg?.type === "authError") return fail(remembered
                ? "Saved sign-in failed. Choose Forget charger to enter a new password."
                : "Sign-in failed. Check the charger password, not the export key.");
            if (msg?.type === "hello") {
                if (phase !== "hello" || !msg.serial || String(msg.serial) !== serial) return unavailable();
                if (msg.devicetype === "wattpilot_flex") return fail("This live view supports Wattpilot V2, not Flex.");
                phase = "challenge";
            } else if (msg?.type === "authRequired") {
                if (phase !== "challenge" || typeof msg.token1 !== "string" || !msg.token1 ||
                    typeof msg.token2 !== "string" || !msg.token2 ||
                    (msg.hash && msg.hash !== "pbkdf2")) {
                    return fail("This charger’s sign-in method is not supported.");
                }
                phase = "signing";
                try {
                    const key = secret || await deriveSecret(serial, password);
                    password = "";
                    if (closed) return;
                    const response = await authenticate(key, msg);
                    if (closed) return;
                    secret = key;
                    phase = "sent";
                    socket.send(JSON.stringify(response));
                } catch {
                    fail("Could not sign in to the charger. Reconnect to try again.");
                }
            } else if (msg?.type === "authSuccess" && phase === "sent") {
                phase = "ready";
                onAuthenticated?.({ serial, secret });
                secret = "";
            } else if ((phase === "sent" || phase === "ready") && (msg?.type === "fullStatus" || msg?.type === "deltaStatus")) {
                if (!msg.status || typeof msg.status !== "object" || Array.isArray(msg.status)) return unavailable();
                if (msg.type === "fullStatus") {
                    if (!partial) values = null;
                    partial = !!msg.partial;
                } else if (!fields.some(key => key in msg.status)) return;
                values = merge(values || {}, msg.status);
            } else return;

            // A snapshot may arrive before the sign-in acknowledgement.
            if (phase !== "ready" || !values || partial) return;
            clearTimeout(timer);
            timer = setTimeout(() => fail("Updates stopped. Reconnect for a fresh reading."), 90000);
            onReading(values);
        };
        return close;
    };
})();

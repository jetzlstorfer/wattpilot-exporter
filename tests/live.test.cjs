const assert = require("node:assert/strict");
const { createHash, pbkdf2Sync, webcrypto } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const code = readFileSync(path.join(__dirname, "..", "static", "live.js"), "utf8");
const serial = "12345678", password = "synthetic-only";
const hello = { type: "hello", serial, devicetype: "wattpilot_V2" };
const challenge = { type: "authRequired", token1: "a".repeat(32), token2: "b".repeat(32) };

function charger(credentials = { serial, password }) {
    const sent = [], errors = [], readings = [], authenticated = [];
    let socket, timeout;
    class WebSocket {
        constructor(url) { this.url = url; socket = this; }
        send(frame) { sent.push(JSON.parse(frame)); }
        close() { this.closed = true; }
    }
    const window = { crypto: webcrypto };
    runInNewContext(code, {
        window, crypto: webcrypto, WebSocket, btoa, TextEncoder, TextDecoder,
        setTimeout(callback) { timeout = callback; },
        clearTimeout() { timeout = null; },
    });
    const close = window.WattpilotLive(credentials.serial, credentials.password, reading => readings.push(reading),
        error => errors.push(error), { secret: credentials.secret, onAuthenticated: saved => authenticated.push(saved) });
    const receive = frame => socket.onmessage({ data: JSON.stringify(frame) });
    return { socket, sent, errors, readings, authenticated, receive, close, expire: () => timeout() };
}

test("a V2 challenge is the only write; multipart snapshots and deltas use actual Wh outside Eco", async () => {
    const c = charger();
    assert.equal(c.socket.url, `wss://app.wattpilot.io/app/${serial}?version=1.2.9`);
    await c.receive(hello);
    await c.receive(challenge);
    const { token3 } = c.sent[0];
    assert.match(token3, /^[a-f0-9]{32}$/);
    const sha = input => createHash("sha256").update(input).digest("hex");
    const secret = pbkdf2Sync(password, serial, 100000, 256, "sha512").toString("base64").slice(0, 32);
    const hash = sha(token3 + challenge.token2 + sha(challenge.token1 + secret));
    assert.deepEqual(c.sent, [{ type: "auth", token3, hash }]);
    assert.deepEqual(c.authenticated, []);
    await c.receive({ type: "authSuccess" });
    assert.deepEqual({ ...c.authenticated[0] }, { serial, secret });
    const reopened = charger(c.authenticated[0]);
    await reopened.receive(hello);
    const next = { ...challenge, token2: "c".repeat(32) };
    await reopened.receive(next);
    const proof = reopened.sent[0];
    assert.notEqual(proof.token3, token3);
    assert.equal(proof.hash, sha(proof.token3 + next.token2 + sha(next.token1 + secret)));
    await reopened.receive({ type: "authError" });
    assert.deepEqual(reopened.authenticated, []);
    assert.match(reopened.errors[0], /Forget charger/);
    await c.receive({ type: "fullStatus", partial: true, status: { car: 2, wh: 10000, lmo: 3, unrelated: "private" } });
    assert.equal(c.readings.length, 0);
    await c.receive({ type: "fullStatus", partial: false, status: { whs: 2500, whb: 0, whg: 7400 } });
    assert.deepEqual({ ...c.readings.at(-1) }, { car: 2, wh: 10000, whs: 2500, whb: 0, whg: 7400, share: 0.25 });
    await c.receive({ type: "deltaStatus", status: { whs: 3000, whg: null } });
    assert.equal(c.readings.at(-1).share, 0.3);
    assert.equal(c.readings.at(-1).whg, null);
    await c.receive({ type: "deltaStatus", status: { wh: 0 } });
    assert.equal(c.readings.at(-1).share, null);
    assert.equal(c.readings.at(-1).whs, undefined);
    for (const [whs, share] of [[null, null], [-1, null], [200, null], [0, 0], [100, 1]]) {
        await c.receive({ type: "deltaStatus", status: { wh: 100, whs } });
        assert.equal(c.readings.at(-1).share, share);
    }
    assert.equal(c.sent.length, 1);
    assert.deepEqual(c.errors, []);
    c.expire();
    assert.match(c.errors[0], /stopped/);
    assert.ok(c.socket.closed);
});

test("a cancelled connection cannot authenticate late or display stale readings", async () => {
    const c = charger();
    await c.receive(hello);
    const pending = c.receive(challenge);
    c.close();
    await pending;
    await c.receive({ type: "fullStatus", status: { wh: 10, whs: 5 } });
    c.socket.onclose();
    assert.deepEqual([c.sent, c.readings, c.errors], [[], [], []]);
});

test("early snapshots wait for sign-in; a new plug-in clears the prior session but meter noise does not", async () => {
    const c = charger();
    await c.receive(hello);
    await c.receive({ ...challenge, hash: "pbkdf2" });
    const status = { car: 2, wh: 2000, whs: 250, wg: 800, nrg: [...Array(11).fill(0), 1400] };
    await c.socket.onmessage({ data: new TextEncoder().encode(JSON.stringify({ type: "fullStatus", status })).buffer });
    assert.equal(c.readings.length, 0);
    await c.receive({ type: "authSuccess" });
    await c.receive({ type: "deltaStatus", status: { unrelated: 1 } });
    assert.equal(c.readings.length, 1);
    assert.equal(c.readings[0].share, 0.125);
    await c.receive({ type: "deltaStatus", status: { car: 1, wh: 1999.993 } });
    assert.equal(c.readings.at(-1).whs, 250);
    assert.equal(c.readings.at(-1).power, undefined);
    assert.equal(c.readings.at(-1).wg, undefined);
    await c.receive({ type: "deltaStatus", status: { car: 3 } });
    assert.deepEqual({ ...c.readings.at(-1) }, { car: 3, share: null });
    await c.receive({ type: "fullStatus", status: { wh: 0, whs: 0 } });
    await c.receive({ type: "deltaStatus", status: { ws: 0 } });
    assert.equal(c.readings.at(-1).whs, 0);
    assert.equal(c.readings.at(-1).share, null);
    c.close();
});

test("invalid serials, unsupported chargers and sign-in errors fail without disclosing provider details", async () => {
    assert.equal(charger({ serial: "bad/path", password }).socket, undefined);
    assert.equal(charger({ serial, secret: "invalid" }).socket, undefined);
    for (const frame of [{ ...hello, serial: "87654321" }, { ...hello, devicetype: "wattpilot_flex" },
        { type: "authError", message: "private details" }]) {
        const c = charger();
        await c.receive(frame);
        assert.ok(c.socket.closed);
        assert.equal(c.sent.length, 0);
        assert.equal(c.errors.length, 1);
        assert.doesNotMatch(c.errors[0], /private|synthetic|12345678/);
    }
});

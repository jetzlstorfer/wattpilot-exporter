// Draws the almanac sky around server-rendered markup: sun on its arc, clouds, stars and the moon.
// The elevation comes from data-sun (Eco share 0..1); data-empty marks a month without charging.
(function () {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    const TINTS = {
        light: {
            lo: ["#2b4c8f", "#3e64a6", "#a6bcdd"], mid: ["#1b5fd0", "#2a6bd6", "#86c0f5"],
            hi: ["#1356d6", "#2470e0", "#9dd3ff"], empty: ["#22337c", "#3a4b98", "#b5b8e6"],
        },
        dark: {
            lo: ["#0a1230", "#101943", "#1b2557"], mid: ["#0a1336", "#131e57", "#22327c"],
            hi: ["#0b1540", "#15246a", "#2a3f95"], empty: ["#070c26", "#0d143b", "#181f52"],
        },
    };
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
    const pad = (n) => String(n).padStart(2, "0");
    const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
    const mix = (a, b, t) => { const B = rgb(b); return `#${rgb(a).map((v, i) => pad(Math.round(v + (B[i] - v) * t).toString(16))).join("")}`; };
    const dark = () => document.documentElement.classList.contains("dark");
    function tint(share) {
        const T = TINTS[dark() ? "dark" : "light"];
        if (share == null) return T.empty;
        if (share <= 0.35) return T.lo.map((c, i) => mix(c, T.mid[i], share / 0.35));
        return T.mid.map((c, i) => mix(c, T.hi[i], (share - 0.35) / 0.65));
    }
    const theta = (share) => -4 + clamp(share, 0, 1) * 92;
    const overcast = (share) => share == null ? 0 : clamp((0.3 - share) / 0.3, 0, 1);
    function seeded(seed) {
        return () => {
            seed |= 0; seed = seed + 0x6D2B79F5 | 0;
            let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
            t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
    }
    function paint(element, share) {
        const [a, b, c] = tint(share);
        element.style.setProperty("--sky-a", a);
        element.style.setProperty("--sky-b", b);
        element.style.setProperty("--sky-c", c);
    }
    const shareOf = (element) => element.hasAttribute("data-empty") ? null : clamp(Number(element.dataset.sun) || 0, 0, 1);
    const last = new Map();

    class Scene {
        constructor(field) {
            this.field = field;
            this.page = field.closest("main[data-page]")?.dataset.page || "";
            this.decor = this.page === "settings" || this.page === "info";
            this.layer = field.querySelector(".sun-layer");
            this.layer.innerHTML = '<svg class="stars" aria-hidden="true"></svg><svg class="arc" aria-hidden="true"></svg>' +
                '<div class="moon"><svg class="ic" aria-hidden="true"><use href="#i-moon"></use></svg></div><div class="sun"></div><svg class="clouds" aria-hidden="true"></svg>';
            [this.stars, this.arc, this.clouds] = ["stars", "arc", "clouds"].map((name) => this.layer.querySelector(`.${name}`));
            this.size = "";
            this.share = shareOf(field);
            this.layout();
            const previous = last.get(this.page);
            const target = this.share == null ? -24 : theta(this.share);
            if (reduce.matches || previous === target) this.set(false);
            else {
                // Rise from behind the ridge on first sight, otherwise travel from the previous month.
                this.place(previous ?? -24, false);
                requestAnimationFrame(() => requestAnimationFrame(() => this.set(true)));
            }
            last.set(this.page, target);
        }
        geometry() {
            const W = this.field.clientWidth, H = this.field.clientHeight;
            if (!W || !H) return null;
            const ridge = this.field.querySelector(".ridge-slot")?.getBoundingClientRect().height || 64;
            const desk = W >= 1024;
            const r = this.decor ? (desk ? 30 : 22) : desk ? 40 : W >= 720 ? 32 : 25;
            const anchor = this.field.querySelector("[data-arc-top]");
            const top = anchor ? anchor.getBoundingClientRect().top - this.field.getBoundingClientRect().top : 90;
            const hy = H - ridge * 0.5;
            // Narrow phones keep the arc clear of the almanac sentence on the left.
            const narrow = W < 480;
            return {
                W, H, hy, r, desk, cx: W * (desk ? 0.72 : W >= 720 ? 0.74 : narrow ? 0.765 : 0.69),
                rx: W * (desk ? 0.19 : W >= 720 ? 0.17 : narrow ? 0.155 : 0.22), ry: Math.max(60, hy - top - r - 4),
            };
        }
        layout() {
            const g = this.geometry();
            if (!g) return;
            const style = this.layer.style;
            for (const [key, value] of [["--cx", g.cx], ["--rx", g.rx], ["--hy", g.hy], ["--ry", g.ry], ["--r", g.r]]) style.setProperty(key, `${value.toFixed(1)}px`);
            const box = `0 0 ${g.W} ${g.H}`;
            for (const svg of [this.arc, this.clouds, this.stars]) svg.setAttribute("viewBox", box);
            let arc = "";
            if (!this.decor) {
                arc = `<path class="arc-path" d="M${(g.cx - g.rx).toFixed(1)} ${g.hy.toFixed(1)}A${g.rx.toFixed(1)} ${g.ry.toFixed(1)} 0 0 1 ${(g.cx + g.rx).toFixed(1)} ${g.hy.toFixed(1)}"/>`;
                for (const share of [0.25, 0.5, 0.75, 1]) {
                    const t = theta(share) * Math.PI / 180;
                    const x = g.cx + g.rx * Math.cos(t), y = g.hy - g.ry * Math.sin(t);
                    arc += `<circle class="arc-tick" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${share === 1 ? 3.4 : 2.6}"/>`;
                    if (g.desk && share === 1) arc += `<text class="arc-label" x="${x.toFixed(1)}" y="${(y - 12).toFixed(1)}" text-anchor="middle">100 % sun</text>`;
                    if (g.desk && share === 0.5) arc += `<text class="arc-label" x="${(x + 12).toFixed(1)}" y="${(y + 4).toFixed(1)}">50 %</text>`;
                }
            }
            this.arc.innerHTML = arc;
            const key = `${g.W}x${g.H}`;
            if (key === this.size) return;
            this.size = key;
            this.clouds.innerHTML = this.cloudBank(g);
            const frame = this.field.getBoundingClientRect();
            const keepOut = [...this.field.querySelectorAll(".sky-inner > *, .sky-inner .stage-copy > *"),
                ...document.querySelectorAll(".app-brand, .app-header-actions, .bottom-navigation-inner")]
                .map((el) => el.getBoundingClientRect())
                .map((r) => [r.left - frame.left - 8, r.top - frame.top - 6, r.right - frame.left + 8, r.bottom - frame.top + 6])
                .filter((r) => r[2] > r[0] && r[3] > r[1]);
            const random = seeded(Math.round(g.W) + 7);
            let stars = "";
            for (let i = 0; i < Math.round(g.W / 6); i++) {
                const x = random() * g.W, y = random() * (g.hy - 30), size = 0.5 + random() * 1.05, opacity = 0.35 + random() * 0.6;
                if (!keepOut.some((r) => x > r[0] && x < r[2] && y > r[1] && y < r[3])) {
                    stars += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${size.toFixed(2)}" opacity="${opacity.toFixed(2)}"/>`;
                }
            }
            this.stars.innerHTML = stars;
        }
        cloudBank(g) {
            const s = g.desk ? 1.5 : 1;
            const x0 = g.cx - g.rx * 0.55, x1 = g.W + 40;
            const n = Math.max(4, Math.ceil((x1 - x0) / (32 * s)));
            let back = "", front = "";
            for (let i = 0; i <= n; i++) {
                const k = i / n, x = x0 + (x1 - x0) * k;
                const r = (18 + 30 * Math.sin(Math.PI * Math.min(1, k * 1.25)) + (i % 3) * 5) * s;
                back += `<circle cx="${x.toFixed(1)}" cy="${(g.hy - r * 0.32 - 6 * s).toFixed(1)}" r="${r.toFixed(1)}"/>`;
                front += `<circle cx="${(x + 15 * s).toFixed(1)}" cy="${(g.hy - r * 0.06 + 4).toFixed(1)}" r="${(r * 0.76).toFixed(1)}"/>`;
            }
            for (let x = -20; x < x0 + 10; x += 44 * s) {
                front += `<ellipse cx="${x.toFixed(1)}" cy="${(g.hy + 3).toFixed(1)}" rx="${(38 * s).toFixed(1)}" ry="${(14 * s).toFixed(1)}"/>`;
            }
            return `<g class="cl-back">${back}</g><g class="cl-front">${front}</g>`;
        }
        place(angle, animate) {
            if (!animate) {
                this.layer.style.transition = "none";
                this.field.style.transition = "none";
            }
            this.layer.style.setProperty("--th", `${angle}deg`);
            if (!animate) {
                void this.layer.offsetWidth;
                this.layer.style.transition = "";
                this.field.style.transition = "";
            }
        }
        set(animate) {
            const empty = this.share == null;
            this.place(empty ? -24 : theta(this.share), animate);
            paint(this.field, this.share);
            this.field.classList.toggle("is-empty", empty);
            this.clouds.style.opacity = String(this.decor ? 0 : overcast(this.share));
        }
    }

    const scenes = new Map();
    const resize = new ResizeObserver((entries) => {
        for (const entry of entries) {
            if (!entry.target.isConnected) { resize.unobserve(entry.target); scenes.delete(entry.target); continue; }
            scenes.get(entry.target)?.layout();
        }
    });
    function scan() {
        for (const [field] of scenes) if (!field.isConnected) { resize.unobserve(field); scenes.delete(field); }
        for (const field of document.querySelectorAll(".sky-field")) {
            if (scenes.has(field) || !field.querySelector(".sun-layer")) continue;
            scenes.set(field, new Scene(field));
            resize.observe(field);
        }
    }
    new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
    new MutationObserver(() => {
        for (const scene of scenes.values()) paint(scene.field, scene.share);
        for (const sky of document.querySelectorAll(".day-sky[data-sun]")) paint(sky, Number(sky.dataset.sun));
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    window.WattpilotSky = {
        // A day sheet gets a small sky of its own: same tint and arc as its share of sun.
        paintDay(sky, share) {
            sky.dataset.sun = String(share);
            paint(sky, share);
            sky.style.setProperty("--th", `${share > 0.005 ? theta(share) : -16}deg`);
        },
    };
    scan();
})();

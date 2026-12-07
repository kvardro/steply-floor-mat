// Steply – guided balance session on the smart floor mat.
// Mat presses arrive via Firebase Realtime Database: /mat_presses/{pushId}
// { date, groupId, matNumber (1-9), pressedZones: ["top-right", ...], sessionId, timestamp }

const GROUP_ID = 1;
const TOTAL_PROMPTS = 10;
const PROMPT_TIME_MS = 4000;     // time allowed per prompt
const FEEDBACK_MS = 900;         // pause after each prompt
const CENTER_TILE = 5;

const $ = (id) => document.getElementById(id);

/* ---------- Zone helpers ---------- */
// Zones look like "top-left", "bottom-right", maybe "center". Be tolerant.
function parseZones(zones) {
    const r = { top: false, bottom: false, left: false, right: false, center: false };
    (zones || []).forEach((z) => {
        const s = String(z).toLowerCase();
        if (s.includes('top')) r.top = true;
        if (s.includes('bottom')) r.bottom = true;
        if (s.includes('left')) r.left = true;
        if (s.includes('right')) r.right = true;
        if (s.includes('center') || s.includes('middle')) r.center = true;
    });
    return r;
}
// Approx position of the foot on the tile (0..1) used for the marker.
function zoneToPoint(zones) {
    const p = parseZones(zones);
    let x = 0.5, y = 0.5;
    if (p.left && !p.right) x = 0.25;
    else if (p.right && !p.left) x = 0.75;
    if (p.top && !p.bottom) y = 0.25;
    else if (p.bottom && !p.top) y = 0.75;
    return { x, y };
}

/* ---------- Foot icon ---------- */
function footSvg(side, cls = '') {
    // Drawn as a right foot; mirrored for left.
    const flip = side === 'R' ? ' transform="translate(100,0) scale(-1,1)"' : '';
    return `<svg class="${cls}" viewBox="0 0 100 100" aria-label="${side === 'L' ? 'Left' : 'Right'} foot">
      <g${flip} fill="#3f8f72">
        <path d="M44 34c-10 2-16 14-15 28 1 14 5 26 15 28 9 1 14-6 15-16 1-9 3-14 3-23 0-12-8-19-18-17z"/>
        <circle cx="64" cy="22" r="6"/><circle cx="54" cy="14" r="4.6"/>
        <circle cx="45" cy="13" r="4"/><circle cx="37" cy="16" r="3.6"/><circle cx="30" cy="22" r="3.2"/>
      </g>
      <text x="50" y="97" font-size="13" font-weight="800" text-anchor="middle" fill="#1f3a33">${side}</text>
    </svg>`;
}

/* ---------- Firebase listener ---------- */
class MatListener {
    constructor(onPress) {
        this.onPress = onPress;
        this.ref = null;
        this.lastKey = '';
        this.ready = false;
    }

    async init() {
        try {
            if (typeof firebase === 'undefined') throw new Error('SDK not loaded');
            if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
            this.db = firebase.database();
            this.db.ref('.info/connected').on('value', (s) => this.setStatus(s.val() === true));
            this.ready = true;
        } catch (e) {
            console.error('Firebase init failed', e);
            this.setStatus(false, 'Firebase unavailable');
        }
    }

    setStatus(ok, text) {
        $('conn').classList.toggle('ok', ok);
        $('connText').textContent = text || (ok ? 'Mat connected' : 'Mat disconnected');
    }

    // Start listening for presses that happen AFTER this call.
    async start() {
        if (!this.ready) return;
        this.stop();
        const base = this.db.ref('mat_presses').orderByChild('groupId').equalTo(GROUP_ID);
        // Remember newest existing key so old presses are ignored.
        try {
            const snap = await base.limitToLast(1).once('value');
            this.lastKey = '';
            snap.forEach((c) => { this.lastKey = c.key; });
        } catch (e) { console.warn(e); this.lastKey = ''; }

        this.ref = base.limitToLast(5);
        this.ref.on('child_added', (snap) => {
            if (snap.key <= this.lastKey) return;      // push ids sort chronologically
            this.lastKey = snap.key;
            const d = snap.val();
            if (d && d.matNumber >= 1 && d.matNumber <= 9) this.onPress(d);
        });
    }

    stop() {
        if (this.ref) { this.ref.off('child_added'); this.ref = null; }
    }

    saveResult(result) {
        if (!this.ready) return;
        this.db.ref('steply_sessions').push(result).catch((e) => console.warn('Save skipped:', e.message));
    }
}

/* ---------- App ---------- */
class SteplyApp {
    constructor() {
        this.state = 'idle'; // idle | waitCenter | countdown | prompt | feedback | done
        this.testMode = false;
        this.results = [];
        this.current = null;
        this.timeoutId = null;
        this.tiles = [];
        this.feet = { L: CENTER_TILE, R: CENTER_TILE }; // current tile of each foot
        this.listener = new MatListener((d) => this.handlePress(d));

        $('limitLabel').textContent = PROMPT_TIME_MS / 1000;
        $('startBtn').onclick = () => this.startSession();
        $('abortBtn').onclick = () => this.abort();
        $('againBtn').onclick = () => this.startSession();
        $('homeBtn').onclick = () => this.show('introView');
        $('testMode').onchange = (e) => { this.testMode = e.target.checked; };

        this.buildGrid($('grid'), true);
        this.listener.init();
    }

    show(view) {
        ['introView', 'sessionView', 'resultView'].forEach((v) => $(v).classList.toggle('hidden', v !== view));
    }

    buildGrid(el, interactive) {
        el.innerHTML = '';
        const tiles = [];
        for (let i = 1; i <= 9; i++) {
            const t = document.createElement('div');
            t.className = 'tile';
            t.dataset.mat = i;
            t.innerHTML = `<span class="num">${i}</span>`;
            if (interactive) {
                t.addEventListener('click', (e) => this.testClick(e, t, i));
            }
            el.appendChild(t);
            tiles.push(t);
        }
        if (interactive) this.tiles = tiles;
        return tiles;
    }

    tile(n) { return this.tiles[n - 1]; }

    resetTiles(movingFoot = null) {
        this.tiles.forEach((t) => {
            t.className = 'tile' + (this.testMode ? ' clickable' : '');
            t.querySelectorAll('svg, .marker').forEach((n) => n.remove());
        });
        this.renderFeet(movingFoot);
    }

    // Small foot chips show where each foot is currently standing.
    renderFeet(movingFoot = null) {
        ['L', 'R'].forEach((f) => {
            this.tile(this.feet[f]).insertAdjacentHTML(
                'beforeend', footSvg(f, `foot-chip ${f}${f === movingFoot ? ' moving' : ''}`));
        });
    }

    /* --- Test mode: click on a tile quadrant to simulate the mat --- */
    testClick(e, tileEl, matNumber) {
        if (!this.testMode) return;
        const r = tileEl.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width;
        const y = (e.clientY - r.top) / r.height;
        const zone = `${y < 0.5 ? 'top' : 'bottom'}-${x < 0.5 ? 'left' : 'right'}`;
        this.handlePress({ matNumber, pressedZones: [zone], groupId: GROUP_ID, date: new Date().toISOString() });
    }

    /* --- Session flow --- */
    async startSession() {
        this.results = [];
        this.current = null;
        clearTimeout(this.timeoutId);
        this.show('sessionView');
        this.feet = { L: CENTER_TILE, R: CENTER_TILE };
        this.resetTiles();
        this.updateHud();
        this.state = 'waitCenter';
        this.tile(CENTER_TILE).classList.add('center-hint');
        $('instruction').textContent = 'Stand with BOTH feet on the middle tile (5)…';
        this.setTimerIdle();
        await this.listener.start();
    }

    abort() {
        clearTimeout(this.timeoutId);
        this.listener.stop();
        this.state = 'idle';
        this.show('introView');
    }

    async countdown() {
        this.state = 'countdown';
        this.resetTiles();
        for (let n = 3; n >= 1; n--) {
            $('instruction').textContent = `Get ready… ${n}`;
            await new Promise((r) => setTimeout(r, 800));
            if (this.state !== 'countdown') return;
        }
        this.nextPrompt();
    }

    // Choose which foot moves and where. The other foot stays planted (stance foot).
    // Target = a tile adjacent (incl. diagonal) to the moving foot, not occupied by
    // the stance foot, and without crossing the feet over each other.
    pickPrompt() {
        const col = (n) => (n - 1) % 3, row = (n) => Math.floor((n - 1) / 3);
        const build = (strict) => {
            const options = [];
            ['L', 'R'].forEach((foot) => {
                const from = this.feet[foot];
                const stance = this.feet[foot === 'L' ? 'R' : 'L'];
                for (let t = 1; t <= 9; t++) {
                    if (t === from || t === stance) continue;
                    if (Math.max(Math.abs(col(t) - col(from)), Math.abs(row(t) - row(from))) > 1) continue;
                    if (strict) {
                        if (foot === 'L' && col(t) > col(stance)) continue;
                        if (foot === 'R' && col(t) < col(stance)) continue;
                    }
                    options.push({ foot, tile: t, from, stance });
                }
            });
            return options;
        };
        let options = build(true);
        if (!options.length) options = build(false);
        // Avoid asking the same foot 3 times in a row for a balanced test
        const last = this.results.slice(-2);
        if (last.length === 2 && last[0].foot === last[1].foot) {
            const alt = options.filter((o) => o.foot !== last[0].foot);
            if (alt.length) options = alt;
        }
        return options[Math.floor(Math.random() * options.length)];
    }

    nextPrompt() {
        if (this.results.length >= TOTAL_PROMPTS) return this.finish();
        const p = this.pickPrompt();
        this.resetTiles(p.foot);
        this.current = { ...p, shownAt: performance.now() };
        const t = this.tile(p.tile);
        t.classList.add('target');
        t.insertAdjacentHTML('beforeend', footSvg(p.foot));
        const name = p.foot === 'L' ? 'LEFT' : 'RIGHT';
        const other = p.foot === 'L' ? 'right' : 'left';
        $('instruction').textContent = `Move your ${name} foot to tile ${p.tile} – keep your ${other} foot on tile ${p.stance}`;
        this.state = 'prompt';
        this.runTimer();
        this.updateHud();
        this.timeoutId = setTimeout(() => this.resolve(null), PROMPT_TIME_MS);
    }

    handlePress(d) {
        if (this.state === 'waitCenter') {
            if (d.matNumber === CENTER_TILE) {
                this.tile(CENTER_TILE).classList.remove('center-hint');
                this.countdown();
            }
            return;
        }
        if (this.state === 'prompt') {
            // Weight shifts on the planted foot's tile or on the tile the moving foot
            // is leaving are not answers – ignore them.
            const c = this.current;
            if (d.matNumber === c.stance || d.matNumber === c.from) return;
            this.resolve(d);
        }
    }

    resolve(press) {
        if (this.state !== 'prompt') return;
        clearTimeout(this.timeoutId);
        this.state = 'feedback';
        this.freezeTimer();

        const c = this.current;
        const rt = performance.now() - c.shownAt;
        const zones = press ? press.pressedZones || [] : [];
        const entry = {
            step: this.results.length + 1,
            targetTile: c.tile,
            foot: c.foot,
            fromTile: c.from,
            stanceTile: c.stance,
            pressedTile: press ? press.matNumber : null,
            zones,
            reactionMs: press ? Math.round(rt) : null,
            outcome: !press ? 'timeout' : press.matNumber === c.tile ? 'hit' : 'wrong',
        };
        this.results.push(entry);

        // Update foot positions: the moving foot ends up where the press happened
        if (press) this.feet[c.foot] = press.matNumber;
        this.tiles.forEach((t) => t.querySelectorAll('svg').forEach((n) => n.remove()));
        this.renderFeet();

        // Visual feedback
        const target = this.tile(c.tile);
        target.classList.remove('target');
        if (entry.outcome === 'hit') {
            target.classList.add('ok');
            this.placeMarker(target, zones);
            $('instruction').textContent = `✔ Nice! ${entry.reactionMs} ms`;
        } else if (entry.outcome === 'wrong') {
            target.classList.add('bad');
            this.tile(press.matNumber).classList.add('press');
            $('instruction').textContent = `✖ That was tile ${press.matNumber}`;
        } else {
            target.classList.add('bad');
            $('instruction').textContent = '⏱ Too slow';
        }
        this.updateHud();
        setTimeout(() => { if (this.state === 'feedback') this.nextPrompt(); }, FEEDBACK_MS);
    }

    placeMarker(tileEl, zones) {
        if (!zones.length) return;
        const { x, y } = zoneToPoint(zones);
        const m = document.createElement('div');
        m.className = 'marker';
        m.style.left = x * 100 + '%';
        m.style.top = y * 100 + '%';
        tileEl.appendChild(m);
    }

    updateHud() {
        $('stepLabel').textContent = `${Math.min(this.results.length + (this.state === 'prompt' ? 1 : 0), TOTAL_PROMPTS)} / ${TOTAL_PROMPTS}`;
        $('stepBar').style.width = (this.results.length / TOTAL_PROMPTS) * 100 + '%';
        $('hitLabel').textContent = this.results.filter((r) => r.outcome === 'hit').length;
    }

    /* --- Timer bar --- */
    setTimerIdle() {
        const b = $('timerBar');
        b.style.transition = 'none';
        b.style.transform = 'scaleX(1)';
    }
    runTimer() {
        const b = $('timerBar');
        b.style.transition = 'none';
        b.style.transform = 'scaleX(1)';
        void b.offsetWidth;
        b.style.transition = `transform ${PROMPT_TIME_MS}ms linear`;
        b.style.transform = 'scaleX(0)';
    }
    freezeTimer() {
        const b = $('timerBar');
        const cur = getComputedStyle(b).transform;
        b.style.transition = 'none';
        b.style.transform = cur;
    }

    /* --- Results --- */
    finish() {
        this.state = 'done';
        this.listener.stop();
        const s = this.computeStats();
        this.renderResults(s);
        this.listener.saveResult({
            date: new Date().toISOString(),
            groupId: GROUP_ID,
            score: s.score,
            accuracy: s.accuracy,
            avgReactionMs: s.avgRt,
            steps: this.results,
        });
        this.show('resultView');
    }

    computeStats() {
        const R = this.results;
        const hits = R.filter((r) => r.outcome === 'hit');
        const wrong = R.filter((r) => r.outcome === 'wrong');
        const timeouts = R.filter((r) => r.outcome === 'timeout');
        const rts = hits.map((r) => r.reactionMs);
        const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
        const avgRt = avg(rts) !== null ? Math.round(avg(rts)) : null;
        const sd = rts.length > 1 ? Math.sqrt(avg(rts.map((v) => (v - avg(rts)) ** 2))) : null;

        const footStat = (f) => {
            const all = R.filter((r) => r.foot === f);
            const h = all.filter((r) => r.outcome === 'hit');
            return { total: all.length, hits: h.length, rt: avg(h.map((r) => r.reactionMs)) };
        };

        // Placement analysis on hits that have zone data
        let toe = 0, heel = 0, inner = 0, outer = 0, full = 0, withZones = 0;
        hits.forEach((r) => {
            const z = parseZones(r.zones);
            if (!r.zones.length) return;
            withZones++;
            if (z.top) toe++;
            if (z.bottom) heel++;
            if (z.top && z.bottom) full++;
            // Inner = toward body midline: for the left foot that's the right side of the tile.
            const innerSide = r.foot === 'L' ? z.right : z.left;
            const outerSide = r.foot === 'L' ? z.left : z.right;
            if (innerSide && !outerSide) inner++;
            if (outerSide && !innerSide) outer++;
        });

        return {
            score: hits.length * 100 + Math.max(0, hits.reduce((a, r) => a + Math.round((PROMPT_TIME_MS - r.reactionMs) / 20), 0)),
            hits: hits.length, wrong: wrong.length, timeouts: timeouts.length,
            accuracy: Math.round((hits.length / R.length) * 100),
            avgRt, sd: sd !== null ? Math.round(sd) : null,
            L: footStat('L'), R: footStat('R'),
            toe, heel, inner, outer, full, withZones,
        };
    }

    renderResults(s) {
        const verdict = s.accuracy >= 90 ? '🌟 Excellent control – steady and precise.'
            : s.accuracy >= 70 ? '👍 Good balance. A little more practice will sharpen it.'
            : s.accuracy >= 40 ? '🙂 Getting there. Take your time and keep your steps deliberate.'
            : '💪 Tough round – try again at your own pace.';
        $('verdict').textContent = verdict;

        const fmt = (v, u = '') => (v === null || v === undefined ? '–' : Math.round(v) + u);
        const cards = [
            ['Score', s.score], ['Accuracy', s.accuracy + '%'],
            ['Avg reaction', fmt(s.avgRt, ' ms')], ['Consistency (±)', fmt(s.sd, ' ms')],
            ['Left foot', `${s.L.hits}/${s.L.total}`], ['Right foot', `${s.R.hits}/${s.R.total}`],
            ['Wrong tile', s.wrong], ['Timed out', s.timeouts],
        ];
        $('summaryCards').innerHTML = cards.map(([l, v]) => `<div class="card"><div class="v">${v}</div><div class="l">${l}</div></div>`).join('');

        // Heatmap
        const heat = $('heatmap');
        const tiles = this.buildGrid(heat, false);
        this.results.forEach((r) => {
            const t = tiles[r.targetTile - 1];
            const mark = r.outcome === 'hit' ? '✔' : r.outcome === 'wrong' ? '✖' : '⏱';
            t.classList.add(r.outcome === 'hit' ? 'ok' : 'bad');
            t.insertAdjacentHTML('beforeend', `<span style="z-index:2;font-size:1rem">${r.foot}${mark} </span>`);
            if (r.outcome === 'hit' && r.zones.length) this.placeMarker(t, r.zones);
        });

        // Insights
        const bar = (aLabel, a, bLabel, b) => {
            const tot = a + b;
            const pa = tot ? Math.round((a / tot) * 100) : 50;
            return `<div class="bar"><span class="a" style="width:${pa}%"></span><span class="b" style="width:${100 - pa}%"></span></div>
                    <div class="bar-legend"><span>${aLabel} ${tot ? pa + '%' : '–'}</span><span>${bLabel} ${tot ? 100 - pa + '%' : '–'}</span></div>`;
        };
        const ins = [];
        if (s.withZones) {
            ins.push(`<div class="insight"><b>Toe vs heel contact</b>${bar('Toe (front)', s.toe, 'Heel (back)', s.heel)}
                <small>${s.toe > s.heel * 1.5 ? 'You tend to land on your toes/forefoot.' : s.heel > s.toe * 1.5 ? 'You tend to land on your heel.' : 'Well balanced front-to-back.'}</small></div>`);
            ins.push(`<div class="insight"><b>Inner vs outer edge</b>${bar('Inner', s.inner, 'Outer', s.outer)}
                <small>${s.inner > s.outer * 1.5 ? 'Weight leans toward the inside of your feet.' : s.outer > s.inner * 1.5 ? 'Weight leans toward the outside of your feet.' : 'Even side-to-side pressure.'}</small></div>`);
        } else {
            ins.push('<div class="insight">No zone data received for correct steps.</div>');
        }
        const lr = s.L.rt !== null && s.R.rt !== null ? s.L.rt - s.R.rt : null;
        ins.push(`<div class="insight"><b>Left vs right reaction</b>Left ${fmt(s.L.rt, ' ms')} · Right ${fmt(s.R.rt, ' ms')}
            <br><small>${lr === null ? 'Not enough data.' : Math.abs(lr) < 150 ? 'Both feet respond similarly.' : lr > 0 ? 'Left foot is noticeably slower.' : 'Right foot is noticeably slower.'}</small></div>`);
        $('insights').innerHTML = ins.join('');

        // Log table
        $('logTable').innerHTML = '<tr><th>#</th><th>Foot</th><th>From</th><th>Target</th><th>Stance</th><th>Pressed</th><th>Zone</th><th>Time</th><th>Result</th></tr>' +
            this.results.map((r) => `<tr><td>${r.step}</td><td>${r.foot}</td><td>${r.fromTile}</td><td>${r.targetTile}</td><td>${r.stanceTile}</td>
                <td>${r.pressedTile ?? '–'}</td><td>${r.zones.join(', ') || '–'}</td>
                <td>${r.reactionMs !== null ? r.reactionMs + ' ms' : '–'}</td><td>${r.outcome}</td></tr>`).join('');
    }
}

document.addEventListener('DOMContentLoaded', () => { window.steply = new SteplyApp(); });

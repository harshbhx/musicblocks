// Question: while a project plays, can every sounding note be tied to its block,
// to the moment it is heard and to its place in the score, for several mice at
// once, without changing how the project plays?
//
// Limits, set before the first run:
//   block    every performed note names the block whose pitches were heard
//   sound    every note Tone.js was given has one matching event, and no event is left over
//   timing   95% of notes start within 50 ms of where the music says they should
//   score    every pitched note heard has a drawn element, at the pitch in its block
//   export   the live score is the same text as Music Blocks' own ABC export
//   playback the notes sent to Tone.js are the same with the link on and off, and
//            the gaps between them differ by less than 50 ms
//   ahead    a silent run beforehand performs the same blocks in the same order for each
//            mouse, and its score shows every pitch as written in its block, so the
//            whole score can be drawn first and followed while playing
//   redraw   the timing limit still holds when the score is redrawn on every note
//
// "Heard" is taken from Tone.js itself (what it was told to play, and when), not
// from the code under test. No sound is recorded, so audio latency is not measured.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { examples, fixtures, long } from "./fixtures.mjs";

const LIMIT = 0.05;
const URL = "http://127.0.0.1:3000";
mkdirSync("poc/out", { recursive: true });

const browser = await chromium.launch({
    args: ["--autoplay-policy=no-user-gesture-required"]
});

// Runs in the page: records what Tone.js is asked to play.
const listenToTone = () => {
    window.heard = [];
    const owner = instance => {
        for (const turtle in instruments) {
            for (const name in instruments[turtle]) {
                if (instruments[turtle][name] === instance) return { turtle: Number(turtle), name };
            }
        }
        return null;
    };
    const wrapped = new Set();
    const wrap = (cls, method, read) => {
        let proto = Tone[cls] && Tone[cls].prototype;
        while (proto && !Object.hasOwn(proto, method)) proto = Object.getPrototypeOf(proto);
        if (!proto || wrapped.has(proto)) return;
        wrapped.add(proto);
        const original = proto[method];
        proto[method] = function (...args) {
            const from = owner(this);
            if (from) window.heard.push({ ...from, ...read(args) });
            return original.apply(this, args);
        };
    };
    const pitched = args => ({
        midi: [].concat(args[0]).map(n => Math.round(Tone.Frequency(n).toMidi())),
        at: args[2] === undefined ? Tone.now() : Tone.Time(args[2]).toSeconds()
    });
    for (const cls of ["PolySynth", "Sampler", "Synth", "MonoSynth", "AMSynth", "FMSynth", "DuoSynth", "PluckSynth"]) {
        wrap(cls, "triggerAttackRelease", pitched);
    }
    wrap("Player", "start", args => ({ midi: [], drum: true, at: args[0] ?? Tone.now() }));
};

// Runs in the page: the pitches inside each note block, read from the blocks.
const readBlocks = () => {
    const { blockList } = ActivityContext.getActivity().blocks;
    const letters = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
    const semitones = [0, 2, 4, 5, 7, 9, 11];
    const truth = {};
    blockList.forEach((block, blk) => {
        if (block.name !== "newnote" || block.trash) return;
        const steps = [];
        const midi = [];
        for (let b = block.connections[2]; b !== null && b !== undefined; ) {
            const inner = blockList[b];
            if (inner.name === "pitch") {
                const name = blockList[inner.connections[1]].value;
                const step =
                    letters[name[0]] + 7 * (Number(blockList[inner.connections[2]].value) - 4);
                steps.push(step);
                midi.push(
                    60 +
                        12 * Math.floor(step / 7) +
                        semitones[((step % 7) + 7) % 7] +
                        (name.endsWith("♯") ? 1 : 0)
                );
            }
            b = inner.connections[inner.connections.length - 1];
        }
        truth[blk] = { steps: steps.sort((a, b) => a - b), midi };
    });
    return truth;
};

async function open(project) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on("pageerror", e => console.log("  page error:", e.message));
    await page.goto(URL);
    await page.locator("#loading-image-container").waitFor({ state: "hidden", timeout: 90000 });
    await page.locator("#hideContents").waitFor({ state: "visible", timeout: 90000 });
    await page.waitForFunction(() => {
        try {
            return Boolean(ActivityContext.getActivity().blocks.blockList);
        } catch {
            return false; // still starting
        }
    });
    await page.locator("#myOpenFile").setInputFiles({
        name: "poc.tb",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(project.blocks))
    });
    const notes = project.blocks.filter(b => [].concat(b[1])[0] === "newnote").length;
    await page.waitForFunction(
        n =>
            ActivityContext.getActivity().blocks.blockList.filter(
                b => b.name === "newnote" && !b.trash && b.container
            ).length === n,
        notes,
        { timeout: 60000 }
    );
    await page.waitForTimeout(1500);
    await page.addScriptTag({ path: "poc/score-link.js" });
    await page.evaluate(async () => {
        await new Promise((ok, no) => requirejs(["activity/abc"], ok, no));
        await ensureABCJS();
        const box = document.createElement("div");
        box.id = "poc-score";
        box.style.cssText =
            "position:fixed;left:0;right:0;bottom:0;height:300px;overflow:auto;background:#fff;z-index:9999;display:none";
        document.body.append(box);
    });
    await page.evaluate(listenToTone);
    return page;
}

async function play(page, mode) {
    await page.evaluate(mode => {
        const activity = ActivityContext.getActivity();
        window.heard.length = 0;
        window.drawMs = [];
        window.drawErrors = [];
        document.getElementById("poc-score").style.display = mode === "redraw" ? "block" : "none";
        activity.scoreLink = mode === "off" ? null : new ScoreLink(activity);
        if (mode === "redraw") {
            activity.scoreLink.onSound = () =>
                setTimeout(() => {
                    const t = performance.now();
                    try {
                        activity.scoreLink.draw(document.getElementById("poc-score"));
                    } catch (e) {
                        window.drawErrors.push(e.message);
                    }
                    window.drawMs.push(performance.now() - t);
                }, 0);
        }
    }, mode);
    await page.evaluate(() => document.getElementById("play").click());
    await page.waitForFunction(() => window.heard.length > 0, null, { timeout: 30000 });
    const clock = await page.evaluate(async () => {
        const from = Tone.now();
        await new Promise(r => setTimeout(r, 300));
        return { state: Tone.context.state, moved: Tone.now() - from };
    });
    if (clock.state !== "running" || clock.moved < 0.2) {
        throw new Error("The audio clock is not running, so timing would mean nothing");
    }
    await page.waitForFunction(() => !ActivityContext.getActivity().turtles.running(), null, {
        timeout: 240000,
        polling: 200
    });
    await page.waitForTimeout(1800);
    return page.evaluate(() => {
        const link = ActivityContext.getActivity().scoreLink;
        return {
            heard: window.heard.slice(),
            performed: link ? link.performed : null,
            drawMs: window.drawMs,
            drawErrors: window.drawErrors
        };
    });
}

const perNote = heard =>
    heard.flatMap(h =>
        h.drum
            ? [{ turtle: h.turtle, midi: "drum", at: h.at }]
            : h.midi.map(midi => ({ turtle: h.turtle, midi, at: h.at }))
    );

// Note names the engine reported, as MIDI numbers. Used for the example projects,
// whose pitches can't be read off the blocks (scale degrees, transpositions).
const played = notes =>
    notes
        .filter(n => n !== "R" && n !== "rest")
        .map(n => {
            if (typeof n === "number") return Math.round(69 + 12 * Math.log2(n / 440));
            const [, letter, signs, octave] = n.match(/^([A-G])([^\d-]*)(-?\d+)$/);
            const shift = { "♯": 1, "#": 1, "♭": -1, b: -1, "𝄪": 2, x: 2, "𝄫": -2 };
            return (
                12 * (Number(octave) + 1) +
                { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[letter] +
                [...signs].reduce((sum, s) => sum + (shift[s] ?? 0), 0)
            );
        });

// Pairs what Tone.js was given with the events: the same mouse and pitch, in order.
function pair(run, truth) {
    if (run.performed.some(p => p.sound && !Number.isFinite(p.sound.start))) {
        throw new Error("a performed note has no start time");
    }
    const left = run.performed
        .filter(p => p.sound)
        .flatMap(p => [
            ...(truth ? truth[p.blk].midi : played(p.sound.notes)).map(midi => ({ turtle: p.turtle, midi, at: p.sound.start })),
            ...p.sound.drums.map(() => ({ turtle: p.turtle, midi: "drum", at: p.sound.start }))
        ]);
    left.sort((a, b) => a.at - b.at);
    const late = [];
    const unmatched = [];
    for (const h of perNote(run.heard).sort((a, b) => a.at - b.at)) {
        const i = left.findIndex(e => e.turtle === h.turtle && e.midi === h.midi);
        if (i < 0) unmatched.push(h);
        else late.push(h.at - left.splice(i, 1)[0].at);
    }
    return { late, unmatched, left };
}

const share = late => late.filter(l => Math.abs(l) <= LIMIT).length / (late.length || 1);
const worst = late => Math.max(0, ...late.map(Math.abs));
const ms = s => `${Math.round(s * 1000)} ms`;

const results = [];
const bundled = examples.map(file => {
    const html = readFileSync(`examples/${file}`, "utf8");
    const code = html.match(/class="code"[^>]*>([\s\S]*?)<\/div>/)[1].trim();
    const text = code
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&");
    return [file.replace(".html", ""), { blocks: JSON.parse(text), bundled: true }];
});

for (const [name, project] of [...Object.entries(fixtures), ...bundled]) {
    const result = { name, checks: {}, notes: [] };
    results.push(result);
    const check = (what, ok, detail = "") => {
        result.checks[what] = ok;
        if (!ok) result.notes.push(`${what}: ${detail}`);
    };
    let page;
    try {
        page = await open(project);
        const truth = project.bundled ? null : await page.evaluate(readBlocks);
        const off = await play(page, "off");
        const on = await play(page, "on");

        const { late, unmatched, left } = pair(on, truth);
        if (truth) {
            const wrongBlock = on.performed.filter(
                p =>
                    p.sound &&
                    [...played(p.sound.notes)].sort().join() !== [...truth[p.blk].midi].sort().join()
            );
            check("block", wrongBlock.length === 0, JSON.stringify(wrongBlock));
        }
        check(
            "sound",
            late.length > 0 && unmatched.length === 0 && left.length === 0,
            JSON.stringify({ unmatched, left })
        );
        check("timing", share(late) >= 0.95, `${late.map(ms).join(", ")}`);
        result.worst = worst(late);
        result.heardNotes = late.length;
        result.mice = new Set(on.heard.map(h => h.turtle)).size;

        const drawn = await page.evaluate(() => {
            const activity = ActivityContext.getActivity();
            const box = document.getElementById("poc-score");
            box.style.display = "block";
            const { abc, elements } = activity.scoreLink.draw(box);
            const clicks = elements
                .filter(e => e.nodes.length > 0 && e.ids.length > 0)
                .map(e => {
                    activity.scoreLink.shownBlock = null;
                    e.nodes[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
                    return [e.ids[0], activity.scoreLink.shownBlock];
                });
            return {
                abc,
                own: saveAbcOutput(activity),
                clicks,
                elements: elements.map(e => ({ ...e, nodes: e.nodes.length }))
            };
        });
        result.abc = drawn.abc;
        result.elements = drawn.elements;
        const problems = [];
        for (const p of on.performed) {
            if (!p.sound) continue;
            const mine = drawn.elements.filter(e => e.ids.includes(p.id) && e.nodes > 0);
            const silent = played(p.sound.notes).length === 0;
            const want = truth ? truth[p.blk].steps.join() : null;
            if (silent) {
                if (p.sound.drums.length > 0 && !mine.some(e => !e.rest)) {
                    problems.push(`note ${p.id}: a drum hit is drawn as a rest`);
                }
            } else if (!truth) {
                if (!mine.some(e => !e.rest)) problems.push(`note ${p.id}: not drawn`);
            } else if (!mine.some(e => [...e.steps].sort((a, b) => a - b).join() === want)) {
                problems.push(`note ${p.id}: wants ${want}, drawn ${JSON.stringify(mine)}`);
            }
        }
        for (const e of drawn.elements) {
            if (e.ids.length === 0) problems.push(`unlinked element ${JSON.stringify(e)}`);
        }
        for (const [id, blk] of drawn.clicks) {
            if (on.performed[id].blk !== blk) problems.push(`click on note ${id} showed ${blk}`);
        }
        check("score", problems.length === 0, problems.join("; "));

        // Music Blocks' own export, which is a separate silent run. The link only
        // watches it: the text comes from the app's code, without marks.
        const { exported, drawnAhead, ahead, aheadMs } = await page.evaluate(async () => {
            const activity = ActivityContext.getActivity();
            activity.scoreLink = new ScoreLink(activity);
            const from = performance.now();
            const save = activity.save;
            const original = save.afterSaveAbc;
            const text = new Promise((ok, no) => {
                save.afterSaveAbc = () =>
                    ok({
                        own: saveAbcOutput(activity),
                        elements: activity.scoreLink
                            .draw(document.getElementById("poc-score"))
                            .elements.map(e => ({ ids: e.ids, rest: e.rest, steps: e.steps }))
                    });
                setTimeout(() => no(new Error("the export did not finish")), 30000);
            });
            activity.logo.runningAbc = true;
            save.prepareFreshNotation(activity);
            activity.logo.runLogoCommands();
            try {
                const { own, elements } = await text;
                return {
                    exported: own,
                    drawnAhead: elements,
                    aheadMs: Math.round(performance.now() - from),
                    ahead: activity.scoreLink.performed
                };
            } finally {
                save.afterSaveAbc = original;
            }
        });
        await page.waitForTimeout(1500);
        check(
            "export",
            exported === drawn.abc && drawn.own === drawn.abc,
            JSON.stringify({ exported, live: drawn.abc })
        );

        const order = performed => {
            const mice = {};
            for (const p of performed) (mice[p.turtle] ??= []).push(p.blk);
            return JSON.stringify(mice);
        };
        const wrongAhead = truth
            ? ahead.filter(p => {
                  const want = truth[p.blk].steps.join();
                  return (
                      want !== "" &&
                      !drawnAhead.some(
                          e =>
                              e.ids.includes(p.id) &&
                              [...e.steps].sort((a, b) => a - b).join() === want
                      )
                  );
              })
            : [];
        check(
            "ahead",
            order(ahead) === order(on.performed) && wrongAhead.length === 0,
            `${order(ahead)} then ${order(on.performed)}`.slice(0, 600) +
                ` drawn wrong: ${JSON.stringify(wrongAhead)}`
        );
        result.aheadMs = aheadMs;
        const key = run => perNote(run.heard).map(h => `${h.turtle}:${h.midi}`).sort().join(" ");
        const gaps = run => {
            const all = perNote(run.heard).sort(
                (a, b) => a.turtle - b.turtle || a.at - b.at || (a.midi > b.midi ? 1 : -1)
            );
            return all.map(h => h.at - Math.min(...all.map(x => x.at)));
        };
        const [a, b] = [gaps(off), gaps(on)];
        const shift = a.length === b.length ? worst(a.map((x, i) => x - b[i])) : Infinity;
        check("playback", key(off) === key(on) && shift < LIMIT, `shift ${ms(shift)}`);

        const redraw = await play(page, "redraw");
        const again = pair(redraw, truth);
        result.redrawWorst = worst(again.late);
        check(
            "redraw",
            share(again.late) >= 0.95 &&
                again.unmatched.length === 0 &&
                redraw.drawErrors.length === 0,
            `${again.late.map(ms).join(", ")} ${redraw.drawErrors.join("; ")}`
        );
        await page.screenshot({ path: `poc/out/${name.replace(/ /g, "-")}.png` });
    } catch (e) {
        check("ran", false, e.message);
    }
    await page?.close();
    console.log(name, JSON.stringify(result.checks));
    for (const n of result.notes) console.log("   ", n);
}

const cost = [];
for (const n of [64, 256, 1024]) {
    if (!results.some(r => r.checks.sound)) break; // nothing worked, so nothing to measure
    const page = await open(long(n));
    const truth = await page.evaluate(readBlocks);
    // The first run after loading also loads the instruments, so it is kept apart.
    const first = pair(await play(page, "on"), truth).late;
    const on = await play(page, "on");
    const redraw = await play(page, "redraw");
    const sorted = [...redraw.drawMs].sort((a, b) => a - b);
    const row = {
        notes: n,
        lastDraws: redraw.drawMs.slice(-5).map(Math.round),
        median: Math.round(sorted[Math.floor(sorted.length / 2)]),
        firstRun: `${Math.round(share(first) * 100)}%, worst ${ms(worst(first))}`,
        tenths: Array.from({ length: 10 }, (_, i) => {
            const all = pair(on, truth).late;
            return Math.round(1000 * worst(all.slice((i * n) / 10, ((i + 1) * n) / 10)));
        }),
        inTime: share(pair(on, truth).late),
        inTimeRedraw: share(pair(redraw, truth).late),
        worst: ms(worst(pair(on, truth).late)),
        worstRedraw: ms(worst(pair(redraw, truth).late))
    };
    cost.push(row);
    console.log(JSON.stringify(row));
    await page.close();
}
await browser.close();
writeFileSync("poc/out/results.json", JSON.stringify({ results, cost }, null, 2));

const names = ["block", "sound", "timing", "score", "export", "ahead", "playback", "redraw"];
const table = [
    `| case | mice | notes heard | ${names.join(" | ")} | worst start | worst, redrawing | silent run |`,
    `|${"---|".repeat(names.length + 6)}`,
    ...results.map(
        r =>
            `| ${r.name} | ${r.mice ?? "-"} | ${r.heardNotes ?? "-"} | ${names.map(n => (n in r.checks ? (r.checks[n] ? "yes" : "NO") : "-")).join(" | ")} | ${ms(r.worst ?? NaN)} | ${ms(r.redrawWorst ?? NaN)} | ${r.aheadMs ?? "-"} ms |`
    ),
    "",
    "| notes in score | median redraw (ms) | last redraws (ms) | first run, in time | later run, in time | redrawing, in time | later run, worst | redrawing, worst |",
    "|---|---|---|---|---|---|---|---|",
    ...cost.map(
        c =>
            `| ${c.notes} | ${c.median} | ${c.lastDraws.join(" ")} | ${c.firstRun} | ${Math.round(c.inTime * 100)}% | ${Math.round(c.inTimeRedraw * 100)}% | ${c.worst} | ${c.worstRedraw} |`
    )
].join("\n");
writeFileSync("poc/out/table.md", table + "\n");
console.log(table);
process.exitCode = results.some(r => Object.values(r.checks).includes(false)) ? 1 : 0;

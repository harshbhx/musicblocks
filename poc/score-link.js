/**
 * Proof of concept: ties each performed note to its block, its start time and
 * its place in the score, while the project plays.
 *
 * Not wired into the app. The check in poc/run.mjs adds it to the page.
 */
/* global saveAbcOutput, ABCJS */
/* exported ScoreLink */

class ScoreLink {
    constructor(activity) {
        this.activity = activity;
        this.onSound = null;
        this.reset();
    }

    reset() {
        this.performed = []; // index = id; one entry per performance of a note block
        this.current = {}; // turtle -> id of the note being performed
    }

    begin(turtle, blk) {
        const id = this.performed.length;
        this.performed.push({ id, turtle: Number(turtle), blk, sound: null });
        this.current[turtle] = id;
        return id;
    }

    sound(id, sound) {
        this.performed[id].sound = sound;
        if (this.onSound) this.onSound(this.performed[id]);
    }

    /**
     * The score so far as ABC, with the text position of every staged note.
     * @returns {{abc: string, marks: Array<{id: number, at: number}>}}
     */
    score() {
        const { logo } = this.activity;
        logo.scoreMarks = true;
        let marked;
        try {
            marked = saveAbcOutput(this.activity);
        } finally {
            logo.scoreMarks = false;
        }
        const marks = [];
        let abc = "";
        let from = 0;
        for (const m of marked.matchAll(/\uE000(\d+)\uE001/g)) {
            abc += marked.slice(from, m.index);
            marks.push({ id: Number(m[1]), at: abc.length });
            from = m.index + m[0].length;
        }
        return { abc: abc + marked.slice(from), marks };
    }

    /**
     * Draws the score and links every drawn note to the performance it came from.
     * @param {HTMLElement} container
     * @returns {{abc: string, elements: Array}} elements in score order
     */
    draw(container) {
        const { abc, marks } = this.score();
        const [tune] = ABCJS.renderAbc(container, abc, { add_classes: true });
        const elements = [];
        for (const line of tune.lines) {
            for (const staff of line.staff || []) {
                for (const voice of staff.voices) {
                    for (const el of voice) {
                        if (el.el_type !== "note") continue;
                        const ids = marks
                            .filter(m => m.at >= el.startChar && m.at < el.endChar)
                            .map(m => m.id);
                        const nodes = (el.abselem && el.abselem.elemset) || [];
                        elements.push({
                            ids,
                            nodes: [...nodes],
                            rest: Boolean(el.rest),
                            steps: (el.pitches || []).map(p => p.pitch)
                        });
                        for (const node of nodes) {
                            node.addEventListener("click", () => {
                                if (ids.length > 0) this.showBlock(this.performed[ids[0]].blk);
                            });
                        }
                    }
                }
            }
        }
        return { abc, elements };
    }

    showBlock(blk) {
        this.shownBlock = blk;
        this.activity.blocks.highlight(blk, true);
    }
}

window.ScoreLink = ScoreLink;

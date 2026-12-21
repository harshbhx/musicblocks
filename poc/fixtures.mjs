// Small projects in Music Blocks' own file format, one musical case each, and a
// few of the example projects that come with Music Blocks.

class Project {
    constructor() {
        this.blocks = [];
        this.stacks = 0;
    }
    add(name, connections = [null]) {
        const id = this.blocks.length;
        this.blocks.push([id, name, 0, 0, connections]);
        return id;
    }
    value(name, value, parent) {
        return this.add([name, { value }], [parent]);
    }
    fraction(parent, [n, d]) {
        const id = this.add("divide", [parent, null, null]);
        this.blocks[id][4][1] = this.value("number", n, id);
        this.blocks[id][4][2] = this.value("number", d, id);
        return id;
    }
    // Builds steps one under another; each step returns its block. The last
    // connection of a stack block is always the one below it.
    chain(parent, steps) {
        let above = parent;
        let first = null;
        for (const step of steps) {
            const id = step(this, above);
            if (first === null) first = id;
            else this.blocks[above][4][this.blocks[above][4].length - 1] = id;
            above = id;
        }
        return first;
    }
    place(id) {
        this.blocks[id][2] = 150 + 350 * this.stacks++;
        this.blocks[id][3] = 120;
    }
    start(...steps) {
        const id = this.add(["start", { collapsed: false }], [null, null, null]);
        this.blocks[id][4][1] = this.chain(id, steps);
        this.place(id);
        return this;
    }
    action(name, ...steps) {
        const id = this.add(["action", { collapsed: false }], [null, null, null, null]);
        this.blocks[id][4][1] = this.value("text", name, id);
        this.blocks[id][4][2] = this.chain(id, steps);
        this.place(id);
        return this;
    }
}

const pitch = name => (p, above) => {
    const id = p.add("pitch", [above, null, null, null]);
    p.blocks[id][4][1] = p.value("notename", name.slice(0, -1), id);
    p.blocks[id][4][2] = p.value("number", Number(name.slice(-1)), id);
    return id;
};
const drum = name => (p, above) => {
    const id = p.add("playdrum", [above, null, null]);
    p.blocks[id][4][1] = p.value("drumname", name, id);
    return id;
};
const rest = () => (p, above) => p.add("rest2", [above, null]);
const note = (length, ...inside) => (p, above) => {
    const id = p.add("newnote", [above, null, null, null]);
    p.blocks[id][4][1] = p.fraction(id, length);
    p.blocks[id][4][2] = p.chain(
        id,
        inside.map(i => (typeof i === "string" ? pitch(i) : i))
    );
    return id;
};
const repeat = (count, ...inside) => (p, above) => {
    const id = p.add("repeat", [above, null, null, null]);
    p.blocks[id][4][1] = p.value("number", count, id);
    p.blocks[id][4][2] = p.chain(id, inside);
    return id;
};
const run = name => (p, above) => p.add(["nameddo", { value: name }], [above, null]);
const tie = (...inside) => (p, above) => {
    const id = p.add("tie", [above, null, null]);
    p.blocks[id][4][1] = p.chain(id, inside);
    return id;
};
const swing = (by, of, ...inside) => (p, above) => {
    const id = p.add("newswing2", [above, null, null, null, null]);
    p.blocks[id][4][1] = p.fraction(id, by);
    p.blocks[id][4][2] = p.fraction(id, of);
    p.blocks[id][4][3] = p.chain(id, inside);
    return id;
};
const tempo = bpm => (p, above) => {
    const id = p.add("setbpm3", [above, null, null, null]);
    p.blocks[id][4][1] = p.value("number", bpm, id);
    p.blocks[id][4][2] = p.fraction(id, [1, 4]);
    return id;
};

const Q = [1, 4];
const E = [1, 8];

export const fixtures = {
    "two mice": new Project()
        .start(note(Q, "C5"), note(Q, "D5"), note(Q, "E5"), note(Q, "F5"))
        .start(note([1, 2], "G3"), note([1, 2], "A3")),
    "repeat and action": new Project()
        .start(repeat(3, note(E, "C4")), run("motif"), run("motif"))
        .action("motif", note(E, "D4"), note(E, "E4")),
    "tie": new Project().start(tie(note(Q, "C4"), note(Q, "C4")), note([1, 2], "D4")),
    "over the barline": new Project().start(
        note([3, 4], "C4"),
        note([1, 2], "D4"),
        note([3, 4], "E4")
    ),
    "note in a note": new Project().start(
        note([1, 2], "C4", note(Q, "E4"), note(Q, "G4")),
        note(Q, "D4")
    ),
    "triplet": new Project().start(
        note([1, 12], "C4"),
        note([1, 12], "D4"),
        note([1, 12], "E4"),
        note(Q, "F4")
    ),
    "swing": new Project().start(
        swing([1, 24], E, note(E, "C4"), note(E, "D4"), note(E, "E4"), note(E, "F4"))
    ),
    "drums and rests": new Project().start(
        note(Q, drum("kick drum")),
        note(Q, rest()),
        note(Q, "C4", drum("snare drum")),
        note(Q, "D4")
    ),
    "tempo change": new Project().start(
        note(Q, "C4"),
        tempo(180),
        note(Q, "D4"),
        note(Q, "E4"),
        note(Q, "F4")
    ),
    "written E sharp": new Project().start(note(Q, "E♯4"), note(Q, "F4")),
    "chords": new Project().start(note(Q, "C4", "E4", "G4"), note(Q, "D4", "F4"))
};

// A two-mouse run of n notes, to see how drawing cost grows.
export const long = n => {
    const names = ["C5", "D5", "E5", "F5", "G5", "A5", "B5"];
    const p = new Project();
    const line = Array.from({ length: n / 2 }, (_, i) => note([1, 16], names[i % 7]));
    return p.start(...line).start(...line);
};

export const examples = [
    "Hot-Cross-Buns.html",
    "Frere-Jacques.html",
    "12-bar-blues.html",
    "Bach-tonal-inversion-contrapunctus-XI-a.html"
];

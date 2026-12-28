import type { Side } from '../core/trigonometry/triangle.ts';

/**
 * Anordnung der Dreieckszeichnung. Beschriftungen weichen einander und den Seiten aus: Bei einem
 * schmalen Dreieck liegen zwei Ecken und das Maß dazwischen sonst übereinander.
 */

export interface Point {
    readonly x: number;
    readonly y: number;
}

export type Corner = 'A' | 'B' | 'C';
export type Corners = Readonly<Record<Corner, Point>>;

export interface Label {
    readonly content: string;
    /** Grundlinie der Schrift */
    readonly x: number;
    readonly y: number;
    readonly anchor: 'end' | 'middle' | 'start';
}

export interface TriangleLayout {
    readonly corners: Corners;
    readonly vertices: readonly Label[];
    readonly measures: readonly Label[];
    /** Größter Halbmesser für den Winkelbogen an jeder Ecke; mehr ragte über eine Seite hinaus. */
    readonly arcs: Readonly<Record<Corner, number>>;
}

export const WIDTH = 360;
export const HEIGHT = 164;
/** Rand für die Beschriftung oben und unten */
const PADDING = 27;
/** So breit ist ein Zeichen eines Maßes höchstens, ein hochgestelltes entsprechend weniger. */
const CHARACTER_WIDTH = 8;
const RAISED_WIDTH = 5.5;
const RAISED = /[⁻⁰¹²³⁴-⁹]/g;
/** Ecken heißen nach fetten Großbuchstaben; ein A ist breiter als jede Ziffer. */
const NAME_WIDTH = 11;
/** Kursive Ziffern ragen so weit über das Ende ihres Texts hinaus. */
const SLANT = 2;
/** Abstand der Maße von ihrer Seite, waagerecht und senkrecht */
const [SIDE_GAP, SIDE_DROP] = [8, 14];
/** Mehr Rand ließe vom Dreieck nichts übrig. */
const MAX_MARGIN = 150;
/** Höhe der Schrift über und unter der Grundlinie */
const [ASCENT, DESCENT] = [14, 4];

const ARC_RADIUS = 20;
/** Anteil am kürzeren Schenkel, damit sich zwei Bögen auf einer Seite nicht berühren */
const LEG_SHARE = 0.4;
/** Anteil am Abstand zur Gegenseite, die ein Bogen im flachen Dreieck sonst überquerte */
const HEIGHT_SHARE = 0.8;

const CORNERS = ['A', 'B', 'C'] as const;
const ANCHORS = ['start', 'end', 'middle'] as const;
const OPPOSITE: Readonly<Record<Side, readonly [Corner, Corner]>> = {
    a: ['B', 'C'],
    b: ['A', 'C'],
    c: ['A', 'B'],
};
/** Die Grundseite zuerst: Unter ihr ist am wenigsten Platz zum Ausweichen. */
const SIDE_ORDER: readonly Side[] = ['c', 'a', 'b'];

const othersThan = (corner: Corner): readonly Corner[] => CORNERS.filter((name) => name !== corner);
const lengthOf = ({ x, y }: Point): number => Math.hypot(x, y);
const minus = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });

/** Punkt auf dem Weg von `from` nach `to` */
export function towards(from: Point, to: Point, distance: number): Point {
    const way = minus(to, from);
    const length = lengthOf(way) || 1;
    return { x: from.x + (way.x / length) * distance, y: from.y + (way.y / length) * distance };
}

/** Abstand eines Punktes von einer Strecke */
function distanceTo(point: Point, from: Point, to: Point): number {
    const [way, start] = [minus(to, from), minus(point, from)];
    const share = (way.x * start.x + way.y * start.y) / (lengthOf(way) ** 2 || 1);
    const nearest = Math.min(1, Math.max(0, share));
    return lengthOf({ x: start.x - nearest * way.x, y: start.y - nearest * way.y });
}

// --- Kästen --------------------------------------------------------------------------------------

interface Box {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
}

function widthOf(content: string): number {
    if (content.length === 1) return NAME_WIDTH;
    const raised = content.match(RAISED)?.length ?? 0;
    return (content.length - raised) * CHARACTER_WIDTH + raised * RAISED_WIDTH;
}

/** Platz, den eine Beschriftung höchstens braucht */
export function boxOf({ content, x, y, anchor }: Label): Box {
    const width = widthOf(content);
    const left = anchor === 'start' ? x : anchor === 'end' ? x - width : x - width / 2;
    const right = left + width + (anchor === 'end' ? SLANT : 0);
    return { left, right, top: y - ASCENT, bottom: y + DESCENT };
}

/** Fläche, auf der sich zwei Kästen überdecken */
export const overlapOf = (a: Box, b: Box): number =>
    Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/** Fläche außerhalb der Zeichnung */
function excessOf(box: Box): number {
    const area = (box.right - box.left) * (box.bottom - box.top);
    return area - overlapOf(box, { left: 0, right: WIDTH, top: 0, bottom: HEIGHT });
}

/** Länge der Strecke, die durch einen Kasten verläuft */
function crossingOf(box: Box, from: Point, to: Point): number {
    const way = minus(to, from);
    let [start, end] = [0, 1];
    for (const [position, step, low, high] of [
        [from.x, way.x, box.left, box.right],
        [from.y, way.y, box.top, box.bottom],
    ] as const) {
        if (Math.abs(step) < 1e-9) {
            if (position < low || position > high) return 0;
            continue;
        }
        const ends = [(low - position) / step, (high - position) / step];
        start = Math.max(start, Math.min(...ends));
        end = Math.min(end, Math.max(...ends));
    }
    return Math.max(0, end - start) * lengthOf(way);
}

// --- Beschriftung --------------------------------------------------------------------------------

/** Lagen in der Reihenfolge, in der sie am besten aussehen */
type Candidates = readonly Label[];
const MAX_ROUNDS = 4;

const coveredBy = (labels: readonly Label[], box: Box): number =>
    labels.reduce((area, label) => area + overlapOf(box, boxOf(label)), 0);

/** Wie viel näher ein Eckenname an einer fremden Ecke steht als an seiner eigenen */
function mistakeOf({ x, y }: Label, own: Corner, corners: Corners): number {
    // Mitte der Schrift statt ihrer Grundlinie
    const wayTo = (name: Corner): number => lengthOf(minus({ x, y: y - 4 }, corners[name]));
    return Math.max(0, wayTo(own) - Math.min(...othersThan(own).map(wayTo)));
}

/** Wählt die erste Lage, die am wenigsten überdeckt; aus der Zeichnung ragen darf keine. */
function choose(
    candidates: Candidates,
    taken: readonly Label[],
    corners: Corners,
    own: Corner | null,
): Label {
    const { A, B, C } = corners;
    const costOf = (label: Label): number => {
        const box = boxOf(label);
        const crossed = [[A, B] as const, [B, C] as const, [C, A] as const].reduce(
            (length, [from, to]) => length + crossingOf(box, from, to),
            0,
        );
        const mistake = own === null ? 0 : mistakeOf(label, own, corners);
        return 100 * excessOf(box) + 10 * coveredBy(taken, box) + crossed + 8 * mistake;
    };
    const costs = candidates.map(costOf);
    const label = candidates[costs.indexOf(Math.min(...costs))];
    if (label === undefined) throw new Error('Beschriftung ohne Lage');
    return label;
}

/** Maß neben der Mitte der Seite, auf der dem Dreieck abgewandten Seite */
function measureCandidates(from: Point, to: Point, center: Point, content: string): Candidates {
    const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    const way = minus(to, from);
    const length = lengthOf(way) || 1;
    const normal = { x: way.y / length, y: -way.x / length };
    const inward = minus(center, middle);
    const isInward = normal.x * inward.x + normal.y * inward.y > 0;
    const [dx, dy] = isInward ? [-normal.x, -normal.y] : [normal.x, normal.y];
    const natural: Label['anchor'] = dx > 0.3 ? 'start' : dx < -0.3 ? 'end' : 'middle';
    const others = ANCHORS.filter((anchor) => anchor !== natural);
    return [0, 4, 8, 12, 16].flatMap((extra) =>
        [natural, ...others].map((anchor): Label => ({
            content,
            x: middle.x + dx * (SIDE_GAP + extra),
            y: middle.y + dy * (SIDE_DROP + extra) + 4,
            anchor,
        })),
    );
}

/** Drehungen um eine Ecke in Schritten von 15°, abwechselnd nach beiden Seiten */
const VERTEX_TURNS = Array.from(
    { length: 24 },
    (_, index) => (Math.ceil(index / 2) * (index % 2 === 0 ? -1 : 1) * Math.PI) / 12,
);

/** Name einer Ecke, zuerst auf der vom Dreieck abgewandten Seite, dann ringsum */
function vertexCandidates(corner: Point, center: Point, content: string): Candidates {
    const outward = Math.atan2(corner.y - center.y, corner.x - center.x);
    return [14, 18, 22, 26].flatMap((distance) =>
        VERTEX_TURNS.map((turn): Label => {
            const angle = outward + turn;
            return {
                content,
                x: corner.x + distance * Math.cos(angle),
                y: corner.y + distance * Math.sin(angle) + 4,
                anchor: 'middle',
            };
        }),
    );
}

// --- Anordnung -----------------------------------------------------------------------------------

/** Ecken in der Zeichnung, maßstäblich und in der Mitte; c liegt unten, C oben. */
function place(lengths: Readonly<Record<Side, number>>, alpha: number, margin: number): Corners {
    // Bezogen auf die längste Seite laufen auch 10⁻³⁰⁰ und 10³⁰⁰ nicht aus dem Zahlenbereich.
    const longest = Math.max(lengths.a, lengths.b, lengths.c);
    const [b, c] = [lengths.b / longest, lengths.c / longest];
    const top = { x: b * Math.cos(alpha), y: b * Math.sin(alpha) };
    const left = Math.min(0, top.x);
    const width = Math.max(c, top.x) - left;
    const scale = Math.min((WIDTH - 2 * margin) / width, (HEIGHT - 2 * PADDING) / top.y);
    const x = (WIDTH - width * scale) / 2 - left * scale;
    const y = (HEIGHT + top.y * scale) / 2;
    return {
        A: { x, y },
        B: { x: x + c * scale, y },
        C: { x: x + top.x * scale, y: y - top.y * scale },
    };
}

function arcAt(corner: Corner, corners: Corners): number {
    const vertex = corners[corner];
    const [first, second] = othersThan(corner).map((name) => corners[name]);
    if (first === undefined || second === undefined) return 0;
    const leg = Math.min(lengthOf(minus(first, vertex)), lengthOf(minus(second, vertex)));
    const height = distanceTo(vertex, first, second);
    return Math.min(ARC_RADIUS, LEG_SHARE * leg, HEIGHT_SHARE * height);
}

/** `alpha` steht im Bogenmaß, `contents` sind die Maße der Seiten. */
export function layoutTriangle(
    lengths: Readonly<Record<Side, number>>,
    alpha: number,
    contents: Readonly<Record<Side, string>>,
): TriangleLayout {
    // Seitlich stehen ganze Maße wie „b ≈ 9.928“.
    const widest = Math.max(...Object.values(contents).map(widthOf));
    const margin = Math.min(MAX_MARGIN, widest + SIDE_GAP);
    const corners = place(lengths, alpha, margin);
    const { A, B, C } = corners;
    const center = { x: (A.x + B.x + C.x) / 3, y: (A.y + B.y + C.y) / 3 };

    const sides = SIDE_ORDER.map((side) => {
        const [from, to] = OPPOSITE[side];
        const candidates = measureCandidates(corners[from], corners[to], center, contents[side]);
        return { candidates, own: null };
    });
    const names = CORNERS.map((name) => ({
        candidates: vertexCandidates(corners[name], center, name),
        own: name,
    }));
    const placed: Label[] = [];
    const othersOf = (index: number): Label[] => placed.filter((_, other) => other !== index);
    const isCrowded = (): boolean =>
        placed.some((label, index) => coveredBy(othersOf(index), boxOf(label)) > 0);
    // Was zuerst einen Platz bekam, macht im nächsten Durchgang noch Platz für die anderen.
    for (let round = 0; round === 0 || (round < MAX_ROUNDS && isCrowded()); round++) {
        for (const [index, { candidates, own }] of [...sides, ...names].entries()) {
            placed[index] = choose(candidates, othersOf(index), corners, own);
        }
    }
    return {
        corners,
        measures: placed.slice(0, sides.length),
        vertices: placed.slice(sides.length),
        arcs: { A: arcAt('A', corners), B: arcAt('B', corners), C: arcAt('C', corners) },
    };
}

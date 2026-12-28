import { SMALLEST_NORMAL } from '../../exact/rational.ts';
import type { RealFunction } from '../numeric.ts';
import { expand, hasSpecialFunction, termsOf, type Term } from '../term.ts';
import { toLimit, toTightBounds, type Limit } from './value-bounds.ts';
import type { Piece } from './pieces.ts';

/**
 * Suche nach schmalen Spitzen. Eine Quadratur kennt den Integranden nur an ihren Stützstellen;
 * liegen sie alle neben der Spitze von e^(−(x − 1000)²), hält sie das Integral für null. Schranken
 * aus der Intervallrechnung verraten dagegen, wo sich etwas verbergen kann. Dort wird halbiert, bis
 * Stichproben und Schranke zueinander passen.
 */
export interface Peak {
    readonly at: number;
    /** Größenordnung der Breite */
    readonly width: number;
}

export interface PeakSearch {
    readonly peaks: readonly Peak[];
    /** Größter Stichprobenwert von |f| */
    readonly height: number;
    /** Näherung für ∫ |f| */
    readonly mass: number;
    /** Ob keine Schranke mehr weit über dem liegt, was die Stichproben zeigen */
    readonly isComplete: boolean;
}

/** So viel größer als der größte Stichprobenwert darf eine Schranke sein. */
const EXPECTED_RATIO = 1.5;
/** Anteil der Schranke, unter den sie an einer einzelnen Stelle sinken muss */
const BLUNT = 1e-3;
/** Ist der Mittelwert viel kleiner, stehen in der Zelle vielleicht noch weitere Spitzen. */
const EXPECTED_MEAN = 0.05;
/** Anteil an ∫ |f|, der für die Genauigkeit der Quadraturen keine Rolle spielt */
const NEGLIGIBLE = 1e-14;
/** So viel mehr als das Sichtbare darf am Ende höchstens verborgen sein. */
const MAX_HIDDEN = 100;
const MAX_CELLS = 600;
const MIN_CELLS = 48;
/** Ohne Schranke helfen nur mehr Stichproben. */
const MAX_BLIND_DEPTH = 6;
const MAX_PEAKS = 12;
const MAX_SUMMANDS = 8;
/** Relativ zum Abstand vom Rand; breitere Hügel finden die Quadraturen selbst. */
const NARROW = 0.1;
/** In Breiten der schmaleren: Näher beieinander gehören Maxima zu derselben schwingenden Spitze. */
const SAME_PEAK = 64;
/** Auf beiden Seiten einer Spitze muss der Integrand auf diesen Bruchteil fallen. */
const VALLEY = 0.25;

/** Anteile einer Zelle, die auch mit Schwingungen nicht in Gleichtakt geraten */
const SHARES = Array.from({ length: 32 }, (_, index) => (0.5 + index * 0.618_033_988_75) % 1);
/** Werte von erf oder Si dauern viel länger als ihre Schranken; dann genügen weniger Stichproben. */
const SPECIAL_SHARES = SHARES.slice(0, 16);
const DECADES = [0, ...Array.from({ length: 19 }, (_, index) => 10 ** (index - 3))];
const FRACTIONS = [0, 1e-3, 1e-2, 0.1, 1];

/** Halbgerade oder Strecke; gemessen wird der Abstand t vom Rand `base`. */
interface Side {
    readonly base: number;
    readonly direction: -1 | 1;
    readonly stops: readonly number[];
}

function sidesOf({ from: { value: a }, to: { value: b } }: Piece): readonly Side[] {
    if (a === -Infinity && b === Infinity) {
        return [
            { base: 0, direction: -1, stops: DECADES },
            { base: 0, direction: 1, stops: DECADES },
        ];
    }
    if (b === Infinity) return [{ base: a, direction: 1, stops: DECADES }];
    if (a === -Infinity) return [{ base: b, direction: -1, stops: DECADES }];
    const stops = FRACTIONS.map((fraction) => 0.5 * fraction * (b - a));
    return [
        { base: a, direction: 1, stops },
        { base: b, direction: -1, stops },
    ];
}

interface Cell {
    readonly side: Side;
    readonly from: number;
    readonly to: number;
    readonly depth: number;
    /** Schranke für |f|; `null`, wenn die Intervallrechnung keine brauchbare liefert */
    readonly bound: number | null;
    /** Größter Stichprobenwert von |f| und seine Stelle x */
    readonly height: number;
    readonly at: number;
    /** Näherung für ∫ |f| */
    readonly mass: number;
}

/** Was die Suche vom Integranden wissen kann */
interface Subject {
    readonly f: RealFunction;
    readonly limitBetween: Limit;
    readonly shares: readonly number[];
}

const isStretched = (from: number, to: number): boolean => from > 0 && to > 4 * from;

/**
 * Ob die Schranke an einer einzelnen Stelle kaum kleiner ist als in der ganzen Zelle, obwohl dort
 * viel weniger steht. Dann ist sie übergelaufen und verrät nichts über Spitzen: Für
 * 1/(1 + (x/50)^250) liefert die Intervallrechnung ab x = 17 überall nur [0; 1].
 */
function isBlunt(limitBetween: Limit, bound: number, at: number, height: number): boolean {
    // Auch wo der Wert auf 0 gerundet ist, bleibt eine winzige Schranke eine Auskunft.
    if (bound <= Math.max(EXPECTED_RATIO * height, SMALLEST_NORMAL)) return false;
    const limit = limitBetween(at, at) ?? Infinity;
    return limit > EXPECTED_RATIO * height && limit > BLUNT * bound;
}

function inspect(
    { f, limitBetween, shares }: Subject,
    { side, from, to, depth }: Pick<Cell, 'depth' | 'from' | 'side' | 'to'>,
): Cell {
    const { base, direction } = side;
    const isWide = isStretched(from, to);
    let [height, at, mass] = [0, base + direction * from, 0];
    for (const share of shares) {
        const t = isWide ? from * (to / from) ** share : from + share * (to - from);
        const x = base + direction * t;
        const value = Math.abs(f(x));
        // Fehlt ein Wert, zählen ihn die Quadraturen zum Fehler.
        if (!Number.isFinite(value)) continue;
        mass += (value * (isWide ? t * Math.log(to / from) : to - from)) / shares.length;
        if (value > height) [height, at] = [value, x];
    }
    const bound = limitBetween(base + direction * from, base + direction * to);
    const isUsable = bound === null || !isBlunt(limitBetween, bound, at, height);
    return { side, from, to, depth, bound: isUsable ? bound : null, height, at, mass };
}

/** Was sich in der Zelle höchstens verbirgt; ohne Schranke zählt, was schon zu sehen ist. */
function hiddenIn({ from, to, depth, bound, height, mass }: Cell): number {
    if (bound === null) return depth < MAX_BLIND_DEPTH ? height * (to - from) : 0;
    const possible = bound * (to - from);
    return bound > EXPECTED_RATIO * height || mass < EXPECTED_MEAN * possible ? possible : 0;
}

/** Halbiert eine Zelle; `null`, wenn zwischen ihren Enden keine Gleitkommazahl mehr liegt. */
function halve(subject: Subject, cell: Cell): readonly [Cell, Cell] | null {
    const { side, from, to } = cell;
    const middle = isStretched(from, to) ? Math.sqrt(from) * Math.sqrt(to) : 0.5 * (from + to);
    const [a, m, b] = [from, middle, to].map((t) => side.base + side.direction * t);
    if (a === m || m === b) return null;
    const depth = cell.depth + 1;
    return [
        inspect(subject, { side, from, to: middle, depth }),
        inspect(subject, { side, from: middle, to, depth }),
    ];
}

/** Entfernung, bis zu der |f| auf beiden Seiten merklich gefallen ist */
function measureWidth(f: RealFunction, { from, to, at, height }: Cell): number {
    const isLow = (x: number): boolean => !(Math.abs(f(x)) > 0.75 * height);
    let width = to - from;
    while (at + 0.5 * width > at && isLow(at - 0.5 * width) && isLow(at + 0.5 * width))
        width *= 0.5;
    return width;
}

/** Maxima, die sich deutlich und auf kurzer Strecke herausheben */
function selectPeaks(f: RealFunction, cells: readonly Cell[]): readonly Peak[] {
    const ordered = cells.toSorted((a, b) => a.at - b.at);
    const levels = ordered.map(({ bound, height }) => bound ?? height);
    const found: { readonly index: number; readonly peak: Peak }[] = [];
    const candidates = ordered
        .map((cell, index) => ({ cell, index }))
        .filter(({ cell: { height }, index }) => {
            const [left, right] = [
                ordered[index - 1]?.height ?? 0,
                ordered[index + 1]?.height ?? 0,
            ];
            return height > 0 && height >= Math.max(left, right);
        })
        .toSorted((a, b) => b.cell.height - a.cell.height);
    for (const { cell, index } of candidates) {
        const { at, height, side } = cell;
        const fallsBetween = (a: number, b: number): boolean =>
            levels.slice(a, b).some((level) => level < VALLEY * height);
        if (!fallsBetween(0, index) || !fallsBetween(index + 1, levels.length)) continue;
        const width = measureWidth(f, cell);
        if (width > NARROW * Math.abs(at - side.base)) continue;
        const isSeparate = found.every(({ index: other, peak }) => {
            const isApart = Math.abs(peak.at - at) > SAME_PEAK * Math.min(width, peak.width);
            return isApart && fallsBetween(Math.min(index, other) + 1, Math.max(index, other));
        });
        if (isSeparate) found.push({ index, peak: { at, width } });
        if (found.length === MAX_PEAKS) break;
    }
    return found.map(({ peak }) => peak);
}

/**
 * Spitzen des Integranden und seiner Summanden: Auf einem breiten Hügel fällt eine kleine Spitze
 * nur für sich allein auf. `share` ist der Anteil dieses Stücks am ganzen Aufwand.
 */
export function searchPeaks(
    integrand: Term,
    compile: (term: Term) => RealFunction,
    piece: Piece,
    share = 1,
): PeakSearch {
    const parts = termsOf(expand(integrand));
    const summands = parts.length > 1 && parts.length <= MAX_SUMMANDS ? parts : [];
    const limit = Math.max(MIN_CELLS, (share * MAX_CELLS) / (1 + summands.length));
    const inspectTerm = (term: Term): PeakSearch =>
        inspectPiece(
            {
                f: compile(term),
                limitBetween: toLimit(toTightBounds(term)),
                shares: hasSpecialFunction(term) ? SPECIAL_SHARES : SHARES,
            },
            piece,
            limit,
        );
    const { peaks, ...found } = inspectTerm(integrand);
    const others = summands.flatMap((part) => inspectTerm(part).peaks);
    return { peaks: [...peaks, ...others], ...found };
}

function inspectPiece(subject: Subject, piece: Piece, limit: number): PeakSearch {
    let cells = sidesOf(piece).flatMap((side) =>
        side.stops
            .slice(1)
            .map((to, index) =>
                inspect(subject, { side, from: side.stops[index] ?? to, to, depth: 0 }),
            ),
    );
    const exhausted = new Set<Cell>();
    for (;;) {
        const visible = cells.reduce((total, { mass }) => total + mass, 0);
        const hidden = cells.map((cell) => (exhausted.has(cell) ? 0 : hiddenIn(cell)));
        const most = hidden.reduce((a, b) => Math.max(a, b), 0);
        const worst = cells[hidden.indexOf(most)];
        const isDone = most <= NEGLIGIBLE * visible || cells.length >= limit;
        if (isDone || worst === undefined) {
            const left = cells.reduce(
                (total, cell) => total + (cell.bound === null ? 0 : hiddenIn(cell)),
                0,
            );
            return {
                peaks: selectPeaks(subject.f, cells),
                height: cells.reduce((most, { height }) => Math.max(most, height), 0),
                mass: visible,
                isComplete: left <= MAX_HIDDEN * visible,
            };
        }
        const halves = halve(subject, worst);
        if (halves === null) exhausted.add(worst);
        else cells = cells.flatMap((cell) => (cell === worst ? halves : [cell]));
    }
}

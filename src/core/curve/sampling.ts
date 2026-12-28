import type { Interval } from '../calculus/zeros.ts';
import { CarefulEvaluator, PRECISE_EFFORT, type Frame } from './careful.ts';
import {
    blurAt,
    COLUMNS,
    enclosureShare,
    GOLDEN_RATIO,
    type Curve,
    type Extent,
    type Sample,
    type SamplePoint,
    type Viewport,
} from './curve.ts';
import { LineTracer } from './line.ts';
import { isDiverging, MAX_ENCLOSURES, search, type SearchOptions } from './search.ts';

export type { Curve, Enclose, Extent, SamplePoint, Viewport } from './curve.ts';

const COARSE_CELLS = 300;
/** Mit weniger käme die Suche nach verborgenen Spitzen nicht über das Raster hinaus. */
const MIN_ENCLOSURES = 2 * COARSE_CELLS;
/** Erlaubte Abweichung der Linie von der Kurve, als Anteil der sichtbaren Höhe */
const FLATNESS = 0.0015;
/** Ab diesem Anteil der sichtbaren Höhe fiele eine übersehene Spitze auf. */
const NOTICEABLE = 0.02;

// --- Linie ---------------------------------------------------------------------------------------

/** Behält je Spalte Anfang, Tiefst- und Höchstwert und Ende; mehr ist auf dem Bild nicht zu sehen. */
function thinOut(points: readonly SamplePoint[], { from, to }: Viewport): SamplePoint[] {
    // In jeder Spalte genügen vier Punkte für dasselbe Bild.
    if (points.length <= 4 * COLUMNS) return [...points];
    const result: SamplePoint[] = [];
    let group: SamplePoint[] = [];
    const flush = (): void => {
        const order = group.map((_, index) => index);
        const heightAt = (index: number): number => group[index]?.y ?? 0;
        const lowest = order.reduce((a, b) => (heightAt(b) < heightAt(a) ? b : a), 0);
        const highest = order.reduce((a, b) => (heightAt(b) > heightAt(a) ? b : a), 0);
        const kept = new Set([0, lowest, highest, group.length - 1]);
        result.push(...group.filter((_, index) => kept.has(index)));
        group = [];
    };
    const columnOf = ({ x }: SamplePoint): number =>
        Math.floor(((x - from) / (to - from)) * COLUMNS);
    for (const point of points) {
        const [first] = group;
        const isNext = point.y === null || (first && columnOf(first) !== columnOf(point));
        if (first !== undefined && isNext) flush();
        if (point.y === null) result.push(point);
        else group.push(point);
    }
    if (group.length > 0) flush();
    return result;
}

export interface SampleOptions {
    /** Stellen, an denen die Linie in jedem Fall abreißt */
    readonly breaks?: readonly number[];
    /** Stellen, durch die sie in jedem Fall geht, etwa bekannte Extrema */
    readonly marks?: readonly number[];
    /** Anteil des vollen Rechenaufwands, wenn ein Bild viele Linien hat oder sich gerade bewegt */
    readonly effort?: number;
    /** Nur dieser Teil des Ausschnitts, sonst die ganze Breite */
    readonly part?: Interval;
}

/** Wertet jede vierte Stelle zuerst aus: Reicht der Aufwand nicht, fehlen überall gleich viele. */
function sampleAll(
    places: readonly number[],
    sampleAt: (x: number) => Sample | null,
): readonly Sample[] {
    const samples: (Sample | null)[] = places.map(() => null);
    for (let start = 0; start < 4; start += 1) {
        places.forEach((x, index) => {
            if (index % 4 === start) samples[index] = sampleAt(x);
        });
    }
    return samples.filter((sample) => sample !== null);
}

/** Stützstellen: ein gleichmäßiges Raster und die Stellen, die in jedem Fall dazugehören */
function gridOf({ from, to }: Viewport, part: Interval, extra: readonly number[]): number[] {
    const places = Array.from(
        { length: COARSE_CELLS },
        (_, index) => from + ((to - from) * index) / COARSE_CELLS,
    );
    const inside = [...places, ...extra].filter((x) => x > part.from && x < part.to);
    return [...new Set([part.from, ...inside, part.to])].sort((a, b) => a - b);
}

/** Ergänzt die Stützstellen um verborgene Spitzen, soweit die Kurve Einschließungen kennt. */
function searchHidden(
    curve: Curve,
    evaluator: CarefulEvaluator,
    start: readonly Sample[],
    isCovered: SearchOptions['isCovered'],
    effort: number,
): readonly Sample[] {
    const { enclose } = curve;
    const budget = Math.max(MIN_ENCLOSURES, effort * MAX_ENCLOSURES) * enclosureShare(curve);
    if (enclose === null || budget < MIN_ENCLOSURES / 4) return start;
    return search(start, {
        enclose,
        decide: (x) => evaluator.decide(x),
        isCovered,
        isHopeless: (x) => evaluator.needsPrecision(x),
        budget,
    });
}

/**
 * Linienzug, der im Ausschnitt wie die Kurve aussieht. Was weit außerhalb des Bilds liegt, wird an
 * dessen Rand gekürzt. Der Aufwand ist begrenzt; reicht er nicht, stimmt der grobe Verlauf.
 */
export function sampleCurve(
    curve: Curve,
    view: Viewport,
    { breaks = [], marks = [], effort = 1, part = view }: SampleOptions = {},
): SamplePoint[] {
    const { from, to, low, high } = view;
    const height = high > low ? high - low : 1;
    const heightOf = (y: number): number => Math.min(Math.max(y, low - height), high + height);
    const frame: Frame = { from, to, heightOf, height, tolerance: FLATNESS * height };
    const evaluator = new CarefulEvaluator(curve, frame, effort * PRECISE_EFFORT);
    const tracer = new LineTracer(curve, evaluator, frame, new Set(breaks));

    const isCovered = (range: Extent, left: Sample, right: Sample): boolean => {
        const [a, b] = [heightOf(left.y), heightOf(right.y)];
        return (
            heightOf(range.high) <= Math.max(a, b) + NOTICEABLE * height &&
            heightOf(range.low) >= Math.min(a, b) - NOTICEABLE * height
        );
    };
    const places = gridOf(view, part, [...breaks, ...marks]);
    const grid = sampleAll(places, (x) => tracer.sampleAt(x)).map((sample) =>
        tracer.isStray(sample) ? { x: sample.x, y: NaN } : sample,
    );
    const nodes = searchHidden(curve, evaluator, grid, isCovered, effort);
    return thinOut(tracer.trace(nodes), view);
}

// --- Sichtbarer Wertebereich ---------------------------------------------------------------------

export interface Peak {
    readonly value: number;
    /** `false` neben einem Pol und wo die Werte den Zahlenbereich verlassen */
    readonly isBounded: boolean;
}

/** Überblick über die Werte einer Funktion auf einem Intervall */
export interface Survey {
    /** Werte an gestreuten Stellen; ihre Verteilung zeigt, wo sich die Funktion meist aufhält. */
    readonly values: readonly number[];
    /** Anteil der gestreuten Stellen, an denen der Wert feststeht oder sicher keiner da ist */
    readonly decided: number;
    /**
     * Alle ausgewerteten Stellen, auch die der Suche nach schmalen Spitzen. Stellen, an denen der
     * Wert offen blieb, fehlen; bei sin(200!·x) bleibt nur die Null.
     */
    readonly samples: readonly Sample[];
    /** `null`, wenn kein endlicher Wert gefunden wurde */
    readonly lowest: Peak | null;
    readonly highest: Peak | null;
    /** Beweisbar nirgends im Intervall reell */
    readonly isNowhereReal: boolean;
}

/** Anteil der genauen Rechnungen eines Bilds; ein Überblick braucht weniger als eine Linie. */
const SURVEY_EFFORT = 0.3;
const CLIMBING_STEPS = 120;
/**
 * Ist ein Wert um so viel größer als die übrigen, passt er mit ihnen in kein Bild. Dann ist es gleich,
 * ob dort ein Pol liegt oder ein Gipfel.
 */
const SOARING = 1e30;
/** Ändern sich die Werte auf dem Weg nach oben noch um diesen Anteil, ist der Gipfel nicht erreicht. */
const RISING = 0.05;
/** Endet der Weg so nah an einer offenen Stelle, als Teil des Intervalls, hat sie ihn aufgehalten. */
const BESIDE = 2 ** -20;

/** Verfolgt die höchste (`sign` 1) oder tiefste (−1) Stützstelle bis zum Extremum oder Pol. */
function climb(
    curve: Curve,
    evaluator: CarefulEvaluator,
    start: Sample,
    { from, to, height }: Frame,
    sign: -1 | 1,
): Peak {
    let best = start;
    const path = [start];
    /** Zuletzt gefundene offene Stelle und die Höhe, bevor der Weg der ersten davon nahe kam */
    let barrier: Sample = { x: NaN, y: NaN };
    const limit = SOARING * Math.max(height, Math.abs(start.y));
    let step = (to - from) / COARSE_CELLS;
    for (let count = 0; count < CLIMBING_STEPS; count += 1, step /= 2) {
        const { x } = best;
        if (Math.abs(best.y) > limit) return { value: best.y, isBounded: false };
        if (x + step === x || x - step === x) break;
        const places = [x - step, x + step].filter((beside) => beside >= from && beside <= to);
        const heights = places.map((beside) => ({ x: beside, y: evaluator.decide(beside) }));
        const open = heights.find(({ y }) => y === null);
        if (open !== undefined) {
            const before = path.findLast(({ y }) => y !== best.y) ?? start;
            barrier = { x: open.x, y: Number.isNaN(barrier.y) ? before.y : barrier.y };
        }
        for (const { x: beside, y } of heights) {
            if (y !== null && sign * y > sign * best.y) best = { x: beside, y };
        }
        // Bis zur ersten Verbesserung lag die Stützstelle dem Gipfel schon näher als die Schritte.
        if (open === undefined && (path.length > 1 || best !== start)) path.push(best);
    }
    // Hielt eine offene Stelle den Weg auf, bleibt unbekannt, wie hoch es noch geht.
    const isCut =
        Math.abs(barrier.x - best.x) <= BESIDE * (to - from) &&
        Math.abs(best.y - barrier.y) > RISING * Math.abs(best.y);
    // Weit draußen ist ein Pol oft nur eine einzelne Zahl; einen Gipfel sieht man auch daneben.
    const neighbour = Math.max(Math.abs(best.x) * 2 ** -51, 1e-300, blurAt(curve, best.x));
    const isResolved = [best.x - neighbour, best.x + neighbour].some(
        (x) => Math.abs(evaluator.value(x) - best.y) <= RISING * Math.abs(best.y),
    );
    const isBounded = isResolved && !isCut && !isDiverging(path.map(({ y }) => y));
    return { value: best.y, isBounded };
}

/** Stellen, die ein Raster nur ungefähr treffen, damit keine Schwingung genau dazu passt */
const scatteredPlaces = (from: number, to: number, count: number): number[] =>
    Array.from({ length: count + 1 }, (_, index) => {
        if (index === 0 || index === count) return index === 0 ? from : to;
        const shift = 0.6 * (((index * GOLDEN_RATIO) % 1) - 0.5);
        return from + ((to - from) * (index + shift)) / count;
    });

/** Spanne der endlichen Werte; die Suche nach Spitzen erweitert sie laufend. */
class ValueRange {
    #low = Infinity;
    #high = -Infinity;

    constructor(samples: readonly Sample[]) {
        for (const sample of samples) this.include(sample);
    }
    include({ y }: Sample): void {
        if (!Number.isFinite(y)) return;
        this.#low = Math.min(this.#low, y);
        this.#high = Math.max(this.#high, y);
    }
    get height(): number {
        return Math.max(0, this.#high - this.#low);
    }
    /** Kleinere Unterschiede sind neben den übrigen Werten nicht zu sehen. */
    get tolerance(): number {
        const rounding = 1e-9 * Math.max(Math.abs(this.#low), Math.abs(this.#high)) + 1e-300;
        return Math.max(NOTICEABLE * this.height, rounding);
    }
    covers({ low, high }: Extent): boolean {
        return high <= this.#high + this.tolerance && low >= this.#low - this.tolerance;
    }
}

export function surveyCurve(curve: Curve, from: number, to: number): Survey {
    const { enclose } = curve;
    // Ohne Einschließungen finden nur viele Stichproben schmale Spitzen.
    const count = enclose === null ? 4 * COARSE_CELLS : COARSE_CELLS;
    const places = scatteredPlaces(from, to, count);
    const { height, tolerance } = new ValueRange(places.map((x) => ({ x, y: curve.value(x) })));
    const frame: Frame = { from, to, heightOf: (y) => y, height, tolerance };
    const evaluator = new CarefulEvaluator(curve, frame, SURVEY_EFFORT * PRECISE_EFFORT);
    const scattered = sampleAll(places, (x) => {
        const y = evaluator.decide(x);
        return y === null ? null : { x, y };
    });
    const range = new ValueRange(scattered);
    const isCovered = (values: Extent, left: Sample, right: Sample): boolean => {
        range.include(left);
        range.include(right);
        return range.covers(values);
    };
    const samples = searchHidden(curve, evaluator, scattered, isCovered, 1);
    const isUndefinedAfter = (x: number, index: number): boolean =>
        enclose?.(places[index] ?? x, x) === 'undefined';
    const finite = samples.filter(({ y }) => Number.isFinite(y));
    const peak = (sign: -1 | 1): Peak | null => {
        const [first, ...others] = finite;
        if (first === undefined) return null;
        const best = others.reduce((a, b) => (sign * b.y > sign * a.y ? b : a), first);
        return climb(curve, evaluator, best, frame, sign);
    };
    return {
        values: scattered.map(({ y }) => y),
        decided: scattered.length / places.length,
        samples,
        lowest: peak(-1),
        highest: peak(1),
        // Das Raster selbst und nicht `scattered`: Dort fehlen die Stellen, die offen blieben.
        isNowhereReal: places.slice(1).every(isUndefinedAfter),
    };
}

const quantile = (sorted: readonly number[], share: number): number =>
    sorted[Math.round(share * (sorted.length - 1))] ?? 0;

/**
 * Wertebereich, in dem der Verlauf erkennbar ist. Eine beschränkte Funktion ist ganz zu sehen.
 * Neben einem Pol sind einzelne Werte riesig; auf dieser Seite zählen nur die mittleren Werte und
 * besondere Punkte (`marked`) in ihrer Nähe.
 */
export function extentOf(survey: Survey, marked: readonly number[] = []): Extent | null {
    const { lowest, highest } = survey;
    if (lowest === null || highest === null) return null;
    const sorted = survey.values.filter(Number.isFinite).toSorted((a, b) => a - b);
    const [low, high] = [quantile(sorted, 0.06), quantile(sorted, 0.94)];
    const spread = Math.max(high - low, 0.05 * Math.abs(high));
    const points = marked.filter(Number.isFinite);
    const near = points.filter((y) => y > low - 20 * spread && y < high + 20 * spread);
    return {
        low: lowest.isBounded
            ? Math.min(lowest.value, ...points)
            : Math.min(Math.max(lowest.value, low - 1.2 * spread), ...near),
        high: highest.isBounded
            ? Math.max(highest.value, ...points)
            : Math.max(Math.min(highest.value, high + 1.2 * spread), ...near),
    };
}

/** Gemeinsamer Bereich; die x-Achse gehört ins Bild, sonst ist die Lage nicht einzuordnen. */
export function chooseHeight(extents: readonly Extent[]): Extent {
    const low = Math.min(0, ...extents.map((extent) => extent.low));
    const high = Math.max(0, ...extents.map((extent) => extent.high));
    return low === high ? { low: -1, high: 1 } : { low, high };
}

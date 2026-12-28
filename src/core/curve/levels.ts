import type { Interval } from '../calculus/zeros.ts';
import type { RealFunction } from './compile.ts';
import { trendOf } from './edges.ts';
import {
    approaching,
    borderBetween,
    climb,
    MAX_BREAKS,
    narrow,
    placeError,
    sampleOf,
    SCAN_POINTS,
    tidy,
    type BreakSearch,
    type Sample,
} from './scan.ts';

/**
 * Sprünge von Stufenfunktionen. floor(u) springt nur, wo u eine ganze Zahl erreicht. Das lässt sich
 * an u viel sicherer ablesen als an den Stufen, die zwischen zwei Stützstellen verschwinden können.
 */
interface LevelSearch extends BreakSearch {
    /** Hoch- und Tiefstellen von u; dort kann es eine Stufe gerade noch berühren. */
    readonly peaks: readonly number[];
    /** u ist so groß, dass seine Stufen in Gleitkomma nicht mehr zu erkennen sind. */
    readonly isBlurred: boolean;
}

/** Ab dieser Größe ist eine Stufe der Höhe 1 kaum größer als der Rundungsfehler. */
const LARGEST_LEVEL = 2 ** 46;

/** Nicht an jeder dieser Stellen muss die ganze Funktion springen; deshalb zählen es mehr als gezeigt. */
const MAX_CANDIDATES = 2 * MAX_BREAKS;
/** So oft wird gesucht; eine ganze Zahl auf einer Stützstelle findet sich von beiden Seiten. */
const MAX_SEARCHES = 2 * MAX_CANDIDATES;

const isKnown = ({ y }: Sample): boolean => Number.isFinite(y);

class LevelScanner {
    readonly breaks: number[] = [];
    /** Vor einem Pol erreicht u unendlich viele ganze Zahlen. */
    isEndless = false;
    isBlurred = false;
    readonly #u: RealFunction;
    readonly #interval: Interval;
    #searches = 0;

    constructor(u: RealFunction, interval: Interval) {
        this.#u = u;
        this.#interval = interval;
    }

    get isFull(): boolean {
        return this.breaks.length > MAX_CANDIDATES || this.#searches > MAX_SEARCHES;
    }

    sampleAt = (x: number): Sample => ({ x, y: this.#u(x) });

    /** Stützstellen, die sich dem Rand zwischen einer Stelle mit und einer ohne Wert nähern */
    sampleBorder(left: Sample, right: Sample): Sample[] {
        const [low, high] = borderBetween((x) => this.#finiteAt(x), left.x, right.x);
        const [end, inside] = isKnown(left) ? [low, left.x] : [high, right.x];
        const samples = approaching(end, inside).map(this.sampleAt).filter(isKnown);
        const values = samples.map(({ y }) => y);
        const { type } = trendOf(values, (index) => 2 ** -47 * Math.abs(values[index] ?? 0));
        this.isEndless ||= type === 'infinite';
        return samples;
    }

    #finiteAt(x: number): number {
        const y = this.#u(x);
        return Number.isFinite(y) ? y : NaN;
    }

    /** Alle Stellen zwischen zwei Stützstellen, an denen u eine ganze Zahl erreicht */
    examine(left: Sample, right: Sample): void {
        const isRising = right.y > left.y;
        const size = Math.max(Math.abs(left.y), Math.abs(right.y), 1);
        const last = Math.floor(Math.max(left.y, right.y));
        let level = Math.ceil(Math.min(left.y, right.y));
        while (level <= last && !this.isFull) {
            this.isBlurred ||= size > LARGEST_LEVEL;
            this.#searches += 1;
            const goal = level;
            const [low, high] = narrow(left.x, right.x, (_, x) =>
                isRising ? this.#u(x) >= goal : this.#u(x) <= goal,
            );
            const [a, b] = [this.#u(low), this.#u(high)];
            this.isEndless ||= Math.min(Math.abs(a), Math.abs(b)) > 2 * size;
            this.#add(low + (high - low) / 2);
            // Springt u selbst, überspringt es hier mehrere ganze Zahlen auf einmal.
            level = Math.max(level, Math.floor(Math.max(a, b))) + 1;
        }
    }

    #add(middle: number): void {
        const error = placeError(middle, this.#interval);
        const x = tidy(middle, error);
        if (!this.breaks.some((other) => Math.abs(other - x) <= 4 * error)) this.breaks.push(x);
    }
}

function peaksOf(u: RealFunction, samples: readonly Sample[]): number[] {
    return samples.slice(2).flatMap((right, index) => {
        const [left = right, middle = right] = [samples[index], samples[index + 1]];
        const [before, after] = [middle.y - left.y, right.y - middle.y];
        const isPeak = before * after < 0 || (after === 0 && before !== 0);
        return isPeak ? [climb(u, left.x, right.x, Math.sign(before))] : [];
    });
}

/** Stellen, an denen u ganze Zahlen erreicht, und seine Hoch- und Tiefstellen */
export function scanLevel(u: RealFunction, interval: Interval): LevelSearch {
    const scanner = new LevelScanner(u, interval);
    const grid = sampleOf(u, interval, SCAN_POINTS);
    const peaks = peaksOf(u, grid);
    const borders = grid.slice(1).flatMap((right, index) => {
        const left = grid[index] ?? right;
        return isKnown(left) === isKnown(right) ? [] : scanner.sampleBorder(left, right);
    });
    const samples = [...grid, ...peaks.map(scanner.sampleAt), ...borders].sort((a, b) => a.x - b.x);
    const sizeOf = ([left, right]: readonly [Sample, Sample]): number =>
        Math.min(Math.abs(left.y), Math.abs(right.y));
    const steps = samples
        .slice(1)
        .map((right, index) => [samples[index] ?? right, right] as const)
        .filter(([left, right]) => isKnown(left) && isKnown(right) && left.y !== right.y)
        // Vor einem Pol liegen die Stufen immer dichter; zu erkennen sind nur die niedrigsten.
        .sort((a, b) => sizeOf(a) - sizeOf(b));
    for (const [left, right] of steps) {
        if (!scanner.isFull) scanner.examine(left, right);
    }
    const { breaks, isBlurred } = scanner;
    return { breaks, isCrowded: scanner.isFull || scanner.isEndless, isBlurred, peaks };
}

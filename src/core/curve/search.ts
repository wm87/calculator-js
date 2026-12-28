import { middleOf, pairsOf, type Enclose, type Extent, type Sample } from './curve.ts';

/** So viele Einschließungen kostet die Suche nach verborgenen Spitzen höchstens. */
export const MAX_ENCLOSURES = 4000;
const MAX_LEVELS = 45;
/** Um Pole gelingt nie eine Einschließung; mehr als ein paar Stichproben helfen dort nicht. */
const MAX_BLIND_LEVELS = 2;
/** Ab hier sind die Abschnitte so schmal, dass Rundungsreste wie Spitzen aussehen können. */
const DEEP_LEVEL = 5;

/** Weniger Halbierungen zeigen nicht, wohin die Werte laufen. */
const MIN_STEPS = 8;

const isDefined = ({ y }: Sample): boolean => !Number.isNaN(y);

export interface SearchOptions {
    readonly enclose: Enclose;
    /** `null`, wenn der Aufwand für diese Stelle nicht mehr reicht */
    readonly decide: (x: number) => number | null;
    /** Ob ein Abschnitt mit diesen Enden und Werten schon ganz zu sehen ist */
    readonly isCovered: (range: Extent, left: Sample, right: Sample) => boolean;
    /** Wo die Gleitkommarechnung versagt, sind auch die Einschließungen zu weit für die Suche. */
    readonly isHopeless: (x: number) => boolean;
    readonly budget: number;
}

/**
 * Sucht, was zwischen den Stützstellen verborgen ist: Kann die Funktion auf einem Abschnitt nach
 * ihrer Einschließung mehr annehmen, als zu sehen ist, wird er halbiert. Alle verdächtigen
 * Abschnitte kommen gleich schnell voran, damit keiner das Budget allein verbraucht.
 */
export function search(start: readonly Sample[], options: SearchOptions): Sample[] {
    const { enclose, decide, isCovered, isHopeless } = options;
    const found = [...start];
    let open = pairsOf(start).filter(([a, b]) => !(isHopeless(a.x) && isHopeless(b.x)));
    let remaining = options.budget;
    const measure: Enclose = (from, to) => {
        remaining -= 1;
        return enclose(from, to);
    };
    /** Ob sich ein Abschnitt halbieren lässt und es sich lohnt */
    const isSuspicious = (left: Sample, right: Sample, x: number, level: number): boolean => {
        if (x <= left.x || x >= right.x) return false;
        const range = measure(left.x, right.x);
        if (range === 'undefined') return false;
        // Zwischen zwei Lücken kann ein schmales Stück des Definitionsbereichs liegen.
        if (!isDefined(left) && !isDefined(right)) return true;
        if (range === null) return level < MAX_BLIND_LEVELS;
        if (isCovered(range, left, right)) return false;
        if (level < DEEP_LEVEL) return true;
        // Ist schon ein einzelner Wert so unsicher, stammt der Verdacht aus der Rundung.
        const own = measure(x, x);
        if (own === null || own === 'undefined') return false;
        return own.high - own.low <= 0.5 * (range.high - range.low);
    };
    for (let level = 0; level < MAX_LEVELS && open.length > 0; level += 1) {
        const next: (readonly [Sample, Sample])[] = [];
        for (const [left, right] of open) {
            if (remaining <= 0) break;
            const x = middleOf(left.x, right.x);
            if (!isSuspicious(left, right, x, level)) continue;
            const y = decide(x);
            if (y === null) continue;
            const middle = { x, y };
            found.push(middle);
            next.push([left, middle], [middle, right]);
        }
        open = next;
    }
    return found.sort((a, b) => a.x - b.x);
}

/**
 * Ob Werte auf dem Weg zu einer Stelle gegen ±∞ gehen. Die Abstände halbieren sich von Wert zu
 * Wert; bei einem endlichen Grenzwert werden die Änderungen dabei immer kleiner.
 */
export function isDiverging(values: readonly number[]): boolean {
    const half = Math.floor(values.length / 2);
    const [first = NaN, middle = NaN, last = NaN] = [values[0], values[half], values.at(-1)];
    if (Math.abs(last) === Infinity) return true;
    if (values.length < MIN_STEPS) return false;
    const change = last - middle;
    const isSteady = values
        .slice(half + 1)
        .every((value, index) => (value - (values[half + index] ?? NaN)) * change >= 0);
    return (
        isSteady &&
        change * (middle - first) > 0 &&
        Math.abs(change) > 0.5 * Math.abs(middle - first) &&
        // Die genaue Rechnung verspricht nur sechs Ziffern.
        Math.abs(change) > 1e-5 * Math.abs(last)
    );
}

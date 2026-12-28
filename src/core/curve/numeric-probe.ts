import { spentSteps, withBudget } from '../budget.ts';
import type { Side } from '../calculus/asymptotics.ts';
import { certainSign, preciseValue, type Formula } from '../calculus/precise.ts';
import { integer, MINUS_ONE, number, sum, ZERO, type Term } from '../calculus/term.ts';
import { guesses, type Value } from '../calculus/value.ts';
import type { Interval } from '../calculus/zeros.ts';
import { fromDecimal, fromNumber, SMALLEST_NORMAL } from '../exact/rational.ts';
import { productOf, sumOf } from '../standard/formula.ts';
import { compareValues, provenOrder, type Bounds, type Place } from './anatomy.ts';
import type { RealFunction, Seams } from './compile.ts';
import {
    approximation,
    finite,
    isApproximate,
    isFinite,
    trendOf,
    UNDEFINED,
    UNKNOWN,
    withoutTerm,
    type Edge,
} from './edges.ts';
import { lossOf, RELIABLE } from './rounding.ts';
import { MEANT_DIGITS, narrow, noiseAt, placeError, tidy } from './scan.ts';
import type { Sign } from './signs.ts';

/** Was die numerische Suche von einer Funktion braucht */
export interface NumericFunction {
    readonly value: RealFunction;
    /** Genaue Rechnung an einer exakt bekannten Stelle */
    readonly valueAt: (x: Value) => Value;
    /** Wert an einer Gleitkommazahl, nur hingeschrieben; `null`, wo das nicht geht */
    readonly formulaAt: (x: number) => Formula | null;
    /**
     * Schranke für den Rundungsfehler von `value`: ∞, wo sie offen ist, etwa neben einer Stufe, und
     * `NaN`, wo die Rechnung den Zahlenbereich verlässt
     */
    readonly errorAt: RealFunction;
    readonly seams: Seams;
}

/** So nah an einer berechneten Stelle kann ein Funktionswert schon auf der anderen Seite liegen. */
const CLEARANCE = 2 ** -44;
/** Verhältnis der Abstände, mit denen sich Proben einer Stelle nähern */
const APPROACH = 8;
/** So viele Proben sollen es sein, auch wo wenig Platz ist; dann liegen sie enger. */
const MIN_PROBES = 10;
/** Kurz vor der Grenze des Zahlenbereichs endet nur die Rechnung, nicht das Wachstum. */
const HUGE = 1e290;
/**
 * So viel genaue Rechnungen darf eine Untersuchung kosten; danach gelten die Gleitkommawerte. Eine
 * dauert meist einige Millisekunden.
 */
const MAX_PRECISE = 600;
/**
 * Schritte, die sie zusammen kosten dürfen. In 1/(1 + x⁵⁹⁸) hat eine einzige Stelle Zahlen mit 30 000
 * Bits, und mit 600 davon dauerte ein Graph zwanzig Sekunden.
 */
const MAX_PRECISE_STEPS = 600_000;
/** Davon für eine einzelne Formel; ob sin(0) und 0 gleich sind, bliebe auch mit mehr Aufwand offen. */
const MAX_FORMULA_STEPS = 60_000;
/** Ein ausgerechneter Bruch mit L Zeichen zählt L²/35 000 Schritte; er dauert etwa fünfmal so lange. */
const REDUCTION = 35_000;

/** Abstand von einigen Gleitkommazahlen, relativ zu ihrer Größe */
const NEIGHBOURS = 2 ** -50;

/** Größere Fehler stammen nicht mehr davon, dass ein Wert für eine Gleitkommazahl zu klein ist. */
const LARGEST_UNDERFLOW = 1e-200;

/** Größter Anteil des Intervalls, den Rundung um eine einzelne Stelle verdecken kann */
const MAX_BLUR = 2 ** -8;
const BLUR_HALVINGS = 30;
/** An so vielen Stellen einer verdeckten Umgebung werden die Gleitkommawerte verglichen. */
const PEEKS = 33;
/** Neben einer vermuteten Stelle, als Anteil der verdeckten Umgebung, wird geprüft. */
const CLOSE = 2 ** -20;
/** So viel stärker als der Verlauf ringsum ändert sich f an einer Stufe. */
const ISOLATED = 16;
/** Vielfache des kleinsten Abstands, in denen ein gerundet verschobener Sprung noch zählt */
const FARTHER = [2 ** 10, 2 ** 18] as const;

export const rounded = (value: number): Value => ({ value, exact: null });

/** Ob ein Wert null ist und nicht nur zu klein für eine Gleitkommazahl wie e^(−10000) */
export const isZeroValue = (height: Value): boolean =>
    height.value === 0 &&
    (height.exact === null ? !isApproximate(height) : certainSign(height.exact) === 0);

/** Ob von einem Wert nur bekannt ist, dass er für eine Gleitkommazahl zu klein ist */
const isLostZero = (height: Value): boolean => height.value === 0 && isApproximate(height);

/** Zahlenwert; sein Term bleibt nur, wo ihn die Gleitkommazahl nicht wiedergibt. */
export const measured = (height: Value): Value => {
    if (isZeroValue(height)) return rounded(0);
    const isLost = height.value === 0 || !Number.isFinite(height.value);
    return isLost ? height : withoutTerm(height);
};

/** Ob zwei Formeln Zeichen für Zeichen gleich sind */
export function isSameFormula(a: Formula, b: Formula): boolean {
    const [first, second] = [a, b].map((formula) =>
        JSON.stringify(formula, (_, part: unknown) =>
            typeof part === 'bigint' ? `${part}` : part,
        ),
    );
    return first === second;
}

/** Ob x schon eine kurze Dezimalzahl ist */
const isShort = (x: number): boolean => Number(x.toPrecision(MEANT_DIGITS)) === x;

/** Dezimalzahlen und Brüche, Vielfache von π oder Wurzeln, die mit `x` gemeint sein können */
function* meantBy(x: number, interval: Bounds): Generator<Term> {
    const { from, to, ends = [] } = interval;
    for (const { exact } of ends) if (exact !== null) yield exact;
    yield* guesses(x);
    const digits = Array.from({ length: MEANT_DIGITS }, (_, index) => index + 1);
    const decimals = digits.map((count) => Number(x.toPrecision(count)));
    for (const place of new Set([0, from, to, ...decimals])) yield number(fromDecimal(place));
}

/** Verhalten auf einer Seite; `error` ist die Unsicherheit eines endlichen Grenzwerts. */
type Approach = readonly [edge: Edge, error: number];

/** Eine Funktion, die sich nur an einzelnen Stellen messen lässt, und was über diese bekannt ist */
export class NumericProbe {
    readonly value: RealFunction;
    /** Fehler der Gleitkommarechnung, wo Auslöschung ihn über das Übliche hebt */
    readonly lossAt: RealFunction;
    readonly interval: Bounds;
    /** Bisheriger Aufwand der genauen Rechnungen */
    #steps = 0;
    readonly #valueAt: NumericFunction['valueAt'];
    readonly #formulaAt: NumericFunction['formulaAt'];
    readonly #errorAt: RealFunction;
    /** Exakte Lage gefundener Stellen, soweit sie sich erraten lässt */
    readonly #exact = new Map<number, Term | null>();
    /** Halbe Breite der Umgebung einzelner Stellen, in der Gleitkommazahlen nicht mehr stimmen */
    readonly #blurs = new Map<number, number>();
    /** Stellen, an denen f einen einzelnen Wert haben kann, der sich nicht bestimmen ließ */
    readonly #unsettled = new Set<number>();
    /** Genau gerechnete Werte nach dem Schlüssel ihrer Stelle */
    readonly #precise = new Map<string, Value>();

    constructor({ value, valueAt, formulaAt, errorAt }: NumericFunction, interval: Bounds) {
        this.value = value;
        this.#valueAt = valueAt;
        this.#formulaAt = formulaAt;
        this.#errorAt = errorAt;
        this.lossAt = lossOf(value, errorAt);
        this.interval = interval;
        for (const { value: end, exact } of interval.ends ?? []) this.#exact.set(end, exact);
    }

    // --- Genaue Rechnung ---

    /** Rechnet mit Formeln, solange der Vorrat reicht, sonst `null` */
    #measure<T>(compute: () => T): T | null {
        const start = spentSteps();
        const steps = Math.min(MAX_FORMULA_STEPS, MAX_PRECISE_STEPS - this.#steps);
        const result = steps > 0 ? withBudget(steps, compute, () => null) : null;
        this.#steps += spentSteps() - start;
        return result;
    }

    /** Bewiesenes Vorzeichen; `null` ohne Formel und wenn der Aufwand nicht reicht */
    #signOf(formulaOf: () => Formula | null): Sign | null {
        return this.#measure(() => {
            const formula = formulaOf();
            return formula === null ? null : certainSign(formula);
        });
    }

    /** Genauer Wert an einer exakt bekannten Stelle; `null`, wenn der Aufwand dafür nicht reicht */
    #calculate(exact: Term, x = preciseValue(exact).value): Value | null {
        const known = this.#precise.get(exact.key);
        if (known !== undefined) return known;
        if (this.#precise.size >= MAX_PRECISE || this.#steps >= MAX_PRECISE_STEPS) return null;
        const start = spentSteps();
        const result = this.#valueAt({ value: x, exact });
        const length = result.exact?.key.length ?? 0;
        this.#steps += spentSteps() - start + length ** 2 / REDUCTION;
        this.#precise.set(exact.key, result);
        return result;
    }

    /**
     * Wert an der Zahl x, wie sie dasteht; genau gerechnet wird, wo Rundung ihn verfälschen kann.
     * `null`, wenn der Aufwand dafür nicht reicht
     */
    #provenAt(x: number, tolerance = RELIABLE * Math.abs(this.value(x))): Value | null {
        const isReliable = this.#errorAt(x) <= (tolerance || 0);
        if (isReliable) return rounded(this.value(x));
        const quick = this.#measure(() => {
            const formula = this.#formulaAt(x);
            return formula === null ? null : preciseValue(formula);
        });
        // Was als Gleitkommazahl null oder ∞ wäre, braucht seinen Term.
        const isEnough =
            quick?.isCertain === true && quick.value !== 0 && Number.isFinite(quick.value);
        if (isEnough) return approximation(quick.value);
        const height = this.#calculate(number(fromNumber(x)), x);
        return height === null || isLostZero(height) ? null : height;
    }

    /** Derselbe Wert, wenn nichts Besseres bleibt, aus der Gleitkommarechnung */
    reliablyAt(x: number, tolerance?: number): Value {
        const value = this.value(x);
        return this.#provenAt(x, tolerance) ?? (value === 0 ? approximation(0) : rounded(value));
    }

    /** Ob f bei x wirklich null ist; auch 1/x³⁶⁵ hat bei 10 die Gleitkommazahl 0. */
    isZeroAt(x: number): boolean {
        const [value, error] = [this.value(x), this.#errorAt(x)];
        if (error === 0 || Math.abs(value) > error) return value === 0;
        const sign = this.#signOf(() => this.#formulaAt(x));
        if (sign !== null) return sign === 0;
        const height = this.#provenAt(x);
        return height !== null && isZeroValue(height);
    }

    /** Verlauf von Stelle zu Stelle nach der genauen Rechnung; `null`, wo sie ihn offen lässt */
    changesBetween(places: readonly number[]): (Sign | null)[] {
        return places.slice(1).map((x, index) => {
            const previous = places[index] ?? x;
            const change = this.value(x) - this.value(previous);
            const error = this.#errorAt(x) + this.#errorAt(previous);
            if (Math.abs(change) > error) return change > 0 ? 1 : -1;
            if (error === 0) return 0;
            return this.#changeOver(previous, x);
        });
    }

    /** Ob sich f bei x als Formel hinschreiben lässt */
    isWrittenAt(x: number): boolean {
        return this.#formulaAt(x) !== null;
    }

    /** Ob der Wert bei x in Rundungsfehlern untergeht */
    isVeiledAt(x: number): boolean {
        return !(Math.abs(this.value(x)) > this.#errorAt(x));
    }

    /**
     * Vorzeichen bei x; wo der Wert in Rundungsfehlern untergeht, entscheidet die Formel. 0 heißt auch,
     * dass es offen bleibt.
     */
    signAt = (x: number): number => {
        const value = this.value(x);
        if (Number.isNaN(value) || !this.isVeiledAt(x)) return Math.sign(value);
        return this.#signOf(() => this.#formulaAt(x)) ?? 0;
    };

    /**
     * Ob f höchstens `reach` neben x null ist, ohne das Vorzeichen zu wechseln. Dann bleibt an der besten
     * Gleitkommazahl nur ein Rest, und wenige Zahlen weiter ist |f| ein Vielfaches davon. Von
     * ((x² − 2)² + 10^(−16))⁶⁰ bleibt dort fast derselbe Wert.
     */
    vanishesNear(x: number, reach: number): boolean {
        const isPossible = [x - reach, x + reach].some((other) => this.#isMultiple(other, x));
        if (!isPossible) return false;
        const lowest = this.#lowestNear(x, reach);
        const step = NEIGHBOURS * Math.abs(lowest);
        return [lowest - step, lowest + step].every((other) => this.#isMultiple(other, lowest));
    }

    /** Ob |f| bei `other` mindestens doppelt so groß ist wie bei x, auch jenseits der Gleitkommazahlen */
    #isMultiple(other: number, x: number): boolean {
        const [large, small] = [Math.abs(this.value(other)), Math.abs(this.value(x))];
        const error = this.#errorAt(other) + 2 * this.#errorAt(x);
        if (Math.abs(large - 2 * small) > error) return large > 2 * small;
        const sign = this.signAt(x);
        const difference = this.#signOf(() => {
            const [own, beside] = [this.#formulaAt(x), this.#formulaAt(other)];
            if (own === null || beside === null) return null;
            const twice = productOf(integer(-2 * sign), own);
            return sumOf(productOf(integer(sign), beside), twice);
        });
        return sign !== 0 && difference !== null && difference >= 0;
    }

    /** Gleitkommazahl höchstens `reach` neben x, an der |f| am kleinsten ist */
    #lowestNear(x: number, reach: number): number {
        const sign = this.signAt(x);
        let [low, best, high] = [x - reach, x, x + reach];
        while (high - low > NEIGHBOURS * Math.abs(best)) {
            const place = best - low > high - best ? (low + best) / 2 : (best + high) / 2;
            const [change = null] = this.changesBetween([best, place]);
            if (change === null) break;
            const [better, worse] = sign * change < 0 ? [place, best] : [best, place];
            if (worse < better) low = worse;
            else high = worse;
            best = better;
        }
        return best;
    }

    #changeOver(from: number, to: number): Sign | null {
        const sign = this.#signOf(() => {
            const [first, last] = [this.#formulaAt(from), this.#formulaAt(to)];
            if (first === null || last === null) return null;
            // Auf einer Stufe steht bei sin(floor(x)) + 1 überall dieselbe Formel.
            return isSameFormula(first, last) ? ZERO : sumOf(last, productOf(MINUS_ONE, first));
        });
        if (sign !== null) return sign;
        // Dass sin²x + cos²x + floor(x) gleich bleibt, zeigen nur die ausgerechneten Terme.
        const [before = null, after = null] = [from, to].map((x) =>
            this.#calculate(number(fromNumber(x)), x),
        );
        if (before === null || after === null) return null;
        if (before.exact !== null && after.exact !== null) {
            return provenOrder(after.exact, before.exact);
        }
        const change = compareValues(after, before);
        // Gerundet sind auch zwei Werte gleich, die sich um 10^(−2000) unterscheiden.
        const isRounded = isApproximate(before) || isApproximate(after);
        return change === 0 && isRounded ? null : change;
    }

    /**
     * Ob der Wert nur als Gleitkommazahl null ist, ohne dass sich etwas aufhebt: (1 − x/2)⁶⁰⁰ ist es
     * bei 1,9 und 1/(1 + x⁶⁰⁰) bei 9.
     */
    isLostAt(x: number): boolean {
        const error = this.#errorAt(x);
        const isUnderflow = this.value(x) === 0 && error > 0 && error < LARGEST_UNDERFLOW;
        return isUnderflow || this.isOverflowAt(x);
    }

    /** Ob f nur null ist, weil ein Nenner überläuft: 0,8^(713x)/(1 + x⁵³⁶) ist bei −3,8 etwa 10^(−49). */
    isOverflowAt(x: number): boolean {
        return this.value(x) === 0 && Number.isNaN(this.#errorAt(x));
    }

    /** Ob f bei x einen Wert hat, auch wenn er zu groß für eine Gleitkommazahl ist */
    isDefinedAt(x: number): boolean {
        if (!Number.isNaN(this.value(x))) return true;
        // Ein Vorzeichen hat nur, was einen Wert hat; der Bruch dazu kann längst zu lang sein.
        const sign = this.#signOf(() => this.#formulaAt(x));
        return sign !== null || !Number.isNaN(this.reliablyAt(x).value);
    }

    /** Ob Rundung bei x verdeckt, auf welcher Stufe f liegt */
    isMisleadingAt(x: number): boolean {
        if (this.#errorAt(x) !== Infinity) return false;
        const [value, precise] = [this.value(x), this.reliablyAt(x)];
        const isUndefined = Number.isNaN(precise.value);
        return isUndefined !== Number.isNaN(value) || compareValues(precise, rounded(value)) !== 0;
    }

    // --- Einzelne Stellen ---

    /** Größenordnung, mit der sich Abstände neben x vergleichen lassen */
    scaleAt(x: number): number {
        return Math.max(Math.abs(x), (this.interval.to - this.interval.from) / 1024);
    }

    /** Dichter neben einer berechneten Stelle sagen Funktionswerte nichts mehr aus. */
    clearanceAt(x: number): number {
        return Math.max(CLEARANCE * this.scaleAt(x), 2 * (this.#blurs.get(x) ?? 0));
    }

    /** Eine berechnete Stelle dicht an einer Grenze des Intervalls ist die Grenze selbst. */
    snap(x: number): number {
        const { from, to } = this.interval;
        return [from, to].find((end) => Math.abs(end - x) <= 8 * this.clearanceAt(end)) ?? x;
    }

    /** Die gemeinte Stelle nahe bei x, etwa 0,5 oder π/4, sonst x selbst */
    settle(x: number, tolerance: number): number {
        const end = this.snap(x);
        if (end !== x) return end;
        const short = tidy(x, tolerance);
        const exact = this.#exactNear(short, tolerance);
        const place = exact === null ? short : preciseValue(exact).value;
        this.#exact.set(place, exact);
        return place;
    }

    isKnownExactly(x: number): boolean {
        return (this.#exact.get(x) ?? null) !== null;
    }

    /** Exakter Wert zu einer berechneten Stelle, höchstens `tolerance` entfernt */
    #exactNear(x: number, tolerance: number): Term | null {
        const known = this.#exact.get(x);
        if (known !== undefined) return known;
        const candidates = isShort(x) ? [number(fromDecimal(x))] : [...guesses(x)];
        const found = candidates.find(
            (candidate) => Math.abs(preciseValue(candidate).value - x) <= tolerance,
        );
        this.#exact.set(x, found ?? null);
        return found ?? null;
    }

    /** Genauer Wert, wenn sich die Stelle exakt angeben lässt; `null` sonst */
    exactHeight(x: number, tolerance = placeError(x, this.interval)): Value | null {
        const exact = this.#exactNear(x, tolerance);
        const height = exact === null ? null : this.#calculate(exact, x);
        return height === null ? null : measured(height);
    }

    heightAt(x: number): Value {
        const height = this.exactHeight(x);
        if (height !== null) return height;
        const value = this.value(x);
        return value === 0 ? measured(this.reliablyAt(x)) : rounded(value);
    }

    // --- Von Rundung verdeckte Stellen ---

    /**
     * Umgebung von x, in der Rundung verdeckt, auf welcher Stufe f liegt: Neben der Null ist cos x in
     * Gleitkomma schon 1 und floor(cos x) damit auch. `null`, wenn dicht neben x schon alles stimmt
     */
    #blurAround(
        x: number,
        isBlurred = (place: number): boolean => this.#errorAt(place) === Infinity,
    ): Interval | null {
        const [below = 0, above = 0] = [-1, 1].map((side) => this.#blurBeside(x, side, isBlurred));
        return below + above > 0 ? { from: x - below, to: x + above } : null;
    }

    #blurBeside(x: number, side: number, isBlurred: (place: number) => boolean): number {
        const isOpen = (step: number): boolean => isBlurred(x + side * step);
        const start = CLEARANCE * this.scaleAt(x);
        const limit = MAX_BLUR * (this.interval.to - this.interval.from);
        let reach = start;
        while (reach <= limit && isOpen(reach)) reach *= 2;
        // Jenseits eines Pols oder des Zahlenbereichs bleibt der Fehler überall offen.
        if (reach === start || reach > limit) return 0;
        return narrow(reach / 2, reach, (_, step) => !isOpen(step), BLUR_HALVINGS)[1];
    }

    /**
     * Stelle in einer verdeckten Umgebung, an der f nach der genauen Rechnung springt oder einen
     * einzelnen Wert hat; ohne eine solche ihre Mitte
     */
    #placeIn(blur: Interval): number {
        const middle = blur.from + (blur.to - blur.from) / 2;
        for (const exact of meantBy(middle, this.interval)) {
            const { value: place } = preciseValue(exact);
            const isInside = place >= blur.from && place <= blur.to;
            if (!isInside || !this.#isSpecial(exact, blur)) continue;
            const end = this.snap(place);
            if (end !== place) return end;
            this.#exact.set(place, exact);
            return place;
        }
        return middle;
    }

    /** So weit änderte sich f über die verdeckte Umgebung, wenn es verliefe wie dicht daneben. */
    #changeAcross({ from, to }: Interval): number {
        const step = (to - from) / 8;
        const beside = [from - step, to + step].map((x, index) =>
            Math.abs(this.value(x) - this.value(x + (index === 0 ? -step : step))),
        );
        return 8 * Math.max(...beside) || 0;
    }

    #isSpecial(exact: Term, { from, to }: Interval): boolean {
        const close = CLOSE * (to - from);
        const [own = NaN, before = NaN, after = NaN] = [0, -close, close].map(
            (step) => this.#calculate(sum(exact, number(fromNumber(step))))?.value,
        );
        const missing = [own, before, after].filter(Number.isNaN);
        if (missing.length > 0) return missing.length < 3;
        const expected = CLOSE * this.#changeAcross({ from, to }) + 2 ** -40 * Math.abs(own);
        const changes = [own - before, after - own, after - before].map(Math.abs);
        return Math.max(...changes) > ISOLATED * expected;
    }

    /** Einzelner Wert, den Rundung neben x verdeckt, wie der von floor(sin x) bei π/2 */
    hiddenNear(x: number): number | null {
        if (this.#errorAt(x) < Infinity) return null;
        const blur = this.#blurAround(x);
        const place = blur === null ? null : this.#cover(blur);
        return place !== null && this.isKnownExactly(place) ? place : null;
    }

    /** Die gemeinte Nullstelle nahe bei x; gerundet kann f daneben schon null sein. */
    settleZero(x: number): number {
        const blur = this.#blurAround(x, (at) => !(Math.abs(this.value(at)) > this.#errorAt(at)));
        const { from, to } = blur ?? { from: x, to: x };
        const place = this.settle(
            from + (to - from) / 2,
            to - from + 4 * placeError(x, this.interval),
        );
        const height = this.isKnownExactly(place) ? this.exactHeight(place) : null;
        return height === null || isZeroValue(height) ? place : x;
    }

    /** Merkt sich, wo neben der Stelle keine Gleitkommawerte zählen. */
    #cover(blur: Interval): number {
        const place = this.#placeIn(blur);
        const { from, to } = this.interval;
        const known = Math.min(Math.max(place, from), to);
        this.#blurs.set(known, Math.max(blur.to - known, known - blur.from));
        return place;
    }

    /** Ob f in einer verdeckten Umgebung schon in Gleitkomma einen anderen Wert annimmt als daneben */
    #isIrregular({ from, to }: Interval): boolean {
        const beside = [from, to].map((x) => this.value(x));
        const size = Math.max(...beside.map(Math.abs));
        const expected = this.#changeAcross({ from, to }) + 2 ** -40 * size;
        const step = (to - from) / PEEKS;
        return Array.from({ length: PEEKS }, (_, index) =>
            this.value(from + (index + 0.5) * step),
        ).some((value) => beside.every((edge) => Math.abs(value - edge) > ISOLATED * expected));
    }

    /**
     * Behält von den gefundenen Sprüngen, was auch die genaue Rechnung bestätigt. An `peaks` und am
     * Rand des Intervalls kann f eine Stufe gerade noch berühren, ohne dass man es den
     * Gleitkommawerten ansieht.
     */
    confirm(breaks: readonly number[], peaks: readonly number[]): number[] {
        const { from, to } = this.interval;
        const touches = [from, ...peaks, to].filter(
            (x) => this.#errorAt(x) === Infinity && this.#blurAround(x) !== null,
        );
        const result = new Set<number>([from, to].filter((end) => this.#isMoved(end)));
        let covered = -Infinity;
        for (const x of [...breaks, ...touches].sort((a, b) => a - b)) {
            if (x <= covered) continue;
            const blur = this.#blurAround(x);
            if (blur === null) {
                if (this.#isGenuineJump(x)) result.add(x);
                continue;
            }
            covered = blur.to;
            const place = this.#cover(blur);
            if (!this.isKnownExactly(place) && this.#isIrregular(blur)) this.#unsettled.add(place);
            if (place >= from && place <= to) result.add(place);
        }
        return [...result].sort((a, b) => a - b);
    }

    /**
     * Ob f an einer Grenze einen anderen Wert hat als an der Gleitkommazahl, die für sie steht:
     * floor(x²) erreicht die 3 bei √3, aber noch nicht bei 1,7320508075688772.
     */
    #isMoved(end: number): boolean {
        const exact = this.isKnownExactly(end) ? this.exactHeight(end) : null;
        if (exact === null) return false;
        const own = { x: end, y: this.value(end) };
        const isDefined = !Number.isNaN(own.y);
        if (Number.isNaN(exact.value) === isDefined) return true;
        const usual = noiseAt(this.value, own) + 2 ** -40 * Math.abs(own.y);
        return Math.abs(exact.value - own.y) > ISOLATED * usual;
    }

    /** Ob f bei x auch nach der genauen Rechnung springt und nicht bloß durch Auslöschung */
    #isGenuineJump(x: number): boolean {
        const nearest = 2 * this.clearanceAt(x);
        const beside = [-nearest, nearest].map((step) => this.value(x + step));
        const [low = NaN, high = NaN] = beside;
        const jump = Math.abs(high - low);
        // An einer Lücke, einem Rand oder einem einzelnen Wert gibt es nichts zu vergleichen.
        const { value: own } = this.heightAt(x);
        if (!(jump > 0) || Number.isNaN(own)) return true;
        if (beside.every((value) => Math.abs(value - own) > ISOLATED * jump)) return true;
        return this.#isJumpBy(jump, x);
    }

    /**
     * Ob sich ein Unterschied von `jump` zwischen beiden Seiten von x genau nachrechnen lässt.
     * Gerundet kann der Sprung etwas verschoben sein; deshalb zählen auch weiter entfernte Stellen.
     */
    #isJumpBy(jump: number, x: number): boolean {
        const nearest = 2 * this.clearanceAt(x);
        return [1, ...FARTHER].some((factor) => {
            const [before = NaN, after = NaN, farther = NaN] = [-1, 1, 3].map(
                (count) => this.reliablyAt(x + count * factor * nearest, 0.001 * jump).value,
            );
            const change = Math.abs(after - before);
            return !(change < 0.01 * jump) && !(change < 2 * Math.abs(farther - after));
        });
    }

    // --- Sprünge und Lücken ---

    #edgeBeside(x: number, side: Side, neighbour: number): Approach {
        const direction = side === 'above' ? 1 : -1;
        const { from, to } = this.interval;
        const room = direction * (neighbour - x) > 0 ? Math.abs(neighbour - x) : (to - from) / 16;
        const clearance = this.clearanceAt(x);
        const ratio = Math.min(APPROACH, Math.max(2, (room / 2 / clearance) ** (1 / MIN_PROBES)));
        const distances: number[] = [];
        for (let step = room / 2; step > clearance; step /= ratio) distances.push(step);
        const values = distances.map((step) => this.value(x + direction * step));
        const isOverflowing = values.some((value) => Math.abs(value) > HUGE);
        while (isOverflowing && Number.isNaN(values.at(-1))) values.pop();
        const last = values.at(-1);
        // Bis zur nächsten Stelle ist kein Platz für eine Aussage.
        if (last === undefined) return [UNKNOWN, 0];
        if (Number.isNaN(last)) {
            // Auch ein zu großer Wert ist einer: Wo e^(x²) überläuft, bleibt nur der Verlauf offen.
            const [far = 0] = distances;
            return [this.isDefinedAt(x + direction * far) ? UNKNOWN : UNDEFINED, 0];
        }
        // Wächst f bis zum Schluss, ist dort ein Pol, sonst endet nur der Zahlenbereich.
        const isGrowing = !(Math.abs(last) < 1.5 * Math.abs(values.at(-2) ?? 0));
        if (Math.abs(last) > HUGE && isGrowing) {
            return [{ type: 'infinite', sign: last > 0 ? 1 : -1 }, 0];
        }
        const start = values.findLastIndex((value) => Number.isNaN(value)) + 1;
        const noise = (index: number): number => {
            const [value = 0, previous = value] = [
                values[start + index],
                values[start + index - 1],
            ];
            // Die Stelle selbst ist nur auf ihre letzten Einheiten genau.
            const distance = distances[start + index] ?? 1;
            const displacement = (Math.abs(x) * 2 ** -50) / distance;
            const shift = Math.abs(value - previous) * displacement;
            const loss = this.lossAt(x + direction * distance);
            return 2 ** -47 * Math.abs(value) + shift + loss;
        };
        const { type, value, error } = trendOf(values.slice(start), noise);
        if (type === 'infinite') return [{ type, sign: value > 0 ? 1 : -1 }, 0];
        if (type !== 'finite') return [UNKNOWN, 0];
        // Neben den Stufen von e^(−x²)·(2 + floor(x)) bei x > 27 ist f nur zu klein für eine Zahl, und
        // 1 − erf(x) wird schon ab 6 dafür gehalten.
        const isTiny = last === 0 || values.every((height) => Math.abs(height) < SMALLEST_NORMAL);
        const isLost = isTiny && !this.isZeroAt(x + direction * (distances.at(-1) ?? 0));
        return [finite(isLost ? approximation(0) : rounded(tidy(value, error))), error];
    }

    /** Grenzwert von außen an einem Ende des Intervalls */
    edgeOutside(x: number): Edge {
        const [edge] = this.#edgeBeside(x, x === this.interval.from ? 'below' : 'above', x);
        return edge;
    }

    /** Grenzwerte, die sich nur um ihre Unsicherheit unterscheiden, sind ohne Sprung derselbe. */
    #reconcile(x: number, below: Approach, above: Approach): readonly [below: Edge, above: Edge] {
        const [[left, leftError], [right, rightError]] = [below, above];
        if (!isFinite(left) || !isFinite(right)) return [left, right];
        const jump = Math.abs(left.value.value - right.value.value);
        const isCertain = jump === 0 || jump > leftError + rightError;
        if (isCertain || this.#isJumpBy(jump, x)) return [left, right];
        const better = leftError <= rightError ? left : right;
        return [better, better];
    }

    examinePlace(x: number, previous: number, next: number): Place {
        const height = this.exactHeight(x, 4 * placeError(x, this.interval));
        const own = height === null || Number.isNaN(height.value) ? null : height;
        const approach = (side: Side, neighbour: number): Approach => {
            const [edge, error] = this.#edgeBeside(x, side, neighbour);
            if (own === null || !isFinite(edge)) return [edge, error];
            const { value: limit } = edge.value;
            if (Math.abs(limit - own.value) <= error) return [finite(own), 0];
            // Verdeckt die Rundung am Wert selbst etwas wie 10⁻¹⁷, tut sie es auch daneben. Null ist
            // die Stufe von floor(x)·√2 dagegen wirklich.
            const isAlsoRounded = isApproximate(own) && limit !== 0;
            return isAlsoRounded ? [finite(approximation(limit)), error] : [edge, error];
        };
        const [below, above] = this.#reconcile(
            x,
            approach('below', previous),
            approach('above', next),
        );
        const isSame =
            isFinite(below) && isFinite(above) && compareValues(below.value, above.value) === 0;
        // Ohne exakte Stelle bleibt offen, ob dort nur ein einzelner Wert fehlt.
        const isUnsettled = height === null && isSame && this.#unsettled.has(x);
        const value = height === null && isSame && !isUnsettled ? below.value : own;
        const isContinuous = isSame && value !== null && compareValues(value, below.value) === 0;
        return {
            x: rounded(x),
            own: value,
            below,
            above,
            isContinuous,
            isUnsettled,
        };
    }
}

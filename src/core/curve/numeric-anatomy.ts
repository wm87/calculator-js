import type { Side } from '../calculus/asymptotics.ts';
import type { Value } from '../calculus/value.ts';
import { TooManyZeros } from '../calculus/zeros.ts';
import {
    compareValues,
    contactOf,
    endsOf,
    type Anatomy,
    type Bounds,
    type Cell,
    type CellSign,
    type Place,
    type ZeroPoint,
} from './anatomy.ts';
import { approximation, isFinite } from './edges.ts';
import { scanLevel } from './levels.ts';
import { NumericCourse } from './numeric-course.ts';
import { isZeroValue, NumericProbe, rounded, type NumericFunction } from './numeric-probe.ts';
import {
    MAX_BREAKS,
    narrow,
    noiseAt,
    placeError,
    PROVEN_BISECTIONS,
    scanBreaks,
    scanSignChanges,
    type BreakSearch,
} from './scan.ts';
import type { Sign } from './signs.ts';

export type { NumericFunction } from './numeric-probe.ts';

/** Abstände der Proben neben einer Stelle, als Anteil des Platzes bis zur nächsten */
const BESIDE = [2 ** -5, 2 ** -12, 2 ** -19] as const;
/** So viel größer als der Verlauf ringsum muss ein Sprung sein. */
const JUMP_FACTOR = 4;

/** Verdeckt Rundung das Vorzeichen auf einem breiteren Bereich, relativ zur Stelle, zählt die Formel. */
const WIDE = 2 ** -30;

class NumericExaminer {
    readonly #probe: NumericProbe;
    readonly #interval: Bounds;
    readonly #breaks: readonly number[];
    readonly #corners: readonly number[];
    /** Ohne Stufenfunktion ist f stetig, wo immer es erklärt ist. */
    readonly #hasSteps: boolean;
    /** Sprünge, Lücken und Pole; steht nach `examine` fest. */
    #places: readonly Place[] = [];

    constructor(plot: NumericFunction, interval: Bounds) {
        this.#probe = new NumericProbe(plot, interval);
        this.#interval = interval;
        const { steps, corners, divisors, levels } = plot.seams;
        this.#hasSteps = steps.length + levels.length > 0;
        // Was im Verlauf untergeht, zeigt sich an den Stufen selbst: x + floor(x)/1000.
        const stairs = levels.map((level) => scanLevel(level, interval));
        const searches = [
            scanBreaks(plot.value, interval),
            ...[...steps.map((step) => scanBreaks(step, interval)), ...stairs].map((search) =>
                this.#keepBroken(search),
            ),
        ];
        const isBlurred = stairs.some((search) => search.isCrowded && search.isBlurred);
        if (isBlurred || searches.some(({ isCrowded }) => isCrowded)) throw new TooManyZeros();
        // Neben einer hebbaren Lücke ist (x² − 1)/(x − 1) unauffällig, und das Raster trifft sie selten.
        const gaps = divisors
            .flatMap((divisor) => scanSignChanges(divisor, interval))
            .map((x) => this.#probe.settle(x, placeError(x, interval)));
        const breaks = this.#withoutDoubles(
            [...searches.flatMap((search) => search.breaks), ...gaps].map((x) =>
                this.#probe.snap(x),
            ),
        );
        if (breaks.length > MAX_BREAKS) throw new TooManyZeros();
        const peaks = stairs.flatMap((search) => search.peaks);
        this.#breaks = this.#probe.confirm(breaks, peaks.length > MAX_BREAKS ? [] : peaks);
        this.#corners = corners
            .flatMap((corner) => scanSignChanges(corner, interval))
            .map((x) => this.#probe.snap(x));
    }

    /** Jede Stelle nur einmal, auch wenn mehrere Suchen sie mit etwas anderer Rundung finden */
    #withoutDoubles(places: readonly number[]): number[] {
        const isNear = (a: number, b: number): boolean =>
            Math.abs(a - b) <= 8 * this.#probe.clearanceAt(b);
        return places
            .filter((x, index) => places.findIndex((other) => isNear(other, x)) === index)
            .sort((a, b) => a - b);
    }

    /** Ein Sprung eines Teils kann im Ganzen verschwinden, wie der von sign(x) in x·sign(x). */
    #keepBroken({ breaks, isCrowded }: BreakSearch): BreakSearch {
        const broken = breaks.filter((x) => this.#isBroken(x));
        // Zu dicht beieinander liegende Sprünge lassen sich nicht mehr einzeln erkennen.
        const isAlone = (x: number): boolean =>
            breaks.every(
                (other) => other === x || Math.abs(other - x) > 16 * this.#probe.clearanceAt(x),
            );
        const isUsual = 2 * broken.filter(isAlone).length >= breaks.filter(isAlone).length;
        return { breaks: broken, isCrowded: isCrowded && isUsual };
    }

    /** Manche zeigen sich erst, wenn dort ein Extremum gesucht wird. */
    examine(): Anatomy {
        const hidden = new Set<number>();
        for (;;) {
            const breaks = [...new Set([...this.#breaks, ...hidden])].sort((a, b) => a - b);
            if (breaks.length > MAX_BREAKS) throw new TooManyZeros();
            const course = new NumericCourse(this.#probe, this.#corners);
            const slopes = this.#divide(breaks, course);
            const found = [...course.hidden, ...this.#findPoles(slopes, course)].filter(
                (x) => !hidden.has(x),
            );
            if (found.length === 0) return this.#assemble(slopes, course);
            for (const x of found) hidden.add(x);
        }
    }

    #divide(breaks: readonly number[], course: NumericCourse): Cell[] {
        const { from, to } = this.#interval;
        this.#places = breaks
            .map((x, index) =>
                this.#probe.examinePlace(x, breaks[index - 1] ?? from, breaks[index + 1] ?? to),
            )
            // Ein steiler, aber stetiger Verlauf ist keine besondere Stelle.
            .filter((place) => !place.isContinuous && !this.#isOnlySteep(place));
        const places = this.#places.map(({ x }) => x);
        const [first, last] = endsOf(this.#interval).map(
            (end) => places.find(({ value }) => value === end.value) ?? end,
        );
        const nodes = [
            ...(first === undefined ? [] : [first]),
            ...places.filter(({ value }) => value > from && value < to),
            ...(last === undefined ? [] : [last]),
        ];
        const cells = nodes
            .slice(1)
            .flatMap((end, index) =>
                course.divide({ from: nodes[index] ?? end, to: end }, (x) => places.includes(x)),
            );
        return cells.map((cell) => (this.#isUnsettled(cell) ? { ...cell, sign: 'open' } : cell));
    }

    /** min(e^x·sin x; x) fällt bei 13π zwischen zwei benachbarten Zahlen von 41 auf 0. */
    #isOnlySteep({ own, below, above }: Place): boolean {
        return !this.#hasSteps && own !== null && isFinite(below) && isFinite(above);
    }

    /** Ohne Grenzwert kann f vor der Stelle beliebig oft schwingen, wie sin(ln x) vor null. */
    #isUnsettled({ sign, from, to }: Cell): boolean {
        const edges = [this.#placeAt(from)?.above, this.#placeAt(to)?.below];
        return sign !== 'undefined' && edges.some((edge) => edge?.type === 'unknown');
    }

    #assemble(slopes: readonly Cell[], course: NumericCourse): Anatomy {
        const isZeroOn = ({ from, to }: Cell): boolean =>
            this.#probe.isZeroAt(from.value + 0.47 * (to.value - from.value));
        const zeroRanges = slopes.filter((cell) => cell.sign === 0 && isZeroOn(cell));
        return {
            places: this.#places,
            zeros: this.#findZeros(slopes, course, zeroRanges),
            zeroRanges,
            slopes,
            bends: [],
            inflections: [],
            heightAt: ({ value }) => this.#heightAt(value, course),
            isKinkAt: ({ value }) => course.kinks.has(value),
            // Dass alles nur auf einem Raster gesucht ist, sagt schon die Kennzeichnung der Funktion.
            open: [],
        };
    }

    #heightAt = (x: number, course: NumericCourse): Value =>
        course.heights.get(x) ?? this.#probe.heightAt(x);

    /** Ob f an der Sprungstelle einer Stufe selbst abreißt */
    #isBroken(x: number): boolean {
        // Neben einem steilen Verlauf ist ein kleiner Sprung erst dicht an der Stelle zu erkennen.
        const steps = [4 * this.#probe.clearanceAt(x), 4 * placeError(x, this.#interval)];
        return steps.some((step) => this.#isBrokenOver(x, step));
    }

    #isBrokenOver(x: number, step: number): boolean {
        const f = this.#probe.value;
        const [a = NaN, b = NaN, c = NaN, d = NaN] = [-2, -1, 1, 2].map((k) => f(x + k * step));
        if (Number.isNaN(b) !== Number.isNaN(c)) return true;
        const usual = Math.abs(a - b) + Math.abs(c - d) + noiseAt(f, { x: x + step, y: c });
        const own = f(x);
        return [c - b, own - b, own - c].some((jump) => Math.abs(jump) > JUMP_FACTOR * usual);
    }

    // --- Nullstellen ---

    #placeAt(x: Value): Place | undefined {
        return this.#places.find((place) => place.x === x);
    }

    /** Grenzwert oder Wert von f am Rand einer Zelle */
    #edgeValue(x: Value, side: Side, course: NumericCourse): number {
        const place = this.#placeAt(x);
        if (place === undefined) return this.#heightAt(x.value, course).value;
        const edge = place[side];
        if (edge.type === 'infinite') return edge.sign * Infinity;
        if (edge.type === 'finite') return edge.value.value;
        const { from, to } = this.#interval;
        return this.#probe.value(x.value + (side === 'above' ? 1 : -1) * 2 ** -30 * (to - from));
    }

    #crossingIn({ sign, from, to }: Cell, course: NumericCourse): Value[] {
        if (sign !== 1 && sign !== -1) return [];
        const { value: f, signAt } = this.#probe;
        // Vom Unterschied beider Funktionen kann schon am Rand der Zelle nur Rundung übrig sein.
        const inset = WIDE * (to.value - from.value);
        const first = this.#edgeValue(from, 'above', course) || signAt(from.value + inset);
        const last = this.#edgeValue(to, 'below', course) || signAt(to.value - inset);
        // Eine steigende Zelle beginnt unter null und endet darüber.
        if (!(sign * first < 0 && sign * last > 0)) return [];
        const [low, high] = narrow(from.value, to.value, (_, x) => sign * f(x) >= 0);
        // Von den beiden letzten Zahlen gilt die mit dem kleineren Wert.
        const best = Math.abs(f(low)) < Math.abs(f(high)) ? low : high;
        const reach = WIDE * this.#probe.scaleAt(best);
        const isVeiled = [low - reach, high + reach].some((x) => this.#probe.isVeiledAt(x));
        const place =
            isVeiled && this.#probe.isWrittenAt(best)
                ? this.#provenCrossing(from.value, to.value, sign)
                : this.#probe.settleZero(best);
        if (place === null) return [];
        const isInside = place > from.value && place < to.value;
        return [rounded(isInside ? place : best)];
    }

    /**
     * Nullstelle nach dem Vorzeichen der Formel: Weit um 2 herum ist (1 − x/2)⁵⁰¹ als Gleitkommazahl
     * null. `null`, wenn auch die Formel einen Bereich offen lässt; jede Stelle darin wäre geraten.
     */
    #provenCrossing(from: number, to: number, sign: Sign): number | null {
        const probe = this.#probe;
        const isReached = (_: number, x: number): boolean => sign * probe.signAt(x) >= 0;
        const isPassed = (_: number, x: number): boolean => sign * probe.signAt(x) > 0;
        const [low, above] = narrow(from, to, isReached, PROVEN_BISECTIONS);
        const [, high] = isPassed(low, above)
            ? [low, above]
            : narrow(low, to, isPassed, PROVEN_BISECTIONS);
        const middle = low + (high - low) / 2;
        const place = probe.settle(middle, high - low + 4 * placeError(middle, this.#interval));
        const isNarrow = high - low <= WIDE * probe.scaleAt(middle);
        return isNarrow || probe.isZeroAt(place) ? place : null;
    }

    /** Wechselt f sein Vorzeichen, ohne kleiner zu werden, liegt dort ein schmaler Pol. */
    #findPoles(slopes: readonly Cell[], course: NumericCourse): number[] {
        const sizeAt = (x: number): number => Math.abs(this.#probe.value(x));
        return slopes
            .flatMap((cell) => this.#crossingIn(cell, course))
            .map(({ value }) => value)
            .filter((x) => {
                const reach = 2 ** -20 * this.#probe.scaleAt(x);
                const beside = Math.min(sizeAt(x - reach), sizeAt(x + reach));
                return sizeAt(x) > beside + noiseAt(this.#probe.value, { x, y: sizeAt(x) });
            });
    }

    #findZeros(
        slopes: readonly Cell[],
        course: NumericCourse,
        zeroRanges: readonly Cell[],
    ): ZeroPoint[] {
        const crossings = slopes.flatMap((cell) => this.#crossingIn(cell, course));
        const nodes = [...slopes.slice(0, 1).map(({ from }) => from), ...slopes.map((c) => c.to)];
        const touches = nodes.filter((x) => {
            const isIncluded = zeroRanges.some(({ from, to }) => from === x || to === x);
            const reach = (course.errors.get(x.value) ?? 0) + this.#probe.clearanceAt(x.value);
            // Neben einem Nulldurchgang ist auch der Knick von min(e^x; sin x) bei −13π fast null.
            const isKnown = crossings.some(({ value }) => Math.abs(value - x.value) <= reach);
            return !isIncluded && !isKnown && this.#isZeroAt(x, course);
        });
        const others = [...nodes, ...crossings];
        return [...crossings, ...touches]
            .toSorted((a, b) => a.value - b.value)
            .map((x) => this.#describeZero(x, others));
    }

    /** Ob f an einem Extremum, Sprung oder Rand null ist und nicht nur beinahe */
    #isZeroAt(x: Value, course: NumericCourse): boolean {
        const place = this.#placeAt(x);
        if (place !== undefined) return place.own !== null && isZeroValue(place.own);
        const height = this.#heightAt(x.value, course);
        if (isZeroValue(height)) return true;
        const reach = course.errors.get(x.value) ?? 0;
        const isZero = reach > 0 && this.#probe.vanishesNear(x.value, reach);
        // Der Rest an der gerundeten Stelle, etwa 10^(−61), ist kein Wert, den f als kleinsten hat.
        if (isZero) course.heights.set(x.value, approximation(0));
        return isZero;
    }

    #signBeside(x: Value, side: Side, others: readonly Value[]): CellSign {
        const direction = side === 'above' ? 1 : -1;
        const { from, to } = this.#interval;
        const room = others
            .map(({ value }) => direction * (value - x.value))
            .filter((distance) => distance > 0)
            .reduce((a, b) => Math.min(a, b), (to - from) / 16);
        const values = BESIDE.map((share) => share * room)
            .filter((step) => step > this.#probe.clearanceAt(x.value))
            .map((step) => this.#probe.value(x.value + direction * step));
        if (values.every(Number.isNaN)) return values.length === 0 ? 'open' : 'undefined';
        const [first = 0] = values.map(Math.sign);
        const isSteady = values.every((value) => Math.sign(value) === first);
        return isSteady && (first === 1 || first === -1) ? first : 'open';
    }

    /** Ob f an einer Nullstelle abreißt; genau am Rand des Intervalls zeigt sich das erst jenseits. */
    #isJump(x: Value, signs: readonly CellSign[]): boolean {
        const place = this.#placeAt(x);
        if (place !== undefined) {
            const edges = [place.below, place.above].filter(isFinite);
            return edges.some(({ value }) => compareValues(value, rounded(0)) !== 0);
        }
        const { from, to } = this.#interval;
        const isEnd = x.value === from || x.value === to;
        if (!isEnd || signs.includes('undefined')) return false;
        const outside = this.#probe.edgeOutside(x.value);
        const size = Math.abs(this.#probe.value((from + to) / 2));
        return isFinite(outside) && compareValues(outside.value, rounded(0), size) !== 0;
    }

    #describeZero(x: Value, others: readonly Value[]): ZeroPoint {
        const signs = (['below', 'above'] as const).map((side) =>
            this.#signBeside(x, side, others),
        );
        const contact = contactOf(signs);
        return {
            x,
            multiplicity: null,
            changesSign: contact === 'crosses',
            contact: this.#isJump(x, signs) ? 'jumps' : contact,
        };
    }
}

/** Untersucht eine Funktion auf einem Raster. Wirft `TooManyZeros` bei zu vielen Stellen. */
export const examineNumerically = (plot: NumericFunction, interval: Bounds): Anatomy =>
    new NumericExaminer(plot, interval).examine();

import { toFunction, valueOf } from '../../../src/core/calculus/numeric.ts';
import type { Interval } from '../../../src/core/calculus/zeros.ts';
import type {
    Discussion,
    Edge,
    Extremum,
    OpenKind,
    RangePart,
    ZeroPoint,
} from '../../../src/core/curve/discussion.ts';
import type { Measured, Reading } from './measured.ts';

/**
 * Prüft jede Aussage einer Kurvendiskussion an dichten Stichproben nach. Die Werte kommen aus einer
 * eigenen Rechnung mit Fehlerschranken; was sich davon nicht unterscheiden lässt, gilt als richtig.
 */

interface Sample extends Reading {
    readonly x: number;
}

const COUNT = 2000;
const GOLDEN = 0.6180339887;
/** Abstände von einer besonderen Stelle, als Anteil des Platzes bis zur nächsten */
const NEAR = [2 ** -6, 2 ** -11, 2 ** -17, 2 ** -24] as const;

export class Oracle {
    readonly problems: string[] = [];
    readonly #f: (x: number) => Sample;
    readonly #discussion: Discussion;
    readonly #interval: Interval;
    /** Alle Stellen, die der Bericht nennt */
    readonly #marks: readonly number[];
    readonly #samples: readonly Sample[];

    constructor(measured: Measured, discussion: Discussion) {
        this.#f = (x) => ({ x, ...measured.at(x) });
        this.#discussion = discussion;
        this.#interval = discussion.interval;
        const { from, to } = this.#interval;
        const { zeros, extrema, inflections, singularities, trends, bends } = discussion;
        const places = [
            ...[...zeros, ...extrema, ...inflections, ...singularities].map(({ x }) => x.value),
            ...[...trends, ...bends].flatMap((section) => [section.from.value, section.to.value]),
        ];
        this.#marks = [...new Set([from, ...places, to])].sort((a, b) => a - b);
        const grid = Array.from({ length: COUNT }, (_, index) => {
            const shift = 0.8 * (((index * GOLDEN) % 1) - 0.5);
            return from + ((to - from) * (index + 0.5 + shift)) / COUNT;
        });
        const beside = this.#marks.flatMap((x) =>
            [-1, 1].flatMap((side) => this.#besides(x, side)),
        );
        this.#samples = [...grid, ...beside]
            .filter((x) => x > from && x < to)
            .sort((a, b) => a - b)
            .map(this.#f)
            // Wo ein Zwischenwert den Zahlenbereich verlässt, weiß die Nachrechnung nichts.
            .filter(({ error }) => error !== Infinity);
    }

    check(): readonly string[] {
        if (this.#discussion.isIncomplete) return [];
        this.#checkZeros();
        this.#checkSingularities();
        this.#checkSections();
        this.#checkExtrema();
        this.#checkInflections();
        this.#checkRange();
        this.#checkGlobalClaims();
        this.#checkHorizon();
        return this.problems;
    }

    /** Größte Entfernung von null im Intervall */
    get #reach(): number {
        return Math.max(Math.abs(this.#interval.from), Math.abs(this.#interval.to));
    }

    #report(message: string): void {
        if (this.problems.length < 8) this.problems.push(message);
    }

    #isOpen(kind: OpenKind): boolean {
        const { open } = this.#discussion;
        return open.includes(kind) || open.includes('singularities');
    }

    /** Stellen dicht neben x, näher als jede andere genannte Stelle */
    #besides(x: number, side: number): number[] {
        const { from, to } = this.#interval;
        const error = 2 ** -40 * Math.max(Math.abs(x), (to - from) * 2 ** -10);
        const room = this.#marks
            .map((mark) => Math.abs(mark - x))
            .filter((distance) => distance > error)
            .reduce((a, b) => Math.min(a, b), Math.min((to - from) / 4, Math.abs(x) || Infinity));
        return NEAR.map((share) => x + side * share * room).filter(
            (place) => Math.abs(place - x) > 16 * error,
        );
    }

    /** Ob a sicher größer ist als b */
    #isAbove = (a: Reading, b: Reading): boolean => a.value - b.value > 8 * (a.error + b.error);

    #isBetweenMarks(from: number, to: number, marks: readonly number[]): boolean {
        const { from: low, to: high } = this.#interval;
        const margin = 1e-9 * Math.max(Math.abs(from), Math.abs(to), (high - low) * 1e-3);
        return marks.some((mark) => mark >= from - margin && mark <= to + margin);
    }

    // --- Nullstellen ---

    #checkZeros(): void {
        const { zeros, zeroRanges, singularities } = this.#discussion;
        for (const zero of zeros) this.#checkZero(zero);
        for (const { from, to } of zeroRanges) {
            const inside = this.#samples.filter(({ x }) => x > from.value && x < to.value);
            const wrong = inside.find(({ value, error }) => !(Math.abs(value) <= 8 * error));
            if (wrong !== undefined) this.#report(`nicht überall null bei ${wrong.x}`);
        }
        const known = [...zeros, ...singularities].map(({ x }) => x.value);
        this.#samples.slice(1).forEach((right, index) => {
            const left = this.#samples[index] ?? right;
            const isCrossing =
                left.value * right.value < 0 &&
                Math.abs(left.value) > 8 * left.error &&
                Math.abs(right.value) > 8 * right.error;
            if (!isCrossing || this.#isBetweenMarks(left.x, right.x, known)) return;
            if (!this.#isOpen('zeros'))
                this.#report(`Nullstelle zwischen ${left.x} und ${right.x}`);
        });
    }

    #checkZero({ x, multiplicity, contact }: ZeroPoint): void {
        const [left, right] = [-1, 1].map((side) => this.#besides(x.value, side).map(this.#f));
        const isKnown = ({ value, error }: Reading): boolean => Math.abs(value) > 8 * error;
        const signs = [left, right].map((side) =>
            (side ?? []).filter((sample) => Number.isNaN(sample.value) || isKnown(sample)),
        );
        const [a, b] = signs.map((side) => Math.sign(side[0]?.value ?? 0));
        if (a === undefined || b === undefined || a === 0 || b === 0) return;
        const isMatching = {
            crosses: a * b < 0,
            touches: a * b > 0,
            ends: Number.isNaN(a) !== Number.isNaN(b),
            alone: Number.isNaN(a) && Number.isNaN(b),
            jumps: true,
            open: true,
        }[contact];
        if (!isMatching) this.#report(`Nullstelle ${x.value} ist nicht „${contact}“`);
        // Der Betrag muss zur Stelle hin kleiner werden, sonst ist dort keine Nullstelle.
        for (const side of contact === 'jumps' ? [] : signs) {
            const sizes = side.map(({ value }) => Math.abs(value));
            const [far = NaN, near = NaN] = [sizes[0], sizes.at(-1)];
            if (sizes.length > 1 && !(near < far) && !Number.isNaN(far)) {
                this.#report(`f(${x.value}) ist nicht null`);
            }
        }
        const sizes = (signs[1] ?? []).map(({ value }) => Math.abs(value));
        const [far = NaN, near = NaN] = sizes.slice(-2);
        const distances = this.#besides(x.value, 1).slice(0, sizes.length).slice(-2);
        const [outer = NaN, inner = NaN] = distances.map((place) => place - x.value);
        const order = Math.log(far / near) / Math.log(outer / inner);
        const isNear = x.value === 0 || outer - x.value < 0.01 * Math.abs(x.value);
        if (multiplicity !== null && isNear && Math.abs(order - multiplicity) > 0.2) {
            this.#report(`Nullstelle ${x.value} hat Ordnung ${order.toFixed(2)}`);
        }
    }

    // --- Lücken und Sprünge ---

    #checkSingularities(): void {
        const { singularities } = this.#discussion;
        for (const { x, below, above, kind, own } of singularities) {
            this.#checkEdge(x.value, -1, below);
            this.#checkEdge(x.value, 1, above);
            const isFinite = below.type === 'finite' && above.type === 'finite';
            const isSame =
                isFinite &&
                Math.abs(below.value.value - above.value.value) <=
                    1e-9 * Math.max(Math.abs(below.value.value), Math.abs(above.value.value));
            if (kind === 'jump' && isSame && own === null) this.#report(`kein Sprung: ${x.value}`);
            if (kind === 'gap' && !isSame) this.#report(`keine hebbare Lücke: ${x.value}`);
        }
        const known = singularities.map(({ x }) => x.value);
        this.#samples.slice(1).forEach((right, index) => {
            const left = this.#samples[index] ?? right;
            if (this.#isBetweenMarks(left.x, right.x, known)) return;
            const isBroken =
                Number.isNaN(left.value) !== Number.isNaN(right.value) ||
                this.#hasJump(left, right);
            if (isBroken && !this.#isOpen('singularities')) {
                this.#report(`Unstetigkeit zwischen ${left.x} und ${right.x}`);
            }
        });
    }

    /** Ob beim Halbieren ein Teil des Unterschieds übrig bleibt */
    #hasJump(left: Sample, right: Sample): boolean {
        const change = Math.abs(right.value - left.value);
        const isResolved = right.x - left.x > 1e-9 * Math.abs(right.x);
        if (!isResolved || !(change > 1e3 * (left.error + right.error))) return false;
        let [low, high] = [left, right];
        let largest = change;
        for (let count = 0; count < 40; count += 1) {
            const middle = this.#f((low.x + high.x) / 2);
            if (Number.isNaN(middle.value)) return true;
            const [before, after] = [middle.value - low.value, high.value - middle.value];
            const isLeft = Math.abs(before) >= Math.abs(after);
            largest = Math.max(largest, Math.abs(before), Math.abs(after));
            if (isLeft) high = middle;
            else low = middle;
        }
        const rest = Math.abs(high.value - low.value);
        return rest > 0.01 * largest && rest > 1e3 * (low.error + high.error);
    }

    #checkEdge(x: number, side: number, edge: Edge): void {
        const beside = this.#besides(x, side).map(this.#f);
        const label = `${side < 0 ? 'links' : 'rechts'} von ${x}`;
        const values = beside.map(({ value }) => value);
        if (edge.type === 'undefined') {
            if (!values.every(Number.isNaN)) this.#report(`${label} gibt es Werte`);
            return;
        }
        if (edge.type === 'unknown') return;
        if (values.some(Number.isNaN)) {
            this.#report(`${label} gibt es keine Werte`);
            return;
        }
        const reliable = beside.filter(
            ({ value, error }) => error <= 1e-3 * Math.abs(value) || value === 0,
        );
        const [first, last] = [reliable[0], reliable.at(-1)];
        if (first === undefined || last === undefined || first === last) return;
        if (edge.type === 'infinite') {
            const isGrowing = edge.sign * (last.value - first.value) > 0 || last.value === Infinity;
            if (!isGrowing) this.#report(`${label} ist f nicht unbeschränkt`);
            return;
        }
        const [far, near] = [first, last].map(({ value }) => Math.abs(value - edge.value.value));
        if (far === undefined || near === undefined) return;
        const noise = 8 * last.error + 1e-6 * Math.max(Math.abs(edge.value.value), far);
        if (!(near <= Math.max(noise, 0.5 * far))) {
            this.#report(`${label} ist der Grenzwert nicht ${edge.value.value}`);
        }
    }

    // --- Verlauf und Krümmung ---

    #checkSections(): void {
        const { trends, bends, isExact } = this.#discussion;
        for (const { from, to, direction } of trends) {
            const inside = this.#inside(from.value, to.value);
            const expected = { rising: 1, falling: -1, constant: 0 }[direction];
            const wrong = inside.slice(1).find((right, index) => {
                const left = inside[index] ?? right;
                if (Number.isNaN(left.value) || Number.isNaN(right.value)) return true;
                if (expected === 0) {
                    return this.#isAbove(left, right) || this.#isAbove(right, left);
                }
                return expected > 0 ? this.#isAbove(left, right) : this.#isAbove(right, left);
            });
            if (wrong !== undefined) this.#report(`${direction} stimmt nicht bei ${wrong.x}`);
        }
        this.#checkCoverage(trends, 'extrema');
        if (!isExact) return;
        for (const { from, to, direction } of bends) {
            this.#checkBend(this.#inside(from.value, to.value), direction);
        }
        this.#checkCoverage(bends, 'inflections');
    }

    #inside(from: number, to: number): Sample[] {
        const margin = 2 ** -36 * Math.max(Math.abs(from), Math.abs(to));
        return this.#samples.filter(({ x }) => x > from + margin && x < to - margin);
    }

    /** Wo f erklärt ist, muss der Bericht etwas über den Verlauf sagen oder die Lücke zugeben. */
    #checkCoverage(
        sections: readonly {
            readonly from: { readonly value: number };
            readonly to: { readonly value: number };
        }[],
        kind: OpenKind,
    ): void {
        if (this.#isOpen(kind)) return;
        const missing = this.#samples.find(
            ({ x, value }) =>
                !Number.isNaN(value) &&
                !sections.some(({ from, to }) => x >= from.value && x <= to.value),
        );
        if (missing !== undefined) this.#report(`keine Aussage (${kind}) bei ${missing.x}`);
    }

    #checkBend(inside: readonly Sample[], direction: 'concave' | 'convex' | 'straight'): void {
        const expected = { convex: 1, concave: -1, straight: 0 }[direction];
        const stride = Math.max(1, Math.floor(inside.length / 200));
        for (let index = stride; index + stride < inside.length; index += stride) {
            const [a, b, c] = [inside[index - stride], inside[index], inside[index + stride]];
            if (a === undefined || b === undefined || c === undefined) return;
            const share = (b.x - a.x) / (c.x - a.x);
            const chord = a.value + share * (c.value - a.value);
            const excess = chord - b.value;
            const noise = 16 * (a.error + b.error + c.error) + 1e-15 * Math.abs(c.value - a.value);
            if (!Number.isFinite(excess) || Math.abs(excess) <= noise) continue;
            if (Math.sign(excess) !== expected) {
                this.#report(`${direction} stimmt nicht bei ${b.x}`);
                return;
            }
        }
    }

    // --- Extrema ---

    #checkExtrema(): void {
        const { extrema, singularities } = this.#discussion;
        const finite = this.#samples.filter(({ value }) => !Number.isNaN(value));
        for (const extremum of extrema) this.#checkExtremum(extremum, finite);
        const known = [...extrema, ...singularities].map(({ x }) => x.value);
        this.#samples.slice(2).forEach((right, index) => {
            const [left, middle] = [this.#samples[index], this.#samples[index + 1]];
            if (left === undefined || middle === undefined) return;
            const isPeak =
                (this.#isAbove(middle, left) && this.#isAbove(middle, right)) ||
                (this.#isAbove(left, middle) && this.#isAbove(right, middle));
            if (!isPeak || this.#isBetweenMarks(left.x, right.x, known)) return;
            if (!this.#isOpen('extrema')) this.#report(`Extremum bei ${middle.x}`);
        });
    }

    #checkExtremum(
        { x, y, kind, isGlobal, isKink, isJump }: Extremum,
        finite: readonly Sample[],
    ): void {
        const sign = kind === 'maximum' ? 1 : -1;
        const beside = [-1, 1].map((side) => this.#besides(x.value, side).map(this.#f));
        const blur = isJump ? 0 : this.#blurAt(x.value);
        const own = { value: y.value, error: 1e-11 * Math.abs(y.value) + blur };
        // Neben einem Sprung kann f steil weiterlaufen; dann zählen nur die nächsten Stellen.
        const compared = isJump ? beside.flatMap((side) => side.slice(-1)) : beside.flat();
        for (const sample of compared) {
            const isHigher = sign > 0 ? this.#isAbove(sample, own) : this.#isAbove(own, sample);
            if (isHigher || Number.isNaN(sample.value)) {
                this.#report(`${kind} ${x.value}: bei ${sample.x} liegt f weiter`);
            }
        }
        if (isGlobal) {
            const better = finite.find((sample) =>
                sign > 0 ? this.#isAbove(sample, own) : this.#isAbove(own, sample),
            );
            if (better !== undefined) this.#report(`${kind} ${x.value} ist nicht absolut`);
        }
        if (isJump) return;
        const slopes = beside.map((side) => {
            const reliable = side.filter(
                ({ value, error }) => 100 * (error + own.error) < Math.abs(value - y.value),
            );
            return reliable.map((sample) =>
                Math.abs((sample.value - y.value) / (sample.x - x.value)),
            );
        });
        const isFlat = slopes.every((side) => {
            const [far, near] = side.slice(-2);
            return far === undefined || near === undefined || near < 0.5 * far;
        });
        const isMeasured = slopes.some((side) => side.length > 1);
        if (isMeasured && isFlat === isKink) {
            this.#report(`${kind} ${x.value} ist ${isKink ? 'kein' : 'ein'} Knick`);
        }
    }

    /** Schon die Rundung von x verschiebt den Wert, an einem steilen Knick auch sichtbar. */
    #blurAt(x: number): number {
        const shift = 2 ** -51 * Math.abs(x);
        const { value } = this.#f(x);
        return Math.max(
            ...[-shift, shift].map((step) => Math.abs(this.#f(x + step).value - value)),
        );
    }

    #checkInflections(): void {
        for (const { x, y, slope, isSaddle } of this.#discussion.inflections) {
            const [before, after] = [-1, 1].map((side) => {
                const [far, middle, near] = this.#besides(x.value, side).map(this.#f);
                if (far === undefined || middle === undefined || near === undefined) return 0;
                const share = (middle.x - near.x) / (far.x - near.x);
                const excess = near.value + share * (far.value - near.value) - middle.value;
                const noise = 16 * (far.error + middle.error + near.error);
                return Math.abs(excess) <= noise ? 0 : Math.sign(excess);
            });
            if (before !== undefined && after !== undefined && before * after > 0) {
                this.#report(`kein Wendepunkt bei ${x.value}`);
            }
            const deviations = this.#besides(x.value, 1).map((place) => {
                const [low, high] = [this.#f(2 * x.value - place), this.#f(place)];
                const measured = (high.value - low.value) / (high.x - low.x);
                const error = (8 * (low.error + high.error)) / (high.x - low.x);
                return Math.max(0, Math.abs(measured - slope.value) - error);
            });
            // Mit kleineren Schritten muss die gemessene Steigung der genannten näher kommen.
            const [far = 0, , near = 0] = deviations;
            if (near > 0.1 * far + 1e-9 * Math.abs(slope.value)) {
                this.#report(`Steigung bei ${x.value} ist nicht ${slope.value}`);
            }
            const own = this.#f(x.value);
            const slack = 8 * own.error + 1e-9 * Math.abs(y.value) + 4 * this.#blurAt(x.value);
            if (Math.abs(own.value - y.value) > slack) {
                this.#report(`Wert bei ${x.value} ist nicht ${y.value}`);
            }
            if (isSaddle && slope.value !== 0) this.#report(`Sattelpunkt ${x.value} mit Steigung`);
        }
    }

    // --- Wertebereich ---

    #checkRange(): void {
        const { range, singularities } = this.#discussion;
        const finite = this.#samples.filter(({ value }) => Number.isFinite(value));
        if (range === null) {
            const [first] = finite;
            if (first !== undefined) this.#report(`bei ${first.x} gibt es einen Wert`);
            return;
        }
        if (!range.isComplete || this.#discussion.open.length > 0) return;
        const size = finite.reduce((largest, { value }) => Math.max(largest, Math.abs(value)), 0);
        const outside = finite.find((sample) =>
            range.parts.every((part) => !contains(part, sample)),
        );
        if (outside !== undefined) {
            this.#report(`Wert ${outside.value} bei ${outside.x} fehlt im Wertebereich`);
        }
        // Einzelne Werte an Sprüngen und an den Rändern treffen die Stichproben nicht.
        const single = [
            ...singularities.map(({ own }) => own?.value ?? NaN),
            ...[this.#interval.from, this.#interval.to].map((x) => this.#f(x).value),
        ];
        for (const part of range.parts) {
            for (const { value } of [part.low, part.high]) {
                if (value === null || !Number.isFinite(value.value)) continue;
                if (single.includes(value.value)) continue;
                const distance = finite.reduce(
                    (least, sample) => Math.min(least, Math.abs(sample.value - value.value)),
                    Infinity,
                );
                if (distance > 0.25 * size) this.#report(`Rand ${value.value} wird nicht erreicht`);
            }
        }
    }

    // --- Eigenschaften des ganzen Terms ---

    #checkGlobalClaims(): void {
        const { symmetry, symmetryCertainty, period, intercept } = this.#discussion;
        const places = Array.from(
            { length: 60 },
            (_, index) => 0.0037 * this.#reach * 1.17 ** index,
        );
        const isMirrored = (sign: -1 | 1): boolean =>
            places.every((x) => {
                const [right, left] = [this.#f(x), this.#f(-x)];
                if (Number.isNaN(right.value) || Number.isNaN(left.value)) {
                    return Number.isNaN(right.value) === Number.isNaN(left.value);
                }
                if (!Number.isFinite(right.value) || !Number.isFinite(left.value)) return true;
                return (
                    Math.abs(left.value - sign * right.value) <=
                    16 * (left.error + right.error) + 1e-13 * Math.abs(right.value)
                );
            });
        if (symmetry !== null && !isMirrored(symmetry === 'even' ? 1 : -1)) {
            this.#report(`nicht ${symmetry}`);
        }
        // Ob ein Gegenbeispiel außerhalb der Stichproben liegt, lässt sich hier nicht sagen.
        if (symmetryCertainty === 'refuted' && (isMirrored(1) || isMirrored(-1))) {
            this.#report('Symmetrie übersehen');
        }
        if (period !== null) {
            const shift = valueOf(period);
            const wrong = this.#samples.find((sample) => {
                const other = this.#f(sample.x + shift);
                const slack =
                    1e3 * (sample.error + other.error + this.#blurAt(sample.x)) +
                    1e-9 * Math.abs(sample.value);
                const isSteep = this.#isBetweenMarks(sample.x - 1e-3, sample.x + 1e-3, this.#marks);
                return !isSteep && slack < Infinity && Math.abs(other.value - sample.value) > slack;
            });
            if (wrong !== undefined) this.#report(`Periode ${shift} stimmt nicht`);
        }
        const start = this.#f(0);
        if (start.error > 0.1 * Math.abs(start.value) && start.value !== 0) return;
        if (start.error === Infinity || start.error === 1) return;
        if ((intercept === null) !== Number.isNaN(start.value)) this.#report('f(0) stimmt nicht');
        else if (intercept !== null && Number.isFinite(start.value)) {
            const slack = 8 * start.error + 1e-12 * Math.abs(start.value);
            if (Math.abs(intercept.value - start.value) > slack) this.#report('f(0) ist anders');
        }
    }

    #checkHorizon(): void {
        const { behaviour, asymptotes } = this.#discussion;
        if (behaviour === null) return;
        for (const [side, edge] of [
            [-1, behaviour.left],
            [1, behaviour.right],
        ] as const) {
            const places = [1.37e2, 1.91e3, 3.7e5, 2.3e9, 4.1e14]
                .map((x) => this.#f(side * x * Math.max(1, this.#reach / 10)))
                .filter(({ error }) => error !== Infinity);
            const known = places.filter(({ value, error }) => error <= 1e-6 * Math.abs(value));
            const label = side < 0 ? '−∞' : '∞';
            const isUndefined = places.slice(-2).every(({ value }) => Number.isNaN(value));
            if (
                places.length === 5 &&
                (edge.type === 'undefined') !== isUndefined &&
                edge.type !== 'unknown'
            ) {
                this.#report(`Verhalten für x → ${label}: ${edge.type}`);
            }
            const [first, last] = [known[0], known.at(-1)];
            if (first === undefined || last === undefined || first === last) continue;
            if (edge.type === 'infinite' && !(edge.sign * last.value > edge.sign * first.value)) {
                if (Number.isFinite(first.value)) this.#report(`Grenzwert für x → ${label}`);
            }
            if (edge.type === 'finite') {
                const [far, near] = [first, last].map(({ value }) =>
                    Math.abs(value - edge.value.value),
                );
                const slack = 1e-6 * Math.max(Math.abs(edge.value.value), Math.abs(first.value));
                if (!((near ?? 0) <= Math.max(slack, 0.8 * (far ?? 0)))) {
                    this.#report(`Grenzwert für x → ${label} ist nicht ${edge.value.value}`);
                }
            }
            for (const { term, side: own } of asymptotes) {
                if (own !== 'both' && (own === 'left') !== side < 0) continue;
                const line = toFunction(term);
                const [far, near] = [first, last].map(({ x, value }) => Math.abs(value - line(x)));
                const slack = 1e-6 * Math.abs(last.value) + 1e-6;
                if (!((near ?? 0) <= Math.max(slack, 0.8 * (far ?? 0)))) {
                    this.#report(`Asymptote für x → ${label}`);
                }
            }
        }
    }
}

function contains({ low, high }: RangePart, { value, error }: Reading): boolean {
    const slack = (end: number): number => 16 * error + 1e-9 * Math.abs(end);
    const isAbove = low.value === null || value >= low.value.value - slack(low.value.value);
    const isBelow = high.value === null || value <= high.value.value + slack(high.value.value);
    return isAbove && isBelow;
}

/** Aussagen des Berichts, die der Nachrechnung widersprechen */
export const problemsOf = (measured: Measured, discussion: Discussion): readonly string[] =>
    new Oracle(measured, discussion).check();

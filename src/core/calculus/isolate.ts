import { affordable, spend, spentSteps } from '../budget.ts';
import {
    absolute,
    add,
    bitLength,
    divide,
    fromNumber,
    isLess,
    multiply,
    negate,
    toNumber,
    type Rational,
} from '../exact/rational.ts';
import { middleOf, shorten } from './bounds.ts';
import { derivativeOf } from './differentiate.ts';
import { provenSign } from './identity.ts';
import { toFunction, type RealFunction } from './numeric.ts';
import { certainSign, certainSignAt, isUndefinedAt, preciseDecimal, valueAt } from './precise.ts';
import { contains, RangeProgram, type Range } from './range.ts';
import { joinHighPowers, withoutHugeFactor } from './search-form.ts';
import { equals, isNumber, number, numberAt, splitPower, subtermsOf, type Term } from './term.ts';
import { insert, provenSignAt, recognize } from './value.ts';
import { MAX_ZEROS, TooManyZeros, zeroAt, type Interval, type Zero } from './zero.ts';

/**
 * Sucht alle Nullstellen eines Terms und beweist dabei, wo keine sind. Auf jedem Teilintervall wird
 * der Wertebereich von f, f′ und f″ eingeschlossen: Enthält der von f die Null nicht, gibt es dort
 * keine Nullstelle, ist f′ überall ungleich null, höchstens eine, ist es f″, höchstens zwei. Sonst
 * wird geteilt. Was offen bleibt, wird genannt.
 */
export interface Isolation {
    readonly zeros: readonly Zero[];
    /** Teilintervalle, in denen weitere Nullstellen liegen können */
    readonly open: readonly Interval[];
    /** Es gibt so viele, dass nur ein Teil davon gesucht wurde. */
    readonly isCrowded: boolean;
}

type Sign = -1 | 0 | 1;

const LARGEST = Number.MAX_VALUE;
/** Schritte je Suche, zusammen rund eine Zehntelsekunde */
const BUDGET = 400_000;
/** Bei vielen Fundstellen darf eine Suche länger dauern, aber höchstens so lange. */
const MAX_BUDGET = 800_000;
/** Anteile am Rest des laufenden Budgets, damit nach der Suche noch etwas zum Prüfen bleibt */
const BUDGET_SHARE = 0.5;
const MAX_BUDGET_SHARE = 0.7;
/** So viele Stellen genügen in einem unbeschränkten Bereich mit unendlich vielen. */
const ENOUGH = 8;
/** Relative Breite, bei der eine Nullstelle für die Anzeige feststeht */
const SETTLED = 2 ** -48;
/** Schmalere Intervalle zu teilen bringt nichts mehr. */
const NARROW = 2 ** -42;
/** Unterhalb dieser Breite lohnt sich die Entwicklung um die Mitte. */
const SHORT = 2 ** -2;
/** Aufwand der Entwicklung im Vergleich zu einer einfachen Auswertung */
const EXPANSION_EFFORT = 20;
/** Unterhalb dieser Breite lohnt sich die Frage nach einer mehrfachen Nullstelle. */
const LOCAL = 2 ** -4;
const MAX_MULTIPLICITY = 7;
/** So viel weiter als an einer einzelnen Stelle darf ein Bereich sein, der nur aus Rundung besteht. */
const BLUR = 4;
/** Ab hier gehen Differenzen großer Zahlen oft in ihrem Überlauf unter; mehr Aufwand hilft nicht. */
const FAR = 2 ** 20;
const MAX_FAR_BOXES = 60;
/** Schwingt f ohne Ende, soll schon der erste zu volle Ring die Suche beenden. */
const MAX_RING_BOXES = 4000;
/** So viele Nullstellen neben einem Pol gelten als Häufung, etwa bei sin(1/x). */
const MAX_CROWDED = 40;
/** Ziffern, mit denen die Lage eines Extremums bestimmt wird; jeder Newton-Schritt verdoppelt sie. */
const EXTREME_DIGITS = [20, 40, 80, 160, 320] as const;
/**
 * Länger soll eine Zahl beim Einsetzen möglichst nicht werden. (3x − 4)⁵⁹⁸ hat an einer beliebigen
 * Gleitkommazahl 60 000 Bits, und mit solchen Zahlen dauert jede Rechnung Millisekunden.
 */
const MAX_INSERTED_BITS = 20_000;
/** Größenordnungen, nach denen der Zahlenstrahl von innen nach außen abgesucht wird */
export const RINGS = [1, 4, 16, 64, 256, 1024, 2 ** 20, 2 ** 60, 2 ** 240, 2 ** 1000] as const;

const signOfNumber = (value: number): Sign => (value > 0 ? 1 : value < 0 ? -1 : 0);
/** Eine 0 kann hier auch für einen Wert stehen, der sich nicht von null trennen lässt. */
const signOfValue = (value: number | null): Sign | null =>
    value === null || value === 0 || Number.isNaN(value) ? null : signOfNumber(value);
/** Vorzeichen, das alle Werte des Bereichs haben; `null`, wenn es verschiedene sind */
const signOfRange = ({ low, high }: Range): Sign | null => {
    if (low > 0) return 1;
    if (high < 0) return -1;
    return low === 0 && high === 0 ? 0 : null;
};

/** Nächste Gleitkommazahl in Richtung ±∞ */
function neighbour(value: number, direction: -1 | 1): number {
    if (value === 0) return direction * Number.MIN_VALUE;
    const step = Math.max(Number.MIN_VALUE, Math.abs(value) * 2 ** -53);
    const next = value + direction * step;
    return next === value ? value + direction * 2 * step : next;
}

const widthOf = ({ from, to }: Interval): number =>
    (to - from) / Math.max(Math.abs(from), Math.abs(to));

interface Effort {
    /** Höchstzahl der Teilintervalle */
    readonly maximum: number;
    /** Ende, an dem ein Pol, ein Rand oder ein Knick liegt */
    readonly node: number | null;
}

/** Größter Betrag eines Exponenten, der eine Zahl ist */
const degreeOf = (term: Term): number =>
    Math.max(
        1,
        ...subtermsOf(term).map((part) => {
            const [, exponent] = splitPower(part);
            return part.isConstant || !isNumber(exponent) ? 1 : Math.abs(toNumber(exponent.value));
        }),
    );

type Outcome = 'open' | 'settled' | readonly Interval[];

class Isolator {
    readonly zeros: Zero[] = [];
    readonly open: Interval[] = [];
    isCrowded = false;
    readonly #term: Term;
    readonly #program: RangeProgram;
    readonly #costOfEvaluation: number;
    /** Höchste Potenz; um so viel länger als x sind Zahlen, in die x eingesetzt ist. */
    readonly #degree: number;
    readonly #derivatives: Term[];
    readonly #signs = new Map<number, Sign | null>();
    /** Zählerstand, bei dem die Suche endet, und wie weit er steigen darf */
    #limit: number;
    readonly #lastLimit: number;

    constructor(equation: Term) {
        const term = withoutHugeFactor(equation);
        const joined = joinHighPowers(term);
        this.#term = term;
        this.#program = new RangeProgram(joined);
        this.#derivatives = [term];
        this.#costOfEvaluation = 2 * new Set(subtermsOf(joined).map(({ key }) => key)).size;
        this.#degree = degreeOf(term);
        this.#limit = spentSteps() + affordable(BUDGET, BUDGET_SHARE);
        this.#lastLimit = spentSteps() + affordable(MAX_BUDGET, MAX_BUDGET_SHARE);
    }

    get isExhausted(): boolean {
        return spentSteps() >= this.#limit;
    }

    /** Prüft eine einzelne Stelle, etwa den Rand eines Abschnitts, auf dem f nicht erklärt ist. */
    searchAround({ value, exact }: Zero): void {
        // Jenseits der Gleitkommazahlen lässt sich hier nichts auswerten.
        if (!Number.isFinite(value)) {
            this.open.push(
                value > 0 ? { from: LARGEST, to: value } : { from: value, to: -LARGEST },
            );
            return;
        }
        const isRepresentable = exact !== null && equals(exact, numberAt(value));
        // Ein Rand wie √2 liegt zwischen zwei Gleitkommazahlen; f = 0 zeigt dort nur sein exakter Wert.
        if (exact !== null && !isRepresentable && provenSignAt(this.#term, exact) === 0) {
            this.#note({ value, exact });
        }
        this.search(
            isRepresentable
                ? { from: value, to: value }
                : { from: neighbour(value, -1), to: neighbour(value, 1) },
            { maximum: Infinity, node: null },
        );
    }

    /**
     * Durchsucht ein Stück des Intervalls. Beginnt es an einem Pol oder Rand, kommt dessen Nähe
     * zuletzt an die Reihe, denn dort können sich unendlich viele Nullstellen häufen.
     */
    search(interval: Interval, { maximum, node }: Effort): void {
        const stack = [interval];
        const known = this.zeros.length;
        const isBackwards = node === interval.from;
        let count = 0;
        for (let box = stack.pop(); box !== undefined; box = stack.pop()) {
            count += 1;
            this.isCrowded ||= node !== null && this.zeros.length - known > MAX_CROWDED;
            const isGivenUp = this.isExhausted || count > maximum || this.isCrowded;
            const outcome = isGivenUp ? 'open' : this.#examine(box);
            if (outcome === 'open') this.open.push(box);
            else if (outcome !== 'settled') {
                stack.push(...(isBackwards ? outcome : outcome.toReversed()));
            }
            if (this.zeros.length > MAX_ZEROS) {
                this.open.push(...stack);
                return;
            }
        }
    }

    /** Solange die Suche etwas findet, darf sie weitergehen. */
    #note(zero: Zero): void {
        this.zeros.push(zero);
        this.#limit = Math.min(this.#limit + 90 * this.#costOfEvaluation, this.#lastLimit);
    }

    // --- Auswertung ---

    #evaluate({ from, to }: Interval, order: number): readonly Range[] | null {
        spend(this.#costOfEvaluation * (order + 1));
        return this.#program.evaluate({ low: from, high: to }, order);
    }

    #derivative(order: number): Term {
        for (let known = this.#derivatives.length; known <= order; known += 1) {
            this.#derivatives.push(derivativeOf(this.#derivatives[known - 1] ?? this.#term));
        }
        return this.#derivatives[order] ?? this.#term;
    }

    /** Bewiesenes Vorzeichen von f; `null`, wo f nicht erklärt oder nicht von null zu trennen ist */
    #signAt(x: number): Sign | null {
        const known = this.#signs.get(x);
        if (known !== undefined) return known;
        const position = Math.max(-LARGEST, Math.min(LARGEST, x));
        const [range] = this.#evaluate({ from: position, to: position }, 0) ?? [];
        const sign =
            range === undefined ? null : (signOfRange(range) ?? this.#carefulSignAt(position));
        this.#signs.set(x, sign);
        return sign;
    }

    /** Vorzeichen mit so vielen Stellen, wie dafür nötig sind */
    #carefulSignAt(x: number): Sign | null {
        const quick = signOfValue(valueAt(this.#term, x, 'quick'));
        if (quick !== null) return quick;
        const { n, d } = fromNumber(x);
        const isLong = this.#degree * (bitLength(n) + bitLength(d)) > MAX_INSERTED_BITS;
        const sign = isLong ? certainSignAt(this.#term, x) : null;
        return sign ?? this.#exactSignAt(x) ?? signOfValue(valueAt(this.#term, x));
    }

    /** Ob dort genau null steht, entscheidet nur der exakte Term. */
    #exactSignAt(x: number): Sign | null {
        if (x !== 0 && (Math.abs(x) <= 1e-15 || Math.abs(x) >= 1e15)) return null;
        spend(20 * this.#costOfEvaluation);
        const exact = insert(this.#term, numberAt(x));
        return exact?.isConstant === true ? certainSign(exact) : null;
    }

    #slopeSignAt(x: number): Sign | null {
        const position = Math.max(-LARGEST, Math.min(LARGEST, x));
        const slope = this.#evaluate({ from: position, to: position }, 1)?.[1];
        const sign = slope === undefined ? null : signOfRange(slope);
        if (sign !== null) return sign;
        return signOfValue(valueAt(this.#derivative(1), position, 'quick'));
    }

    // --- Einzelne Teilintervalle ---

    #examine(box: Interval): Outcome {
        const { from, to } = box;
        const [value] = this.#evaluate(box, 0) ?? [];
        if (value === undefined || !contains(value, 0)) return 'settled';
        if (from === to) return this.#settlePoint(from);
        const isLost = value.low === -Infinity && value.high === Infinity;
        if (isLost && Math.min(Math.abs(from), Math.abs(to)) >= FAR) return 'open';
        const ranges = this.#evaluate(box, 2) ?? [];
        const { isTotal } = this.#program;
        const direct = isTotal ? this.#decide(box, ranges) : null;
        if (direct !== null) return direct;
        if (isTotal && this.#staysAway(box, value, ranges[1])) return 'settled';
        if (isTotal && widthOf(box) <= SHORT) {
            const outcome = this.#decide(box, this.#expand(box) ?? []);
            if (outcome !== null) return outcome;
        }
        const middle = middleOf(from, to);
        const isNarrow = widthOf(box) <= NARROW && !(from < 0 && to > 0);
        if (isTotal && (isNarrow || widthOf(box) <= LOCAL || from === 0 || to === 0)) {
            if (this.#settleMultiple(box)) return 'settled';
        }
        const isDivisible = !isNarrow && middle > from && middle < to;
        if (!isDivisible || Math.abs(from + to) < 1e-290 || this.#isBlurred(box)) {
            this.#noteCrossing(box, isTotal);
            return 'open';
        }
        return [
            { from, to: middle },
            { from: middle, to },
        ];
    }

    /** Entscheidet, wenn einer der Wertebereiche von f, f′ und f″ die Null nicht enthält. */
    #decide(box: Interval, [value, slope, curvature]: readonly Range[]): Outcome | null {
        if (value !== undefined && !contains(value, 0)) return 'settled';
        if (slope !== undefined && !contains(slope, 0)) return this.#cross(box);
        if (curvature === undefined || contains(curvature, 0)) return null;
        return this.#examineBend(box, curvature);
    }

    /**
     * Ob der genaue Wert in der Mitte weiter von null entfernt ist, als f sich im Intervall ändern
     * kann. Das hilft, wo sich f fast aufhebt und der Wertebereich nur noch aus Rundung besteht.
     */
    #staysAway({ from, to }: Interval, value: Range, slope: Range | undefined): boolean {
        if (slope === undefined || !Number.isFinite(to - from)) return false;
        const steepest = Math.max(Math.abs(slope.low), Math.abs(slope.high));
        // Ein Produkt, das unterläuft, ist nicht null.
        const change = steepest * (to - from) * (0.5 + 2 ** -40) + Number.MIN_VALUE;
        if (!(value.high - value.low > 4 * change)) return false;
        const center = valueAt(this.#term, from + (to - from) / 2, 'quick');
        return center !== null && Math.abs(center) * (1 - 2 ** -30) > change;
    }

    /**
     * Ob die Wertebereiche von f und seinen Ableitungen schon an den Rändern so weit sind wie über das
     * ganze Intervall, etwa weil sich 1 − tanh x in Gleitkommazahlen aufhebt oder eˣ darin zu klein
     * oder zu groß ist. Dann bringt auch Teilen keine Entscheidung.
     */
    #isBlurred(box: Interval): boolean {
        const ends = [box.from, box.to].map((x) => ({ from: x, to: x }));
        const isOpenAt = (end: Interval): boolean => {
            const [value] = this.#evaluate(end, 0) ?? [];
            return value !== undefined && contains(value, 0);
        };
        if (!ends.every(isOpenAt)) return false;
        const own = ends.map((end) => this.#evaluate(end, MAX_MULTIPLICITY) ?? []);
        const whole = this.#evaluate(box, MAX_MULTIPLICITY) ?? [];
        return whole.every((range, order) => {
            const there = own.flatMap((ranges) => ranges[order] ?? []);
            const widest = Math.max(...there.map(({ low, high }) => high - low));
            return (
                there.length === ends.length &&
                there.every((end) => contains(end, 0)) &&
                range.high - range.low <= BLUR * widest
            );
        });
    }

    #expand({ from, to }: Interval): readonly Range[] | null {
        spend(EXPANSION_EFFORT * this.#costOfEvaluation);
        return this.#program.expand({ low: from, high: to });
    }

    #settlePoint(x: number): Outcome {
        const sign = this.#signAt(x);
        if (sign === 0) this.#note(zeroAt(numberAt(x)));
        return sign === null ? 'open' : 'settled';
    }

    /** f ist auf dem Intervall streng monoton: Die Vorzeichen der Ränder entscheiden. */
    #cross(box: Interval): Outcome {
        const { from, to } = box;
        const [first, last] = [this.#signAt(from), this.#signAt(to)];
        for (const [sign, end] of [
            [first, from],
            [last, to],
        ] as const) {
            if (sign !== 0) continue;
            this.#note(zeroAt(numberAt(end)));
            return 'settled';
        }
        if (first === null || last === null) {
            const middle = middleOf(from, to);
            const isDivisible = widthOf(box) > NARROW && middle > from && middle < to;
            return isDivisible
                ? [
                      { from, to: middle },
                      { from: middle, to },
                  ]
                : 'open';
        }
        if (first !== last) {
            this.#note(this.#bisect(from, to, last));
            return 'settled';
        }
        return this.#beyondNumbers(box);
    }

    /** Jenseits der größten Gleitkommazahl zählt nur noch der Wertebereich. */
    #beyondNumbers({ from, to }: Interval): Outcome {
        const outside = [
            ...(from === -Infinity ? [{ from, to: -LARGEST }] : []),
            ...(to === Infinity ? [{ from: LARGEST, to }] : []),
        ];
        const isEmpty = outside.every((part) => {
            const [value] = this.#evaluate(part, 0) ?? [];
            return value === undefined || !contains(value, 0);
        });
        return isEmpty ? 'settled' : 'open';
    }

    /** Halbiert bis auf wenige Gleitkommazahlen und nimmt daraus die beste. */
    #bisect(from: number, to: number, last: Sign): Zero {
        const f = toFunction(this.#term);
        const near = this.#narrow(f, from, to, last);
        const { guess } = near;
        let { low, high } = near;
        const zeroNear = (value: number): Zero => ({
            value,
            exact: null,
            enclosure: { low: fromNumber(low), high: fromNumber(high) },
            source: this.#term,
        });
        while (high - low > Math.abs(low) * SETTLED) {
            const middle = middleOf(low, high);
            if (middle <= low || middle >= high) break;
            const sign = this.#signAt(middle);
            if (sign === null || sign === 0) return zeroNear(middle);
            if (sign === last) high = middle;
            else low = middle;
        }
        // Zwischen 0 und der kleinsten Gleitkommazahl liegt keine; weit näher ist dann die Null.
        if (low === 0 && high === Number.MIN_VALUE) return zeroNear(low);
        if (high === 0 && low === -Number.MIN_VALUE) return zeroNear(high);
        const candidates = [guess, low, high].filter((x) => x >= low && x <= high);
        const nearest = candidates.reduce((best, x) =>
            Math.abs(f(x)) < Math.abs(f(best)) ? x : best,
        );
        return zeroNear(nearest);
    }

    /** Gleitkommazahlen finden die Nähe der Nullstelle; bewiesen werden nur die Ränder. */
    #narrow(
        f: RealFunction,
        from: number,
        to: number,
        last: Sign,
    ): { readonly low: number; readonly high: number; readonly guess: number } {
        const [low, high] = [Math.max(-LARGEST, from), Math.min(LARGEST, to)];
        let [left, right] = [low, high];
        for (;;) {
            const middle = middleOf(left, right);
            if (middle <= left || middle >= right) break;
            if (Math.sign(f(middle)) === last) right = middle;
            else left = middle;
        }
        for (const width of [SETTLED / 4, 2 ** -40, 2 ** -24]) {
            const reach = Math.abs(left) * width;
            const [a, b] = [Math.max(low, left - reach), Math.min(high, right + reach)];
            const isEnclosed =
                (a === low || this.#signAt(a) === -last) &&
                (b === high || this.#signAt(b) === last);
            if (isEnclosed) return { low: a, high: b, guess: left };
        }
        return { low, high, guess: left };
    }

    /** f″ hat überall dasselbe Vorzeichen; f hat also höchstens ein Extremum. */
    #examineBend(box: Interval, curvature: Range): Outcome | null {
        const { from, to } = box;
        const direction = curvature.low > 0 ? 1 : -1;
        const [first, last] = [this.#slopeSignAt(from), this.#slopeSignAt(to)];
        if (first === null || last === null) return null;
        if (first === last || first === 0 || last === 0) return this.#cross(box);
        const [before, after] = this.#locateExtremum(from, to, last);
        for (const x of [before, after]) {
            const sign = this.#signAt(x);
            if (sign !== -direction) continue;
            // Der Tiefpunkt liegt unter der Achse: links und rechts davon je eine Nullstelle.
            const halves = [
                { from, to: x },
                { from: x, to },
            ];
            const outcomes = halves.map((half) => this.#cross(half));
            return outcomes.every((outcome) => outcome === 'settled')
                ? 'settled'
                : outcomes.flatMap((outcome, index) =>
                      outcome === 'settled'
                          ? []
                          : outcome === 'open'
                            ? (halves[index] ?? [])
                            : outcome,
                  );
        }
        const [value] = this.#evaluate({ from: before, to: after }, 0) ?? [];
        if (value !== undefined && !contains(value, 0)) return 'settled';
        return this.#examineTouch(box, before, direction, curvature);
    }

    /** Benachbarte Gleitkommazahlen beiderseits der Nullstelle von f′ */
    #locateExtremum(from: number, to: number, last: Sign): readonly [number, number] {
        let [low, high] = [Math.max(-LARGEST, from), Math.min(LARGEST, to)];
        for (;;) {
            const middle = middleOf(low, high);
            if (middle <= low || middle >= high) return [low, high];
            const sign = this.#slopeSignAt(middle);
            if (sign === null || sign === 0) return [middle, middle];
            if (sign === last) high = middle;
            else low = middle;
        }
    }

    /**
     * Am Extremum ist f fast null. Entweder lässt sich eine Berührung exakt beweisen, oder der
     * Extremwert ist mit mehr Stellen von null zu trennen, oder es bleibt offen. Dann ist die Stelle
     * nur vorgemerkt: Der Graph von sin x − 1 − eˣ kommt der Achse beliebig nah und trifft sie nie.
     */
    #examineTouch(box: Interval, x: number, direction: -1 | 1, curvature: Range): Outcome {
        if (this.#proveMultiple(box, x, 2)) return 'settled';
        const extreme = this.#locateExtreme(x, curvature);
        if (extreme === null) {
            this.#note({ value: x, exact: null });
            return 'open';
        }
        if (extreme.sign === direction) return 'settled';
        const outcomes = ([-1, 1] as const).map((side) =>
            this.#crossBeside(box, extreme.place, side, direction),
        );
        return outcomes.includes('open') ? 'open' : 'settled';
    }

    /** Lage des Extremums, auf so viele Ziffern genau, dass das Vorzeichen des Extremwerts feststeht */
    #locateExtreme(
        x: number,
        curvature: Range,
    ): { readonly place: Rational; readonly sign: Sign } | null {
        // Der Extremwert weicht um höchstens f′²/(2·min|f″|) ab; f″/2 steht in `curvature`.
        const least = fromNumber(Math.min(Math.abs(curvature.low), Math.abs(curvature.high)));
        const [slope, bend] = [this.#derivative(1), this.#derivative(2)];
        let place = fromNumber(x);
        for (const digits of EXTREME_DIGITS) {
            const at = (term: Term, count: number): Rational | null =>
                preciseDecimal(term, count, number(place));
            const [value, rest] = [at(this.#term, 12), at(slope, 12)];
            if (value === null || rest === null) return null;
            const size = multiply({ n: absolute(value.n), d: value.d }, least);
            if (isLess(multiply(rest, rest), size)) {
                return { place, sign: value.n > 0n ? 1 : -1 };
            }
            const [rise, turn] = [at(slope, digits), at(bend, digits)];
            if (rise === null || turn === null || turn.n === 0n) return null;
            place = shorten(add(place, negate(divide(rise, turn))), 8 * digits);
        }
        return null;
    }

    /**
     * Neben einem Extremum auf der anderen Seite der Achse liegt links und rechts je eine Nullstelle,
     * sobald f dort zum Vorzeichen seiner Krümmung wechselt. Oft liegen beide näher beieinander als
     * zwei Gleitkommazahlen; unterscheiden lassen sie sich dann nur an ihren Schranken.
     */
    #crossBeside({ from, to }: Interval, place: Rational, side: -1 | 1, direction: Sign): Outcome {
        const [center, end] = [toNumber(place), side < 0 ? from : to];
        let x = neighbour(center, side);
        while (side < 0 ? x > end : x < end) {
            if (this.#signAt(x) === direction) break;
            x += 16 * (x - center);
        }
        x = side < 0 ? Math.max(x, end, -LARGEST) : Math.min(x, end, LARGEST);
        const sign = this.#signAt(x);
        if (sign === 0) this.#note(zeroAt(numberAt(x)));
        if (sign === null) return 'open';
        if (sign !== direction) return sign === 0 || x === end ? 'settled' : 'open';
        let [inner, outer] = [place, fromNumber(x)];
        while (toNumber(inner) !== toNumber(outer)) {
            const middle = multiply(add(inner, outer), { n: 1n, d: 2n });
            const value = preciseDecimal(this.#term, 1, number(middle));
            if (value === null) break;
            if (signOfNumber(Number(value.n)) === direction) outer = middle;
            else inner = middle;
        }
        const [low, high] = side < 0 ? [outer, inner] : [inner, outer];
        const enclosure = { low, high };
        this.#note({ value: toNumber(outer), exact: null, enclosure, source: this.#term });
        return 'settled';
    }

    // --- Mehrfache Nullstellen ---

    /** Sucht die kleinste Ordnung, deren Ableitung nicht verschwindet, und dort die Nullstelle. */
    #settleMultiple(box: Interval): boolean {
        const ends = [box.from, box.to].filter((x) => Number.isFinite(x) && this.#isZeroAt(x));
        for (const x of ends) {
            const exact = numberAt(x);
            if (this.#hasMultiplicity(exact, x, box)) {
                this.#note(zeroAt(exact));
                return true;
            }
        }
        if (ends.length > 0 || widthOf(box) > LOCAL) return false;
        const f = toFunction(this.#term);
        const middle = middleOf(box.from, box.to);
        const size = Math.max(Math.abs(f(box.from)), Math.abs(f(box.to)));
        if (!(Math.abs(f(middle)) <= size)) return false;
        const ranges = this.#evaluate(box, MAX_MULTIPLICITY) ?? [];
        const order = ranges.findIndex((range, index) => index > 2 && !contains(range, 0));
        if (order < 0) return false;
        const x = this.#locateBend(box, order - 1);
        return x !== null && Math.abs(f(x)) <= 1e-6 * size && this.#proveMultiple(box, x, order);
    }

    readonly #isZeroAt = (x: number): boolean => {
        const [value] = this.#evaluate({ from: x, to: x }, 0) ?? [];
        return value !== undefined && contains(value, 0) && this.#signAt(x) === 0;
    };

    /** Nullstelle der Ableitung dieser Ordnung, die auf dem Intervall monoton ist */
    #locateBend(box: Interval, order: number): number | null {
        const signAt = (x: number): Sign | null => {
            const range = this.#evaluate({ from: x, to: x }, order)?.[order];
            return range === undefined ? null : signOfRange(range);
        };
        let { from: low, to: high } = box;
        const last = signAt(high);
        if (last === null || last === 0 || signAt(low) !== -last) return null;
        for (;;) {
            const middle = middleOf(low, high);
            const sign = signAt(middle);
            if (middle <= low || middle >= high || sign === null || sign === 0) return middle;
            if (sign === last) high = middle;
            else low = middle;
        }
    }

    /** Errät den exakten Wert einer mehrfachen Nullstelle und beweist ihn samt Vielfachheit. */
    #proveMultiple(box: Interval, x: number, order: number): boolean {
        spend(200 * this.#costOfEvaluation);
        const zero = recognize(this.#term, { value: x, exact: null });
        if (zero.exact === null || !this.#hasMultiplicity(zero.exact, zero.value, box, order)) {
            return false;
        }
        this.#note(zero);
        return true;
    }

    /**
     * Verschwinden an der Stelle p alle Ableitungen unter der Ordnung k und ist die k-te nirgends
     * null, dann hat f wegen f(x) = f⁽ᵏ⁾(ξ)/k!·(x − p)ᵏ im Intervall nur diese eine Nullstelle.
     */
    #hasMultiplicity(exact: Term, value: number, box: Interval, minimum = 1): boolean {
        const around = {
            from: Math.min(box.from, neighbour(value, -1)),
            to: Math.max(box.to, neighbour(value, 1)),
        };
        // Am Rand des Definitionsbereichs endet auch das Intervall.
        const reach = [around, box].find((candidate) => {
            const ranges = this.#evaluate(candidate, 0);
            return ranges !== null && this.#program.isTotal;
        });
        if (reach === undefined) return false;
        if (reach === box && (value < box.from || value > box.to)) return false;
        const ranges = this.#evaluate(reach, MAX_MULTIPLICITY) ?? [];
        const isPoint = equals(exact, numberAt(value));
        const own = isPoint
            ? { from: value, to: value }
            : { from: neighbour(value, -1), to: neighbour(value, 1) };
        const near = this.#evaluate(own, MAX_MULTIPLICITY) ?? [];
        // Höhere Ableitungen zu vereinfachen dauert lange. Die Ordnung steht schon durch die Schranken
        // fest, und an einer Stelle wie 0 zeigen sie oft auch, was darunter genau null ist.
        const order = near.findIndex((local, index) => index > 0 && !contains(local, 0));
        const range = ranges[order];
        if (order < minimum || range === undefined || contains(range, 0)) return false;
        return near
            .slice(1, order)
            .every(
                (local, index) =>
                    (isPoint && signOfRange(local) === 0) ||
                    vanishesAt(this.#derivative(index + 1), exact),
            );
    }

    /** Merkt eine Stelle vor, an der ein stetiges f das Vorzeichen wechselt. */
    #noteCrossing({ from, to }: Interval, isTotal: boolean): void {
        const [first, last] = [this.#signAt(from), this.#signAt(to)];
        if (first === 0) this.#note(zeroAt(numberAt(from)));
        if (last === 0) this.#note(zeroAt(numberAt(to)));
        if (!isTotal || first === null || last === null || first * last >= 0) return;
        this.#note(this.#bisect(from, to, last));
    }
}

function vanishesAt(term: Term, x: Term): boolean {
    const value = insert(term, x);
    return value?.isConstant === true && provenSign(value) === 0;
}

interface Piece extends Interval {
    /** Benachbarte Knoten, zwischen denen das Stück liegt */
    readonly ends: readonly Zero[];
}

/** Zerlegt das Intervall in Ringe um die Null, jeweils links und rechts davon. */
function ringsOf({ from, to }: Interval, nodes: readonly Zero[]): Piece[][] {
    const limits = [0, ...RINGS, Infinity];
    return limits.slice(1).map((outer, index) => {
        const inner = limits[index] ?? 0;
        const sides = [
            { from: -outer, to: -inner },
            { from: inner, to: outer },
        ];
        return sides.flatMap((side) => {
            const part = { from: Math.max(from, side.from), to: Math.min(to, side.to) };
            const isEmpty = part.from > part.to || (part.from === part.to && from !== to);
            if (isEmpty) return [];
            const stops = nodes
                .map(({ value }) => value)
                .filter((x) => x > part.from && x < part.to);
            const ends = [part.from, ...stops, part.to];
            return ends.slice(1).map((end, k) => {
                // Aus −0 wird 0.
                const piece = { from: (ends[k] ?? end) + 0, to: end + 0 };
                const touching = nodes.filter(
                    ({ value }) => value === piece.from || value === piece.to,
                );
                return { ...piece, ends: touching };
            });
        });
    });
}

/** Stellen, an denen f Pole, Knicke oder Ränder hat; dort wird von vornherein geteilt. */
export interface Partition {
    readonly nodes: readonly Zero[];
    /** Zwischen den Stellen ist f überall oder nirgends erklärt. */
    readonly isComplete: boolean;
}

export const NO_PARTITION: Partition = { nodes: [], isComplete: false };

/** Alle Nullstellen im Intervall und was davon offen bleibt */
export function isolateZeros(
    term: Term,
    interval: Interval,
    { nodes, isComplete }: Partition = NO_PARTITION,
): Isolation {
    const isolator = new Isolator(term);
    const isUnbounded = !Number.isFinite(interval.to - interval.from);
    const sorted = nodes.toSorted((a, b) => a.value - b.value);
    const rings = ringsOf(interval, sorted);
    /** Äußerer Rand des ersten Rings, bis zu dem es schon genug Nullstellen gibt */
    let limit = Infinity;
    for (const [index, ring] of rings.entries()) {
        for (const piece of ring) {
            const isGap = isComplete && isUndefinedWithin(term, piece);
            if (isGap) for (const end of piece.ends) isolator.searchAround(end);
            else {
                isolator.search(
                    { from: piece.from, to: piece.to },
                    { maximum: boxLimitOf(piece, isUnbounded), node: piece.ends[0]?.value ?? null },
                );
            }
        }
        if (isolator.zeros.length > MAX_ZEROS && !isUnbounded) throw new TooManyZeros();
        if (limit === Infinity && isolator.zeros.length >= ENOUGH) limit = RINGS[index] ?? Infinity;
        if (isUnbounded && limit < Infinity && isolator.open.length > 0) {
            return withinRing(isolator, limit, interval);
        }
    }
    return isolator;
}

/**
 * Ob f im Inneren eines Stücks zwischen zwei Knoten nicht erklärt ist. Zwischen benachbarten
 * Gleitkommazahlen zeigt das keine: Neben ln(x − 2) bei 2 kann noch eine Nullstelle liegen.
 */
function isUndefinedWithin(term: Term, { from, to }: Interval): boolean {
    const middle = middleOf(from, to);
    const isInside = from === to || (middle > from && middle < to);
    return isInside && isUndefinedAt(term, middle);
}

function boxLimitOf({ from, to }: Interval, isUnbounded: boolean): number {
    if (Math.min(Math.abs(from), Math.abs(to)) >= FAR) return MAX_FAR_BOXES;
    return isUnbounded ? MAX_RING_BOXES : Infinity;
}

/**
 * Von unendlich vielen Stellen zählen nur die innersten; bis zum angegebenen Rand sind es alle,
 * weiter außen bleibt alles offen.
 */
function withinRing({ zeros, open }: Isolation, limit: number, { from, to }: Interval): Isolation {
    const isNear = (box: Interval): boolean => box.from < limit && box.to > -limit;
    const outside = [
        { from, to: -limit },
        { from: limit, to },
    ].filter((part) => part.from < part.to);
    return {
        zeros: zeros.filter(({ value }) => Math.abs(value) <= limit),
        open: [...open.filter(isNear), ...outside],
        isCrowded: true,
    };
}

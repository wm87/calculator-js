import { SharedMemo, spend } from '../budget.ts';
import {
    BallArithmetic,
    certainBits,
    Imprecise,
    MAX_EXPONENT,
    negateBall,
    ONE_BALL,
    signOf,
    toDouble,
    topOf,
    Undefined,
    Unreachable,
    ZERO_BALL,
    type Ball,
} from '../exact/ball.ts';
import { boundsOf, roundToward, type Bounds } from '../exact/bounds.ts';
import { CalculatorError } from '../errors.ts';
import { formatRational } from '../exact/decimal.ts';
import { bitLength, fromNumber, rational, type Rational } from '../exact/rational.ts';
import { separationOf } from './separation.ts';
import { Ci, fresnelC, fresnelS, Si } from './special-functions.ts';
import type { ConstantName, FunctionName } from './term.ts';

/**
 * Genaue Zahlenwerte konstanter Terme. Gerechnet wird mit bewiesenen Fehlerschranken und so lange
 * mit doppelter Genauigkeit wiederholt, bis die gefragten Ziffern feststehen. Damit überstehen auch
 * Auslöschung und riesige Zwischenwerte die Rechnung.
 *
 * Aus `term.ts` kommen nur Typen: Der exakte Kern fragt hier selbst nach Vorzeichen.
 */

/** Funktionen einer Formel; die letzten drei kennt die Computeralgebra nur als Logarithmen. */
export type FormulaFunction = FunctionName | 'acosh' | 'asinh' | 'atanh';

/** Was sich auswerten lässt. Jeder Term ist eine Formel, aber nicht jede Formel ist gekürzt. */
export type Formula = { readonly key?: string } & (
    | { readonly type: 'constant'; readonly name: ConstantName }
    | { readonly type: 'function'; readonly name: FormulaFunction; readonly argument: Formula }
    | { readonly type: 'number'; readonly value: Rational }
    | { readonly type: 'power'; readonly base: Formula; readonly exponent: Formula }
    | { readonly type: 'product'; readonly factors: readonly Formula[] }
    | { readonly type: 'sum'; readonly terms: readonly Formula[] }
    | { readonly type: 'variable'; readonly name: string }
);

export interface PreciseValue {
    /**
     * Auf double gerundet: ±Infinity über dem Zahlenbereich, 0 darunter. Stehen weniger als 12
     * Ziffern fest, sind nur die sicheren enthalten; `NaN` bei zu wenigen oder ohne Wert.
     */
    readonly value: number;
    /** Ob mindestens 15 geltende Ziffern des wahren Werts feststehen */
    readonly isCertain: boolean;
}

/** `quick` für Kurven und Quadraturen mit Tausenden von Stellen, `full` für einzelne Werte */
export type Effort = 'full' | 'quick';

/** Mantissen der aufeinanderfolgenden Versuche in Bits */
const PRECISIONS = [128, 256, 512, 1024, 2048, 4096] as const;
const QUICK_PRECISIONS = [128, 256, 512] as const;
/** Eine Reihe kostet so viel wie viele Additionen, Produkte und Quadratwurzeln. */
const SERIES_EFFORT = 16;
/** Obergrenze für Teilterme mal Quadrat der Mantisse, damit auch lange Terme schnell antworten */
const MAX_EFFORT = 8 * SERIES_EFFORT * 4096 ** 2;
/** Damit wird der Mittelpunkt auch beim Runden auf 53 Bits die nächste Gleitkommazahl. */
const DOUBLE_BITS = 64;
const FIFTEEN_DIGITS = 51;
/** Mit weniger sicheren Ziffern sagt eine Dezimalzahl zu wenig aus. */
const MIN_DIGITS = 6;
/** So viele zeigt die Anzeige. */
const DISPLAY_DIGITS = 12;
/** Kleinere Beträge sind als Gleitkommazahl null. */
const SMALLEST_EXPONENT = -1080;
/** Kleinere Beträge sind neben den Zwischenwerten, die sie hinterlassen haben, null. */
const NEGLIGIBLE_EXPONENT = -64;
/** Größere Zahlen lassen sich nicht mehr in vertretbarer Zeit als Ziffernfolge schreiben. */
const MAX_WRITTEN_BITS = 100_000;

// --- Auswertung mit fester Genauigkeit -----------------------------------------------------------

type IntegralFunction = 'C' | 'Ci' | 'Ei' | 'S' | 'Si' | 'erf' | 'erfi';

/**
 * Integralfunktionen für Argumente, bei denen ihre Potenzreihe zu lang wäre: Hier genügen die
 * Kettenbrüche in Gleitkomma. Bei den Fresnel-Integralen wächst der Fehler mit dem Winkel.
 */
function approximateIntegral(name: IntegralFunction, argument: Ball): Ball {
    if (certainBits(argument) < FIFTEEN_DIGITS) throw new Imprecise();
    const x = toDouble(argument.m, argument.e);
    // |Ei(x)| < eˣ < 2ˣ für x < −1; auch zu e^(−10⁴⁰⁰) gehört noch ein Exponent.
    if (name === 'Ei' && x < 0) return { m: 0n, r: 1n, e: Math.max(Math.ceil(x), -MAX_EXPONENT) };
    const functions = { C: fresnelC, Ci, S: fresnelS, Si };
    if (!(name in functions) || !Number.isFinite(x)) throw new Unreachable();
    const value = functions[name as keyof typeof functions](x);
    if (Number.isNaN(value)) throw name === 'Ci' && x < 0 ? new Undefined() : new Unreachable();
    // Der Fehler des Arguments wächst mit x; C und S sind aber nie weiter als 1/(π·|x|) von ±½ weg.
    const size = Math.abs(x);
    const units = name === 'C' || name === 'S' ? 1 + Math.min(size, 2 ** 48 / size) : 1;
    const scale = 2 ** 60;
    return {
        m: BigInt(Math.round(value * scale)),
        r: BigInt(Math.ceil(units * 2 ** 12)),
        e: -60,
    };
}

const INTEGRALS: ReadonlySet<string> = new Set(['C', 'Ci', 'Ei', 'S', 'Si', 'erf', 'erfi']);
/** Mit so langen Mantissen dauern auch alle anderen Funktionen und Potenzen Millisekunden. */
const LONG_MANTISSA = 1024;

/** Ob es sich lohnt, den Wert eines Teils auch für andere Terme aufzuheben */
function isLasting(formula: Formula, bits: number): boolean {
    const isIntegral = formula.type === 'function' && INTEGRALS.has(formula.name);
    return (isIntegral || bits >= LONG_MANTISSA) && !containsVariable(formula);
}

/** Wert einer Funktion oder Potenz fester Zahlen oder warum es ihn so nicht gibt */
const fixedParts = new SharedMemo<Ball | Imprecise | Undefined | Unreachable>(400);

/**
 * Ei(1000) hat Tausende von Gliedern und steht beim Zeichnen in jedem Funktionswert; den Sinus von
 * (10³⁰⁰)^π gibt es erst mit 4096 Bits, und jede Zeile zu diesem Winkel braucht die Potenz wieder.
 * Die Glieder zählen hier selbst und deshalb nicht noch einmal am Ende der ganzen Auswertung.
 */
function fixedPart(key: string, bits: number, compute: (own: BallArithmetic) => Ball): Ball {
    const outcome = fixedParts.recall(`${bits} ${key}`, () => {
        const arithmetic = new BallArithmetic(bits);
        try {
            return compute(arithmetic);
        } catch (error) {
            if (error instanceof Imprecise) return error;
            if (error instanceof Undefined || error instanceof Unreachable) return error;
            throw error;
        } finally {
            spend(arithmetic.seriesSteps);
        }
    });
    if (outcome instanceof Error) throw outcome;
    return outcome;
}

/** Gleiche Teile erkennt ein Term an seinem Schlüssel, eine rohe Formel nur am selben Objekt. */
const identityOf = (formula: Formula): Formula | string => formula.key ?? formula;

const isCostly = ({ type }: Formula): boolean => type === 'function' || type === 'power';

class Evaluator {
    readonly #arithmetic: BallArithmetic;
    /** Wert der Variablen */
    readonly #x: Ball | null;
    readonly #known = new Map<Formula | string, Ball>();

    constructor(arithmetic: BallArithmetic, x: Ball | null = null) {
        this.#arithmetic = arithmetic;
        this.#x = x;
    }

    /** Jede Funktion wird nur einmal berechnet: In cot(cot(…)) steht jedes Argument doppelt. */
    evaluate(formula: Formula): Ball {
        if (!isCostly(formula)) return this.#compute(formula);
        const identity = identityOf(formula);
        const known = this.#known.get(identity);
        if (known !== undefined) return known;
        const { key } = formula;
        const { bits } = this.#arithmetic;
        const result =
            key !== undefined && isLasting(formula, bits)
                ? fixedPart(key, bits, (own) => new Evaluator(own).#compute(formula))
                : this.#compute(formula);
        this.#known.set(identity, result);
        return result;
    }

    #compute(formula: Formula): Ball {
        const arithmetic = this.#arithmetic;
        switch (formula.type) {
            case 'number':
                return arithmetic.fromRational(formula.value);
            case 'constant':
                if (formula.name === 'π') return arithmetic.pi;
                return formula.name === 'e' ? arithmetic.exp(ONE_BALL) : arithmetic.gamma;
            case 'variable':
                if (this.#x === null) throw new Undefined();
                return this.#x;
            case 'sum':
                return formula.terms.reduce<Ball>(
                    (total, part) => arithmetic.add(total, this.evaluate(part)),
                    ZERO_BALL,
                );
            case 'product':
                return formula.factors.reduce<Ball>(
                    (result, part) => arithmetic.multiply(result, this.evaluate(part)),
                    ONE_BALL,
                );
            case 'power':
                return this.#power(formula.base, formula.exponent);
            case 'function':
                return this.#function(formula.name, this.evaluate(formula.argument));
        }
    }

    #power(base: Formula, exponent: Formula): Ball {
        const arithmetic = this.#arithmetic;
        const y = this.evaluate(exponent);
        if (base.type === 'constant' && base.name === 'e') return arithmetic.exp(y);
        const x = this.evaluate(base);
        const isZeroBase = signOf(x) === 0;
        // Mit x im Exponenten ist uᵛ nur für positive u erklärt, auch wo v gerade ganzzahlig ist.
        const isGeneral = this.#x !== null && containsVariable(exponent);
        if (isZeroBase && !isGeneral) {
            const sign = signOf(y);
            if (sign === null) throw new Imprecise();
            if (sign === 1) return ZERO_BALL;
            throw new Undefined();
        }
        if (exponent.type === 'number' && exponent.value.d === 2n) {
            return arithmetic.integerPower(arithmetic.squareRoot(x), exponent.value.n);
        }
        const isWhole = exponent.type === 'number' && exponent.value.d === 1n;
        const whole = isWhole ? exponent.value.n : isGeneral ? null : wholeValue(y);
        if (whole !== null) return arithmetic.integerPower(x, whole);
        // Eine negative Basis hat hier nur dann keine Potenz, wenn der Exponent sicher nicht ganz ist.
        const isOpen = !isGeneral && exponent.type !== 'number' && enclosesWhole(y);
        if (isOpen && signOf(x) === -1) throw new Imprecise();
        return arithmetic.exp(arithmetic.multiply(y, arithmetic.ln(x)));
    }

    #function(name: FormulaFunction, x: Ball): Ball {
        const arithmetic = this.#arithmetic;
        switch (name) {
            case 'abs':
                return arithmetic.absolute(x);
            case 'ln':
                return arithmetic.ln(x);
            case 'sin':
                return arithmetic.wave(x).sine;
            case 'cos':
                return arithmetic.wave(x).cosine;
            case 'tan': {
                const { sine, cosine } = arithmetic.wave(x);
                return arithmetic.divide(sine, cosine);
            }
            case 'asin':
                return arithmetic.asin(x);
            case 'acos':
                return arithmetic.acos(x);
            case 'atan':
                return arithmetic.atan(x);
            case 'sinh':
                return arithmetic.hyperbolic(x, -1);
            case 'cosh':
                return arithmetic.hyperbolic(x, 1);
            case 'tanh':
                return arithmetic.tanh(x);
            case 'asinh':
                return arithmetic.asinh(x);
            case 'acosh':
                return arithmetic.acosh(x);
            case 'atanh':
                return arithmetic.atanh(x);
            default:
                return this.#integral(name, x);
        }
    }

    #integral(name: IntegralFunction, x: Ball): Ball {
        const arithmetic = this.#arithmetic;
        try {
            switch (name) {
                case 'erf':
                    return arithmetic.errorFunction(x, -1);
                case 'erfi':
                    return arithmetic.errorFunction(x, 1);
                case 'Ei':
                    return arithmetic.Ei(x);
                case 'Ci':
                    return arithmetic.Ci(x);
                case 'Si':
                    return arithmetic.Si(x);
                default:
                    return arithmetic.fresnel(x, name === 'C' ? 'C' : 'S');
            }
        } catch (error) {
            if (error instanceof Unreachable) return approximateIntegral(name, x);
            throw error;
        }
    }
}

function containsVariable(formula: Formula): boolean {
    switch (formula.type) {
        case 'variable':
            return true;
        case 'sum':
            return formula.terms.some(containsVariable);
        case 'product':
            return formula.factors.some(containsVariable);
        case 'power':
            return containsVariable(formula.base) || containsVariable(formula.exponent);
        case 'function':
            return containsVariable(formula.argument);
        default:
            return false;
    }
}

/** Ob eine ganze Zahl innerhalb der Fehlerschranke liegt */
const enclosesWhole = ({ m, r, e }: Ball): boolean =>
    e >= 0 || ((m + r) >> BigInt(-e)) << BigInt(-e) >= m - r;

/** Ganze Zahl, wenn der Wert ohne jeden Fehler eine ist */
function wholeValue({ m, r, e }: Ball): bigint | null {
    if (r !== 0n || e > MAX_WRITTEN_BITS) return null;
    if (e >= 0) return m << BigInt(e);
    const whole = m >> BigInt(-e);
    return whole << BigInt(-e) === m ? whole : null;
}

// --- Steigern der Genauigkeit --------------------------------------------------------------------

/**
 * `undefined`: beweisbar ohne reellen Wert; `unreachable`: Zwischenwerte sind selbst hier zu groß;
 * `undecided`: auch mit der höchsten Genauigkeit offen
 */
type Outcome = Ball | 'undecided' | 'undefined' | 'unreachable';

/** Rechenaufwand einer Auswertung; mehrfach vorkommende Funktionen zählen nur einmal. */
function effortOf(formula: Formula, seen = new Set<Formula | string>()): number {
    if (isCostly(formula)) {
        const identity = identityOf(formula);
        if (seen.has(identity)) return 0;
        seen.add(identity);
    }
    const total = (own: number, parts: readonly Formula[]): number =>
        parts.reduce((effort, part) => effort + effortOf(part, seen), own);
    switch (formula.type) {
        case 'sum':
            return total(1, formula.terms);
        case 'product':
            return total(1, formula.factors);
        case 'power': {
            const { base, exponent } = formula;
            const isShort = exponent.type === 'number' && exponent.value.d <= 2n;
            return total(isShort ? 1 : SERIES_EFFORT, [base, exponent]);
        }
        case 'function':
            return total(SERIES_EFFORT, [formula.argument]);
        default:
            return 1;
    }
}

/** Schritte einer Auswertung: Mit der Mantisse wachsen die Reihen und die Kosten jedes Glieds. */
const stepsOf = (effort: number, bits: number): number =>
    Math.ceil(effort * (1 + 2 * (bits / 512) ** 2));

/** Auswertung mit fester Genauigkeit; `null`, wenn sie dafür nicht reicht */
function attempt(
    formula: Formula,
    effort: number,
    bits: number,
    x: Formula | null,
): Outcome | null {
    spend(stepsOf(effort, bits));
    const arithmetic = new BallArithmetic(bits);
    const compute = (): Outcome | null => {
        try {
            const position = x === null ? null : new Evaluator(arithmetic).evaluate(x);
            return new Evaluator(arithmetic, position).evaluate(formula);
        } catch (error) {
            if (error instanceof Imprecise) return null;
            if (error instanceof Undefined) return 'undefined';
            if (error instanceof Unreachable) return 'unreachable';
            throw error;
        }
    };
    const outcome = compute();
    spend(arithmetic.seriesSteps);
    return outcome;
}

const isBall = (outcome: Outcome | null): outcome is Ball =>
    outcome !== null && typeof outcome === 'object';

/** Verdoppelt die Genauigkeit, bis `isSettled` zufrieden ist oder mehr Aufwand nicht mehr hilft. */
function refine(
    formula: Formula,
    isSettled: (ball: Ball) => boolean,
    x: Formula | null = null,
    precisions: readonly number[] = PRECISIONS,
): Outcome {
    const effort = effortOf(formula);
    let best: Ball | null = null;
    for (const bits of precisions) {
        if (bits > PRECISIONS[0] && effort * bits ** 2 > MAX_EFFORT) break;
        const outcome = attempt(formula, effort, bits, x);
        if (outcome === null) continue;
        if (!isBall(outcome) || isSettled(outcome)) return outcome;
        // Begrenzt ein Gleitkommawert die Genauigkeit, bringen weitere Stellen nichts.
        if (best !== null && errorExponent(outcome) > errorExponent(best) - 8) break;
        best = outcome;
    }
    return best ?? 'undecided';
}

const errorExponent = ({ r, e }: Ball): number => e + bitLength(r);

/** Dieselben Konstanten werden beim Umformen und Anzeigen immer wieder gefragt. */
const MAX_REMEMBERED = 4000;

function remember<T>(compute: (formula: Formula) => T): (formula: Formula) => T {
    const memo = new SharedMemo<T>(MAX_REMEMBERED);
    return (formula) => {
        const { key } = formula;
        return key === undefined ? compute(formula) : memo.recall(key, () => compute(formula));
    };
}

// --- Abfragen ------------------------------------------------------------------------------------

const isSettledDouble = (ball: Ball, smallest: number): boolean =>
    certainBits(ball) >= DOUBLE_BITS || topOf(ball) < smallest;

/**
 * Gleitkommawert, der in der Anzeige nur sichere Ziffern hat; −0 gibt es nicht. Als null gilt nur,
 * was beweisbar unter 2^smallest liegt: Hinter einem Rundungsrest kann sonst jede Zahl stecken.
 */
function doubleOf(ball: Ball, smallest: number): number {
    const value = toDouble(ball.m, ball.e) || 0;
    const digits = Math.floor((certainBits(ball) - 1) * Math.log10(2));
    if (digits >= DISPLAY_DIGITS) return value;
    if (digits >= MIN_DIGITS) return Number(value.toPrecision(digits));
    return topOf(ball) < smallest ? 0 : NaN;
}

/** Wert mit so vielen Ziffern, dass die Gleitkommazahl feststeht, soweit sie zu haben sind */
const evaluate = remember((term) =>
    refine(term, (ball) => isSettledDouble(ball, SMALLEST_EXPONENT)),
);

/** Auf double gerundeter Wert; `isCertain`, wenn mindestens 15 geltende Ziffern feststehen. */
export function preciseValue(term: Formula): PreciseValue {
    const outcome = evaluate(term);
    if (!isBall(outcome)) return { value: NaN, isCertain: false };
    return {
        value: doubleOf(outcome, SMALLEST_EXPONENT),
        isCertain: certainBits(outcome) >= FIFTEEN_DIGITS,
    };
}

/** Bewiesene Schranken des Werts; `null`, wenn er sich nicht bestimmen lässt oder es keinen gibt */
export function enclosureOf(term: Formula): Bounds | null {
    if (term.type === 'number') return boundsOf(term.value);
    const outcome = evaluate(term);
    if (!isBall(outcome)) return null;
    const { m, r, e } = outcome;
    return { low: roundToward(m - r, e, false), high: roundToward(m + r, e, true) };
}

/** `open`: mit diesen Genauigkeiten nicht zu entscheiden; `none`: ohne Wert, auch mit höheren */
type SignSearch = -1 | 0 | 1 | 'none' | 'open';

const signWithin = (precisions: readonly number[]): ((term: Formula) => SignSearch) =>
    remember((term) => {
        let separation: number | null = null;
        const provenSign = (ball: Ball): -1 | 0 | 1 | null => {
            const sign = signOf(ball);
            if (sign !== null) return sign;
            separation ??= separationOf(term);
            return topOf(ball) < separation ? 0 : null;
        };
        const outcome = refine(term, (ball) => provenSign(ball) !== null, null, precisions);
        if (isBall(outcome)) return provenSign(outcome) ?? 'open';
        return outcome === 'undecided' ? 'open' : 'none';
    });

const quickSign = signWithin(QUICK_PRECISIONS);
const lateSign = signWithin(PRECISIONS.slice(QUICK_PRECISIONS.length));

/** Längere Brüche werden auch für ein Vorzeichen nicht ausgerechnet. */
const MAX_EXACT_BITS = 1_000_000;
/** So viele Bits einer Zahl kosten ungefähr einen Schritt. */
const BITS_PER_STEP = 1000;

/** Bruch eines Terms aus Zahlen und ganzen Potenzen, nicht gekürzt; `null` für alles andere */
function fractionOf(term: Formula): Rational | null {
    const within = (n: bigint, d: bigint): Rational | null => {
        const size = bitLength(n) + bitLength(d);
        spend(Math.ceil(size / BITS_PER_STEP));
        return size > MAX_EXACT_BITS ? null : { n, d };
    };
    const combine = (
        parts: readonly Formula[],
        join: (a: Rational, b: Rational) => Rational | null,
    ): Rational | null => {
        let result: Rational | null = null;
        for (const part of parts) {
            const next = fractionOf(part);
            if (next === null) return null;
            result = result === null ? next : join(result, next);
            if (result === null) return null;
        }
        return result;
    };
    switch (term.type) {
        case 'number':
            return term.value;
        case 'product':
            return combine(term.factors, (a, b) => within(a.n * b.n, a.d * b.d));
        case 'sum':
            return combine(term.terms, (a, b) =>
                a.d === b.d ? within(a.n + b.n, a.d) : within(a.n * b.d + b.n * a.d, a.d * b.d),
            );
        case 'power': {
            const { exponent } = term;
            const base = exponent.type === 'number' ? fractionOf(term.base) : null;
            if (base === null || exponent.type !== 'number' || exponent.value.d !== 1n) return null;
            const isInverse = exponent.value.n < 0n;
            const size = isInverse ? -exponent.value.n : exponent.value.n;
            const length = (bitLength(base.n) + bitLength(base.d)) * Number(size);
            if (length > MAX_EXACT_BITS || (isInverse && base.n === 0n)) return null;
            const [n, d] = [base.n ** size, base.d ** size];
            if (!isInverse) return within(n, d);
            return n < 0n ? within(-d, -n) : within(d, n);
        }
        default:
            return null;
    }
}

/** 1,0001^10000 − 1,0001·1,0001^9999: Näherungen allein beweisen die Null hier nie. */
const exactSign = remember((term): -1 | 0 | 1 | null => {
    const fraction = fractionOf(term);
    if (fraction === null) return null;
    return fraction.n > 0n ? 1 : fraction.n < 0n ? -1 : 0;
});

/**
 * Bewiesenes Vorzeichen; `null`, wenn der Wert bis zur Höchstpräzision nicht von 0 zu trennen ist.
 * Bei algebraischen Zahlen wie √2·√3 − √6 steht irgendwann auch die Null fest.
 */
export function certainSign(term: Formula, effort: Effort = 'full'): -1 | 0 | 1 | null {
    if (term.type === 'number') return term.value.n > 0n ? 1 : term.value.n < 0n ? -1 : 0;
    const quick = quickSign(term);
    if (typeof quick === 'number') return quick;
    if (quick === 'none' || effort === 'quick') return null;
    const exact = exactSign(term);
    const sign = exact ?? lateSign(term);
    return typeof sign === 'number' ? sign : null;
}

/** Rechnet an der Stelle x; an ±∞ gibt es keinen Funktionswert. */
function refineAt(
    term: Formula,
    x: number,
    isSettled: (ball: Ball) => boolean,
    precisions?: readonly number[],
): Outcome {
    if (!Number.isFinite(x)) return 'undecided';
    return refine(term, isSettled, { type: 'number', value: fromNumber(x) }, precisions);
}

/** Bewiesenes Vorzeichen an der Stelle x, auch für winzige Werte wie e^(−10⁶); sonst `null` */
export function certainSignAt(term: Formula, x: number): -1 | 0 | 1 | null {
    const outcome = refineAt(term, x, (ball) => signOf(ball) !== null);
    return isBall(outcome) ? signOf(outcome) : null;
}

/** Dasselbe an einer Stelle, die genauer angegeben ist als mit einer Gleitkommazahl */
export function certainSignNear(term: Formula, x: Formula): -1 | 0 | 1 | null {
    const outcome = refine(term, (ball) => signOf(ball) !== null, x);
    return isBall(outcome) ? signOf(outcome) : null;
}

/** Ob der Term beweisbar keinen reellen Wert hat, etwa ln(1 − √2) */
export const isUndefined = (term: Formula): boolean => refine(term, () => true) === 'undefined';

/** Ob die Funktion an der Stelle x beweisbar keinen reellen Wert hat */
export const isUndefinedAt = (term: Formula, x: number): boolean =>
    refineAt(term, x, () => true) === 'undefined';

/** Ob schon ein Zwischenwert zu groß für diese Rechnung ist, etwa bei e^(e^100) */
export const isUnreachable = (term: Formula): boolean => refine(term, () => true) === 'unreachable';

/** Meldung, wenn Auslöschung alle Ziffern verdeckt oder ein Nenner nicht von null zu trennen ist */
export const undecidable = (): CalculatorError =>
    new CalculatorError('undecided', 'Der Wert lässt sich nicht genau genug bestimmen');

function outcomeAt(term: Formula, x: number, effort: Effort): Outcome {
    const isQuick = effort === 'quick';
    return refineAt(
        term,
        x,
        (ball) => isSettledDouble(ball, isQuick ? NEGLIGIBLE_EXPONENT : SMALLEST_EXPONENT),
        isQuick ? QUICK_PRECISIONS : PRECISIONS,
    );
}

/**
 * Wert an der Stelle x, auch wo Zwischenwerte den Bereich der Gleitkommazahlen verlassen: ±Infinity
 * nur bei zu großem Ergebnis, `NaN` außerhalb des Definitionsbereichs und wo Auslöschung den Wert
 * verdeckt, `null`, wo selbst diese Rechnung überläuft. Was sich bis auf 2⁻⁶⁴ aufhebt, gilt als
 * null; mit `quick` endet die Rechnung schon dort.
 */
export function valueAt(term: Formula, x: number, effort: Effort = 'full'): number | null {
    const outcome = outcomeAt(term, x, effort);
    if (outcome === 'unreachable') return null;
    return isBall(outcome) ? doubleOf(outcome, NEGLIGIBLE_EXPONENT) : NaN;
}

/**
 * Wie `valueAt`, aber für Stichproben: `NaN` heißt beweisbar nicht definiert, ±Infinity, dass der
 * Wert zu groß ist oder sich nicht bestimmen lässt.
 */
export function sampleAt(term: Formula, x: number, effort: Effort): number {
    const outcome = outcomeAt(term, x, effort);
    if (outcome === 'undefined') return NaN;
    const value = isBall(outcome) ? doubleOf(outcome, NEGLIGIBLE_EXPONENT) : NaN;
    return Number.isNaN(value) ? Infinity : value;
}

/** Größte ganze Zahl, die den Wert nicht übersteigt; `null`, wenn sie nicht feststeht */
export function certainFloor(term: Formula): bigint | null {
    if (term.type === 'number') {
        const { n, d } = term.value;
        return n >= 0n ? n / d : -((d - n - 1n) / d);
    }
    const floors = ({ m, r, e }: Ball): readonly bigint[] =>
        e > MAX_WRITTEN_BITS
            ? []
            : [m - r, m + r].map((end) => (e >= 0 ? end << BigInt(e) : end >> BigInt(-e)));
    const isSettled = (ball: Ball): boolean => {
        const [low, high] = floors(ball);
        return low === high;
    };
    const outcome = refine(term, isSettled);
    return isBall(outcome) && isSettled(outcome) ? (floors(outcome)[0] ?? null) : null;
}

const toRational = (m: bigint, e: number): Rational =>
    e >= 0 ? rational(m << BigInt(e)) : rational(m, 1n << BigInt(-e));

/**
 * Bruch, der auf `digits` Ziffern gerundet genau wie der wahre Wert aussieht, auch über dem Bereich
 * der Gleitkommazahlen; `null`, wenn so viele Ziffern nicht zu haben sind. `x` wird für die Variable
 * eingesetzt, ohne den Term dabei auszurechnen.
 */
export function preciseDecimal(
    term: Formula,
    digits: number,
    x: Formula | null = null,
): Rational | null {
    if (term.type === 'number') return term.value;
    const bits = Math.ceil(digits * Math.log2(10)) + 1;
    const isWritable = (ball: Ball): boolean =>
        Math.abs(ball.e) <= MAX_WRITTEN_BITS && certainBits(ball) >= bits;
    const outcome = refine(
        term,
        (ball) => {
            if (Math.abs(ball.e) > MAX_WRITTEN_BITS) return true;
            if (!isWritable(ball)) return false;
            const [low, high] = [ball.m - ball.r, ball.m + ball.r].map((end) =>
                formatRational(toRational(end, ball.e), digits),
            );
            return low === high;
        },
        x,
    );
    return isBall(outcome) && isWritable(outcome) ? toRational(outcome.m, outcome.e) : null;
}

/** Ob zwei Formeln beweisbar verschiedene Werte haben; geprüft wird nur mit einfachem Aufwand. */
export function areDistinct(a: Formula, b: Formula): boolean {
    const [x = null, y = null] = [a, b].map((formula) =>
        attempt(formula, effortOf(formula), PRECISIONS[1], null),
    );
    if (!isBall(x) || !isBall(y)) return false;
    const sign = signOf(new BallArithmetic(PRECISIONS[1]).add(x, negateBall(y)));
    return sign === 1 || sign === -1;
}

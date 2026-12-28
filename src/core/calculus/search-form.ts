import { CalculatorError } from '../errors.ts';
import { isLess, toNumber } from '../exact/rational.ts';
import { splitCommonFactor } from './rewrite.ts';
import { magnitudeOf } from './scaled.ts';
import {
    factorsOf,
    isNumber,
    negate,
    number,
    power,
    product,
    splitPower,
    sum,
    type NumberTerm,
    type Term,
} from './term.ts';

/**
 * Formen einer Gleichung mit denselben Nullstellen, an deren Wertebereichen mehr zu sehen ist. Zum
 * Umformen und Anzeigen taugen sie nicht.
 */

/** Kleinere Potenzen ändern sich auf einem Abschnitt nicht so stark, dass es darauf ankäme. */
const HIGH_EXPONENT = 16;

/** Summanden mit hohen Potenzen derselben Basis */
interface Family {
    readonly base: Term;
    readonly parts: readonly Term[];
    /** Kleinster Exponent; die Potenz damit steckt in jedem Summanden. */
    readonly least: NumberTerm;
}

interface HighPower {
    readonly base: Term;
    readonly exponent: NumberTerm;
}

function highPowerOf(part: Term): HighPower | null {
    for (const factor of factorsOf(part)) {
        const [base, exponent] = splitPower(factor);
        const isHigh = isNumber(exponent) && Math.abs(toNumber(exponent.value)) >= HIGH_EXPONENT;
        if (!base.isConstant && isHigh) return { base, exponent };
    }
    return null;
}

/** Die umgestellte Form oder der Term selbst, wenn eine Zahl darin zu lang würde */
function unlessTooLong(term: Term, rearrange: () => Term): Term {
    try {
        return rearrange();
    } catch (error) {
        if (error instanceof CalculatorError) return term;
        throw error;
    }
}

/** Zieht auch vor die Summe, was ihre Summanden sonst noch gemeinsam haben. */
function factorOut(term: Term): Term {
    const split = term.type === 'sum' ? splitCommonFactor(term) : null;
    if (split === null) return joinHighPowers(term);
    return product(power(split.factor, split.count), factorOut(split.rest));
}

function joinFamily({ base, parts, least }: Family): Term {
    if (parts.length < 2) return sum(...parts);
    const inverse = power(base, negate(least));
    const rest = sum(...parts.map((part) => product(part, inverse)));
    return product(power(base, least), factorOut(rest));
}

/**
 * Derselbe Term; hohe Potenzen, die in mehreren Summanden stehen, sind darin ausgeklammert:
 * u⁴⁸⁰ − 2·u⁴⁷⁹ + 2 wird zu u⁴⁷⁹·(u − 2) + 2. Der Wertebereich einer Differenz weiß nicht, dass sich
 * beide Potenzen gemeinsam ändern: Erst auf Abschnitten von weniger als einem 480stel der Größe von u
 * wäre das Vorzeichen zu sehen, und davon gibt es Hunderte. Am Produkt zeigt es sich sofort.
 */
export function joinHighPowers(term: Term): Term {
    if (term.type !== 'sum') return term;
    const families = new Map<string, Family>();
    const others: Term[] = [];
    for (const part of term.terms) {
        const high = highPowerOf(part);
        if (high === null) {
            others.push(part);
            continue;
        }
        const { base, exponent } = high;
        const known = families.get(base.key) ?? { base, parts: [], least: exponent };
        const least = isLess(exponent.value, known.least.value) ? exponent : known.least;
        families.set(base.key, { base, parts: [...known.parts, part], least });
    }
    if ([...families.values()].every(({ parts }) => parts.length < 2)) return term;
    return unlessTooLong(term, () => sum(...others, ...[...families.values()].map(joinFamily)));
}

/** Zweierlogarithmus, ab dem ein Produkt mit dem Summanden leicht aus dem Zahlenbereich läuft */
const HUGE_BITS = 300;

/** Größe eines Terms, wo in Summen ihre Konstante den Ton angibt, als Zweierlogarithmus */
function sizeOf(term: Term): number {
    if (term.isConstant) return magnitudeOf(term);
    switch (term.type) {
        case 'sum': {
            const constant = term.terms.find(({ isConstant }) => isConstant);
            return constant === undefined ? 0 : magnitudeOf(constant);
        }
        case 'product':
            return term.factors.reduce((total, factor) => total + sizeOf(factor), 0);
        case 'power':
            return isNumber(term.exponent) ? sizeOf(term.base) * toNumber(term.exponent.value) : 0;
        default:
            return 0;
    }
}

/**
 * Teilt alle Summanden durch dieselbe Zahl, wenn keiner in der Nähe gewöhnlicher Zahlen liegt. Ohne
 * die Nenner von u²⁴⁰/(1 + u²²⁸) − x mit u = (x − 6)/5 steht in einem davon ((x − 6)²²⁸ + 5²²⁸)², und
 * jeder Wertebereich liefe über. Ist nur ein Summand riesig wie (5x − 6)²⁰⁰⁰ neben 1, liegen die
 * Nullstellen dort, wo er es nicht ist.
 */
export function withoutHugeFactor(term: Term): Term {
    if (term.type !== 'sum') return term;
    const sizes = term.terms.map(sizeOf);
    const isAlike = sizes.every((size) => size > 0) || sizes.every((size) => size < 0);
    const nearest = sizes.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a), Infinity);
    const bits = Math.round(nearest);
    if (!isAlike || !Number.isFinite(bits) || Math.abs(bits) <= HUGE_BITS) return term;
    const size = 1n << BigInt(Math.abs(bits));
    const factor = number(bits > 0 ? { n: 1n, d: size } : { n: size, d: 1n });
    return unlessTooLong(term, () => sum(...term.terms.map((part) => product(factor, part))));
}

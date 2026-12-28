import { boundsOver } from '../enclosure.ts';
import { coefficientsOf } from '../polynomials.ts';
import { RangeProgram, type Range } from '../range.ts';
import {
    call,
    exp,
    factorsOf,
    HALF,
    hasSpecialFunction,
    integer,
    isFunction,
    isInteger,
    isNegative,
    isNumber,
    isOne,
    mapChildren,
    negate,
    ONE,
    power,
    product,
    quotient,
    splitConstant,
    splitPower,
    subtract,
    sum,
    termsOf,
    TWO,
    X,
    type PowerTerm,
    type Term,
} from '../term.ts';

/** Schranken für die Werte eines Terms, aus der Intervallrechnung */

/** Bereich der Werte zwischen zwei Stellen; `null`, wenn es dort keinen bekannten gibt */
export type Bounds = (a: number, b: number) => Range | null;

function commonPart(a: Range | null, b: Range | null): Range | null {
    if (a === null || b === null) return a ?? b;
    const [low, high] = [Math.max(a.low, b.low), Math.min(a.high, b.high)];
    return low <= high ? { low, high } : a;
}

/**
 * 1 ± erf(u) ist nirgends größer als 2·e^(±u·|u|). Als Summe gerechnet bliebe dort, wo es
 * verschwindet, nur der Rundungsfehler neben 1.
 */
function tailOf(term: Term): Term | null {
    const [first, second, ...others] = termsOf(term).toSorted(
        (a, b) => Number(b.isConstant) - Number(a.isConstant),
    );
    if (first?.isConstant !== true || second === undefined || others.length > 0) return null;
    const [factor, step] = splitConstant(second);
    const sign = quotient(factor, first);
    if (!isFunction(step, 'erf') || !(isOne(sign) || isOne(negate(sign)))) return null;
    const u = step.argument;
    return product(TWO, first, exp(product(sign, u, call('abs', u))));
}

/**
 * Funktion, deren Betrag nirgends kleiner ist und in der solche Faktoren abklingen; `null`, wenn es
 * keine gibt
 */
function majorantOf(term: Term): Term | null {
    const factors = factorsOf(term).flatMap((factor) =>
        isFunction(factor, 'abs') ? factorsOf(factor.argument) : [factor],
    );
    const tails = factors.map((factor) => {
        const [base, exponent] = splitPower(factor);
        const tail = isNumber(exponent) && !isNegative(exponent) ? tailOf(base) : null;
        return tail === null ? null : power(tail, exponent);
    });
    return tails.some((tail) => tail !== null)
        ? product(...factors.map((factor, index) => tails[index] ?? factor))
        : null;
}

/** Funktionen wie erf kennt nur die Rechnung mit Wertebereichen. */
function boundsOf(term: Term): Bounds {
    if (!hasSpecialFunction(term)) return (low, high) => boundsOver(term, { low, high });
    const program = new RangeProgram(term);
    return (low, high) => program.evaluate({ low, high }, 0)?.[0] ?? null;
}

const sizeOf = ({ low, high }: Range): number => Math.max(-low, high);

/** Schranken für die Schreibweise, in der der Term vorliegt */
export function toBounds(term: Term): Bounds {
    const own = [boundsOf(term)];
    const majorant = majorantOf(term);
    if (majorant !== null) {
        const bounds = boundsOf(majorant);
        own.push((low, high) => {
            const range = bounds(low, high);
            return range && { low: -sizeOf(range), high: sizeOf(range) };
        });
    }
    return (a, b) => {
        const [low, high] = [Math.min(a, b), Math.max(a, b)];
        return own.map((bounds) => bounds(low, high)).reduce(commonPart, null);
    };
}

/** Schranke für |f| zwischen zwei Stellen; `null`, wenn es keine endliche gibt */
export type Limit = (a: number, b: number) => number | null;

export const toLimit = (bounds: Bounds): Limit => {
    return (a, b) => {
        const range = bounds(a, b);
        const limit = range === null ? Infinity : sizeOf(range);
        return Number.isFinite(limit) ? limit : null;
    };
};

/**
 * Quadratische Ergänzung in allen Teiltermen. Mit nur noch einem x statt zweien ist die Schranke
 * für x² − 2000x + 1000001 scharf.
 */
function completeSquares(term: Term): Term {
    if (term.type !== 'sum') return mapChildren(term, completeSquares);
    const coefficients = coefficientsOf(term);
    const [c, b, a] = coefficients ?? [];
    if (coefficients?.length !== 3 || a === undefined || b === undefined || c === undefined) {
        return mapChildren(term, completeSquares);
    }
    const center = negate(quotient(product(HALF, b), a));
    const lowest = subtract(c, product(a, power(center, TWO)));
    return sum(product(a, power(subtract(X, center), TWO)), lowest);
}

/** Nenner mit mehreren Gliedern */
const isDivisor = (term: Term): term is PowerTerm =>
    term.type === 'power' &&
    term.base.type === 'sum' &&
    !term.base.isConstant &&
    isNumber(term.exponent) &&
    isNegative(term.exponent);

const basesOf = (term: Term): readonly string[] =>
    termsOf(term)
        .flatMap(factorsOf)
        .filter((factor) => !factor.isConstant)
        .map((factor) => splitPower(factor)[0].key);

const isEven = (exponent: Term): boolean => isInteger(exponent) && exponent.value.n % 2n === 0n;

/** Vorzeichen im ganzen Bereich; 0, wenn es wechselt oder nicht feststeht */
type Sign = -1 | 0 | 1;
type SignOf = (base: Term) => Sign;

/**
 * Zerlegt ein Produkt v aus Potenzen in ±wⁿ; `null`, wenn das nicht überall gälte. Ist n nicht ganz,
 * dürfen v und w ihr Vorzeichen nicht wechseln: x ist für negative x nicht √(x²), sondern −√(x²).
 */
function rootOf(v: Term, n: Term, signOf: SignOf): readonly [sign: Term, w: Term] | null {
    const signs: Term[] = [];
    const roots = factorsOf(v).map((factor) => {
        const [base, exponent] = splitPower(factor);
        const root = quotient(exponent, n);
        // Mit gebrochenem oder veränderlichem Exponenten ist die Basis nirgends negativ.
        if (base.isConstant || !isInteger(exponent)) return power(base, root);
        if (!isInteger(root)) return null;
        if (isInteger(n) || (isEven(root) && isEven(exponent))) return power(base, root);
        const sign = signOf(base);
        if (sign === 0) return null;
        signs.push(integer(isEven(exponent) ? 1 : sign));
        return power(product(integer(sign), base), root);
    });
    return roots.every((root) => root !== null) ? [product(...signs), product(...roots)] : null;
}

/** v·(b₁ + b₂ + …)^(−n) als ±(b₁/w + b₂/w + …)^(−n) mit wⁿ = ±v */
function divideInto({ base, exponent }: PowerTerm, part: Term, signOf: SignOf): Term | null {
    const [factor, v] = splitConstant(part);
    const root = rootOf(v, negate(exponent), signOf);
    if (root === null) return null;
    const [sign, w] = root;
    const divisor = sum(...termsOf(base).map((summand) => quotient(summand, w)));
    return product(sign, factor, power(divisor, exponent));
}

/** Produkt von Summen, gliedweise ausmultipliziert */
const distribute = (factors: readonly Term[]): readonly Term[] =>
    factors.reduce<readonly Term[]>(
        (parts, factor) =>
            parts.flatMap((part) => termsOf(factor).map((summand) => product(part, summand))),
        [ONE],
    );

/** Um diesen Faktor darf ein Term beim Kürzen länger werden; sonst wüchse er mit jeder Schachtelung. */
const MAX_GROWTH = 8;
/** Ein Produkt aus n Summen hätte ausmultipliziert mindestens 2ⁿ Glieder. */
const MAX_PARTS = 256;

/**
 * x¹⁰⁰⁰/(1 + x¹⁰⁰⁰) als 1/(x^(−1000) + 1). Für die Intervallrechnung sind Zähler und Nenner zwei
 * unabhängige Größen; bei so hohen Potenzen wäre ihre Schranke für den Quotienten wertlos.
 */
function cancelShared(whole: Term, signOf: SignOf): Term {
    // Von innen nach außen: Neben (2 − x)/√(1 + x²) kann ein zweiter Quotient als Summand stehen.
    const term = mapChildren(whole, (part) => cancelShared(part, signOf));
    const factors = factorsOf(term);
    for (const divisor of factors.filter(isDivisor)) {
        const bases = new Set(basesOf(divisor.base));
        const isShared = (factor: Term): boolean =>
            factor !== divisor && basesOf(factor).some((key) => bases.has(key));
        const shared = factors.filter(isShared);
        const count = shared.reduce((total, factor) => total * termsOf(factor).length, 1);
        if (count > MAX_PARTS) continue;
        const parts = distribute(shared).map((part) => divideInto(divisor, part, signOf));
        if (shared.length === 0 || !parts.every((part) => part !== null)) continue;
        const others = factors.filter((factor) => factor !== divisor && !isShared(factor));
        const cancelled = product(...others, sum(...parts));
        if (cancelled.key.length <= MAX_GROWTH * whole.key.length) return cancelled;
    }
    return term;
}

const signOver = (range: Range | null): Sign => {
    if (range === null) return 0;
    return range.low >= 0 ? 1 : range.high <= 0 ? -1 : 0;
};

/**
 * Möglichst enge Schranken: aus der quadratischen Ergänzung und aus gekürzten Quotienten. Wie sich
 * x/√(1 + x²) kürzen lässt, hängt vom Vorzeichen von x ab und damit vom Bereich.
 */
export function toTightBounds(term: Term): Bounds {
    const squared = completeSquares(term);
    const own = toBounds(squared);
    const undecided = new Map<string, Term>();
    cancelShared(squared, (base) => {
        undecided.set(base.key, base);
        return 0;
    });
    const bases = [...undecided].map(([key, base]) => ({ key, bounds: toBounds(base) }));
    const forms = new Map<string, Bounds | null>();
    const formFor = (signs: ReadonlyMap<string, Sign>): Bounds | null => {
        const id = [...signs.values()].join();
        const known = forms.get(id);
        if (known !== undefined) return known;
        const cancelled = cancelShared(squared, ({ key }) => signs.get(key) ?? 0);
        const form = cancelled.key === squared.key ? null : toBounds(cancelled);
        forms.set(id, form);
        return form;
    };
    return (a, b) => {
        const form = formFor(
            new Map(bases.map(({ key, bounds }) => [key, signOver(bounds(a, b))])),
        );
        return commonPart(own(a, b), form?.(a, b) ?? null);
    };
}

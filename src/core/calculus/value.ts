import { CalculatorError } from '../errors.ts';
import { fromDecimal, SMALLEST_NORMAL, toNumber, type Rational } from '../exact/rational.ts';
import { gatherHighPowers } from './high-powers.ts';
import { isProvablyZero, provenSign } from './identity.ts';
import { valueOf } from './numeric.ts';
import {
    certainSign,
    certainSignAt,
    isUndefined,
    isUnreachable,
    preciseDecimal,
    preciseValue,
} from './precise.ts';
import { simplify } from './simplify.ts';
import {
    exp,
    fraction,
    isNumber,
    isZero,
    negate,
    number,
    PI,
    power,
    product,
    replace,
    subtermsOf,
    sum,
    termsOf,
    X,
    type Term,
} from './term.ts';
import { sideOf, type Zero } from './zero.ts';

/** Zahl, möglichst mit exaktem Wert */
export interface Value {
    /**
     * ±Infinity, wenn der exakte Wert zu groß für eine Gleitkommazahl ist, `NaN`, wenn er sich nicht
     * bestimmen lässt
     */
    readonly value: number;
    readonly exact: Term | null;
}

/** Steht für einen Wert da, von dem sich keine einzige Ziffer angeben lässt. */
export const describeUnwritable = ({ value }: Pick<Value, 'value'>): string =>
    Number.isNaN(value) ? 'nicht genau bestimmbar' : 'zu groß';

export function fromTerm(exact: Term): Value {
    const { value } = preciseValue(exact);
    // Bei e^(e^100) kennt die Gleitkommazahl noch die Größe; nach Auslöschung wäre sie nur Zufall.
    const isTooLarge = Number.isNaN(value) && isUnreachable(exact);
    return { value: isTooLarge ? valueOf(exact) : value, exact };
}

/**
 * Nur gerundet bekannte Zahl für die anderen Modi; `null`, wo sie als Gleitkommazahl unendlich oder
 * 0 würde oder Ziffern verlöre.
 */
export function fromRounded(rounded: Rational): Value | null {
    const value = toNumber(rounded);
    const isFaithful = Number.isFinite(value) && Math.abs(value) >= SMALLEST_NORMAL;
    return isFaithful ? { value, exact: null } : null;
}

/** Term, mit dem weitergerechnet wird: Ein gerundeter Wert geht mit allen seinen Stellen ein. */
export function storedTerm({ value, exact }: Value): Term | null {
    if (exact !== null) return exact;
    return Number.isFinite(value) ? number(fromDecimal(value)) : null;
}

/**
 * Was beim Einsetzen einer Stelle herauskommt: `null`, wo der Term nicht definiert ist, und `open`,
 * wo er sich nur nicht ausrechnen lässt. (1 + 1/5000)^5000 hätte als Bruch zu viele Stellen und ist
 * trotzdem eine gewöhnliche Zahl.
 */
export type Inserted = Term | 'open' | null;

function attempt(compute: () => Term | null): Inserted {
    try {
        return compute();
    } catch (error) {
        if (!(error instanceof CalculatorError)) throw error;
        return error.code === 'domain' ? null : 'open';
    }
}

/** Mit x im Exponenten ist uᵛ nur für u > 0 erklärt, auch wo v gerade ganz ist: x^x bei −1 */
const hasForbiddenBase = (term: Term, x: Term): boolean =>
    subtermsOf(term).some((part) => {
        if (part.type !== 'power' || part.base.isConstant || part.exponent.isConstant) return false;
        const sign = certainSign(replace(part.base, X, x));
        return sign === -1 || sign === 0;
    });

/**
 * Setzt x ein. In (x + 100)^4816/100^4816 wäre der Zähler für x = 1 allein zu lang, als (101/100)^4816
 * bleibt er eine gewöhnliche Zahl; dann wird vorher umgestellt.
 */
export function replaceX(term: Term, x: Term): Term {
    try {
        return replace(term, X, x);
    } catch (error) {
        if (!(error instanceof CalculatorError) || error.code !== 'overflow') throw error;
    }
    return sum(...termsOf(term).map((part) => replace(gatherHighPowers(part), X, x)));
}

/** Setzt x ein, ohne umzuformen. */
export const substitute = (term: Term, x: Term): Inserted =>
    attempt(() => (hasForbiddenBase(term, x) ? null : replaceX(term, x)));

/** Setzt x ein und vereinfacht. */
export const insertInto = (term: Term, x: Term): Inserted =>
    attempt(() => (hasForbiddenBase(term, x) ? null : simplify(replaceX(term, x))));

/**
 * Setzt x ein und vereinfacht; `null`, wenn dabei kein Term herauskommt. Ob f dort nicht definiert
 * ist, sagt nur `insertInto`.
 */
export function insert(term: Term, x: Term): Term | null {
    const inserted = insertInto(term, x);
    return inserted === 'open' ? null : inserted;
}

/**
 * Bewiesenes Vorzeichen an einer exakt bekannten Stelle; `undefined`, wo der Term dort keinen Wert
 * hat, und `null`, wenn es offen bleibt
 */
export function provenSignAt(term: Term, x: Term): -1 | 0 | 1 | null | undefined {
    const inserted = substitute(term, x);
    if (inserted === null) return undefined;
    if (inserted !== 'open') return isUndefined(inserted) ? undefined : provenSign(inserted);
    const decimal = preciseDecimal(term, 1, x);
    return decimal === null ? null : certainSign(number(decimal));
}

/** Nenner, mit denen eine numerische Stelle als Bruch oder Bruchteil von π geraten wird */
const GUESSED_DENOMINATORS = [1, 2, 3, 4, 5, 6, 8, 10, 12] as const;
const MAX_ROOT = 5;
/** Mit einer gröberen Toleranz wäre jede Zahl nahe an irgendeinem Bruch. */
const MAX_TOLERANCE = 1e-3;

function asFraction(value: number, tolerance: number): Term | null {
    if (tolerance > MAX_TOLERANCE) return null;
    for (const denominator of GUESSED_DENOMINATORS) {
        const numerator = Math.round(value * denominator);
        if (Math.abs(value * denominator - numerator) < tolerance) {
            return fraction(numerator, denominator);
        }
    }
    return null;
}

/**
 * Wie weit eine numerische Nullstelle danebenliegen kann. Kleine Stellen dürfen doppelte Nullstellen
 * sein, die auf 10⁻⁸ genau sind; weit außen gilt die Breite der Bisektion.
 */
const uncertaintyOf = (value: number): number =>
    Math.abs(value) < 10 ? 1e-7 : 1e-11 * Math.abs(value);

/** Kandidaten der Form p/q, p/q·π, e^(p/q) und ᵏ√(p/q) nahe an einer numerischen Stelle */
export function* guesses(value: number): Generator<Term> {
    const size = Math.abs(value);
    const uncertainty = uncertaintyOf(value);
    const plain = asFraction(value, uncertainty);
    if (plain !== null) yield plain;
    const angle = asFraction(value / Math.PI, uncertainty);
    if (angle !== null) yield product(angle, PI);
    const logarithm = value === 0 ? null : asFraction(Math.log(size), uncertainty / size);
    if (logarithm !== null) yield value < 0 ? negate(exp(logarithm)) : exp(logarithm);
    for (let degree = 2; degree <= MAX_ROOT; degree += 1) {
        const spread = Math.max(1, degree * size ** (degree - 1)) * uncertainty;
        const radicand = asFraction(size ** degree, spread);
        if (radicand === null || isZero(radicand)) continue;
        const root = power(radicand, fraction(1, degree));
        yield value < 0 ? negate(root) : root;
    }
}

/** So nah an ihrem Zahlenwert wechselt f bei einer einfachen numerischen Nullstelle das Vorzeichen. */
const CROSSING_WIDTH = 2 ** -46;

/**
 * Ob eine bewiesene Nullstelle die gesuchte sein kann und nicht nur eine andere in ihrer Nähe: Sie
 * muss zwischen den Schranken liegen. Ohne Schranken scheidet sie aus, wenn f dicht um den Zahlenwert
 * das Vorzeichen wechselt, denn dann liegt dort schon eine.
 */
function isWithin(term: Term, candidate: Term, { value, enclosure }: Zero): boolean {
    if (enclosure !== undefined) return sideOf(candidate, enclosure) === 0;
    const reach = Math.max(Number.MIN_VALUE, Math.abs(value) * CROSSING_WIDTH);
    if (Math.abs(preciseValue(candidate).value - value) <= reach) return true;
    const [first, last] = [value - reach, value + reach].map((x) => certainSignAt(term, x));
    return first == null || last == null || first === last;
}

/**
 * Errät zu einer numerischen Nullstelle einen exakten Wert und beweist ihn durch Einsetzen; sonst
 * bleibt sie, wie sie ist, mit ihren Schranken.
 */
export function recognize(term: Term, zero: Zero): Value {
    const { value, exact } = zero;
    if (exact !== null) return fromTerm(exact);
    for (const candidate of guesses(value)) {
        // Falsche Kandidaten verrät ihr Vorzeichen, lange bevor ein Beweis scheitert.
        const raw = substitute(term, candidate);
        if (raw === null || raw === 'open') continue;
        const sign = certainSign(raw);
        if (sign === 1 || sign === -1) continue;
        const result = insert(term, candidate);
        const isZeroThere = result !== null && (sign === 0 || isProvablyZero(result));
        if (isZeroThere && isWithin(term, candidate, zero)) return fromTerm(candidate);
    }
    return zero;
}

/** Der Wert als Bruch, falls er genau einer ist */
export const toRational = ({ exact }: Value): Rational | null =>
    exact !== null && isNumber(exact) ? exact.value : null;

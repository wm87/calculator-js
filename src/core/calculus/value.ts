import { CalculatorError } from '../errors.ts';
import { isProvablyZero } from './identity.ts';
import { valueOf } from './numeric.ts';
import { simplify } from './simplify.ts';
import {
    exp,
    fraction,
    isZero,
    negate,
    PI,
    power,
    product,
    replace,
    X,
    type Term,
} from './term.ts';

/** Zahl, möglichst mit exaktem Wert */
export interface Value {
    readonly value: number;
    readonly exact: Term | null;
}

export const fromTerm = (exact: Term): Value => ({ value: valueOf(exact), exact });

/** Setzt x ein; `null`, wo der Term nicht definiert ist. */
export function insert(term: Term, x: Term): Term | null {
    try {
        return simplify(replace(term, X, x));
    } catch (error) {
        if (error instanceof CalculatorError) return null;
        throw error;
    }
}

/** Nenner, mit denen eine numerische Stelle als Bruch oder Bruchteil von π geraten wird */
const GUESSED_DENOMINATORS = [1, 2, 3, 4, 5, 6, 8, 10, 12] as const;
const MAX_ROOT = 5;

function asFraction(value: number): Term | null {
    for (const denominator of GUESSED_DENOMINATORS) {
        const numerator = Math.round(value * denominator);
        if (Math.abs(value * denominator - numerator) < 1e-7 * Math.max(1, Math.abs(value))) {
            return fraction(numerator, denominator);
        }
    }
    return null;
}

/** Kandidaten der Form p/q, p/q·π, e^(p/q) und ᵏ√(p/q) nahe an einer numerischen Stelle */
function* guesses(value: number): Generator<Term> {
    const plain = asFraction(value);
    if (plain !== null) yield plain;
    const angle = asFraction(value / Math.PI);
    if (angle !== null) yield product(angle, PI);
    const logarithm = value === 0 ? null : asFraction(Math.log(Math.abs(value)));
    if (logarithm !== null) yield value < 0 ? negate(exp(logarithm)) : exp(logarithm);
    for (let degree = 2; degree <= MAX_ROOT; degree += 1) {
        const radicand = asFraction(Math.abs(value) ** degree);
        if (radicand === null || isZero(radicand)) continue;
        const root = power(radicand, fraction(1, degree));
        yield value < 0 ? negate(root) : root;
    }
}

/** Errät zu einer numerischen Nullstelle einen exakten Wert und beweist ihn durch Einsetzen. */
export function recognize(term: Term, { value, exact }: Value): Value {
    if (exact !== null) return { value, exact };
    for (const candidate of guesses(value)) {
        const result = insert(term, candidate);
        if (result !== null && isProvablyZero(result)) return fromTerm(candidate);
    }
    return { value, exact };
}

import { absolute, greatestCommonDivisor, leastCommonMultiple } from '../exact/rational.ts';
import { compareTerms } from './identity.ts';
import { valueOf } from './numeric.ts';
import { linearCoefficients } from './polynomials.ts';
import { simplify } from './simplify.ts';
import {
    fraction,
    integer,
    isFunction,
    isNumber,
    negate,
    PI,
    power,
    product,
    quotient,
    replace,
    subtermsOf,
    sum,
    TWO,
    X,
    type Term,
} from './term.ts';

/** Kleinste gefundene Periode, durch Einsetzen von x + p bewiesen */
export function periodOf(term: Term): Term | null {
    const rates = subtermsOf(term).flatMap((part) => {
        if (!isFunction(part, 'sin', 'cos', 'tan') || part.isConstant) return [];
        return [linearCoefficients(part.argument)?.slope ?? null];
    });
    const [reference] = rates;
    if (reference === undefined || reference === null) return null;
    let numerator = 0n;
    let denominator = 1n;
    for (const rate of rates) {
        const ratio = rate === null ? null : simplify(quotient(rate, reference));
        // Schwingungen mit irrationalem Frequenzverhältnis haben keine gemeinsame Periode.
        if (ratio === null || !isNumber(ratio)) return null;
        numerator = greatestCommonDivisor(numerator, ratio.value.n);
        denominator = leastCommonMultiple(denominator, ratio.value.d);
    }
    const isBackwards = valueOf(reference) < 0;
    const whole = product(
        TWO,
        PI,
        fraction(absolute(denominator), absolute(numerator)),
        power(isBackwards ? negate(reference) : reference, integer(-1)),
    );
    const isPeriod = (candidate: Term): boolean =>
        compareTerms(simplify(replace(term, X, sum(X, candidate))), term) === 'proven';
    if (!isPeriod(whole)) return null;
    const part = [4, 3, 2].map((count) => product(whole, fraction(1, count))).find(isPeriod);
    return simplify(part ?? whole);
}

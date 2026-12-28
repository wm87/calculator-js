import { differentiate } from '../differentiate.ts';
import { boundsOver, type Range } from '../enclosure.ts';
import { simplify } from '../simplify.ts';
import {
    constantValue,
    factorsOf,
    isInteger,
    isNumber,
    product,
    splitPower,
    termsOf,
    type Term,
} from '../term.ts';

/** Umgebung einer numerischen Nullstelle, in der ein Vorzeichenwechsel sicher zu erkennen ist */
const MARGIN = 1e-6;

const isBounded = (range: Range | null): boolean =>
    range !== null && Number.isFinite(range.high - range.low);

/** Vorzeichen, das der Term auf dem ganzen Intervall beweisbar hat; sonst 0 */
function signOver(term: Term, x: Range): -1 | 0 | 1 {
    const range = boundsOver(term, x);
    if (range === null) return 0;
    return range.low > 0 ? 1 : range.high < 0 ? -1 : 0;
}

/** Ob der Term im Intervall genau eine Nullstelle hat und dort die x-Achse schneidet */
function crossesZero(term: Term, x: Range): boolean {
    const slope = differentiate(term);
    const [left, right] = [x.low, x.high].map((end) => signOver(term, { low: end, high: end }));
    const isMonotone = isBounded(boundsOver(slope, x)) && signOver(slope, x) !== 0;
    return isMonotone && (left ?? 0) * (right ?? 0) < 0;
}

/**
 * Beweist einen Pol, dessen Stelle s nur als Zahl bekannt ist, und nennt das Vorzeichen des
 * Integranden daneben. In f = g·p^(−r) mit r ≥ 1 hat p eine einfache Nullstelle, und g bleibt von
 * null entfernt. Dann wächst |f| mindestens wie 1/|x − s|.
 */
export function signAtPole(integrand: Term, value: number, side: 'above' | 'below'): -1 | 0 | 1 {
    const margin = MARGIN * Math.max(1, Math.abs(value));
    const near: Range = { low: value - margin, high: value + margin };
    const [unbounded, ...others] = termsOf(simplify(integrand)).filter(
        (term) => !isBounded(boundsOver(term, near)),
    );
    if (unbounded === undefined || others.length > 0) return 0;
    const factors = factorsOf(unbounded);
    const pole = factors.find((factor) => {
        const [base, exponent] = splitPower(factor);
        const isPole = !base.isConstant && isNumber(exponent) && constantValue(exponent) <= -1;
        return isPole && crossesZero(base, near);
    });
    if (pole === undefined) return 0;
    const [base, exponent] = splitPower(pole);
    const rest = signOver(product(...factors.filter((factor) => factor !== pole)), near);
    const end = side === 'above' ? near.high : near.low;
    const isEven = isInteger(exponent) && exponent.value.n % 2n === 0n;
    const sign = isEven ? 1 : signOver(base, { low: end, high: end });
    return rest === 0 || sign === 0 ? 0 : rest === sign ? 1 : -1;
}

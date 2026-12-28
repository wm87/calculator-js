import { limitOf, type Location } from '../calculus/asymptotics.ts';
import { isProvablyZero } from '../calculus/identity.ts';
import type { Condition } from '../calculus/parse.ts';
import { certainSign } from '../calculus/precise.ts';
import { simplify } from '../calculus/simplify.ts';
import {
    integer,
    isZero,
    ONE,
    power,
    product,
    reciprocal,
    subtract,
    sum,
    TWO,
    X,
    ZERO,
    type Term,
} from '../calculus/term.ts';
import { isWaveIdentity } from '../calculus/trigonometric.ts';
import { toEdge, UNDEFINED, UNKNOWN, type Edge } from './edges.ts';
import { constantAt } from './insertion.ts';
import type { ExactFunction } from './plot-function.ts';
import type { Sign } from './signs.ts';

/** Verhalten für x → −∞ und x → ∞ */

export interface Asymptote {
    /** Näherungskurve, meist eine Gerade */
    readonly term: Term;
    readonly side: 'both' | 'left' | 'right';
}

interface Horizon {
    readonly left: Edge;
    readonly right: Edge;
    readonly asymptotes: readonly Asymptote[];
}

const MAX_DEGREE = 4;

type Direction = -1 | 1;
const infinity = (sign: Direction): Location => ({ type: 'infinity', sign });

/** Vorzeichen eines Terms weit draußen, auch wenn er dort gegen null geht */
function signTowards(term: Term, direction: Direction): Sign | null {
    const limit = limitOf(term, infinity(direction));
    if (limit.type === 'infinite') return limit.sign;
    if (limit.type !== 'finite') return null;
    const sign = certainSign(limit.value);
    if (sign !== 0) return sign;
    if (term.isConstant) return 0;
    const inverse = limitOf(reciprocal(term), infinity(direction));
    return inverse.type === 'infinite' ? inverse.sign : null;
}

/**
 * Ob die eingegebene Funktion weit draußen nirgends erklärt ist. Nach dem Vereinfachen sieht man das
 * dem Term nicht mehr an: Aus e^(ln x) wird x.
 */
function isMissing(conditions: readonly Condition[], direction: Direction): boolean {
    return conditions.some(({ kind, term }) => {
        if (kind === 'nonzero') return term.isConstant && certainSign(term) === 0;
        const limit = limitOf(term, infinity(direction));
        if (limit.type === 'undefined') return true;
        const measured = kind === 'unit' ? subtract(ONE, power(term, TWO)) : term;
        const sign = signTowards(measured, direction);
        return sign === -1 || (sign === 0 && kind === 'positive');
    });
}

/** Ein Term, der überall denselben Wert hat, als dieser Wert: sin²x + cos²x ist 1. */
function withoutHiddenConstant(term: Term): Term {
    const value = term.isConstant ? null : constantAt(term, ZERO);
    if (value === null) return term;
    const difference = subtract(term, value);
    return isProvablyZero(difference) || isWaveIdentity(difference) ? value : term;
}

/** Näherungskurve im Unendlichen: Potenzen werden nacheinander abgezogen. */
function asymptoteAt(term: Term, direction: Direction): Term | null {
    let rest = term;
    let result: Term = ZERO;
    for (let degree = MAX_DEGREE; degree >= 0; degree -= 1) {
        const limit = limitOf(product(rest, power(X, integer(-degree))), infinity(direction));
        if (limit.type !== 'finite') return null;
        if (isZero(limit.value)) continue;
        const part = product(limit.value, power(X, integer(degree)));
        result = sum(result, part);
        rest = simplify(subtract(rest, part));
    }
    // Ein Polynom ist nicht seine eigene Asymptote.
    return isZero(rest) ? null : simplify(result);
}

function joinAsymptotes(left: Term | null, right: Term | null): Asymptote[] {
    if (left !== null && right !== null && isProvablyZero(subtract(left, right))) {
        return [{ term: right, side: 'both' }];
    }
    return [
        ...(left === null ? [] : [{ term: left, side: 'left' as const }]),
        ...(right === null ? [] : [{ term: right, side: 'right' as const }]),
    ];
}

export function horizonOf({ term, conditions }: ExactFunction): Horizon {
    const visible = withoutHiddenConstant(term);
    const [left, right] = ([-1, 1] as const).map((direction) => {
        if (isMissing(conditions, direction)) return { edge: UNDEFINED, asymptote: null };
        return {
            edge: toEdge(limitOf(visible, infinity(direction))) ?? UNKNOWN,
            asymptote: visible.isConstant ? null : asymptoteAt(visible, direction),
        };
    });
    return {
        left: left?.edge ?? UNKNOWN,
        right: right?.edge ?? UNKNOWN,
        asymptotes: joinAsymptotes(left?.asymptote ?? null, right?.asymptote ?? null),
    };
}

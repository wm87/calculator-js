import { withBudget } from '../budget.ts';
import { derivativeOf } from '../calculus/differentiate.ts';
import { certainSign } from '../calculus/precise.ts';
import { contains, RangeProgram } from '../calculus/range.ts';
import {
    factorsOf,
    isExponential,
    isInteger,
    isNegative,
    splitPower,
    type Term,
} from '../calculus/term.ts';
import type { Value } from '../calculus/value.ts';
import { around } from './edges.ts';
import { constantAt } from './insertion.ts';

/** So oft wird abgeleitet; höhere Ordnungen zeigen Faktoren wie x²⁰ schon von selbst. */
const MAX_ORDER = 8;
/** Höhere Ableitungen werden schnell unhandlich. */
const BUDGET = 100_000;

/** Ordnung der ersten Ableitung, die an einer exakt bekannten Stelle bewiesen nicht verschwindet */
function orderAtExact(term: Term, x: Term): bigint | null {
    let derivative = term;
    for (let order = 0n; order <= MAX_ORDER; order += 1n) {
        const value = constantAt(derivative, x);
        const sign = value === null ? null : certainSign(value);
        if (sign === null) return null;
        if (sign !== 0) return order;
        derivative = derivativeOf(derivative);
    }
    return null;
}

/** Nur wo f oder f′ in der ganzen Umgebung nicht null ist, steht die Ordnung ohne exakte Stelle fest. */
function orderNear(term: Term, x: number): bigint | null {
    const ranges = new RangeProgram(term).evaluate(around(x), 1) ?? [];
    const order = ranges.findIndex((range) => !contains(range, 0));
    return order < 0 ? null : BigInt(order);
}

/** Ordnung der Nullstelle eines Faktors; 0, wenn er dort nicht verschwindet */
function orderOf(factor: Term, x: Value): bigint | null {
    if (factor.isConstant || isExponential(factor)) return 0n;
    const [base, exponent] = splitPower(factor);
    if (factor.type === 'power' && isInteger(exponent)) {
        const order = orderOfProduct(base, x);
        if (order === null || order === 0n) return order;
        return isNegative(exponent) ? null : order * exponent.value.n;
    }
    // Dass 2^x − 3 bei log₂ 3 null ist, zeigt keine Umformung; dass die Ableitung es nicht ist, schon.
    const proven = x.exact === null ? null : orderAtExact(factor, x.exact);
    return proven ?? orderNear(factor, x.value);
}

function orderOfProduct(term: Term, x: Value): bigint | null {
    return factorsOf(term).reduce<bigint | null>((total, factor) => {
        const order = total === null ? null : orderOf(factor, x);
        return total === null || order === null ? null : total + order;
    }, 0n);
}

/**
 * Vielfachheit einer Nullstelle, an der f glatt ist; `null`, wenn sie sich nicht beweisen lässt. Als
 * Gleitkommazahl verriete sie bei x^(200! + 1) nicht mehr, ob f das Vorzeichen wechselt.
 */
export function multiplicityAt(term: Term, x: Value): bigint | null {
    const order = withBudget(
        BUDGET,
        () => orderOfProduct(term, x),
        () => null,
    );
    return order === 0n ? null : order;
}

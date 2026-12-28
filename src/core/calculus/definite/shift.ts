import { coefficientsOf, fromCoefficients } from '../polynomials.ts';
import {
    call,
    constantValue,
    exp,
    isFunction,
    isOne,
    mapChildren,
    negate,
    ONE,
    product,
    quotient,
    splitConstant,
    subtermsOf,
    subtract,
    sum,
    TWO,
    X,
    ZERO,
    type FunctionTerm,
    type SumTerm,
    type Term,
} from '../term.ts';

/** Schreibweisen, deren Werte auch bei Auslöschung und nach einer Verschiebung alle Ziffern behalten */

/** Wert eines Polynoms in t, wenn kein Glied negativ wäre; nach ihm richtet sich der Rundungsfehler. */
function magnitudeAt(term: Term, t: number): number {
    if (term.isConstant) return Math.abs(constantValue(term));
    if (term.type === 'sum') {
        return term.terms.reduce((size, part) => size + magnitudeAt(part, t), 0);
    }
    if (term.type === 'product') {
        return term.factors.reduce((size, part) => size * magnitudeAt(part, t), 1);
    }
    return term.type === 'power'
        ? magnitudeAt(term.base, t) ** constantValue(term.exponent)
        : Math.abs(t);
}

/** Ab hier fehlen einem Winkel als Gleitkommazahl so viele Ziffern, dass man es dem Ergebnis ansieht. */
const FAR_ANGLE = 100;

/**
 * sin(c + r) = sin c·cos r + cos c·sin r für Polynome mit großem Absolutglied c. Zu t addiert,
 * rundete c = 566949,2 schon das Argument auf 10⁻¹⁰; sin c und cos c allein sind auf alle Ziffern
 * bekannt. Der Tangens wird zum Quotienten aus beiden.
 */
function splitAngle(term: FunctionTerm): Term {
    const { name, argument } = term;
    if (name !== 'sin' && name !== 'cos' && name !== 'tan') return term;
    const [far, ...slopes] = coefficientsOf(argument) ?? [];
    if (far === undefined || !(Math.abs(constantValue(far)) > FAR_ANGLE)) return term;
    const near = fromCoefficients([ZERO, ...slopes], X);
    const [sine, cosine] = [call('sin', near), call('cos', near)];
    const whole = {
        sin: sum(product(call('sin', far), cosine), product(call('cos', far), sine)),
        cos: subtract(product(call('cos', far), cosine), product(call('sin', far), sine)),
    };
    return name === 'tan' ? quotient(whole.sin, whole.cos) : whole[name];
}

/** Dieselbe Funktion, so geschrieben, dass ihre Werte auch bei großen Winkeln alle Ziffern behalten */
export function splitAngles(term: Term): Term {
    if (term.isConstant) return term;
    const split = mapChildren(term, splitAngles);
    return split.type === 'function' ? splitAngle(split) : split;
}

/**
 * 1 ± tanh(u) = 2/(1 + e^(∓2u)). Als Summe hätte es dort, wo es verschwindet, nur noch die Stufen
 * der gerundeten Werte neben 1.
 */
function joinTangent(term: SumTerm): Term {
    const limit = term.terms.find((part) => part.isConstant);
    if (limit === undefined) return term;
    for (const part of term.terms) {
        const [factor, tangent] = splitConstant(part);
        const sign = quotient(factor, limit);
        const isPair = isOne(sign) || isOne(negate(sign));
        if (!isPair || !isFunction(tangent, 'tanh')) continue;
        const decay = exp(negate(product(TWO, sign, tangent.argument)));
        const others = term.terms.filter((other) => other !== part && other !== limit);
        return sum(...others, quotient(product(TWO, limit), sum(ONE, decay)));
    }
    return term;
}

function joinTangents(term: Term): Term {
    if (term.isConstant) return term;
    const joined = mapChildren(term, joinTangents);
    return joined.type === 'sum' ? joinTangent(joined) : joined;
}

/** Die Schreibweise mit den genauesten Zahlenwerten */
export const writtenForValues = (term: Term): Term => joinTangents(splitAngles(term));

/**
 * f(p + t) oder f(p − t), je nach `moved`. Polynome wie (p + t)² − p², deren Glieder sich im Abstand
 * `length` fast aufheben, sind nach t geordnet; sonst blieben von ihren Werten nur wenige Ziffern.
 */
export function shiftTo(term: Term, moved: Term, length: number): Term {
    if (term.isConstant) return term;
    if (term.type === 'variable') return moved;
    const shifted = mapChildren(term, (part) => shiftTo(part, moved, length));
    const coefficients = term.type === 'sum' ? coefficientsOf(shifted) : null;
    if (coefficients === null) return shifted;
    const ordered = fromCoefficients(coefficients, X);
    const isSmaller = magnitudeAt(ordered, length) < 0.5 * magnitudeAt(shifted, length);
    return isSmaller ? ordered : shifted;
}

/** Ob sich in einem Polynom des Integranden Glieder fast aufheben, solange es nicht verschoben ist */
export const losesDigits = (
    integrand: Term,
    moved: Term,
    origin: number,
    length: number,
): boolean =>
    subtermsOf(integrand).some(
        (part) =>
            part.type === 'sum' &&
            coefficientsOf(part) !== null &&
            magnitudeAt(shiftTo(part, moved, length), length) < 0.5 * magnitudeAt(part, origin),
    );

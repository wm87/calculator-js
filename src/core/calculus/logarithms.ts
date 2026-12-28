import { isPolynomial } from './polynomials.ts';
import { simplify } from './simplify.ts';
import {
    call,
    equals,
    expand,
    factorsOf,
    isFunction,
    isNegative,
    negate,
    product,
    quotient,
    splitConstant,
    splitCoefficient,
    splitPower,
    subtermsOf,
    number,
    sum,
    termsOf,
    type Term,
} from './term.ts';

/** Koeffizient und Logarithmus eines Summanden; in reinen Zahlen ist nur der Zahlenfaktor außen. */
function splitLogarithm(part: Term): readonly [factor: Term, rest: Term] {
    if (!part.isConstant) return splitConstant(part);
    const [coefficient, rest] = splitCoefficient(part);
    return [number(coefficient), rest];
}

/** ln(u)ⁿ als Faktor eines Produkts */
const isLogarithmPower = (factor: Term): boolean =>
    !factor.isConstant && isFunction(splitPower(factor)[0], 'ln');

/** (x + ln(u))·ln(u) als x·ln(u) + ln(u)² */
function separateLogarithms(part: Term): readonly Term[] {
    const factors = factorsOf(part);
    const outer = factors.find(isLogarithmPower);
    if (outer === undefined) return [part];
    const [logarithm] = splitPower(outer);
    const isNested = factors.some(
        (factor) =>
            factor.type === 'sum' && subtermsOf(factor).some((inner) => equals(inner, logarithm)),
    );
    return isNested ? termsOf(expand(part)) : [part];
}

/** x²·ln(u) − ln(u) = (x² − 1)·ln(u): Vor jeder Potenz eines Logarithmus steht nur ein Polynom. */
export function collectLogarithms(term: Term): Term {
    const groups = new Map<string, { readonly logarithm: Term; readonly parts: Term[] }>();
    const others: Term[] = [];
    for (const part of termsOf(term).flatMap(separateLogarithms)) {
        const logarithm = factorsOf(part).find(isLogarithmPower);
        if (logarithm === undefined || !isPolynomial(quotient(part, logarithm))) {
            others.push(part);
            continue;
        }
        const group = groups.get(logarithm.key) ?? { logarithm, parts: [] };
        group.parts.push(part);
        groups.set(logarithm.key, group);
    }
    const collected = [...groups.values()].flatMap(({ logarithm, parts }) => {
        if (parts.length === 1) return parts;
        return [product(simplify(quotient(sum(...parts), logarithm)), logarithm)];
    });
    return sum(...collected, ...others);
}

/** a·ln|A| − a·ln|B| = a·ln|A/B| */
export function condenseLogarithms(term: Term): Term {
    const groups = new Map<string, { readonly factor: Term; above: Term[]; below: Term[] }>();
    const others: Term[] = [];
    for (const part of termsOf(term)) {
        const [constant, rest] = splitLogarithm(part);
        if (!isFunction(rest, 'ln')) {
            others.push(part);
            continue;
        }
        const isBelow = isNegative(constant);
        const factor = isBelow ? negate(constant) : constant;
        const group = groups.get(factor.key) ?? { factor, above: [], below: [] };
        (isBelow ? group.below : group.above).push(rest.argument);
        groups.set(factor.key, group);
    }
    const condensed = [...groups.values()].flatMap(({ factor, above, below }) => {
        if (above.length === 0 || below.length === 0) {
            return [
                ...above.map((argument) => product(factor, call('ln', argument))),
                ...below.map((argument) => negate(product(factor, call('ln', argument)))),
            ];
        }
        const strip = (argument: Term): Term =>
            isFunction(argument, 'abs') ? argument.argument : argument;
        const isAbsolute = [...above, ...below].some((argument) => isFunction(argument, 'abs'));
        const ratio = quotient(product(...above.map(strip)), product(...below.map(strip)));
        return [product(factor, call('ln', isAbsolute ? call('abs', ratio) : ratio))];
    });
    return sum(...others, ...condensed);
}

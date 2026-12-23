import {
    call,
    isFunction,
    isNegative,
    negate,
    product,
    quotient,
    splitConstant,
    splitCoefficient,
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

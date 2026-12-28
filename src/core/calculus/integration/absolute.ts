import { CalculatorError } from '../../errors.ts';
import { conditionsOf } from '../conditions.ts';
import { formatTerm } from '../notation.ts';
import {
    coefficientsOf,
    divideCoefficients,
    fromCoefficients,
    linearCoefficients,
} from '../polynomials.ts';
import type { Condition } from '../parse.ts';
import { isUndefined } from '../precise.ts';
import { simplify } from '../simplify.ts';
import {
    equals,
    factorsOf,
    integer,
    isFunction,
    isInteger,
    isOne,
    isPositiveConstant,
    isZero,
    negate,
    ONE,
    power,
    product,
    quotient,
    reciprocal,
    replace,
    splitPower,
    subtermsOf,
    subtract,
    sum,
    X,
    ZERO,
    type Term,
} from '../term.ts';
import {
    operator,
    reduced,
    solved,
    writeAsFactor,
    writeAssignment,
    writeIntegral,
    type Context,
    type Integral,
    type Step,
    type Strategy,
} from './common.ts';

/** Integranden mit dem Betrag eines linearen Terms */

const BY_SIGN = 'Fallunterscheidung nach dem Vorzeichen';

/** Betrag eines linearen Terms: |ax + b| */
interface AbsoluteValue {
    readonly target: Term;
    readonly argument: Term;
    readonly slope: Term;
    readonly offset: Term;
}

function toAbsoluteValue(target: Term): AbsoluteValue | null {
    if (!isFunction(target, 'abs')) return null;
    const { argument } = target;
    const linear = linearCoefficients(argument);
    return linear === null ? null : { target, argument, ...linear };
}

function findAbsoluteValue(integrand: Term): AbsoluteValue | null {
    const target = subtermsOf(integrand).find((part) => isFunction(part, 'abs'));
    return target === undefined ? null : toAbsoluteValue(target);
}

const kinkOf = ({ slope, offset }: AbsoluteValue): Term => negate(quotient(offset, slope));

/** Grenzwert von beiden Seiten am Knick: Dort darf F nicht springen. */
const chooseConstant = (x: Term, kink: Term): string =>
    `mit C so gewählt, dass F bei ${formatTerm(x)} = ${formatTerm(kink)} stetig ist`;

/** Integrand, geschrieben als g(u) oder sgn(ax + b)·g(u) mit u = |ax + b| */
interface Folded {
    readonly outer: Term;
    readonly isOdd: boolean;
}

/** Drückt auch x durch u aus, wenn beide Seiten des Knicks bis aufs Vorzeichen übereinstimmen. */
function foldAt(
    integrand: Term,
    { target, slope, offset }: AbsoluteValue,
    { x, nextVariable: u }: Context,
): Folded | null {
    const outer = replace(integrand, target, u);
    const on = (distance: Term): Term =>
        simplify(replace(outer, x, quotient(subtract(distance, offset), slope)));
    const [right, left] = [on(u), on(negate(u))];
    if (isZero(simplify(subtract(right, left)))) return { outer: right, isOdd: false };
    return isZero(simplify(sum(right, left))) ? { outer: right, isOdd: true } : null;
}

/**
 * Mit G′ = g ist sgn(x)·(G(|x|) − G(0)) eine Stammfunktion von g(|x|), die sich auch bei 0 stetig
 * ergänzen lässt, und G(|x|) eine von sgn(x)·g(|x|).
 */
function solveFolded(
    integrand: Term,
    found: AbsoluteValue,
    { outer, isOdd }: Folded,
    { x, nextVariable: u, substitute }: Context,
): Integral | null {
    const { target, argument, slope } = found;
    // Aus u = |ax + b| folgt dx = sgn(ax + b)/a du; sgn ist zu beiden Seiten des Knicks konstant.
    const signIn = (size: Term): Term => quotient(argument, product(slope, size));
    return substitute(integrand, target, (inner) => {
        const result = inner.integrate(outer);
        if (result === null) return null;
        const factor = isOdd ? reciprocal(slope) : signIn(target);
        const step = reduced(
            BY_SIGN,
            integrand,
            x,
            ...(isOne(factor) ? [] : [writeAsFactor(factor), operator('·')]),
            writeIntegral(outer, u),
            operator('  mit  '),
            writeAssignment(u, target),
        );
        // Das Vorzeichen steckt dann schon in g, und G(|x|) hat bei 0 keinen Sprung.
        if (isOdd) return { term: product(factor, result.term), steps: [step, ...result.steps] };
        const start = valueAt(result.term, u, ZERO);
        const solution = {
            term: product(signIn(u), subtract(result.term, start ?? ZERO)),
            steps: [step, ...result.steps],
        };
        if (start === null || isZero(start)) return solution;
        const conclusion = `Rücksubstitution, ${chooseConstant(x, kinkOf(found))}`;
        return { ...solution, conclusion };
    });
}

/** Funktionen von |ax + b| allein, etwa e^(−|x|) */
export const byAbsoluteValue: Strategy = (integrand, context) => {
    const { x, nextVariable: u } = context;
    const found = findAbsoluteValue(integrand);
    if (found === null) return null;
    const outer = replace(integrand, found.target, u);
    const isLeft = subtermsOf(outer).some((part) => equals(part, x));
    return isLeft ? null : solveFolded(integrand, found, { outer, isOdd: false }, context);
};

/** Funktionen von |ax + b| und x, die an der Stelle des Knicks gerade oder ungerade sind: x·|x| */
export const byReflection: Strategy = (integrand, context) => {
    const found = findAbsoluteValue(integrand);
    const folded = found === null ? null : foldAt(integrand, found, context);
    return found === null || folded === null
        ? null
        : solveFolded(integrand, found, folded, context);
};

/** Ein Faktor |ax + b|ⁿ mit ungeradem n und der Integrand mit (ax + b)ⁿ an seiner Stelle */
function findAbsoluteFactor(integrand: Term): readonly [AbsoluteValue, smooth: Term] | null {
    for (const factor of factorsOf(integrand)) {
        const [base, exponent] = splitPower(factor);
        const found = toAbsoluteValue(base);
        if (found === null || !isInteger(exponent) || exponent.value.n % 2n === 0n) continue;
        const rest = quotient(integrand, factor);
        if (subtermsOf(rest).some((part) => equals(part, base))) continue;
        return [found, simplify(product(rest, power(found.argument, exponent)))];
    }
    return null;
}

/** sgn(u)·G; enthält ein Polynom G den Faktor uᵏ, steht statt des Vorzeichens |u|ᵏ da. */
function withSign(primitive: Term, { target, argument }: AbsoluteValue, x: Term): Term {
    const [polynomial, divisor] = [primitive, argument].map(coefficientsOf);
    let rest = polynomial ?? [];
    let count = 0n;
    for (; divisor != null && rest.length >= divisor.length; count += 1n) {
        const division = divideCoefficients(rest, divisor);
        // Bei |x − π| hebt sich der Rest erst nach dem Zusammenfassen auf.
        if (!division.rest.every((part) => isZero(simplify(part)))) break;
        rest = division.whole.map(simplify);
    }
    if (count === 0n) return product(quotient(argument, target), primitive);
    // Eine gerade Potenz hat kein Vorzeichen; ein Faktor u behält es: u²·sgn(u) = u·|u|.
    const isEven = count % 2n === 0n;
    const size = power(target, integer(isEven ? count - 1n : count));
    return product(fromCoefficients(rest, x), isEven ? argument : ONE, size);
}

/**
 * Auf jeder Seite des Knicks ist |u| = ±u mit einem festen Vorzeichen; es darf vor das Integral:
 * ∫ (x² + x)/|x| dx = x/|x|·∫ (x + 1) dx.
 */
export const byAbsoluteFactor: Strategy = (integrand, context) => {
    const { x, integrate } = context;
    const match = findAbsoluteFactor(integrand);
    if (match === null) return null;
    // Bei x·|x| und |x|·sin(x) führt u = |x| zum kürzeren Ergebnis.
    const folded = byReflection(integrand, context);
    if (folded !== null) return folded;
    const [found, smooth] = match;
    const result = integrate(smooth);
    if (result === null) return null;
    const sign = quotient(found.argument, found.target);
    const step = reduced(
        BY_SIGN,
        integrand,
        x,
        writeAsFactor(sign),
        operator('·'),
        writeIntegral(smooth, x),
    );
    const steps = [step, ...result.steps];
    const kink = kinkOf(found);
    const start = valueAt(result.term, x, kink);
    if (start === null || isZero(start)) return { term: withSign(result.term, found, x), steps };
    const term = withSign(subtract(result.term, start), found, x);
    const conclusion = `Einsetzen, ${chooseConstant(x, kink)}`;
    return { term, steps: [...steps, ...solved(conclusion, integrand, x, term).steps] };
};

/** u oder −u für |u|, wenn der Integrand nur auf einer Seite des Knicks definiert ist */
function resolvedBy(
    { argument, slope, offset }: AbsoluteValue,
    { kind, term }: Condition,
): Term | null {
    if (kind !== 'positive' && kind !== 'nonnegative') return null;
    const half = linearCoefficients(term);
    if (half === null) return null;
    // ax + b = q·(cx + d) + r: Aus cx + d ≥ 0 folgt mit q > 0 und r ≥ 0 auch ax + b ≥ 0.
    const factor = quotient(slope, half.slope);
    const rest = subtract(offset, product(factor, half.offset));
    const isOneSided = (sign: (part: Term) => Term): boolean =>
        isPositiveConstant(sign(factor)) && (isZero(rest) || isPositiveConstant(sign(rest)));
    if (isOneSided((part) => part)) return argument;
    return isOneSided(negate) ? negate(argument) : null;
}

/** Beträge im Term, deren Vorzeichen die Bedingungen festlegen */
function knownSizes(
    term: Term,
    conditions: readonly Condition[],
): readonly { readonly target: Term; readonly size: Term }[] {
    return subtermsOf(term).flatMap((target) => {
        const found = toAbsoluteValue(target);
        if (found === null) return [];
        const size = conditions
            .map((condition) => resolvedBy(found, condition))
            .find((side) => side !== null);
        return size == null ? [] : [{ target, size }];
    });
}

/** Wo √x oder ln(x) steht, ist |x| = x: Solche Beträge fallen vor der eigentlichen Rechnung weg. */
export function resolveAbsolutes(integrand: Term): { readonly term: Term; readonly steps: Step[] } {
    const steps: Step[] = [];
    let term = integrand;
    for (const { target, size } of knownSizes(integrand, conditionsOf(integrand))) {
        const resolved = simplify(replace(term, target, size));
        if (equals(resolved, term)) continue;
        const [known, side] = [target, size].map(formatTerm);
        const rule = `Betrag auflösen: ${known} = ${side}, denn sonst ist der Integrand nicht definiert`;
        steps.push(reduced(rule, term, X, writeIntegral(resolved, X)));
        term = resolved;
    }
    return { term, steps };
}

/**
 * Steht ln(x + 1) im Ergebnis, ist ln|x + 1| daneben dasselbe und fällt mit ihm zusammen. Für sich
 * allein bleibt ln|x| so stehen, wie es die Grundintegrale nennen.
 */
export function withoutKnownAbsolutes(antiderivative: Term, integrand: Term): Term {
    const hasPlainLogarithm = subtermsOf(antiderivative).some(
        (part) => isFunction(part, 'ln') && !isFunction(part.argument, 'abs'),
    );
    if (!hasPlainLogarithm) return antiderivative;
    return knownSizes(antiderivative, conditionsOf(integrand)).reduce(
        (term, { target, size }) => replace(term, target, size),
        antiderivative,
    );
}

/** G(p), falls G dort definiert ist */
function valueAt(term: Term, x: Term, position: Term): Term | null {
    try {
        const value = simplify(replace(term, x, position));
        return isUndefined(value) ? null : value;
    } catch (error) {
        if (error instanceof CalculatorError) return null;
        throw error;
    }
}

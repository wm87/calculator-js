import { degreeOf, dividePolynomials, factorPolynomial } from '../../exact/rational-polynomial.ts';
import { differentiate } from '../differentiate.ts';
import { provenSign } from '../identity.ts';
import {
    coefficientsOf,
    flatten,
    fromCoefficients,
    fromPolynomial,
    linearCoefficients,
    toRationalFunction,
} from '../polynomials.ts';
import {
    call,
    exp,
    factorsOf,
    fraction,
    HALF,
    integer,
    isExponential,
    isFunction,
    isZero,
    negate,
    number,
    ONE,
    PI,
    power,
    product,
    quotient,
    reciprocal,
    squareRoot,
    subtract,
    sum,
    TWO,
    ZERO,
    type Term,
} from '../term.ts';
import { decompose } from './rational.ts';
import {
    operator,
    reduced,
    solved,
    solveSummand,
    spendOnStage,
    writeIntegral,
    writeIntegrals,
    writePartly,
    visibleCoefficients,
    writeTerm,
    type Integral,
    type Step,
    type Strategy,
} from './common.ts';

type WaveName = 'cos' | 'cosh' | 'sin' | 'sinh';

/** Zerlegung in Exponentialfaktor, Sinus- oder Kosinusfaktor und Rest */
interface Parts {
    /** Exponent zur Basis e; null, wenn kein Exponentialfaktor vorkommt */
    readonly exponent: Term;
    readonly wave: { readonly name: WaveName; readonly argument: Term } | null;
    readonly rest: Term;
}

function split(integrand: Term): Parts | null {
    const exponents: Term[] = [];
    const rest: Term[] = [];
    let wave: Parts['wave'] = null;
    for (const factor of factorsOf(integrand)) {
        if (isExponential(factor)) {
            exponents.push(factor.exponent);
        } else if (factor.type === 'power' && factor.base.isConstant && !factor.isConstant) {
            exponents.push(product(factor.exponent, call('ln', factor.base)));
        } else if (isFunction(factor, 'sin', 'cos', 'sinh', 'cosh')) {
            if (wave !== null) return null;
            wave = { name: factor.name, argument: factor.argument };
        } else {
            rest.push(factor);
        }
    }
    if (exponents.length === 0 && wave === null) return null;
    return { exponent: sum(...exponents), wave, rest: product(...rest) };
}

/** p·sin(M) + q·cos(M), mit e^L multipliziert */
interface Oscillation {
    readonly sine: Term;
    readonly cosine: Term;
}

/**
 * Polynom mal Exponential- und Winkelfunktion mit linearem Inneren. Jede partielle Integration
 * senkt den Grad des Polynoms um eins.
 */
export const byRepeatedParts: Strategy = (integrand, { x }) => {
    const parts = split(integrand);
    if (parts === null) return null;
    const { exponent, wave, rest } = parts;
    const polynomial = coefficientsOf(rest);
    const growth = isZero(exponent) ? null : linearCoefficients(exponent);
    const frequency = wave === null ? null : linearCoefficients(wave.argument);
    if (polynomial === null || (growth === null && !isZero(exponent))) return null;
    if (wave !== null && frequency === null) return null;
    const isHyperbolic = wave?.name === 'sinh' || wave?.name === 'cosh';
    if (isHyperbolic && growth !== null) return null;

    const a = growth?.slope ?? ZERO;
    const w = frequency?.slope ?? ZERO;
    const norm = reciprocal(sum(power(a, TWO), power(w, TWO)));
    const write = ({ sine, cosine }: Oscillation): Term =>
        product(
            exp(exponent),
            wave === null
                ? cosine
                : sum(
                      product(sine, call(isHyperbolic ? 'sinh' : 'sin', wave.argument)),
                      product(cosine, call(isHyperbolic ? 'cosh' : 'cos', wave.argument)),
                  ),
        );
    const integrateWave = ({ sine, cosine }: Oscillation): Oscillation =>
        isHyperbolic
            ? { sine: quotient(cosine, w), cosine: quotient(sine, w) }
            : {
                  sine: flatten(product(norm, sum(product(a, sine), product(w, cosine)))),
                  cosine: flatten(product(norm, subtract(product(a, cosine), product(w, sine)))),
              };

    const startsWithSine = wave?.name === 'sin' || wave?.name === 'sinh';
    let outer: Term = rest;
    let current: Oscillation = {
        sine: startsWithSine ? ONE : ZERO,
        cosine: startsWithSine ? ZERO : ONE,
    };
    let sign: Term = ONE;
    const terms: Term[] = [];
    const steps: Step[] = [];
    while (!isZero(outer)) {
        const inner = write(current);
        const next = integrateWave(current);
        const primitive = write(next);
        const derivative = differentiate(outer);
        // Zahlen wie 900·899·898·… werden mit jeder Stufe länger.
        [outer, current.sine, current.cosine, next.sine, next.cosine].forEach(spendOnStage);
        terms.push(product(sign, outer, primitive));
        const [source, known] = [product(outer, inner), product(outer, primitive)];
        const remaining = product(derivative, primitive);
        steps.push(
            isZero(derivative)
                ? reduced('Grundintegral', source, x, () => writeTerm(known))
                : reduced(
                      `Partielle Integration mit u = Polynom vom Grad ${polynomial.length - terms.length}`,
                      source,
                      x,
                      () => writeTerm(known),
                      operator(' − '),
                      () => writeIntegral(remaining, x),
                  ),
        );
        outer = derivative;
        current = next;
        sign = negate(sign);
    }
    return { term: sum(...terms), steps };
};

/** ∫ e^(ax² + bx + c) dx über die Fehlerfunktion */
function integrateGaussian([c, b, a]: readonly [Term, Term, Term], x: Term): Term {
    const isDecaying = provenSign(a) === -1;
    const root = squareRoot(isDecaying ? negate(a) : a);
    const shift = quotient(b, product(TWO, root));
    const argument = sum(product(root, x), isDecaying ? negate(shift) : shift);
    const height = exp(subtract(c, quotient(power(b, TWO), product(integer(4), a))));
    return product(
        HALF,
        squareRoot(PI),
        reciprocal(root),
        height,
        call(isDecaying ? 'erf' : 'erfi', argument),
    );
}

/**
 * P(x)·e^(Q(x)) mit deg Q ≥ 2. Nach Liouville ist die Stammfunktion genau dann elementar, wenn
 * S′ + S·Q′ = P eine Polynomlösung S hat. Der Koeffizientenvergleich entscheidet das.
 */
export const byLiouville: Strategy = (integrand, { x, report }) => {
    const parts = split(integrand);
    if (parts?.wave !== null) return null;
    const exponent = visibleCoefficients(parts.exponent);
    const polynomial = visibleCoefficients(parts.rest);
    if (exponent === null || exponent.length < 3 || polynomial === null) return null;
    const slope = exponent.slice(1).map((value, index) => product(integer(index + 1), value));
    const lead = slope.at(-1) ?? ONE;

    let remainder = polynomial;
    const solution: Term[] = [];
    while (remainder.length >= slope.length) {
        const term = product(
            remainder.at(-1) ?? ZERO,
            reciprocal(lead),
            power(x, integer(remainder.length - slope.length)),
        );
        solution.push(term);
        const effect = sum(differentiate(term), product(term, fromCoefficients(slope, x)));
        const next = visibleCoefficients(subtract(fromCoefficients(remainder, x), effect));
        if (next === null) return null;
        // Das höchste Glied hebt sich nach Konstruktion auf.
        remainder = next.slice(0, remainder.length - 1);
    }
    const envelope = exp(parts.exponent);
    const elementary = product(sum(...solution), envelope);
    const [constant] = remainder;
    if (constant === undefined) {
        return solved('Ansatz S(x)·e^Q(x)', integrand, x, elementary);
    }
    const [c = ZERO, b = ZERO, a = ZERO] = exponent;
    if (exponent.length > 3 || remainder.length > 1) {
        // Bewiesen ist die Aussage nur, wenn wirklich ein Rest bleibt.
        if (remainder.some((value) => Math.abs(provenSign(value) ?? 0) === 1)) report('liouville');
        return null;
    }
    const special = product(constant, integrateGaussian([c, b, a], x));
    if (isZero(elementary)) return solved('Fehlerfunktion', integrand, x, special);
    const remaining = product(constant, envelope);
    const rest = solveSummand(remaining, (source, isNegated) =>
        solved('Fehlerfunktion', source, x, isNegated ? negate(special) : special),
    );
    const step = reduced('Ansatz S(x)·e^Q(x)', integrand, x, writePartly(elementary, remaining, x));
    return { term: sum(elementary, special), steps: [step, ...(rest?.steps ?? [])] };
};

/** e^(ax + b), sin(ax + b) oder cos(ax + b), geteilt durch (x − r)ʲ */
function integrateOverPower(
    kind: 'cos' | 'exp' | 'sin',
    argument: Term,
    slope: Term,
    root: Term,
    exponent: number,
    x: Term,
): Term {
    const distance = subtract(x, root);
    if (exponent > 1) {
        const value = kind === 'exp' ? exp(argument) : call(kind, argument);
        const nextKind = { exp: 'exp', sin: 'cos', cos: 'sin' } as const;
        const nextSign = kind === 'cos' ? negate(slope) : slope;
        const factor = fraction(1, exponent - 1);
        return sum(
            negate(product(factor, value, power(distance, integer(1 - exponent)))),
            product(
                factor,
                nextSign,
                integrateOverPower(nextKind[kind], argument, slope, root, exponent - 1, x),
            ),
        );
    }
    const scaled = product(slope, distance);
    const phase = subtract(argument, scaled);
    if (kind === 'exp') return product(exp(phase), call('Ei', scaled));
    const sine = call('Si', scaled);
    const cosine = call('Ci', call('abs', scaled));
    return kind === 'sin'
        ? sum(product(call('cos', phase), sine), product(call('sin', phase), cosine))
        : subtract(product(call('cos', phase), cosine), product(call('sin', phase), sine));
}

/** Gebrochen rationale Funktion mal e^L, sin L oder cos L: Integralexponentialfunktion, Si und Ci */
export const byIntegralFunctions: Strategy = (integrand, context) => {
    const { x, integrate } = context;
    const parts = split(integrand);
    if (parts === null || (parts.wave !== null && !isZero(parts.exponent))) return null;
    const kind = parts.wave?.name ?? 'exp';
    if (kind === 'sinh' || kind === 'cosh') return null;
    const argument = parts.wave?.argument ?? parts.exponent;
    const linear = linearCoefficients(argument);
    const rationalFunction = toRationalFunction(parts.rest);
    if (linear === null || rationalFunction === null) return null;
    const { numerator, denominator } = rationalFunction;
    if (degreeOf(denominator) < 1) return null;
    const factors = factorPolynomial(denominator);
    if (factors?.every(({ factor }) => degreeOf(factor) === 1) !== true) return null;

    const outer = kind === 'exp' ? exp(argument) : call(kind, argument);
    const { quotient: whole, rest } = dividePolynomials(numerator, denominator);
    const summands: Term[] = [];
    const results: (Integral | null)[] = [];
    if (whole.length > 0) {
        const source = product(fromPolynomial(whole, x), outer);
        summands.push(source);
        results.push(solveSummand(source, integrate));
    }
    for (const { numerator: n, factor, exponent } of decompose(
        { numerator: rest, denominator },
        factors,
    )) {
        const [constant] = n;
        const [offset] = factor;
        if (constant === undefined || offset === undefined) return null;
        const root = negate(number(offset));
        const result = product(
            number(constant),
            integrateOverPower(kind, argument, linear.slope, root, exponent, x),
        );
        const source = product(
            number(constant),
            outer,
            power(subtract(x, root), integer(-exponent)),
        );
        summands.push(source);
        results.push(
            solveSummand(source, (summand, isNegated) =>
                solved('Integralfunktion', summand, x, isNegated ? negate(result) : result),
            ),
        );
    }
    const known = results.filter((result) => result !== null);
    const [first] = known;
    if (first === undefined || known.length < results.length) return null;
    // Ein einzelner Partialbruch ist der Integrand selbst.
    if (known.length === 1) return solved('Integralfunktion', integrand, x, first.term);
    const rule = whole.length > 0 ? 'Polynomdivision' : 'Partialbruchzerlegung';
    return {
        term: sum(...known.map(({ term }) => term)),
        steps: [
            reduced(rule, integrand, x, writeIntegrals(summands, x)),
            ...known.flatMap(({ steps }) => steps),
        ],
    };
};

/** sin(ax² + bx + c) und cos(ax² + bx + c) über die Fresnel-Integrale */
export const byFresnel: Strategy = (integrand, { x }) => {
    if (!isFunction(integrand, 'sin', 'cos')) return null;
    const coefficients = visibleCoefficients(integrand.argument);
    if (coefficients?.length !== 3) return null;
    const [c = ZERO, b = ZERO, a = ONE] = coefficients;
    if (provenSign(a) !== 1) return null;
    const shifted = sum(x, quotient(b, product(TWO, a)));
    const phase = subtract(c, quotient(power(b, TWO), product(integer(4), a)));
    const scale = squareRoot(product(TWO, a, reciprocal(PI)));
    const sine = call('S', product(scale, shifted));
    const cosine = call('C', product(scale, shifted));
    const result =
        integrand.name === 'sin'
            ? sum(product(call('cos', phase), sine), product(call('sin', phase), cosine))
            : subtract(product(call('cos', phase), cosine), product(call('sin', phase), sine));
    return solved('Fresnel-Integral', integrand, x, product(reciprocal(scale), result));
};

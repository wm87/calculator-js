import { greatestCommonDivisor, rational, type Rational } from '../../exact/rational.ts';
import { linearCoefficients } from '../polynomials.ts';
import {
    call,
    childrenOf,
    equals,
    expand,
    factorsOf,
    HALF,
    isFunction,
    isInteger,
    isZero,
    mapChildren,
    negate,
    number,
    ONE,
    power,
    product,
    quotient,
    reciprocal,
    replace,
    splitCoefficient,
    splitPower,
    squareRoot,
    subtermsOf,
    subtract,
    sum,
    TWO,
    ZERO,
    type Term,
} from '../term.ts';
import { isProvablyZero } from '../identity.ts';
import { simplify } from '../simplify.ts';
import {
    looksLike,
    operator,
    reduced,
    solved,
    writeAssignment,
    writeIntegral,
    type Context,
    type Integral,
    type Strategy,
} from './common.ts';
import { smoothTangents } from './continuity.ts';

const MAX_HARMONIC = 12;
/** sin(kθ) hat ausgeschrieben Grad k; für cos(1,001x) neben cos(x) wäre schon k = 1001. */
const MAX_MULTIPLE = 24;

type Wave = Extract<Term, { type: 'function' }> & { readonly name: 'cos' | 'sin' };

const isWave = (term: Term): term is Wave => isFunction(term, 'sin', 'cos');

/** sin α·sin β, sin α·cos β und cos α·cos β als Summe */
function multiplyWaves(a: Wave, b: Wave): Term {
    const difference = subtract(a.argument, b.argument);
    const total = sum(a.argument, b.argument);
    const add = (first: Term, second: Term): Term => product(HALF, sum(first, second));
    if (a.name === 'sin' && b.name === 'sin') {
        return add(call('cos', difference), negate(call('cos', total)));
    }
    if (a.name === 'cos' && b.name === 'cos') {
        return add(call('cos', difference), call('cos', total));
    }
    const [sine, cosine] = a.name === 'sin' ? [a, b] : [b, a];
    return add(
        call('sin', sum(sine.argument, cosine.argument)),
        call('sin', subtract(sine.argument, cosine.argument)),
    );
}

/** Schreibt Produkte und Potenzen von Sinus und Kosinus als Summe über Vielfache des Winkels. */
function linearize(term: Term): Term {
    const expanded = expand(term);
    if (expanded.type === 'sum') return sum(...expanded.terms.map(linearize));
    const waves: Wave[] = [];
    const rest: Term[] = [];
    for (const factor of factorsOf(expanded)) {
        const [base, exponent] = splitPower(factor);
        const count = isInteger(exponent) ? Number(exponent.value.n) : 0;
        if (isWave(base) && count > 0 && count <= MAX_HARMONIC) {
            waves.push(...Array.from({ length: count }, () => base));
        } else {
            rest.push(factor);
        }
    }
    const [first, second, ...others] = waves;
    if (first === undefined || second === undefined) return expanded;
    return linearize(product(...rest, multiplyWaves(first, second), ...others));
}

/** Produkte und Potenzen von Winkelfunktionen über Additionstheoreme */
export const byAdditionTheorems: Strategy = (integrand, { x, integrate }) => {
    const count = factorsOf(integrand).reduce((total, factor) => {
        const [base, exponent] = splitPower(factor);
        if (!isWave(base)) return total;
        return isInteger(exponent) && exponent.value.n > 0n
            ? total + Number(exponent.value.n)
            : Infinity;
    }, 0);
    if (count < 2 || count > MAX_HARMONIC || hasOddPower(integrand)) return null;
    const linear = linearize(integrand);
    const result = integrate(linear);
    if (result === null) return null;
    return {
        term: result.term,
        steps: [
            reduced('Additionstheoreme', integrand, x, writeIntegral(linear, x)),
            ...result.steps,
        ],
    };
};

/** Grad als Polynom in Sinus und Kosinus; Infinity, wenn noch etwas anderes von x abhängt */
function degreeInWaves(term: Term): number {
    if (term.isConstant) return 0;
    if (isWave(term)) return 1;
    switch (term.type) {
        case 'sum':
            return Math.max(...term.terms.map(degreeInWaves));
        case 'product':
            return term.factors.reduce((degree, factor) => degree + degreeInWaves(factor), 0);
        case 'power':
            return isInteger(term.exponent) && term.exponent.value.n > 0n
                ? Number(term.exponent.value.n) * degreeInWaves(term.base)
                : Infinity;
        default:
            return Infinity;
    }
}

/** (1 + cos x)²: Ausmultipliziert bleiben einzelne Potenzen, die einfacher sind als t = tan(x/2). */
export const byMultiplyingOut: Strategy = (integrand, { x, integrate }) => {
    const hasSum = factorsOf(integrand).some((factor) => splitPower(factor)[0].type === 'sum');
    if (!hasSum || degreeInWaves(integrand) > MAX_HARMONIC) return null;
    const expanded = expand(integrand);
    const result = expanded.type === 'sum' ? integrate(expanded) : null;
    if (result === null) return null;
    return {
        term: result.term,
        steps: [
            reduced('Ausmultiplizieren', integrand, x, writeIntegral(expanded, x)),
            ...result.steps,
        ],
    };
};

/** sinᵐ·cosⁿ mit einer ungeraden Potenz löst eine Substitution übersichtlicher. */
function hasOddPower(integrand: Term): boolean {
    const powers = factorsOf(integrand).map(splitPower);
    const [first] = powers;
    if (first === undefined || !isWave(first[0])) return false;
    const { argument } = first[0];
    return (
        powers.every(([base]) => isWave(base) && equals(base.argument, argument)) &&
        powers.some(([, exponent]) => isInteger(exponent) && exponent.value.n % 2n !== 0n)
    );
}

/** Drückt Tangens, Hyperbelfunktionen bleiben unberührt, durch Sinus und Kosinus aus. */
export function withoutTangent(term: Term): Term {
    if (isFunction(term, 'tan')) {
        const argument = withoutTangent(term.argument);
        return quotient(call('sin', argument), call('cos', argument));
    }
    return mapChildren(term, withoutTangent);
}

function commonMeasure(a: Rational, b: Rational): Rational {
    return rational(greatestCommonDivisor(a.n * b.d, b.n * a.d), a.d * b.d);
}

/** Größter Winkel θ, von dem alle vorkommenden Winkel ganzzahlige Vielfache sind */
function baseAngle(waves: readonly Wave[]): Term | null {
    let measure: Rational | null = null;
    let direction: Term | null = null;
    for (const { argument } of waves) {
        const linear = linearCoefficients(argument);
        if (linear === null || !isZero(linear.offset)) {
            return waves.every((wave) => wave.argument.key === argument.key) && linear !== null
                ? argument
                : null;
        }
        const [coefficient, rest] = splitCoefficient(argument);
        if (direction !== null && direction.key !== rest.key) return null;
        direction = rest;
        measure = measure === null ? coefficient : commonMeasure(measure, coefficient);
    }
    if (measure === null || direction === null) return null;
    const size: Rational = measure.n < 0n ? { n: -measure.n, d: measure.d } : measure;
    return product(number(size), direction);
}

/** sin(kθ) und cos(kθ) durch sin θ und cos θ */
function multipleAngle(count: number, sine: Term, cosine: Term): readonly [Term, Term] {
    let [s, c]: [Term, Term] = [ZERO, ONE];
    for (let index = 0; index < count; index += 1) {
        [s, c] = [
            expand(sum(product(s, cosine), product(c, sine))),
            expand(subtract(product(c, cosine), product(s, sine))),
        ];
    }
    return [s, c];
}

/** k für den Winkel kθ */
function multipleOf({ argument }: Wave, angle: Term): number {
    const ratio = quotient(argument, angle);
    return isInteger(ratio) ? Number(ratio.value.n) : 1;
}

function reduceAngles(term: Term, angle: Term, sine: Term, cosine: Term): Term {
    if (isWave(term)) {
        const [s, c] = multipleAngle(multipleOf(term, angle), sine, cosine);
        return term.name === 'sin' ? s : c;
    }
    return mapChildren(term, (child) => reduceAngles(child, angle, sine, cosine));
}

interface Choice {
    readonly rule: string;
    readonly target: Term;
    readonly integrand: Term;
    /** Winkel θ, falls t = tan θ gewählt wurde */
    readonly theta?: Term;
}

/**
 * Regeln von Bioche: Je nach Symmetrie genügt cos θ, sin θ oder tan θ als neue Variable, sonst
 * hilft immer t = tan(θ/2).
 */
function chooseSubstitution(
    f: Term,
    [s, c]: readonly [Term, Term],
    angle: Term,
    slope: Term,
    t: Term,
): Choice {
    const flip = (term: Term, ...targets: readonly Term[]): Term =>
        targets.reduce((result, target) => replace(result, target, negate(target)), term);
    const isSame = (a: Term, b: Term): boolean => isProvablyZero(subtract(a, b));
    const square = power(t, TWO);
    const other = squareRoot(subtract(ONE, square));
    const perSlope = reciprocal(slope);

    const isOddInSine = isSame(flip(f, s), negate(f));
    const isOddInCosine = isSame(flip(f, c), negate(f));
    // Bei 1/(sin θ·cos θ) passen alle drei, der Tangens führt dann am schnellsten zum Ziel.
    const prefersTangent = isOddInSine && isOddInCosine && !isPolynomialIn(f);
    if (isOddInSine && !prefersTangent) {
        const integrand = replace(replace(expand(quotient(f, s)), s, other), c, t);
        return {
            rule: 'Substitution mit dem Kosinus',
            target: call('cos', angle),
            integrand: product(negate(perSlope), integrand),
        };
    }
    if (isOddInCosine && !prefersTangent) {
        const integrand = replace(replace(expand(quotient(f, c)), c, other), s, t);
        return {
            rule: 'Substitution mit dem Sinus',
            target: call('sin', angle),
            integrand: product(perSlope, integrand),
        };
    }
    const hypotenuse = sum(square, ONE);
    if (isSame(flip(f, s, c), f)) {
        const cosine = power(hypotenuse, negate(HALF));
        const integrand = replace(replace(f, s, product(t, cosine)), c, cosine);
        return {
            rule: 'Substitution mit dem Tangens',
            target: call('tan', angle),
            theta: angle,
            integrand: product(perSlope, expandPowers(integrand), reciprocal(hypotenuse)),
        };
    }
    const integrand = replace(
        replace(f, s, quotient(product(TWO, t), hypotenuse)),
        c,
        quotient(subtract(ONE, square), hypotenuse),
    );
    return {
        rule: 'Weierstraß-Substitution',
        target: call('tan', product(HALF, angle)),
        theta: product(HALF, angle),
        integrand: product(TWO, perSlope, integrand, reciprocal(hypotenuse)),
    };
}

/** Ob sin und cos nur mit natürlichen Exponenten vorkommen */
function isPolynomialIn(f: Term): boolean {
    return factorsOf(f).every((factor) => {
        const [base, exponent] = splitPower(factor);
        return isWave(base) && isInteger(exponent) && exponent.value.n > 0n;
    });
}

const expandPowers = (term: Term): Term => mapChildren(term, expand);

/** Gebrochen rationale Funktionen von sin, cos und tan */
export const byBioche: Strategy = (integrand, context) => {
    const { x, nextVariable: t } = context;
    const f = withoutTangent(integrand);
    const waves = subtermsOf(f).filter(isWave);
    if (waves.length === 0) return null;
    const angle = baseAngle(waves);
    const slope = angle === null ? null : linearCoefficients(angle)?.slope;
    if (angle === null || slope == null) return null;
    if (waves.some((wave) => multipleOf(wave, angle) > MAX_MULTIPLE)) return null;

    const [s, c] = [call('sin', angle), call('cos', angle)];
    const inBase = reduceAngles(f, angle, s, c);
    if (!dependsOnlyOn(inBase, s, c)) return null;
    const choice = chooseSubstitution(inBase, [s, c], angle, slope, t);
    return substitute(choice, integrand, x, context);
};

/** Beliebige Funktionen von tan θ, auch √(tan x): t = tan θ mit dx = dt/(1 + t²) */
export const byTangent: Strategy = (integrand, context) => {
    const { x, nextVariable: t } = context;
    const target = subtermsOf(integrand).find((part) => isFunction(part, 'tan'));
    const slope =
        target?.type === 'function' ? linearCoefficients(target.argument)?.slope : undefined;
    if (target === undefined || slope === undefined) return null;
    const outer = replace(integrand, target, t);
    if (subtermsOf(outer).some((part) => equals(part, x))) return null;
    const transformed = product(reciprocal(slope), outer, reciprocal(sum(power(t, TWO), ONE)));
    return substitute(
        { rule: 'Substitution mit dem Tangens', target, integrand: transformed },
        integrand,
        x,
        context,
    );
};

/** Ob außer sin θ und cos θ nichts mehr von x abhängt */
function dependsOnlyOn(term: Term, s: Term, c: Term): boolean {
    if (term.key === s.key || term.key === c.key || term.isConstant) return true;
    if (term.type === 'power' && !isInteger(term.exponent)) return false;
    const parts = childrenOf(term);
    return (
        term.type !== 'function' &&
        parts.length > 0 &&
        parts.every((part) => dependsOnlyOn(part, s, c))
    );
}

function substitute(
    { rule, target, integrand, theta }: Choice,
    original: Term,
    x: Term,
    context: Context,
): Integral | null {
    const simplified = simplify(integrand);
    const inside: Term[] = [];
    const result = context.substitute(original, target, (inner) => {
        const solution = inner.integrate(simplified);
        if (solution === null) return null;
        inside.push(solution.term);
        const step = reduced(
            rule,
            original,
            x,
            writeIntegral(simplified, inner.x),
            operator('  mit  '),
            writeAssignment(inner.x, target),
        );
        return { term: solution.term, steps: [step, ...solution.steps] };
    });
    const [solution] = inside;
    if (result === null || solution === undefined || theta === undefined) return result;
    const smooth = smoothTangents(solution, context.nextVariable, theta);
    if (looksLike(smooth, result.term)) return result;
    // Die Glättung ändert F auf jedem Teilintervall um eine andere Konstante.
    const conclusion = 'Stetig fortsetzen: Zwischen den Polen des Tangens ändert sich nur C';
    return {
        term: smooth,
        steps: [...result.steps, ...solved(conclusion, original, x, smooth).steps],
    };
}

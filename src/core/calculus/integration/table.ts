import { coefficientsOf, isMultipliedOut, linearCoefficients } from '../polynomials.ts';
import {
    call,
    equals,
    exp,
    expand,
    factorsOf,
    fraction,
    HALF,
    integer,
    isFunction,
    isInteger,
    negate,
    ONE,
    PI,
    power,
    product,
    quotient,
    reciprocal,
    splitPower,
    squareRoot,
    subtract,
    sum,
    TWO,
    type FunctionName,
    type Term,
} from '../term.ts';
import { reduced, solved, writeIntegral, type Strategy } from './common.ts';
import { logarithmOfAbsolute } from './quadratic.ts';

/** u, falls der Term das Vorzeichen von u ist: u/|u| oder |u|/u */
function signedBy(term: Term): Term | null {
    const [first, second, ...others] = factorsOf(term);
    if (first === undefined || second === undefined || others.length > 0) return null;
    const u = [first, second].map((factor) => splitPower(factor)[0]).find(isAbsolute)?.argument;
    if (u === undefined) return null;
    const size = call('abs', u);
    return equals(term, quotient(u, size)) || equals(term, quotient(size, u)) ? u : null;
}

const isAbsolute = (term: Term): term is Extract<Term, { type: 'function' }> =>
    isFunction(term, 'abs');

/** Stammfunktion der Funktion selbst */
function ofFunction(name: FunctionName, u: Term): Term | null {
    const square = power(u, TWO);
    const own = call(name, u);
    const inverseRoot = power(PI, fraction(-1, 2));
    switch (name) {
        case 'abs':
            return product(HALF, u, own);
        case 'acos':
            return subtract(product(u, own), squareRoot(subtract(ONE, square)));
        case 'asin':
            return sum(product(u, own), squareRoot(subtract(ONE, square)));
        case 'atan':
            return subtract(product(u, own), product(HALF, call('ln', sum(square, ONE))));
        case 'cos':
            return call('sin', u);
        case 'cosh':
            return call('sinh', u);
        case 'ln':
            return subtract(product(u, own), u);
        case 'sin':
            return negate(call('cos', u));
        case 'sinh':
            return call('cosh', u);
        case 'tan':
            return negate(logarithmOfAbsolute(call('cos', u)));
        case 'tanh':
            return call('ln', call('cosh', u));
        case 'C':
            return subtract(product(u, own), quotient(call('sin', product(HALF, PI, square)), PI));
        case 'Ci':
            return subtract(product(u, own), call('sin', u));
        case 'Ei':
            return subtract(product(u, own), exp(u));
        case 'S':
            return sum(product(u, own), quotient(call('cos', product(HALF, PI, square)), PI));
        case 'Si':
            return sum(product(u, own), call('cos', u));
        case 'erf':
            return sum(product(u, own), product(inverseRoot, exp(negate(square))));
        case 'erfi':
            return subtract(product(u, own), product(inverseRoot, exp(square)));
    }
}

/** Stammfunktionen von 1/sin, 1/cos² und ähnlichen Kehrwerten */
function ofReciprocal(name: FunctionName, exponent: bigint, u: Term): Term | null {
    const half = product(HALF, u);
    switch (`${name}^${exponent}`) {
        case 'cos^-1':
            return logarithmOfAbsolute(quotient(sum(call('sin', u), ONE), call('cos', u)));
        case 'cos^-2':
            return call('tan', u);
        case 'cosh^-1':
            return product(TWO, call('atan', exp(u)));
        case 'cosh^-2':
            return call('tanh', u);
        case 'sin^-1':
            return logarithmOfAbsolute(call('tan', half));
        case 'sin^-2':
            return negate(quotient(call('cos', u), call('sin', u)));
        case 'sinh^-1':
            return logarithmOfAbsolute(call('tanh', half));
        case 'sinh^-2':
            return negate(quotient(call('cosh', u), call('sinh', u)));
        case 'tan^-1':
            return logarithmOfAbsolute(call('sin', u));
        case 'tanh^-1':
            return logarithmOfAbsolute(call('sinh', u));
        default:
            return null;
    }
}

/** Grundintegral in u, falls der Integrand eine bekannte Funktion von u ist, sonst `null` */
function lookUp(integrand: Term): { readonly u: Term; readonly result: Term } | null {
    if (integrand.type === 'function') {
        const { name, argument } = integrand;
        if (name === 'ln' && isFunction(argument, 'abs')) {
            const u = argument.argument;
            return { u, result: subtract(product(u, integrand), u) };
        }
        const result = ofFunction(name, argument);
        return result === null ? null : { u: argument, result };
    }
    const signed = signedBy(integrand);
    if (signed !== null) return { u: signed, result: call('abs', signed) };
    if (integrand.type !== 'power') return null;
    const { base, exponent } = integrand;
    if (base.isConstant) {
        return { u: exponent, result: quotient(integrand, call('ln', base)) };
    }
    if (!exponent.isConstant) return null;
    if (base.type === 'function' && isInteger(exponent)) {
        const result = ofReciprocal(base.name, exponent.value.n, base.argument);
        if (result !== null) return { u: base.argument, result };
    }
    if (exponent.key === negate(ONE).key) return { u: base, result: logarithmOfAbsolute(base) };
    const next = sum(exponent, ONE);
    return { u: base, result: quotient(power(base, next), next) };
}

/** Grundintegrale, auch mit linearem Inneren: ∫ f(ax + b) dx = F(ax + b)/a */
export const byTable: Strategy = (integrand, { x }) => {
    const found = lookUp(integrand);
    if (found === null) return null;
    const linear = linearCoefficients(found.u);
    if (linear === null) return null;
    const isPlain = found.u.key === x.key;
    return solved(
        isPlain ? 'Grundintegral' : 'Grundintegral mit linearem Inneren',
        integrand,
        x,
        product(reciprocal(linear.slope), found.result),
    );
};

/** Polynome gliedweise nach der Potenzregel */
export const byPowerRule: Strategy = (integrand, { x }) => {
    const coefficients = coefficientsOf(integrand);
    if (coefficients === null) return null;
    const terms = coefficients.map((value, degree) =>
        product(value, fraction(1, degree + 1), power(x, integer(degree + 1))),
    );
    const result = sum(...terms);
    if (isMultipliedOut(integrand)) return solved('Potenzregel', integrand, x, result);
    const powers = expand(integrand);
    return {
        term: result,
        steps: [
            reduced('Ausmultiplizieren', integrand, x, writeIntegral(powers, x)),
            ...solved('Potenzregel', powers, x, result).steps,
        ],
    };
};

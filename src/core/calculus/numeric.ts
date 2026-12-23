import { toNumber } from '../exact/rational.ts';
import { Ci, Ei, erf, erfi, fresnelC, fresnelS, Si } from './special-functions.ts';
import { constantValue, isInteger, isNumber, type FunctionName, type Term } from './term.ts';

export type RealFunction = (x: number) => number;

const FUNCTIONS: Readonly<Record<FunctionName, RealFunction>> = {
    C: fresnelC,
    Ci,
    Ei,
    S: fresnelS,
    Si,
    abs: Math.abs,
    acos: Math.acos,
    asin: Math.asin,
    atan: Math.atan,
    cos: Math.cos,
    cosh: Math.cosh,
    erf,
    erfi,
    ln: Math.log,
    sin: Math.sin,
    sinh: Math.sinh,
    tan: Math.tan,
    tanh: Math.tanh,
};

function compilePower(base: RealFunction, exponent: Term): RealFunction {
    if (!isNumber(exponent)) {
        const power = compile(exponent);
        return (x) => {
            const value = base(x);
            return value > 0 ? value ** power(x) : NaN;
        };
    }
    const power = toNumber(exponent.value);
    if (power === 0.5) return (x) => Math.sqrt(base(x));
    if (power === -0.5) return (x) => 1 / Math.sqrt(base(x));
    if (isInteger(exponent)) return (x) => base(x) ** power;
    return (x) => {
        const value = base(x);
        return value < 0 ? NaN : value ** power;
    };
}

function compile(term: Term): RealFunction {
    switch (term.type) {
        case 'number':
        case 'constant': {
            const value = constantValue(term);
            return () => value;
        }
        case 'variable':
            return (x) => x;
        case 'sum': {
            const parts = term.terms.map(compile);
            return (x) => {
                let total = 0;
                for (const part of parts) total += part(x);
                return total;
            };
        }
        case 'product': {
            const parts = term.factors.map(compile);
            return (x) => {
                let result = 1;
                for (const part of parts) result *= part(x);
                return result;
            };
        }
        case 'power': {
            if (term.base.type === 'constant' && term.base.name === 'e') {
                const exponent = compile(term.exponent);
                return (x) => Math.exp(exponent(x));
            }
            return compilePower(compile(term.base), term.exponent);
        }
        case 'function': {
            const apply = FUNCTIONS[term.name];
            const argument = compile(term.argument);
            return (x) => apply(argument(x));
        }
    }
}

/** Übersetzt einen Term in eine schnelle Funktion; `NaN` außerhalb des Definitionsbereichs. */
export function toFunction(term: Term): RealFunction {
    const evaluate = compile(term);
    return (x) => {
        const value = evaluate(x);
        return Number.isFinite(value) ? value : NaN;
    };
}

/** Gleitkommawert eines konstanten Terms, auch mit Integralfunktionen. */
export function valueOf(term: Term): number {
    return compile(term)(NaN);
}

import { Ci, Ei, erf, erfi, fresnelC, fresnelS, Si } from '../calculus/special-functions.ts';
import { CalculatorError, undefinedValue } from '../errors.ts';
import type {
    BinaryOperator,
    FunctionName,
    PostfixOperator,
    UnaryFunctionName,
} from './tokenizer.ts';

/** Grad, Bogenmaß und Gon (Neugrad), mit dem Maß einer vollen Umdrehung */
export const FULL_TURN = { DEG: 360, RAD: 2 * Math.PI, GON: 400 } as const;
export type AngleUnit = keyof typeof FULL_TURN;
export const ANGLE_UNITS = Object.keys(FULL_TURN) as readonly AngleUnit[];

const DEGREES_PER_RADIAN = 180 / Math.PI;
const MAX_FACTORIAL = 170;

function factorial(n: number): number {
    if (n < 0 || !Number.isInteger(n)) {
        throw undefinedValue('Fakultät nur für ganze Zahlen ≥ 0');
    }
    if (n > MAX_FACTORIAL) return Infinity;
    let product = 1;
    for (let factor = 2; factor <= n; factor += 1) product *= factor;
    return product;
}

interface Wave {
    readonly sine: number;
    readonly cosine: number;
}

/** Ab dieser Unschärfe des Arguments wäre „fast null“ kein Rundungsrest mehr, sondern geraten. */
const MAX_SNAPPED = 1e-9;

/** Entfernt Rundungsreste, die allein aus der endlichen Darstellung des Arguments entstehen. */
function snapToZero(value: number, argument: number): number {
    const spacing = Math.abs(argument) * Number.EPSILON;
    return spacing < MAX_SNAPPED && Math.abs(value) <= spacing ? 0 : value;
}

/** Für Winkel bis 45°; bei 30° und 45° stehen die Werte ohne Umweg über π fest. */
function smallWave(degrees: number): Wave {
    const radians = degrees / DEGREES_PER_RADIAN;
    const sine = Math.abs(degrees) === 30 ? Math.sign(degrees) / 2 : Math.sin(radians);
    return { sine, cosine: Math.abs(degrees) === 45 ? Math.abs(sine) : Math.cos(radians) };
}

/**
 * Sinus und Kosinus. In Grad und Gon ist der Abstand zum nächsten Vielfachen eines rechten Winkels
 * ohne Rundung bekannt; so bleiben cos(3690) null und tan(89.999999) neben dem Pol genau.
 */
function waveOf(value: number, unit: AngleUnit): Wave {
    if (unit === 'RAD') {
        // Für kleine Argumente gilt sin(x) ≈ x; dort gibt es keinen Rundungsrest.
        const sine = Math.abs(value) < 1 ? Math.sin(value) : snapToZero(Math.sin(value), value);
        return { sine, cosine: snapToZero(Math.cos(value), value) };
    }
    const right = FULL_TURN[unit] / 4;
    const rest = value % FULL_TURN[unit];
    const quarters = Math.round(rest / right);
    const distance = rest - quarters * right;
    const { sine, cosine } = smallWave(unit === 'DEG' ? distance : (distance * 9) / 10);
    switch (((quarters % 4) + 4) % 4) {
        case 0:
            return { sine, cosine };
        case 1:
            return { sine: cosine, cosine: -sine };
        case 2:
            return { sine: -sine, cosine: -cosine };
        default:
            return { sine: -cosine, cosine: sine };
    }
}

const sine = (value: number, unit: AngleUnit): number => waveOf(value, unit).sine;
const cosine = (value: number, unit: AngleUnit): number => waveOf(value, unit).cosine;

function tangent(value: number, unit: AngleUnit): number {
    const wave = waveOf(value, unit);
    if (wave.cosine === 0) throw undefinedValue('Tangens nicht definiert');
    return wave.sine / wave.cosine;
}

/** Kehrwert einer Winkelfunktion; an ihren Nullstellen gibt es ihn nicht. */
function reciprocalOf(name: string, value: number): number {
    if (value === 0) throw undefinedValue(`${name} nicht definiert`);
    return 1 / value;
}

function cotangent(value: number, unit: AngleUnit): number {
    const denominator = sine(value, unit);
    if (denominator === 0) throw undefinedValue('Kotangens nicht definiert');
    const cos = cosine(value, unit);
    return cos === 0 ? 0 : 1 / tangent(value, unit);
}

export function fromRadians(value: number, unit: AngleUnit): number {
    return unit === 'RAD' ? value : (value / (2 * Math.PI)) * FULL_TURN[unit];
}

export function toRadians(value: number, unit: AngleUnit): number {
    return unit === 'RAD' ? value : (value / FULL_TURN[unit]) * 2 * Math.PI;
}

/** Winkel in Grad in das gewählte Maß umrechnen */
export function fromDegrees(value: number, unit: AngleUnit): number {
    return unit === 'DEG' ? value : (value / 360) * FULL_TURN[unit];
}

function requirePositive(value: number): number {
    if (value <= 0) throw undefinedValue('Logarithmus nur für Werte > 0');
    return value;
}

function requireIntegers(name: string, values: readonly number[], isSigned = true): void {
    if (values.some((value) => !Number.isInteger(value) || (value < 0 && !isSigned))) {
        throw undefinedValue(`${name} nur für ganze Zahlen${isSigned ? '' : ' ≥ 0'}`);
    }
    // Darüber ist nicht jede ganze Zahl eine Gleitkommazahl.
    if (!values.every(Number.isSafeInteger)) {
        throw new CalculatorError('overflow', `Zahl zu groß für ${name}`);
    }
}

/** Kaufmännisch gerundet, also symmetrisch zur Null: −2,5 wird zu −3. */
export const roundHalfAway = (value: number): number =>
    Math.sign(value) * Math.round(Math.abs(value)) + 0;

/** Rest mit dem Vorzeichen des Teilers: −7 mod 3 = 2 */
export const modulo = (value: number, divisor: number): number =>
    value - divisor * Math.floor(value / divisor);

function greatestCommonDivisor(a: number, b: number): number {
    let [x, y] = [Math.abs(a), Math.abs(b)];
    while (y !== 0) [x, y] = [y, x % y];
    return x;
}

function applyUnary(name: UnaryFunctionName, value: number, unit: AngleUnit): number {
    switch (name) {
        case 'sin':
            return sine(value, unit);
        case 'cos':
            return cosine(value, unit);
        case 'tan':
            return tangent(value, unit);
        case 'cot':
            return cotangent(value, unit);
        case 'sec':
            return reciprocalOf('Sekans', cosine(value, unit));
        case 'csc':
            return reciprocalOf('Kosekans', sine(value, unit));
        case 'asin':
            return fromRadians(Math.asin(value), unit);
        case 'acos':
            return fromRadians(Math.acos(value), unit);
        case 'atan':
            return fromRadians(Math.atan(value), unit);
        case 'sinh':
            return Math.sinh(value);
        case 'cosh':
            return Math.cosh(value);
        case 'tanh':
            return Math.tanh(value);
        case 'asinh':
            return Math.asinh(value);
        case 'acosh':
            return Math.acosh(value);
        case 'atanh':
            // Bei ±1 hat die Funktion Pole.
            return Math.abs(value) < 1 ? Math.atanh(value) : NaN;
        case '√':
            return Math.sqrt(value);
        case '∛':
            return Math.cbrt(value);
        case 'exp':
            return Math.exp(value);
        case 'abs':
            return Math.abs(value);
        case 'floor':
            return Math.floor(value);
        case 'ceil':
            return Math.ceil(value);
        case 'round':
            return roundHalfAway(value);
        case 'sign':
            return Math.sign(value);
        case 'erf':
            return erf(value);
        case 'erfi':
            return erfi(value);
        case 'Si':
            return Si(value);
        case 'Ci':
            return Ci(value);
        case 'Ei':
            return Ei(value);
        case 'S':
            return fresnelS(value);
        case 'C':
            return fresnelC(value);
        case 'ln':
            return Math.log(requirePositive(value));
    }
}

function logarithm(value: number, base: number): number {
    requirePositive(value);
    if (base === 1) throw undefinedValue('Logarithmus zur Basis 1 ist nicht definiert');
    // Diese beiden sind genauer als der Quotient: log₂ 8 ist genau 3.
    if (base === 10) return Math.log10(value);
    if (base === 2) return Math.log2(value);
    return Math.log(value) / Math.log(requirePositive(base));
}

export function applyFunction(
    name: FunctionName,
    values: readonly number[],
    unit: AngleUnit,
): number {
    const [value = NaN, second] = values;
    switch (name) {
        case 'log':
            return logarithm(value, second ?? 10);
        case 'max':
            return Math.max(...values);
        case 'min':
            return Math.min(...values);
        case 'ggT':
            requireIntegers(name, values);
            return greatestCommonDivisor(value, second ?? NaN);
        case 'kgV': {
            requireIntegers(name, values);
            const other = second ?? NaN;
            if (value === 0 || other === 0) return 0;
            return Math.abs(value / greatestCommonDivisor(value, other)) * Math.abs(other);
        }
        default:
            return applyUnary(name, value, unit);
    }
}

/** Zahl der Auswahlen von k aus n, mit (`nPr`) oder ohne Reihenfolge (`nCr`) */
function arrangements(operator: 'nCr' | 'nPr', n: number, k: number): number {
    requireIntegers(operator, [n, k], false);
    if (k > n) return 0;
    const count = operator === 'nCr' ? Math.min(k, n - k) : k;
    let result = 1;
    for (let step = 1; step <= count && Number.isFinite(result); step += 1) {
        result *= n - count + step;
        if (operator === 'nCr') result /= step;
    }
    return operator === 'nCr' ? Math.round(result) : result;
}

export function applyPostfix(
    operator: PostfixOperator,
    value: number,
    unit: AngleUnit = 'DEG',
): number {
    switch (operator) {
        case '°':
            return fromDegrees(value, unit);
        case '!':
            return factorial(value);
        case '%':
            return value / 100;
    }
}

export function applyBinary(operator: BinaryOperator, left: number, right: number): number {
    switch (operator) {
        case '+':
            return left + right;
        case '-':
            return left - right;
        case '×':
            return left * right;
        case '÷':
            if (right === 0) throw undefinedValue('Division durch null');
            return left / right;
        case 'mod':
            if (right === 0) throw undefinedValue('Modulo durch null');
            return modulo(left, right);
        case '^':
            if (left === 0 && right < 0) throw undefinedValue('Division durch null');
            if (left === 0 && right === 0) throw undefinedValue('0⁰ ist nicht definiert');
            // JavaScript rechnet NaN⁰ = 1; ohne Basis gibt es aber keine Potenz.
            return Number.isNaN(left) ? NaN : left ** right;
        case 'nCr':
        case 'nPr':
            return arrangements(operator, left, right);
    }
}

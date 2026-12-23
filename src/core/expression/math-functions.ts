import { CalculatorError } from '../errors.ts';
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

function undefinedResult(message = 'Nicht definiert'): CalculatorError {
    return new CalculatorError('domain', message);
}

function factorial(n: number): number {
    if (n < 0 || !Number.isInteger(n)) {
        throw undefinedResult('Fakultät nur für ganze Zahlen ≥ 0');
    }
    if (n > MAX_FACTORIAL) return Infinity;
    let product = 1;
    for (let factor = 2; factor <= n; factor += 1) product *= factor;
    return product;
}

/**
 * Sinus in Grad. Die Reduktion auf eine Periode ist exakt, Vielfache von 30° werden ohne
 * Umweg über π bestimmt. So bleiben auch `sin(1800)` und `cos(3690)` exakt null.
 */
function sinDegrees(degrees: number): number {
    const turn = ((degrees % 360) + 360) % 360;
    if (turn > 180) return -sinDegrees(turn - 180);
    if (turn === 0 || turn === 180) return 0;
    if (turn === 30 || turn === 150) return 0.5;
    if (turn === 90) return 1;
    return Math.sin(turn / DEGREES_PER_RADIAN);
}

function cosDegrees(degrees: number): number {
    const turn = Math.abs(degrees % 360);
    if (turn % 30 === 0) return sinDegrees(turn + 90);
    return Math.cos(turn / DEGREES_PER_RADIAN);
}

/** Entfernt Rundungsreste, die allein aus der endlichen Darstellung des Arguments entstehen. */
function snapToZero(value: number, argument: number): number {
    return Math.abs(value) <= Math.abs(argument) * Number.EPSILON ? 0 : value;
}

/** Grad und Gon werden als Grad gerechnet, damit besondere Winkel exakt bleiben. */
function toDegrees(value: number, unit: 'DEG' | 'GON'): number {
    return unit === 'DEG' ? value : (value * 9) / 10;
}

function sine(value: number, unit: AngleUnit): number {
    if (unit !== 'RAD') return sinDegrees(toDegrees(value, unit));
    // Für kleine Argumente gilt sin(x) ≈ x; dort gibt es keinen Rundungsrest.
    return Math.abs(value) < 1 ? Math.sin(value) : snapToZero(Math.sin(value), value);
}

function cosine(value: number, unit: AngleUnit): number {
    if (unit !== 'RAD') return cosDegrees(toDegrees(value, unit));
    return snapToZero(Math.cos(value), value);
}

function tangent(value: number, unit: AngleUnit): number {
    const denominator = cosine(value, unit);
    if (denominator === 0) throw undefinedResult('Tangens nicht definiert');
    if (unit !== 'RAD' && toDegrees(value, unit) % 45 === 0) {
        return Math.round(sine(value, unit) / denominator);
    }
    return sine(value, unit) / denominator;
}

/** Kehrwert einer Winkelfunktion; an ihren Nullstellen gibt es ihn nicht. */
function reciprocalOf(name: string, value: number): number {
    if (value === 0) throw undefinedResult(`${name} nicht definiert`);
    return 1 / value;
}

function cotangent(value: number, unit: AngleUnit): number {
    const denominator = sine(value, unit);
    if (denominator === 0) throw undefinedResult('Kotangens nicht definiert');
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
    if (value <= 0) throw undefinedResult('Logarithmus nur für Werte > 0');
    return value;
}

function requireIntegers(name: string, values: readonly number[]): void {
    if (values.some((value) => !Number.isSafeInteger(value))) {
        throw undefinedResult(`${name} nur für ganze Zahlen`);
    }
}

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
            return Math.atanh(value);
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
            // Kaufmännisch, also symmetrisch zur Null: −2,5 wird zu −3.
            return Math.sign(value) * Math.round(Math.abs(value));
        case 'log2':
            return Math.log2(requirePositive(value));
        case 'ln':
            return Math.log(requirePositive(value));
    }
}

export function applyFunction(
    name: FunctionName,
    values: readonly number[],
    unit: AngleUnit,
): number {
    const [value = NaN, second] = values;
    switch (name) {
        case 'log': {
            const logarithm = Math.log10(requirePositive(value));
            if (second === undefined) return logarithm;
            if (second === 1) throw undefinedResult('Logarithmus zur Basis 1 ist nicht definiert');
            return Math.log(value) / Math.log(requirePositive(second));
        }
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
    if (!Number.isSafeInteger(n) || !Number.isSafeInteger(k) || n < 0 || k < 0) {
        throw undefinedResult(`${operator} nur für ganze Zahlen ≥ 0`);
    }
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
        case '²':
            return value ** 2;
        case '³':
            return value ** 3;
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
            if (right === 0) throw undefinedResult('Division durch null');
            return left / right;
        case 'mod':
            if (right === 0) throw undefinedResult('Modulo durch null');
            // Der Rest hat das Vorzeichen des Teilers: −7 mod 3 = 2.
            return left - right * Math.floor(left / right);
        case '^':
            if (left === 0 && right < 0) throw undefinedResult('Division durch null');
            if (left === 0 && right === 0) throw undefinedResult('0⁰ ist nicht definiert');
            return left ** right;
        case 'nCr':
        case 'nPr':
            return arrangements(operator, left, right);
    }
}

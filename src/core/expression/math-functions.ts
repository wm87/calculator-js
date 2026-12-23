import { CalculatorError } from '../errors.ts';
import type { BinaryOperator, FunctionName, PostfixOperator } from './tokenizer.ts';

export type AngleUnit = 'DEG' | 'RAD';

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

function sine(value: number, unit: AngleUnit): number {
    if (unit === 'DEG') return sinDegrees(value);
    // Für kleine Argumente gilt sin(x) ≈ x; dort gibt es keinen Rundungsrest.
    return Math.abs(value) < 1 ? Math.sin(value) : snapToZero(Math.sin(value), value);
}

function cosine(value: number, unit: AngleUnit): number {
    return unit === 'DEG' ? cosDegrees(value) : snapToZero(Math.cos(value), value);
}

function tangent(value: number, unit: AngleUnit): number {
    const denominator = cosine(value, unit);
    if (denominator === 0) throw undefinedResult('Tangens nicht definiert');
    if (unit === 'DEG' && value % 45 === 0) {
        return Math.round(sinDegrees(value) / denominator);
    }
    return sine(value, unit) / denominator;
}

function fromRadians(value: number, unit: AngleUnit): number {
    return unit === 'DEG' ? value * DEGREES_PER_RADIAN : value;
}

export function applyFunction(name: FunctionName, value: number, unit: AngleUnit): number {
    switch (name) {
        case 'sin':
            return sine(value, unit);
        case 'cos':
            return cosine(value, unit);
        case 'tan':
            return tangent(value, unit);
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
        case '√':
            return Math.sqrt(value);
        case 'log':
            if (value <= 0) throw undefinedResult('Logarithmus nur für Werte > 0');
            return Math.log10(value);
        case 'ln':
            if (value <= 0) throw undefinedResult('Logarithmus nur für Werte > 0');
            return Math.log(value);
    }
}

export function applyPostfix(operator: PostfixOperator, value: number): number {
    switch (operator) {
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
            return left % right;
        case '^':
            if (left === 0 && right < 0) throw undefinedResult('Division durch null');
            return left ** right;
    }
}

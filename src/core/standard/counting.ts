import { CalculatorError } from '../errors.ts';
import {
    absolute,
    bitLength,
    greatestCommonDivisor,
    leastCommonMultiple,
} from '../exact/rational.ts';

/** Rechnungen, die nur mit ganzen Zahlen einen Sinn haben */

const MAX_FACTORIAL = 2000n;
/** Rund 12000 Ziffern; damit sind auch Wurzel und Logarithmus des Ergebnisses schnell gezogen. */
const MAX_ARRANGEMENT_BITS = 40_000;

const tooLarge = (): CalculatorError => new CalculatorError('overflow', 'Zahl zu groß');

/** Meldung, wenn eine der Zahlen nicht passt */
export const needsIntegers = (name: string, isSigned = false): string =>
    `${name} nur für ganze Zahlen${isSigned ? '' : ' ≥ 0'}`;

export function factorial(n: bigint): bigint {
    if (n > MAX_FACTORIAL) throw tooLarge();
    let result = 1n;
    for (let factor = 2n; factor <= n; factor += 1n) result *= factor;
    return result;
}

export function arrangements(operator: 'nCr' | 'nPr', n: bigint, k: bigint): bigint {
    if (k > n) return 0n;
    const count = operator === 'nCr' && n - k < k ? n - k : k;
    // n·(n − 1)·… hat höchstens nᵏ als Wert; durch k! geteilt bleiben höchstens (e·n/k)ᵏ.
    const bitsPerFactor =
        operator === 'nPr' || count === 0n ? bitLength(n) : bitLength(n / count) + Math.LOG2E;
    if (Number(count) * bitsPerFactor > MAX_ARRANGEMENT_BITS) throw tooLarge();
    let result = 1n;
    for (let step = 1n; step <= count; step += 1n) {
        result *= n - count + step;
        if (operator === 'nCr') result /= step;
    }
    return result;
}

export function commonMeasure(name: 'ggT' | 'kgV', a: bigint, b: bigint): bigint {
    if (name === 'ggT') return greatestCommonDivisor(a, b);
    return a === 0n || b === 0n ? 0n : absolute(leastCommonMultiple(a, b));
}

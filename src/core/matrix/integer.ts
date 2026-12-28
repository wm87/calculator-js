import type { Matrix } from './field.ts';
import { build, columnsOf, entryAt, power } from './matrix.ts';
import { spend } from '../budget.ts';
import type { Polynomial } from '../exact/polynomial.ts';
import {
    absolute,
    bitLength,
    leastCommonMultiple,
    rational,
    type Rational,
} from '../exact/rational.ts';

/**
 * Bruchmatrix als ganzzahlige Matrix mit gemeinsamem Nenner. Lange Rechnungen kürzen damit erst am
 * Ende statt bei jedem Zwischenschritt.
 */
export interface IntegerMatrix {
    readonly rows: Matrix<bigint>;
    readonly denominator: bigint;
}

/** Darüber würde das Kürzen der Einträge spürbar dauern, und kein Bruch wäre noch lesbar. */
const MAX_EXACT_BITS = 6000;

export function toIntegers(matrix: Matrix<Rational>): IntegerMatrix {
    const denominator = matrix.flat().reduce((lcm, { d }) => leastCommonMultiple(lcm, d), 1n);
    return {
        rows: matrix.map((row) => row.map(({ n, d }) => (n * denominator) / d)),
        denominator,
    };
}

/** Verbucht eine Rechnung, in der Determinanten der ganzen Matrix vorkommen. */
export function spendOnDeterminants({ rows, denominator }: IntegerMatrix): void {
    const bits = Math.max(bitLength(denominator), ...rows.flat().map(bitLength));
    spend(Math.ceil((rows.length * bits) ** 2 / 150));
}

export function integerIdentity(size: number): bigint[][] {
    return build(size, size, (row, column) => (row === column ? 1n : 0n));
}

export function multiplyIntegers(a: Matrix<bigint>, b: Matrix<bigint>): bigint[][] {
    return build(a.length, columnsOf(b), (row, column) =>
        b.reduce((sum, _, k) => sum + entryAt(a, row, k) * entryAt(b, k, column), 0n),
    );
}

/** Exakte Potenz oder `null`, wenn die Zahlen dafür zu groß würden. */
export function powerExactly(matrix: Matrix<Rational>, exponent: number): Matrix<Rational> | null {
    const { rows, denominator } = toIntegers(matrix);
    const largest = rows.flat().reduce((max, value) => {
        const magnitude = absolute(value);
        return magnitude > max ? magnitude : max;
    }, denominator);
    if (bitLength(largest) * exponent > MAX_EXACT_BITS) return null;

    const result = power(rows, exponent, integerIdentity(rows.length), multiplyIntegers);
    const divisor = denominator ** BigInt(exponent);
    return result.map((row) => row.map((value) => rational(value, divisor)));
}

/**
 * Charakteristisches Polynom mit ganzzahligen Koeffizienten nach Faddejew und Leverrier. Gerechnet
 * wird mit der ganzzahligen Matrix D·A, damit keine Brüche gekürzt werden müssen.
 */
export function characteristicPolynomial(matrix: Matrix<Rational>): Polynomial {
    const size = matrix.length;
    const integers = toIntegers(matrix);
    const { rows, denominator } = integers;
    spendOnDeterminants(integers);

    const coefficients: bigint[] = [1n];
    let auxiliary = integerIdentity(size);
    for (let k = 1; k <= size; k += 1) {
        const product = multiplyIntegers(rows, auxiliary);
        const sum = product.reduce((total, _, i) => total + entryAt(product, i, i), 0n);
        const coefficient = -sum / BigInt(k);
        coefficients.unshift(coefficient);
        auxiliary = addToDiagonal(product, coefficient);
    }
    // Die Nullstellen gehören zu D·A; Einsetzen von D·x führt zurück zu A.
    return coefficients.map((value, power) => value * denominator ** BigInt(power));
}

/** A + value·E */
export const addToDiagonal = (matrix: Matrix<bigint>, value: bigint): bigint[][] =>
    matrix.map((row, r) => row.map((entry, c) => (r === c ? entry + value : entry)));

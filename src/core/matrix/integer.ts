import type { Matrix } from './field.ts';
import { build, columnsOf, entryAt, power } from './matrix.ts';
import { absolute, leastCommonMultiple, rational, type Rational } from '../exact/rational.ts';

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
    if (largest.toString(2).length * exponent > MAX_EXACT_BITS) return null;

    const result = power(rows, exponent, integerIdentity(rows.length), multiplyIntegers);
    const divisor = denominator ** BigInt(exponent);
    return result.map((row) => row.map((value) => rational(value, divisor)));
}

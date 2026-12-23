import { kernel } from './elimination.ts';
import {
    entryToNumber,
    isExact,
    isRational,
    maximumMagnitude,
    RATIONALS,
    realField,
    toNumbers,
    type Entry,
    type Field,
    type Matrix,
} from './field.ts';
import { integerIdentity, multiplyIntegers, toIntegers } from './integer.ts';
import { add, build, columnsOf, entryAt, identity, multiply, scale, transpose } from './matrix.ts';
import { findRoots, type Polynomial, type PolynomialRoot } from '../exact/polynomial.ts';
import {
    fromNumber,
    greatestCommonDivisor,
    leastCommonMultiple,
    rational,
    type Rational,
} from '../exact/rational.ts';

/** Relative Toleranz für Kerne zu gerundeten Eigenwerten. */
const EIGENVECTOR_TOLERANCE = 1e-9;
/** Bei gerundeten Einträgen zerfallen mehrfache Eigenwerte in dicht benachbarte. */
const CLUSTER_TOLERANCE = 1e-6;

export interface Eigenvalue extends PolynomialRoot {
    /** Basis des Eigenraums als Spalten; `null` bei nicht reellen Eigenwerten. */
    readonly vectors: Matrix | null;
}

function toRationals(matrix: Matrix): Matrix<Rational> {
    return isExact(matrix)
        ? matrix
        : matrix.map((row) => row.map((value) => (isRational(value) ? value : fromNumber(value))));
}

/**
 * Charakteristisches Polynom mit ganzzahligen Koeffizienten nach Faddejew und Leverrier. Gerechnet
 * wird mit der ganzzahligen Matrix D·A, damit keine Brüche gekürzt werden müssen.
 */
export function characteristicPolynomial(matrix: Matrix<Rational>): Polynomial {
    const size = matrix.length;
    const { rows, denominator } = toIntegers(matrix);

    const coefficients: bigint[] = [1n];
    let auxiliary = integerIdentity(size);
    for (let k = 1; k <= size; k += 1) {
        const product = multiplyIntegers(rows, auxiliary);
        const sum = product.reduce((total, _, i) => total + entryAt(product, i, i), 0n);
        const coefficient = -sum / BigInt(k);
        coefficients.unshift(coefficient);
        auxiliary = product.map((row, r) =>
            row.map((value, c) => (r === c ? value + coefficient : value)),
        );
    }
    // Die Nullstellen gehören zu D·A; Einsetzen von D·x führt zurück zu A.
    return coefficients.map((value, power) => value * denominator ** BigInt(power));
}

/** Erweitert jede Spalte auf teilerfremde ganze Zahlen, zum Beispiel (1/2, 1) auf (1, 2). */
export function clearDenominators(vectors: Matrix<Rational>): Matrix<Rational> {
    return transpose(
        transpose(vectors).map((vector) => {
            const factor = vector.reduce((lcm, { d }) => leastCommonMultiple(lcm, d), 1n);
            const integers = vector.map(({ n, d }) => (n * factor) / d);
            const divisor = integers.reduce(greatestCommonDivisor, 0n);
            return integers.map((value) => rational(value / divisor));
        }),
    );
}

function eigenspace<T extends Entry>(field: Field<T>, matrix: Matrix<T>, value: T): T[][] {
    const shift = scale(field, field.negate(value), identity(field, matrix.length));
    return kernel(field, add(field, matrix, shift));
}

/** Fasst dicht benachbarte Nullstellen zu einer mehrfachen zusammen. */
function mergeClusters(roots: readonly PolynomialRoot[], magnitude: number): PolynomialRoot[] {
    const clusters: PolynomialRoot[] = [];
    for (const root of roots) {
        const re = entryToNumber(root.re);
        const index = clusters.findIndex(
            (cluster) =>
                Math.hypot(entryToNumber(cluster.re) - re, cluster.im - root.im) <=
                CLUSTER_TOLERANCE * magnitude,
        );
        const cluster = clusters[index];
        if (cluster === undefined) {
            clusters.push({ re, im: root.im, multiplicity: root.multiplicity });
            continue;
        }
        const multiplicity = cluster.multiplicity + root.multiplicity;
        const average = (a: number, b: number): number =>
            (a * cluster.multiplicity + b * root.multiplicity) / multiplicity;
        clusters[index] = {
            re: average(entryToNumber(cluster.re), re),
            im: average(cluster.im, root.im),
            multiplicity,
        };
    }
    return clusters.map((cluster) =>
        Math.abs(cluster.im) <= CLUSTER_TOLERANCE * magnitude ? { ...cluster, im: 0 } : cluster,
    );
}

/** Eigenwerte absteigend, komplexe zuletzt. */
export function eigenvalues(matrix: Matrix): Eigenvalue[] {
    const numbers = toNumbers(matrix);
    const magnitude = maximumMagnitude(numbers);
    const isExactMatrix = isExact(matrix);
    const found = findRoots(characteristicPolynomial(toRationals(matrix)));
    const roots = isExactMatrix ? found : mergeClusters(found, magnitude);

    const tolerance = isExactMatrix ? EIGENVECTOR_TOLERANCE : CLUSTER_TOLERANCE;
    const vectorsOf = ({ re, im }: PolynomialRoot): Matrix | null => {
        if (im !== 0) return null;
        if (isExactMatrix && isRational(re)) {
            return clearDenominators(eigenspace(RATIONALS, matrix, re));
        }
        return eigenspace(realField(tolerance * magnitude), numbers, entryToNumber(re));
    };
    return roots
        .map((root) => ({ ...root, vectors: vectorsOf(root) }))
        .sort(
            (a, b) =>
                Number(a.im !== 0) - Number(b.im !== 0) ||
                entryToNumber(b.re) - entryToNumber(a.re) ||
                b.im - a.im,
        );
}

/** Singulärwerte absteigend: Wurzeln der Eigenwerte von AᵀA, das hier exakt gebildet wird. */
export function singularValues(matrix: Matrix): number[] {
    const exact = toRationals(matrix);
    const wide = matrix.length < columnsOf(matrix);
    const [left, right] = wide ? [exact, transpose(exact)] : [transpose(exact), exact];
    return findRoots(characteristicPolynomial(multiply(RATIONALS, left, right)))
        .flatMap(({ re, multiplicity }) =>
            Array.from({ length: multiplicity }, () => Math.sqrt(Math.max(0, entryToNumber(re)))),
        )
        .sort((a, b) => b - a);
}

/** A = Q · R mit orthogonalem Q; Spiegelungen nach Householder sind numerisch stabil. */
export function decomposeQr(matrix: Matrix<number>): {
    readonly q: Matrix<number>;
    readonly r: Matrix<number>;
} {
    const rows = matrix.length;
    const field = realField(0);
    let q: Matrix<number> = identity(field, rows);
    let r = matrix;

    const reflect = (vector: readonly number[]): void => {
        const reflection = build(
            rows,
            rows,
            (i, j) => (i === j ? 1 : 0) - 2 * (vector[i] ?? 0) * (vector[j] ?? 0),
        );
        q = multiply(field, q, reflection);
        r = multiply(field, reflection, r);
    };

    for (let column = 0; column < Math.min(rows - 1, columnsOf(matrix)); column += 1) {
        const below = r.map((row, index) => (index < column ? 0 : (row[column] ?? 0)));
        const length = Math.hypot(...below);
        if (length === 0) continue;
        const head = below[column] ?? 0;
        const vector = below.map((value, index) =>
            index === column ? value + (head < 0 ? -length : length) : value,
        );
        const norm = Math.hypot(...vector);
        reflect(vector.map((value) => value / norm));
    }

    // Eindeutig wird die Zerlegung erst durch eine nichtnegative Diagonale von R.
    const signs = r.map((row, index) => ((row[index] ?? 0) < 0 ? -1 : 1));
    return {
        q: q.map((row) => row.map((value, column) => value * (signs[column] ?? 1))),
        r: r.map((row, index) => row.map((value) => value * (signs[index] ?? 1))),
    };
}

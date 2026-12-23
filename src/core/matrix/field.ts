import {
    add,
    divide,
    multiply,
    negate,
    ONE,
    toNumber,
    ZERO,
    type Rational,
} from '../exact/rational.ts';

/** Matrixeintrag: exakt als Bruch oder gerundet als Gleitkommazahl. */
export type Entry = Rational | number;

export type Matrix<T = Entry> = readonly (readonly T[])[];

/** Rechenregeln eines Zahlbereichs; damit gelten alle Verfahren exakt wie gerundet. */
export interface Field<T extends Entry> {
    readonly zero: T;
    readonly one: T;
    readonly add: (a: T, b: T) => T;
    readonly negate: (a: T) => T;
    readonly multiply: (a: T, b: T) => T;
    readonly divide: (a: T, b: T) => T;
    readonly isZero: (a: T) => boolean;
    /** Eignung als Pivotelement; das größte gewinnt, bei Gleichstand das erste. */
    readonly pivotQuality: (a: T) => number;
}

export const RATIONALS: Field<Rational> = {
    zero: ZERO,
    one: ONE,
    add,
    negate,
    multiply,
    divide,
    isZero: ({ n }) => n === 0n,
    // Ohne Rundungsfehler ist jeder Pivot gleich gut. So bleiben Zeilentausche die Ausnahme.
    pivotQuality: () => 1,
};

/** Gleitkommazahlen; Beträge bis `tolerance` gelten als Rundungsrest. */
export function realField(tolerance: number): Field<number> {
    return {
        zero: 0,
        one: 1,
        add: (a, b) => a + b,
        negate: (a) => -a,
        multiply: (a, b) => a * b,
        divide: (a, b) => a / b,
        isZero: (a) => Math.abs(a) <= tolerance,
        pivotQuality: Math.abs,
    };
}

export function isRational(entry: Entry): entry is Rational {
    return typeof entry !== 'number';
}

export function entryToNumber(entry: Entry): number {
    return isRational(entry) ? toNumber(entry) : entry;
}

export function isExact(matrix: Matrix): matrix is Matrix<Rational> {
    return matrix.every((row) => row.every(isRational));
}

export function toNumbers(matrix: Matrix): number[][] {
    return matrix.map((row) => row.map(entryToNumber));
}

export function maximumMagnitude(matrix: Matrix<number>): number {
    return Math.max(0, ...matrix.flat().map(Math.abs));
}

/** Toleranz relativ zur Größenordnung, damit auch sehr kleine Matrizen richtig behandelt werden. */
export function toleranceOf(...matrices: readonly Matrix<number>[]): number {
    const sizes = matrices.flatMap((rows) => [rows.length, rows[0]?.length ?? 0]);
    const magnitude = Math.max(...matrices.map(maximumMagnitude));
    return magnitude * Math.max(...sizes) * 4 * Number.EPSILON;
}

/** Rechnet exakt, solange alle Einträge exakt sind, sonst einheitlich mit Gleitkommazahlen. */
export function inCommonField<R>(
    matrices: readonly Matrix[],
    compute: <T extends Entry>(field: Field<T>, ...matrices: Matrix<T>[]) => R,
): R {
    if (matrices.every(isExact)) return compute(RATIONALS, ...matrices);
    const numbers = matrices.map(toNumbers);
    return compute(realField(toleranceOf(...numbers)), ...numbers);
}

import { spend } from '../budget.ts';
import { CalculatorError } from '../errors.ts';
import { costOf, type Entry, type Field, type Matrix } from './field.ts';

export const MAX_SIZE = 8;

export function build<T>(
    rows: number,
    columns: number,
    valueAt: (row: number, column: number) => T,
): T[][] {
    return Array.from({ length: rows }, (_, row) =>
        Array.from({ length: columns }, (__, column) => valueAt(row, column)),
    );
}

export function columnsOf(matrix: Matrix<unknown>): number {
    return matrix[0]?.length ?? 0;
}

export function entryAt<T>(matrix: Matrix<T>, row: number, column: number): T {
    const entries = matrix[row];
    if (entries === undefined || column < 0 || column >= entries.length) {
        throw new RangeError(`Eintrag ${row},${column} existiert nicht`);
    }
    return entries[column] as T;
}

export function describeSize(matrix: Matrix<unknown>): string {
    return `${matrix.length}×${columnsOf(matrix)}`;
}

export function requireSquare(matrix: Matrix<unknown>, operation: string): void {
    if (matrix.length === columnsOf(matrix)) return;
    throw new CalculatorError(
        'dimension',
        `${operation} braucht eine quadratische Matrix, diese ist ${describeSize(matrix)}.`,
    );
}

export function identity<T extends Entry>(field: Field<T>, size: number): T[][] {
    return build(size, size, (row, column) => (row === column ? field.one : field.zero));
}

export function transpose<T>(matrix: Matrix<T>): T[][] {
    return build(columnsOf(matrix), matrix.length, (row, column) => entryAt(matrix, column, row));
}

export function add<T extends Entry>(field: Field<T>, a: Matrix<T>, b: Matrix<T>): T[][] {
    if (a.length !== b.length || columnsOf(a) !== columnsOf(b)) {
        throw new CalculatorError(
            'dimension',
            `Addieren geht nur bei gleicher Größe, hier ${describeSize(a)} und ${describeSize(b)}.`,
        );
    }
    return a.map((row, r) =>
        row.map((value, c) => {
            const other = entryAt(b, r, c);
            spend(costOf(value, other));
            return field.add(value, other);
        }),
    );
}

export function scale<T extends Entry>(field: Field<T>, factor: T, matrix: Matrix<T>): T[][] {
    return matrix.map((row) =>
        row.map((value) => {
            spend(costOf(factor, value));
            return field.multiply(factor, value);
        }),
    );
}

export function multiply<T extends Entry>(field: Field<T>, a: Matrix<T>, b: Matrix<T>): T[][] {
    if (columnsOf(a) !== b.length) {
        throw new CalculatorError(
            'dimension',
            `${describeSize(a)} mal ${describeSize(b)} geht nicht: Links braucht es so viele Spalten wie rechts Zeilen.`,
        );
    }
    return build(a.length, columnsOf(b), (row, column) =>
        b.reduce((sum, _, k) => {
            const [left, right] = [entryAt(a, row, k), entryAt(b, k, column)];
            // Bei verschiedenen Nennern wächst schon die Summe weit über ihre Summanden hinaus.
            spend(costOf(sum, left, right));
            return field.add(sum, field.multiply(left, right));
        }, field.zero),
    );
}

/** Potenz mit nichtnegativem Exponenten durch wiederholtes Quadrieren. */
export function power<T>(
    matrix: Matrix<T>,
    exponent: number,
    unit: Matrix<T>,
    times: (a: Matrix<T>, b: Matrix<T>) => Matrix<T>,
): Matrix<T> {
    let result = unit;
    let base = matrix;
    for (let rest = exponent; rest > 0; rest = Math.floor(rest / 2)) {
        if (rest % 2 === 1) result = times(result, base);
        if (rest > 1) base = times(base, base);
    }
    return result;
}

export function trace<T extends Entry>(field: Field<T>, matrix: Matrix<T>): T {
    return matrix.reduce((sum, _, i) => field.add(sum, entryAt(matrix, i, i)), field.zero);
}

export function joinColumns<T>(left: Matrix<T>, right: Matrix<T>): T[][] {
    return left.map((row, index) => [...row, ...(right[index] ?? [])]);
}

export function takeColumns<T>(matrix: Matrix<T>, start: number, end?: number): T[][] {
    return matrix.map((row) => row.slice(start, end));
}

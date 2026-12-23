import { CalculatorError } from './errors.ts';

export type Matrix = readonly (readonly number[])[];

export const MAX_MATRIX_SIZE = 8;

export function createMatrix(
    rows: number,
    columns: number,
    valueAt: (row: number, column: number) => number,
): number[][] {
    return Array.from({ length: rows }, (_, row) =>
        Array.from({ length: columns }, (__, column) => valueAt(row, column)),
    );
}

export function identity(rows: number, columns = rows): number[][] {
    return createMatrix(rows, columns, (row, column) => (row === column ? 1 : 0));
}

export function columnCount(matrix: Matrix): number {
    return matrix[0]?.length ?? 0;
}

export function cell(matrix: Matrix, row: number, column: number): number {
    const value = matrix[row]?.[column];
    if (value === undefined) throw new RangeError(`Matrixzelle ${row},${column} existiert nicht`);
    return value;
}

function combine(
    a: Matrix,
    b: Matrix,
    symbol: string,
    operation: (left: number, right: number) => number,
): number[][] {
    if (a.length !== b.length || columnCount(a) !== columnCount(b)) {
        throw new CalculatorError(
            'dimension',
            `Dimensionen von A und B müssen für A ${symbol} B übereinstimmen.`,
        );
    }
    return a.map((values, row) => values.map((value, col) => operation(value, cell(b, row, col))));
}

export function add(a: Matrix, b: Matrix): number[][] {
    return combine(a, b, '+', (left, right) => left + right);
}

export function subtract(a: Matrix, b: Matrix): number[][] {
    return combine(a, b, '−', (left, right) => left - right);
}

export function multiply(a: Matrix, b: Matrix): number[][] {
    if (columnCount(a) !== b.length) {
        throw new CalculatorError(
            'dimension',
            `Spalten von A (${columnCount(a)}) müssen Zeilen von B (${b.length}) entsprechen.`,
        );
    }
    return createMatrix(a.length, columnCount(b), (row, column) =>
        b.reduce((sum, _, k) => sum + cell(a, row, k) * cell(b, k, column), 0),
    );
}

export function transpose(matrix: Matrix): number[][] {
    return createMatrix(columnCount(matrix), matrix.length, (row, column) =>
        cell(matrix, column, row),
    );
}

export interface Inversion {
    readonly determinant: number;
    /** `null`, wenn die Matrix im Rahmen der Rechengenauigkeit singulär ist. */
    readonly inverse: number[][] | null;
}

/** Gauß-Jordan-Verfahren mit Spaltenpivotisierung. */
export function invert(matrix: Matrix): Inversion {
    const size = matrix.length;
    if (size === 0 || matrix.some((row) => row.length !== size)) {
        throw new CalculatorError('dimension', 'Matrix muss quadratisch sein.');
    }

    // Relativ zur Größenordnung der Einträge, damit auch sehr kleine Matrizen invertierbar bleiben.
    const magnitude = Math.max(...matrix.flat().map(Math.abs));
    const tolerance = magnitude * size * Number.EPSILON;

    let work = matrix.map((values, row) => [
        ...values,
        ...values.map((_, column) => (row === column ? 1 : 0)),
    ]);
    let determinant = 1;

    for (let column = 0; column < size; column += 1) {
        let pivotRow = column;
        for (let row = column + 1; row < size; row += 1) {
            if (Math.abs(cell(work, row, column)) > Math.abs(cell(work, pivotRow, column))) {
                pivotRow = row;
            }
        }

        const pivot = cell(work, pivotRow, column);
        if (Math.abs(pivot) <= tolerance) return { determinant: 0, inverse: null };
        determinant *= pivotRow === column ? pivot : -pivot;

        const pivotValues = (work[pivotRow] ?? []).map((value) => value / pivot);
        const displaced = work[column] ?? [];
        work = work.map((values, row) => {
            if (row === column) return pivotValues;
            const source = row === pivotRow ? displaced : values;
            const factor = source[column] ?? 0;
            return source.map((value, index) => value - factor * (pivotValues[index] ?? 0));
        });
    }

    return { determinant, inverse: work.map((row) => row.slice(size)) };
}

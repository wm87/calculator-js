import type { Entry, Field, Matrix } from './field.ts';
import { build, columnsOf, entryAt, identity, joinColumns, takeColumns } from './matrix.ts';

/** Zeilenumformung; Zeilen sind ab 0 nummeriert. */
export type RowOperation<T = Entry> =
    | { readonly type: 'swap'; readonly row: number; readonly other: number }
    | { readonly type: 'divide'; readonly row: number; readonly by: T }
    | {
          readonly type: 'subtract';
          readonly row: number;
          readonly factor: T;
          readonly source: number;
      };

export interface Step<T = Entry> {
    readonly operations: readonly RowOperation<T>[];
    readonly matrix: Matrix<T>;
}

/** Veränderliche Arbeitskopie, die ihre Umformungen mitschreibt. */
class Tableau<T extends Entry> {
    readonly rows: (readonly T[])[];
    readonly steps: Step<T>[] = [];
    readonly #field: Field<T>;

    constructor(field: Field<T>, matrix: Matrix<T>) {
        this.#field = field;
        this.rows = [...matrix];
    }

    /** Führt die Umformungen aus und hält sie als einen Schritt des Rechenwegs fest. */
    record(...operations: readonly RowOperation<T>[]): void {
        if (operations.length === 0) return;
        for (const operation of operations) this.#apply(operation);
        this.steps.push({ operations, matrix: [...this.rows] });
    }

    /** Beste Pivotzeile ab `start` oder `null`, wenn die Spalte dort nur Nullen enthält. */
    findPivot(column: number, start: number): number | null {
        let best: number | null = null;
        let bestQuality = 0;
        for (let row = start; row < this.rows.length; row += 1) {
            const value = entryAt(this.rows, row, column);
            if (this.#field.isZero(value)) continue;
            const quality = this.#field.pivotQuality(value);
            if (best === null || quality > bestQuality) {
                best = row;
                bestQuality = quality;
            }
        }
        return best;
    }

    #apply(operation: RowOperation<T>): void {
        const { multiply, divide, negate, add, isZero, zero } = this.#field;
        const target = this.rows[operation.row] ?? [];
        switch (operation.type) {
            case 'swap':
                this.rows[operation.row] = this.rows[operation.other] ?? [];
                this.rows[operation.other] = target;
                break;
            case 'divide':
                this.rows[operation.row] = target.map((value) => divide(value, operation.by));
                break;
            case 'subtract': {
                const source = this.rows[operation.source] ?? [];
                const factor = negate(operation.factor);
                this.rows[operation.row] = target.map((value, column) => {
                    const next = add(value, multiply(factor, source[column] ?? zero));
                    return isZero(next) ? zero : next;
                });
                break;
            }
        }
    }
}

export interface Reduction<T> {
    readonly matrix: Matrix<T>;
    readonly pivotColumns: readonly number[];
    readonly steps: readonly Step<T>[];
}

/** Reduzierte Zeilenstufenform. Pivots werden nur in den ersten `limit` Spalten gesucht. */
export function reduce<T extends Entry>(
    field: Field<T>,
    matrix: Matrix<T>,
    limit = columnsOf(matrix),
): Reduction<T> {
    const tableau = new Tableau(field, matrix);
    const pivotColumns: number[] = [];

    for (let column = 0; column < limit && pivotColumns.length < matrix.length; column += 1) {
        const target = pivotColumns.length;
        const pivotRow = tableau.findPivot(column, target);
        if (pivotRow === null) continue;
        if (pivotRow !== target) tableau.record({ type: 'swap', row: target, other: pivotRow });

        const pivot = entryAt(tableau.rows, target, column);
        if (!field.isZero(field.add(pivot, field.negate(field.one)))) {
            tableau.record({ type: 'divide', row: target, by: pivot });
        }
        tableau.record(
            ...tableau.rows.flatMap((row, index): RowOperation<T>[] => {
                const factor = row[column] ?? field.zero;
                if (index === target || field.isZero(factor)) return [];
                return [{ type: 'subtract', row: index, factor, source: target }];
            }),
        );
        pivotColumns.push(column);
    }
    return { matrix: tableau.rows, pivotColumns, steps: tableau.steps };
}

function swapItems(list: unknown[], a: number, b: number): void {
    [list[a], list[b]] = [list[b], list[a]];
}

/** P · A = L · U */
export interface LuDecomposition<T> {
    readonly permutation: Matrix<T>;
    readonly lower: Matrix<T>;
    readonly upper: Matrix<T>;
    readonly swaps: number;
    readonly steps: readonly Step<T>[];
}

/** Dreieckszerlegung mit Zeilentausch, auch für nicht quadratische Matrizen. */
export function decomposeLu<T extends Entry>(
    field: Field<T>,
    matrix: Matrix<T>,
): LuDecomposition<T> {
    const size = matrix.length;
    const tableau = new Tableau(field, matrix);
    const order = matrix.map((_, index) => index);
    const factors = build(size, size, () => field.zero);
    let swaps = 0;

    for (let column = 0, target = 0; column < columnsOf(matrix) && target < size; column += 1) {
        const pivotRow = tableau.findPivot(column, target);
        if (pivotRow === null) continue;
        if (pivotRow !== target) {
            tableau.record({ type: 'swap', row: target, other: pivotRow });
            swapItems(order, target, pivotRow);
            swapItems(factors, target, pivotRow);
            swaps += 1;
        }

        const pivot = entryAt(tableau.rows, target, column);
        const operations = tableau.rows.flatMap((row, index): RowOperation<T>[] => {
            const value = row[column] ?? field.zero;
            if (index <= target || field.isZero(value)) return [];
            const factor = field.divide(value, pivot);
            const factorRow = factors[index];
            if (factorRow !== undefined) factorRow[target] = factor;
            return [{ type: 'subtract', row: index, factor, source: target }];
        });
        tableau.record(...operations);
        target += 1;
    }

    return {
        permutation: build(size, size, (row, column) =>
            order[row] === column ? field.one : field.zero,
        ),
        lower: build(size, size, (row, column) =>
            row === column ? field.one : entryAt(factors, row, column),
        ),
        upper: tableau.rows,
        swaps,
        steps: tableau.steps,
    };
}

export function determinant<T extends Entry>(
    field: Field<T>,
    matrix: Matrix<T>,
): { readonly value: T; readonly steps: readonly Step<T>[] } {
    const { upper, swaps, steps } = decomposeLu(field, matrix);
    const product = upper.reduce(
        (result, _, index) => field.multiply(result, entryAt(upper, index, index)),
        field.one,
    );
    return { value: swaps % 2 === 0 ? product : field.negate(product), steps };
}

function kernelOf<T extends Entry>(
    field: Field<T>,
    { matrix, pivotColumns }: Reduction<T>,
    unknowns: number,
): T[][] {
    const free = Array.from({ length: unknowns }, (_, column) => column).filter(
        (column) => !pivotColumns.includes(column),
    );
    return Array.from({ length: unknowns }, (_, row) =>
        free.map((freeColumn) => {
            if (row === freeColumn) return field.one;
            const pivotRow = pivotColumns.indexOf(row);
            return pivotRow === -1
                ? field.zero
                : field.negate(entryAt(matrix, pivotRow, freeColumn));
        }),
    );
}

/** Basis des Kerns als Spalten; ohne freie Unbekannte hat das Ergebnis keine Spalten. */
export function kernel<T extends Entry>(field: Field<T>, matrix: Matrix<T>): T[][] {
    return kernelOf(field, reduce(field, matrix), columnsOf(matrix));
}

export interface LinearSolution<T> {
    /** Eine spezielle Lösung oder `null`, wenn das System widersprüchlich ist. */
    readonly particular: Matrix<T> | null;
    /** Die Spalten spannen die Lösungen des homogenen Systems auf. */
    readonly kernel: Matrix<T>;
    readonly steps: readonly Step<T>[];
}

/** Löst A · X = B für alle Spalten von B zugleich. */
export function solve<T extends Entry>(
    field: Field<T>,
    a: Matrix<T>,
    b: Matrix<T>,
): LinearSolution<T> {
    const unknowns = columnsOf(a);
    const reduction = reduce(field, joinColumns(a, b), unknowns);
    const { matrix, pivotColumns, steps } = reduction;
    const isConsistent = matrix
        .slice(pivotColumns.length)
        .every((row) => row.slice(unknowns).every(field.isZero));
    const particular = build(unknowns, columnsOf(b), (row, column) => {
        const pivotRow = pivotColumns.indexOf(row);
        return pivotRow === -1 ? field.zero : entryAt(matrix, pivotRow, unknowns + column);
    });
    return {
        particular: isConsistent ? particular : null,
        kernel: kernelOf(field, reduction, unknowns),
        steps,
    };
}

export interface Inversion<T> {
    /** `null`, wenn die Matrix singulär ist. */
    readonly inverse: Matrix<T> | null;
    readonly steps: readonly Step<T>[];
}

export function invert<T extends Entry>(field: Field<T>, matrix: Matrix<T>): Inversion<T> {
    const size = matrix.length;
    const reduction = reduce(field, joinColumns(matrix, identity(field, size)), size);
    const isRegular = reduction.pivotColumns.length === size;
    return {
        inverse: isRegular ? takeColumns(reduction.matrix, size) : null,
        steps: reduction.steps,
    };
}

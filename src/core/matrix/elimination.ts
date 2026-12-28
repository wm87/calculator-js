import { spend } from '../budget.ts';
import { costOf, isExactZero, type Entry, type Field, type Matrix } from './field.ts';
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

    /**
     * Führt Umformungen zum Pivot in `column` aus und hält sie als einen Schritt des Rechenwegs
     * fest. Was nur Rundungsreste verschiebt, gehört nicht hinein, zählt aber für die Schranken.
     */
    record(column: number, operations: readonly RowOperation<T>[]): void {
        for (const operation of operations) this.#apply(operation, column);
        const visible = operations.filter((operation) => this.#isVisible(operation));
        if (visible.length > 0) this.steps.push({ operations: visible, matrix: [...this.rows] });
    }

    /** Zieht die Zeile `source` von allen Zeilen `targets` ab, damit ihre Spalte null wird. */
    eliminate(
        column: number,
        source: number,
        targets: readonly number[],
        factorOf: (value: T) => T,
    ): void {
        const operations = targets.flatMap((row): RowOperation<T>[] => {
            const factor = factorOf(entryAt(this.rows, row, column));
            return isExactZero(factor) ? [] : [{ type: 'subtract', row, factor, source }];
        });
        this.record(column, operations);
    }

    /**
     * Beste Pivotzeile ab `start` oder `null`, wenn die Spalte dort nur Nullen enthält. Zur Zeile
     * zählen nur die ersten `limit` Spalten; eine rechte Seite hat ihre eigene Größenordnung.
     */
    findPivot(column: number, start: number, limit: number): number | null {
        let best: number | null = null;
        let bestQuality = 0;
        for (let row = start; row < this.rows.length; row += 1) {
            const value = entryAt(this.rows, row, column);
            if (this.#field.isZero(value)) continue;
            const quality = this.#field.pivotQuality(value, (this.rows[row] ?? []).slice(0, limit));
            if (best === null || quality > bestQuality) {
                best = row;
                bestQuality = quality;
            }
        }
        return best;
    }

    /** Ob ab `start` ein Eintrag der Spalte `column` steht, der nur im Rahmen der Rundung null ist */
    isOpen(column: number, start: number): boolean {
        return this.rows.some(
            (_, row) => row >= start && !isExactZero(entryAt(this.rows, row, column)),
        );
    }

    #isVisible(operation: RowOperation<T>): boolean {
        const { add, isZero, negate, one } = this.#field;
        switch (operation.type) {
            case 'swap':
                return true;
            case 'divide':
                return !isZero(add(operation.by, negate(one)));
            case 'subtract':
                return !isZero(operation.factor);
        }
    }

    /** In der Spalte des Pivots steht das Ergebnis fest; gerechnet bliebe dort ein Rest. */
    #apply(operation: RowOperation<T>, pivotColumn: number): void {
        const { multiply, divide, negate, add, one, zero } = this.#field;
        const target = this.rows[operation.row] ?? [];
        switch (operation.type) {
            case 'swap':
                this.rows[operation.row] = this.rows[operation.other] ?? [];
                this.rows[operation.other] = target;
                break;
            case 'divide':
                this.rows[operation.row] = target.map((value, column) => {
                    if (column === pivotColumn) return one;
                    spend(costOf(value, operation.by));
                    return divide(value, operation.by);
                });
                break;
            case 'subtract': {
                const source = this.rows[operation.source] ?? [];
                const factor = negate(operation.factor);
                this.rows[operation.row] = target.map((value, column) => {
                    if (column === pivotColumn) return zero;
                    const other = source[column] ?? zero;
                    spend(costOf(value, factor, other));
                    return add(value, multiply(factor, other));
                });
                break;
            }
        }
    }
}

export interface Reduction<T> {
    readonly matrix: Matrix<T>;
    readonly pivotColumns: readonly number[];
    /** Ob eine Spalte nur im Rahmen der Rundung keinen Pivot hat; die Stufen stehen dann nicht fest. */
    readonly isOpen: boolean;
    /** Ob der Rang nur im Rahmen der Rundung nicht größer ist */
    readonly isRankOpen: boolean;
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
    let isOpen = false;

    for (let column = 0; column < limit && pivotColumns.length < matrix.length; column += 1) {
        const target = pivotColumns.length;
        const pivotRow = tableau.findPivot(column, target, limit);
        if (pivotRow === null) {
            isOpen ||= tableau.isOpen(column, target);
            continue;
        }
        if (pivotRow !== target) {
            tableau.record(column, [{ type: 'swap', row: target, other: pivotRow }]);
        }
        const by = entryAt(tableau.rows, target, column);
        tableau.record(column, [{ type: 'divide', row: target, by }]);
        const others = matrix.flatMap((_, index) => (index === target ? [] : index));
        tableau.eliminate(column, target, others, (value) => value);
        pivotColumns.push(column);
    }
    return {
        matrix: tableau.rows,
        pivotColumns,
        isOpen,
        isRankOpen: !takeColumns(tableau.rows.slice(pivotColumns.length), 0, limit)
            .flat()
            .every(isExactZero),
        steps: tableau.steps,
    };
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
    /** Teil rechts unten ab der ersten Spalte ohne Pivot; danach ist U keine Dreiecksmatrix mehr. */
    readonly rest: Matrix<T>;
    /** Ob eine Spalte nur im Rahmen der Rundung keinen Pivot hat */
    readonly isOpen: boolean;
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
    let rest: Matrix<T> = [];
    let isOpen = false;

    for (let column = 0, target = 0; column < columnsOf(matrix) && target < size; column += 1) {
        const pivotRow = tableau.findPivot(column, target, columnsOf(matrix));
        if (pivotRow === null) {
            if (rest.length === 0) rest = takeColumns(tableau.rows.slice(target), column);
            isOpen ||= tableau.isOpen(column, target);
            continue;
        }
        if (pivotRow !== target) {
            tableau.record(column, [{ type: 'swap', row: target, other: pivotRow }]);
            swapItems(order, target, pivotRow);
            swapItems(factors, target, pivotRow);
            swaps += 1;
        }

        const pivot = entryAt(tableau.rows, target, column);
        const below = matrix.flatMap((_, index) => (index <= target ? [] : index));
        for (const index of below) {
            const factorRow = factors[index];
            if (factorRow === undefined) continue;
            factorRow[target] = field.divide(entryAt(tableau.rows, index, column), pivot);
        }
        tableau.eliminate(column, target, below, (value) => field.divide(value, pivot));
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
        rest,
        isOpen,
        steps: tableau.steps,
    };
}

export function determinant<T extends Entry>(
    field: Field<T>,
    matrix: Matrix<T>,
): { readonly value: T; readonly steps: readonly Step<T>[] } {
    const { upper, swaps, rest, steps } = decomposeLu(field, matrix);
    const pivots = upper.slice(0, upper.length - rest.length);
    const product = pivots.reduce(
        (result, _, index) => field.multiply(result, entryAt(upper, index, index)),
        rest.length === 0 ? field.one : field.openDeterminant(rest),
    );
    return { value: swaps % 2 === 0 ? product : field.negate(product), steps };
}

/** Basis des Kerns als Spalten; ohne freie Unbekannte hat das Ergebnis keine Spalten. */
export function kernelOf<T extends Entry>(
    field: Field<T>,
    { matrix, pivotColumns }: Pick<Reduction<T>, 'matrix' | 'pivotColumns'>,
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

export const kernel = <T extends Entry>(field: Field<T>, matrix: Matrix<T>): T[][] =>
    kernelOf(field, reduce(field, matrix), columnsOf(matrix));

export interface LinearSolution<T> {
    /** Eine spezielle Lösung oder `null`, wenn das System widersprüchlich ist. */
    readonly particular: Matrix<T> | null;
    /** Die Spalten spannen die Lösungen des homogenen Systems auf. */
    readonly kernel: Matrix<T>;
    /** Ob das Ergebnis darauf beruht, dass etwas nur im Rahmen der Rundung null ist */
    readonly isOpen: boolean;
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
    const rest = matrix.slice(pivotColumns.length).flatMap((row) => row.slice(unknowns));
    const isConsistent = rest.every(field.isZero);
    const particular = build(unknowns, columnsOf(b), (row, column) => {
        const pivotRow = pivotColumns.indexOf(row);
        return pivotRow === -1 ? field.zero : entryAt(matrix, pivotRow, unknowns + column);
    });
    return {
        particular: isConsistent ? particular : null,
        kernel: kernelOf(field, reduction, unknowns),
        // Ein Widerspruch steht fest, sobald eine Zeile links genau null ist und rechts sicher nicht.
        isOpen: reduction.isRankOpen || (isConsistent && !rest.every(isExactZero)),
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

import { entryToNumber, type Matrix } from '../../../src/core/matrix/field.ts';

/** Die Einträge als Gleitkommazahlen, ohne ihre Schranken */
export const toNumbers = (matrix: Matrix): number[][] =>
    matrix.map((row) => row.map(entryToNumber));

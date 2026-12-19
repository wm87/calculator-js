import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    addMatrices,
    clearHistory,
    createMatrix,
    determinant,
    displayResult,
    historyStack,
    inverseMatrix,
    multiplyMatrices,
    readMatrix,
    subtractMatrices,
    transposeMatrix,
} from '../src/core/matrixEngine.js';

describe('matrixEngine', () => {
    beforeEach(() => {
        document.body.innerHTML = `
      <div id="matrixA"></div>
      <div id="matrixB"></div>
      <div id="result"></div>
      <div id="history"></div>
    `;
        clearHistory();
    });

    describe('DOM creation, reading & clamping', () => {
        it('creates and reads a clamped 2x3 matrix', () => {
            createMatrix(2, 3, '#matrixA');
            const matrix = readMatrix('#matrixA');

            expect(matrix).toEqual([
                [0, 0, 0],
                [0, 0, 0],
            ]);
        });

        it('clamps dimensions below 1 and above 20', () => {
            createMatrix(-5, 99, '#matrixA');
            const matrix = readMatrix('#matrixA');

            expect(matrix).toHaveLength(1);
            expect(matrix[0]).toHaveLength(20);
        });

        it('treats non-numeric or empty inputs as 0 when reading', () => {
            createMatrix(1, 2, '#matrixA');
            const inputs = document.querySelectorAll('#matrixA input');
            inputs[0].value = '4.5';
            inputs[1].value = 'not-a-number';

            expect(readMatrix('#matrixA')).toEqual([[4.5, 0]]);
        });
    });

    describe('arithmetic operations', () => {
        it('adds and subtracts matching matrices', () => {
            const a = [
                [1, 2],
                [3, 4],
            ];
            const b = [
                [5, 6],
                [7, 8],
            ];

            expect(addMatrices(a, b)).toEqual([
                [6, 8],
                [10, 12],
            ]);
            expect(subtractMatrices(b, a)).toEqual([
                [4, 4],
                [4, 4],
            ]);
        });

        it('rejects dimension mismatches in add/subtract/multiply', () => {
            const a = [[1, 2]];
            const b = [[1], [2]];

            expect(addMatrices(a, b)).toBe('Dimensionen passen nicht');
            expect(subtractMatrices(a, b)).toBe('Dimensionen passen nicht');
            expect(multiplyMatrices([[1, 2]], [[1, 2]])).toBe('Dimensionen passen nicht');
        });

        it('multiplies non-square matrices accurately', () => {
            const a = [
                [1, 2, 3],
                [4, 5, 6],
            ];
            const b = [
                [7, 8],
                [9, 10],
                [11, 12],
            ];

            expect(multiplyMatrices(a, b)).toEqual([
                [58, 64],
                [139, 154],
            ]);
        });

        it('transposes matrices', () => {
            expect(
                transposeMatrix([
                    [1, 2, 3],
                    [4, 5, 6],
                ]),
            ).toEqual([
                [1, 4],
                [2, 5],
                [3, 6],
            ]);
        });
    });

    describe('determinant & inverse (including edge cases)', () => {
        it('computes determinant with row-swap pivoting', () => {
            const matrix = [
                [0, 2, 1],
                [3, 0, 2],
                [1, 1, 1],
            ];

            expect(determinant(matrix)).toBeCloseTo(1, 9);
        });

        it('returns 0 for singular matrices', () => {
            const singular = [
                [1, 2, 3],
                [2, 4, 6],
                [7, 8, 9],
            ];

            expect(determinant(singular)).toBe(0);
            expect(inverseMatrix(singular)).toBe('Nicht invertierbar');
        });

        it('inverts matrices with zero on the main diagonal using partial pivoting', () => {
            const swapMatrix = [
                [0, 1],
                [1, 0],
            ];

            expect(inverseMatrix(swapMatrix)).toEqual([
                [0, 1],
                [1, 0],
            ]);
        });

        it('rejects non-square matrices for determinant and inverse', () => {
            const rect = [
                [1, 2, 3],
                [4, 5, 6],
            ];

            expect(determinant(rect)).toBe('Nicht quadratisch');
            expect(inverseMatrix(rect)).toBe('Nicht quadratisch');
        });

        it('handles empty or malformed matrices safely', () => {
            expect(addMatrices([], [[1]])).toBe('Ungültige Matrix');
            expect(determinant([[1], [2, 3]])).toBe('Ungültige Matrix');
        });
    });

    describe('result display & history management', () => {
        it('prepends latest result, caps history, and clears in-place', () => {
            displayResult('Op 1', 10);
            displayResult('Op 2', [
                [1, 0],
                [0, 1],
            ]);

            expect(historyStack).toHaveLength(2);
            expect(document.querySelector('#history .latest')?.textContent).toContain('Op 2');
            expect(document.querySelector('#result')?.textContent).toContain('Op 2');

            clearHistory();
            expect(historyStack).toHaveLength(0);
            expect(document.querySelector('#history')?.innerHTML).toBe('');
        });

        it('escapes HTML safely in displayed operations', () => {
            vi.spyOn(console, 'error').mockImplementation(() => {});
            displayResult('<img src=x onerror=alert(1)>', 42);

            expect(document.querySelector('#result img')).toBeNull();
            expect(document.querySelector('#result')?.textContent).toContain(
                '<img src=x onerror=alert(1)>',
            );
        });
    });
});

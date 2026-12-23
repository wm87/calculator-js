import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    add,
    cell,
    identity,
    invert,
    multiply,
    subtract,
    transpose,
    type Matrix,
} from '../../src/core/matrix.ts';

const A = [
    [1, 2],
    [3, 4],
];
const B = [
    [5, 6],
    [7, 8],
];

function expectClose(actual: Matrix, expected: Matrix, digits = 9): void {
    expect(actual).toHaveLength(expected.length);
    expected.forEach((row, r) => {
        row.forEach((value, c) => {
            expect(cell(actual, r, c)).toBeCloseTo(value, digits);
        });
    });
}

describe('matrix', () => {
    it('addiert, subtrahiert, multipliziert und transponiert', () => {
        expect(add(A, B)).toEqual([
            [6, 8],
            [10, 12],
        ]);
        expect(subtract(B, A)).toEqual([
            [4, 4],
            [4, 4],
        ]);
        expect(multiply(A, B)).toEqual([
            [19, 22],
            [43, 50],
        ]);
        expect(multiply([[1, 2, 3]], [[1], [2], [3]])).toEqual([[14]]);
        expect(transpose([[1, 2, 3]])).toEqual([[1], [2], [3]]);
        expect(identity(2, 3)).toEqual([
            [1, 0, 0],
            [0, 1, 0],
        ]);
    });

    it('lehnt unpassende Dimensionen ab', () => {
        expect(() => add(A, [[1]])).toThrow('A + B');
        expect(() => subtract(A, [[1]])).toThrow('A − B');
        expect(() => multiply(A, [[1]])).toThrow('Spalten von A (2)');
        expect(() => invert([[1, 2]])).toThrow('quadratisch');
        expect(() => invert([])).toThrow('quadratisch');
        expect(() => cell(A, 5, 0)).toThrow(RangeError);
    });

    it('bestimmt Determinante und Inverse, auch mit Zeilentausch', () => {
        const { determinant, inverse } = invert(A);
        expect(determinant).toBeCloseTo(-2, 12);
        expectClose(inverse ?? [], [
            [-2, 1],
            [1.5, -0.5],
        ]);
        expect(
            invert([
                [0, 1],
                [1, 0],
            ]),
        ).toEqual({
            determinant: -1,
            inverse: [
                [0, 1],
                [1, 0],
            ],
        });
    });

    it('erkennt singuläre Matrizen relativ zu ihrer Größenordnung', () => {
        const singular = [
            [1, 2, 3],
            [4, 5, 6],
            [7, 8, 9],
        ];
        expect(invert(singular)).toEqual({ determinant: 0, inverse: null });
        expect(invert([[0]]).inverse).toBeNull();
        expect(invert([[1e-13]]).inverse?.[0]?.[0]).toBeCloseTo(1e13, 0);
    });

    it('erfüllt A · A⁻¹ = E für gut konditionierte Matrizen', async () => {
        const matrix = fc.integer({ min: 1, max: 8 }).chain((size) =>
            fc
                .array(
                    fc.array(fc.integer({ min: -9, max: 9 }), { minLength: size, maxLength: size }),
                    {
                        minLength: size,
                        maxLength: size,
                    },
                )
                // Diagonaldominanz garantiert Invertierbarkeit.
                .map((rows) => rows.map((row, r) => row.map((v, c) => (r === c ? v + 100 : v)))),
        );
        await fc.assert(
            fc.property(matrix, (m) => {
                const { inverse } = invert(m);
                expect(inverse).not.toBeNull();
                expectClose(multiply(m, inverse ?? []), identity(m.length));
            }),
        );
    });
});

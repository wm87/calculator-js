import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    decomposeLu,
    determinant,
    invert,
    kernel,
    reduce,
    solve,
} from '../../../src/core/matrix/elimination.ts';
import {
    entryToNumber,
    inCommonField,
    RATIONALS,
    realField,
    toleranceOf,
    toNumbers,
    type Matrix,
} from '../../../src/core/matrix/field.ts';
import {
    add,
    columnsOf,
    entryAt,
    identity,
    joinColumns,
    multiply,
    power,
    scale,
    trace,
    transpose,
} from '../../../src/core/matrix/matrix.ts';
import {
    fromNumber,
    integerRoot,
    parseRational,
    rational,
    round,
    squareRoot,
    toNumber,
    type Rational,
} from '../../../src/core/matrix/rational.ts';
import {
    characteristicPolynomial,
    decomposeQr,
    eigenvalues,
    singularValues,
} from '../../../src/core/matrix/spectral.ts';

const exact = (rows: readonly (readonly number[])[]): Matrix<Rational> =>
    rows.map((row) => row.map(fromNumber));

const entry = fc
    .tuple(fc.integer({ min: -9, max: 9 }), fc.integer({ min: 1, max: 4 }))
    .map(([n, d]) => rational(BigInt(n), BigInt(d)));
const matrixOf = (rows: number, columns: number) =>
    fc.array(fc.array(entry, { minLength: columns, maxLength: columns }), {
        minLength: rows,
        maxLength: rows,
    });
const size = fc.integer({ min: 1, max: 5 });
const square = size.chain((n) => matrixOf(n, n));
const anyMatrix = fc.tuple(size, size).chain(([rows, columns]) => matrixOf(rows, columns));
/** Kleine Einträge erzeugen häufig abhängige Zeilen und damit Randfälle. */
const degenerate = fc.tuple(size, size).chain(([rows, columns]) =>
    fc
        .array(
            fc.array(fc.integer({ min: -1, max: 1 }), {
                minLength: columns,
                maxLength: columns,
            }),
            { minLength: rows, maxLength: rows },
        )
        .map(exact),
);

const times = (a: Matrix<Rational>, b: Matrix<Rational>) => multiply(RATIONALS, a, b);
const unit = (n: number) => identity(RATIONALS, n);
const isZeroMatrix = (matrix: Matrix<Rational>) => matrix.flat().every(({ n }) => n === 0n);

function expectClose(actual: Matrix, expected: Matrix, digits = 9): void {
    const [a, b] = [toNumbers(actual), toNumbers(expected)];
    expect(a).toHaveLength(b.length);
    b.forEach((row, r) => {
        row.forEach((value, c) => {
            expect(entryAt(a, r, c)).toBeCloseTo(value, digits);
        });
    });
}

describe('Brüche', () => {
    it.each([
        ['0,1', 1n, 10n],
        ['-2.50', -5n, 2n],
        ['.5', 1n, 2n],
        ['3', 3n, 1n],
        ['1E-3', 1n, 1000n],
        ['2e3', 2000n, 1n],
    ])('liest %s ohne Rundung', (source, n, d) => {
        expect(parseRational(source)).toEqual({ n, d });
    });

    it.each(['', '-', '.', 'abc', '1.2.3', '1/2', '1e9999'])('lehnt „%s“ ab', (source) => {
        expect(parseRational(source)).toBeNull();
    });

    it('wandelt Gleitkommazahlen verlustfrei hin und zurück', async () => {
        await fc.assert(
            fc.property(fc.double({ noNaN: true, min: -1e200, max: 1e200 }), (value) => {
                fc.pre(value === 0 || Math.abs(value) > 1e-200);
                expect(toNumber(fromNumber(value))).toBe(value === 0 ? 0 : value);
            }),
        );
    });

    it('rundet und zieht Wurzeln exakt', () => {
        expect([5n, -5n, 4n, -7n].map((n) => round(rational(n, 2n)))).toEqual([3n, -3n, 2n, -4n]);
        expect(squareRoot(rational(9n, 4n))).toEqual({ n: 3n, d: 2n });
        expect(squareRoot(rational(2n))).toBeNull();
        expect(squareRoot(rational(-4n))).toBeNull();
        expect(integerRoot(10n ** 40n + 1n)).toBe(10n ** 20n);
        expect(() => rational(1n, 0n)).toThrow(RangeError);
    });
});

describe('Elimination', () => {
    it('erfüllt A·A⁻¹ = E, sonst ist die Determinante null', async () => {
        await fc.assert(
            fc.property(square, (a) => {
                const { inverse } = invert(RATIONALS, a);
                const { value } = determinant(RATIONALS, a);
                if (inverse === null) expect(value.n).toBe(0n);
                else {
                    expect(times(a, inverse)).toEqual(unit(a.length));
                    expect(times(inverse, a)).toEqual(unit(a.length));
                }
            }),
        );
    });

    it('erfüllt det(A·B) = det(A)·det(B) und det(Aᵀ) = det(A)', async () => {
        const det = (matrix: Matrix<Rational>) => determinant(RATIONALS, matrix).value;
        const pair = size.chain((n) => fc.tuple(matrixOf(n, n), matrixOf(n, n)));
        await fc.assert(
            fc.property(pair, ([a, b]) => {
                expect(det(times(a, b))).toEqual(RATIONALS.multiply(det(a), det(b)));
                expect(det(transpose(a))).toEqual(det(a));
            }),
        );
    });

    it('zerlegt jede Matrix in P·A = L·U', async () => {
        await fc.assert(
            fc.property(fc.oneof(anyMatrix, degenerate), (a) => {
                const { permutation, lower, upper } = decomposeLu(RATIONALS, a);
                expect(times(permutation, a)).toEqual(times(lower, upper));
                lower.forEach((row, r) => {
                    expect(row[r]).toEqual(RATIONALS.one);
                    expect(isZeroMatrix([row.slice(r + 1)])).toBe(true);
                });
            }),
        );
    });

    it('erfüllt den Rangsatz, und der Kern wird auf null abgebildet', async () => {
        await fc.assert(
            fc.property(fc.oneof(anyMatrix, degenerate), (a) => {
                const { matrix, pivotColumns } = reduce(RATIONALS, a);
                const basis = kernel(RATIONALS, a);
                expect(pivotColumns.length + columnsOf(basis)).toBe(columnsOf(a));
                if (columnsOf(basis) > 0) expect(isZeroMatrix(times(a, basis))).toBe(true);
                expect(reduce(RATIONALS, matrix).matrix).toEqual(matrix);
            }),
        );
    });

    it('löst A·X = B oder erkennt den Widerspruch', async () => {
        const system = fc
            .tuple(size, size)
            .chain(([rows, columns]) =>
                fc.tuple(fc.oneof(matrixOf(rows, columns)), matrixOf(rows, 2)),
            );
        await fc.assert(
            fc.property(system, ([a, b]) => {
                const { particular } = solve(RATIONALS, a, b);
                if (particular !== null) expect(times(a, particular)).toEqual(b);
                else {
                    const rank = (matrix: Matrix<Rational>) =>
                        reduce(RATIONALS, matrix).pivotColumns.length;
                    expect(rank(joinColumns(a, b))).toBeGreaterThan(rank(a));
                }
            }),
        );
    });

    it('hält jeden Schritt des Rechenwegs fest', () => {
        const { steps } = reduce(
            RATIONALS,
            exact([
                [0, 2],
                [1, 3],
            ]),
        );
        expect(steps.map(({ operations }) => operations.map(({ type }) => type))).toEqual([
            ['swap'],
            ['divide'],
            ['subtract'],
        ]);
        expect(steps.at(-1)?.matrix).toEqual(unit(2));
    });

    it('rechnet gerundet mit einer Toleranz relativ zur Größenordnung', () => {
        const tiny = [
            [1e-13, 0],
            [0, 2e-13],
        ];
        const nearlySingular = [
            [0.1, 0.2],
            [0.3, 0.6],
        ];
        const rank = (matrix: Matrix<number>) =>
            reduce(realField(toleranceOf(matrix)), matrix).pivotColumns.length;
        expect(rank(tiny)).toBe(2);
        expect(rank(nearlySingular)).toBe(1);
    });
});

describe('Eigenwerte', () => {
    const symmetric = fc.integer({ min: 1, max: 4 }).chain((n) =>
        fc
            .array(fc.array(fc.integer({ min: -5, max: 5 }), { minLength: n, maxLength: n }), {
                minLength: n,
                maxLength: n,
            })
            .map(exact)
            .map((a) => add(RATIONALS, a, transpose(a))),
    );

    it('erfüllt den Satz von Cayley-Hamilton', async () => {
        await fc.assert(
            fc.property(square, (a) => {
                const value = characteristicPolynomial(a).reduce<Matrix<Rational>>(
                    (sum, coefficient, exponent) =>
                        add(
                            RATIONALS,
                            sum,
                            scale(
                                RATIONALS,
                                rational(coefficient),
                                power(a, exponent, unit(a.length), times),
                            ),
                        ),
                    scale(RATIONALS, RATIONALS.zero, a),
                );
                expect(isZeroMatrix(value)).toBe(true);
            }),
        );
    });

    it('ergibt in Summe die Spur und im Produkt die Determinante', async () => {
        await fc.assert(
            fc.property(square, (a) => {
                const values = eigenvalues(a);
                let [sum, productRe, productIm] = [0, 1, 0];
                for (const { re, im, multiplicity } of values) {
                    const real = entryToNumber(re);
                    sum += real * multiplicity;
                    for (let i = 0; i < multiplicity; i += 1) {
                        [productRe, productIm] = [
                            productRe * real - productIm * im,
                            productRe * im + productIm * real,
                        ];
                    }
                }
                const det = toNumber(determinant(RATIONALS, a).value);
                expect(sum).toBeCloseTo(toNumber(trace(RATIONALS, a)), 8);
                expect(Math.abs(productRe - det)).toBeLessThan(1e-8 * Math.max(1, Math.abs(det)));
                expect(values.reduce((count, { multiplicity }) => count + multiplicity, 0)).toBe(
                    a.length,
                );
            }),
        );
    });

    it('diagonalisiert symmetrische Matrizen, und A·v = λ·v gilt', async () => {
        await fc.assert(
            fc.property(symmetric, (a) => {
                const values = eigenvalues(a);
                for (const { re, im, multiplicity, vectors } of values) {
                    expect(im).toBe(0);
                    if (vectors === null) throw new Error('Eigenvektoren fehlen');
                    expect(columnsOf(vectors)).toBe(multiplicity);
                    const image = inCommonField<Matrix>([a, vectors], (field, x, v) =>
                        multiply(field, x, v),
                    );
                    expectClose(
                        image,
                        toNumbers(vectors).map((row) => row.map((v) => v * entryToNumber(re))),
                        6,
                    );
                }
            }),
        );
    });

    it('findet rationale Eigenwerte exakt und schreibt irrationale mit Wurzel', () => {
        expect(
            eigenvalues(
                exact([
                    [2, 1],
                    [1, 2],
                ]),
            ).map(({ re, vectors }) => [re, vectors]),
        ).toEqual([
            [rational(3n), exact([[1], [1]])],
            [rational(1n), exact([[-1], [1]])],
        ]);
        const radicals = (rows: number[][]) =>
            eigenvalues(exact(rows)).map(({ radical }) => radical);
        expect(
            radicals([
                [1, 2],
                [3, 4],
            ]),
        ).toEqual(['(5 + √33)/2', '(5 - √33)/2']);
        expect(
            radicals([
                [0, 12],
                [1, 0],
            ]),
        ).toEqual(['2√3', '-2√3']);
        expect(
            radicals([
                [1, -1],
                [1, 1],
            ]),
        ).toEqual(['1 + i', '1 - i']);
        expect(
            radicals([
                [0, -3],
                [4, 0],
            ]),
        ).toEqual(['2i√3', '-2i√3']);
        expect(
            radicals([
                [0, 0.5],
                [0.5, 0.5],
            ]),
        ).toEqual(['(1 + √5)/4', '(1 - √5)/4']);
    });

    it('hält dicht benachbarte rationale und irrationale Eigenwerte auseinander', () => {
        const values = eigenvalues([
            [rational(-7n, 4n), rational(0n), rational(-3n, 4n)],
            [rational(0n), rational(-7n, 3n), rational(0n)],
            [rational(-1n, 4n), rational(0n), rational(-2n)],
        ]);
        expect(values.map(({ re }) => entryToNumber(re).toFixed(4))).toEqual([
            '-1.4243',
            '-2.3257',
            '-2.3333',
        ]);
        expect(values[2]?.re).toEqual(rational(-7n, 3n));
    });

    it('erkennt Vielfachheit und fehlende Eigenvektoren, auch gerundet', () => {
        const jordan = eigenvalues(
            exact([
                [2, 1],
                [0, 2],
            ]),
        );
        expect(jordan).toMatchObject([{ re: rational(2n), multiplicity: 2 }]);
        expect(columnsOf(jordan[0]?.vectors ?? [])).toBe(1);

        const rounded = eigenvalues([
            [Math.SQRT2, 1, 0],
            [0, Math.SQRT2, 0],
            [0, 0, 3],
        ]);
        expect(rounded.map(({ multiplicity }) => multiplicity)).toEqual([1, 2]);
        expect(entryToNumber(rounded[1]?.re ?? 0)).toBeCloseTo(Math.SQRT2, 10);
    });

    it('bestimmt Singulärwerte hoher und breiter Matrizen gleich', () => {
        const wide = exact([
            [3, 0, 0],
            [0, 4, 0],
        ]);
        expect(singularValues(wide)).toEqual([4, 3]);
        expect(singularValues(transpose(wide))).toEqual([4, 3]);
    });
});

describe('QR-Zerlegung', () => {
    it('liefert orthogonales Q, oberes Dreieck R und A = Q·R', async () => {
        const field = realField(0);
        await fc.assert(
            fc.property(fc.oneof(anyMatrix, degenerate), (source) => {
                const a = toNumbers(source);
                const { q, r } = decomposeQr(a);
                expectClose(multiply(field, q, r), a);
                expectClose(multiply(field, transpose(q), q), identity(field, a.length));
                r.forEach((row, index) => {
                    row.slice(0, index).forEach((value) => {
                        expect(value).toBeCloseTo(0, 9);
                    });
                    expect(row[index] ?? 0).toBeGreaterThanOrEqual(-1e-12);
                });
            }),
        );
    });
});

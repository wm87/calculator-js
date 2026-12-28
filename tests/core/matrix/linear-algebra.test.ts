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
    isExactZero,
    isRational,
    RATIONALS,
    ROUNDED,
    rounded,
    toRationals,
    toRounded,
    type Matrix,
    type Rounded,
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
} from '../../../src/core/exact/rational.ts';
import { certainDigits } from '../../../src/core/matrix/format.ts';
import { characteristicPolynomial } from '../../../src/core/matrix/integer.ts';
import { decomposeQr } from '../../../src/core/matrix/orthogonal.ts';
import { conditionOf, normOf, singularValues } from '../../../src/core/matrix/singular.ts';
import { eigenvalues } from '../../../src/core/matrix/spectral.ts';
import { toNumbers } from './numbers.ts';

const exact = (rows: readonly (readonly number[])[]): Matrix<Rational> =>
    rows.map((row) => row.map(fromNumber));

const inexact = (rows: readonly (readonly number[])[]) =>
    rows.map((row) => row.map((value) => rounded(value)));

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

    it('erkennt gerundet, was null sein kann, unabhängig von der Größenordnung', () => {
        const tiny = [
            [1e-13, 0],
            [0, 2e-13],
        ];
        const nearlySingular = [
            [0.1, 0.2],
            [0.3, 0.6],
        ];
        const rank = (matrix: number[][]) => reduce(ROUNDED, inexact(matrix)).pivotColumns.length;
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
                for (const { multiplicity, ...value } of values) {
                    const [real, im] = [entryToNumber(value.re), entryToNumber(value.im)];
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
                    expect(im).toEqual(RATIONALS.zero);
                    if (vectors === null) throw new Error('Eigenvektoren fehlen');
                    expect(columnsOf(vectors)).toBe(multiplicity);
                    const image = inCommonField<Matrix>([a, vectors], (field, x, v) =>
                        multiply(field, x, v),
                    );
                    expectClose(
                        image,
                        inexact(
                            toNumbers(vectors).map((row) => row.map((v) => v * entryToNumber(re))),
                        ),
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

        const approximate = eigenvalues(
            inexact([
                [Math.SQRT2, 1, 0],
                [0, Math.SQRT2, 0],
                [0, 0, 3],
            ]),
        );
        expect(approximate.map(({ multiplicity }) => multiplicity)).toEqual([1, 2]);
        expect(entryToNumber(approximate[1]?.re ?? RATIONALS.zero)).toBeCloseTo(Math.SQRT2, 10);
    });

    /** Zufällige ganzzahlige Matrix mit Determinante 1 und ihre Inverse */
    const unimodular = (n: number) =>
        fc
            .array(
                fc.tuple(
                    fc.nat({ max: n - 1 }),
                    fc.nat({ max: n - 1 }),
                    fc.bigInt({ min: -2n, max: 2n }),
                ),
                { maxLength: 2 * n },
            )
            .map((steps) => {
                const start = [unit(n), unit(n)] as const;
                return steps.reduce<readonly [Matrix<Rational>, Matrix<Rational>]>(
                    ([s, inverse], [row, source, factor]) => {
                        if (row === source) return [s, inverse];
                        const elementary = (value: bigint) =>
                            unit(n).map((entries, r) =>
                                entries.map((entry, c) =>
                                    r === row && c === source ? rational(value) : entry,
                                ),
                            );
                        return [times(elementary(factor), s), times(inverse, elementary(-factor))];
                    },
                    start,
                );
            });
    /** Jordankästchen [Eigenwert, Größe]; die Summe der Größen ist höchstens 7. */
    const structure = fc
        .tuple(
            fc.array(fc.tuple(fc.bigInt({ min: -3n, max: 3n }), fc.integer({ min: 1, max: 3 })), {
                minLength: 1,
                maxLength: 4,
            }),
            fc.constantFrom(0n, 1000n, 10n ** 9n),
        )
        .map(([blocks, offset]) => {
            let size = 0;
            const fitting = blocks.filter(
                ([, length]) => (size += length) <= 7 || (size -= length) < 0,
            );
            return fitting.map(([value, length]) => [value + offset, length] as const);
        });

    const jordanOf = (blocks: readonly (readonly [bigint, number])[]): Matrix<Rational> => {
        const diagonal = blocks.flatMap(([value, length]) =>
            Array.from({ length }, (_, index) => ({ value, isLast: index === length - 1 })),
        );
        return diagonal.map(({ value, isLast }, row) =>
            diagonal.map((_, column) => {
                if (column === row) return rational(value);
                return rational(column === row + 1 && !isLast ? 1n : 0n);
            }),
        );
    };

    it('findet Vielfachheit und Eigenräume zu bekannter Jordanform bei jeder Größenordnung', async () => {
        const example = structure.chain((blocks) => {
            const n = blocks.reduce((sum, [, length]) => sum + length, 0);
            return fc.tuple(
                fc.constant(blocks),
                unimodular(n),
                fc.constantFrom(-170, -40, -9, 0, 9, 40, 170),
            );
        });
        await fc.assert(
            fc.property(example, ([blocks, [s, inverse], exponent]) => {
                const factor =
                    exponent < 0
                        ? rational(1n, 10n ** BigInt(-exponent))
                        : rational(10n ** BigInt(exponent));
                const a = scale(RATIONALS, factor, times(times(s, jordanOf(blocks)), inverse));
                const expected = [...new Set(blocks.map(([value]) => value))]
                    .sort((x, y) => Number(y - x))
                    .map((value) => {
                        const own = blocks.filter(([other]) => other === value);
                        return {
                            re: RATIONALS.multiply(factor, rational(value)),
                            multiplicity: own.reduce((sum, [, length]) => sum + length, 0),
                            dimension: own.length,
                        };
                    });
                const actual = eigenvalues(a).map(({ re, multiplicity, vectors }) => ({
                    re,
                    multiplicity,
                    dimension: columnsOf(vectors ?? []),
                }));
                expect(actual).toEqual(expected);
            }),
        );
    });

    it('kennt mehrfache irrationale Eigenwerte und ihre Eigenräume', async () => {
        const companion = (lower: readonly bigint[]): Matrix<Rational> =>
            lower.map((value, row) =>
                lower.map((_, column) => {
                    if (column === lower.length - 1) return rational(-value);
                    return rational(row === column + 1 ? 1n : 0n);
                }),
            );
        const factors = [
            { lower: [-2n, 0n], real: 2 },
            { lower: [-1n, -1n], real: 2 },
            { lower: [1n, 0n], real: 0 },
            { lower: [-2n, 0n, 0n], real: 1 },
            { lower: [1n, -3n, 0n], real: 3 },
        ];
        const example = fc
            .tuple(fc.constantFrom(...factors), fc.boolean(), fc.constantFrom(0n, 1n, 1000n))
            .chain(([factor, isJoined, offset]) =>
                fc.tuple(
                    fc.constant({ ...factor, isJoined, offset }),
                    unimodular(2 * factor.lower.length),
                ),
            );
        await fc.assert(
            fc.property(example, ([{ lower, real, isJoined, offset }, [s, inverse]]) => {
                // Zwei gleiche Blöcke; hängen sie zusammen, fehlt je Eigenwert ein Eigenvektor.
                const block = companion(lower);
                const m = lower.length;
                const joined = Array.from({ length: 2 * m }, (_, row) =>
                    Array.from({ length: 2 * m }, (__, column) => {
                        const shift = row === column ? offset : 0n;
                        if (row < m && column === row + m) return rational(isJoined ? 1n : 0n);
                        if (row < m !== column < m) return rational(0n);
                        return RATIONALS.add(entryAt(block, row % m, column % m), rational(shift));
                    }),
                );
                const a = times(times(s, joined), inverse);
                const values = eigenvalues(a);
                expect(values).toHaveLength(m);
                const withVectors = values.filter(({ vectors }) => vectors !== null);
                expect(withVectors).toHaveLength(real);
                for (const value of values) expect(value.multiplicity).toBe(2);
                for (const value of withVectors) {
                    expect(columnsOf(value.vectors ?? [])).toBe(isJoined ? 1 : 2);
                    expectEigenvectors(a, value);
                    const rank = reduce(RATIONALS, toRationals(value.vectors ?? [])).pivotColumns;
                    expect(rank).toHaveLength(isJoined ? 1 : 2);
                }
            }),
        );
    });

    it('behält winzige Einträge von Eigenvektoren', () => {
        const [, small] = eigenvalues([
            [rational(1n), rational(1n, 10n ** 20n)],
            [rational(1n, 10n ** 20n), rational(2n)],
        ]);
        // v = (1; −10⁻²⁰), geteilt durch den letzten Eintrag
        const [[first] = []] = toNumbers(small?.vectors ?? []);
        expect(first).toBeCloseTo(-1e20, -8);
    });

    const residualOf = (a: Matrix, { re, vectors }: ReturnType<typeof eigenvalues>[number]) => {
        // Mit Brüchen gerechnet, damit die Probe nicht selbst rundet.
        const [matrix, basis] = [toRationals(a), toRationals(vectors ?? [])];
        const image = times(matrix, basis);
        const [value = RATIONALS.zero] = toRationals([[re]])[0] ?? [];
        const difference = add(
            RATIONALS,
            image,
            scale(RATIONALS, rational(-1n), scale(RATIONALS, value, basis)),
        );
        const largest = (m: Matrix) => Math.max(...toNumbers(m).flat().map(Math.abs));
        return largest(difference) / (largest(a) * largest(basis));
    };
    /** (A − λ)·v weicht je Zeile höchstens so weit von 0 ab, wie die Schranken von λ und v erlauben. */
    const expectEigenvectors = (
        a: Matrix<Rational>,
        { re, vectors }: ReturnType<typeof eigenvalues>[number],
    ): void => {
        const { value, error } = toRounded(re);
        for (const column of transpose(vectors ?? []).map((vector) => vector.map(toRounded))) {
            a.forEach((row, index) => {
                const own = column[index] ?? ROUNDED.zero;
                const image = row.reduce(
                    (sum, factor, k) =>
                        RATIONALS.add(
                            sum,
                            RATIONALS.multiply(factor, fromNumber(column[k]?.value ?? NaN)),
                        ),
                    RATIONALS.multiply(fromNumber(-value), fromNumber(own.value)),
                );
                const allowed =
                    row.reduce(
                        (sum, factor, k) =>
                            sum + Math.abs(toNumber(factor)) * (column[k]?.error ?? 0),
                        0,
                    ) +
                    Math.abs(value) * own.error +
                    (Math.abs(own.value) + own.error) * error;
                expect(Math.abs(toNumber(image))).toBeLessThanOrEqual(allowed * (1 + 1e-9));
            });
        }
    };
    const tridiagonal = (n: number, diagonal: bigint, beside: bigint, d = 1n) =>
        Array.from({ length: n }, (_, row) =>
            Array.from({ length: n }, (__, column) => {
                const distance = Math.abs(row - column);
                return rational(distance === 0 ? diagonal : distance === 1 ? beside : 0n, d);
            }),
        );

    it.each([
        [4, 5000n, 1n, 1n],
        [5, 2000n, 1n, 1n],
        [8, 1000000n, 1n, 1n],
        [8, 2n, -1n, 10n ** 12n],
        [8, 2n * 10n ** 20n, -(10n ** 20n), 1n],
        [6, 420000000000n, -210000000000n, 1n],
    ])('kennt die Eigenwerte d + 2b·cos(kπ/(n+1)): n = %i, d = %s, b = %s', (n, d, b, below) => {
        const a = tridiagonal(n, d, b, below);
        const values = eigenvalues(a);
        const [diagonal, beside] = [Number(d) / Number(below), Number(b) / Number(below)];
        const expected = Array.from(
            { length: n },
            (_, k) => diagonal + 2 * Math.abs(beside) * Math.cos(((k + 1) * Math.PI) / (n + 1)),
        );
        expect(values).toHaveLength(n);
        values.forEach((value, index) => {
            expect(value.im).toEqual(RATIONALS.zero);
            expect(columnsOf(value.vectors ?? [])).toBe(1);
            const ratio = entryToNumber(value.re) / (expected[index] ?? NaN);
            expect(Math.abs(ratio - 1)).toBeLessThan(1e-14);
            expect(residualOf(a, value)).toBeLessThan(1e-14);
        });
    });

    it('hält gerundete Eigenwerte sehr verschiedener Größe auseinander', () => {
        const sorted = (rows: number[][]) =>
            eigenvalues(inexact(rows)).map(({ re, im, multiplicity }) => [
                Number(entryToNumber(re).toPrecision(12)),
                Number(entryToNumber(im).toPrecision(12)),
                multiplicity,
            ]);
        expect(
            sorted([
                [Math.SQRT2 * 1e6, 0, 0],
                [0, 1, 0],
                [0, 0, 2],
            ]),
        ).toEqual([
            [1414213.56237, 0, 1],
            [2, 0, 1],
            [1, 0, 1],
        ]);
        expect(
            sorted([
                [Math.PI * 1e6, 0, 0],
                [0, 0, -1],
                [0, 1, 0],
            ]),
        ).toEqual([
            [3141592.65359, 0, 1],
            [0, 1, 1],
            [0, -1, 1],
        ]);
    });

    it('erkennt gerundete Jordanformen trotz zerfallender Eigenwerte', async () => {
        const root2 = rounded(Math.SQRT2);
        const example = fc
            .array(fc.tuple(fc.bigInt({ min: -3n, max: 3n }), fc.integer({ min: 1, max: 3 })), {
                minLength: 1,
                maxLength: 2,
            })
            .chain((blocks) =>
                fc.tuple(
                    fc.constant(blocks),
                    unimodular(blocks.reduce((sum, [, length]) => sum + length, 0)),
                ),
            );
        await fc.assert(
            fc.property(example, ([blocks, [s, inverse]]) => {
                const jordan = jordanOf(blocks);
                // Mal √2 ist kein Eintrag außer 0 mehr genau bekannt.
                const a = times(times(s, jordan), inverse).map((row) =>
                    row.map((value) => ROUNDED.multiply(root2, toRounded(value))),
                );
                const expected = [...new Set(blocks.map(([value]) => value))]
                    .sort((x, y) => Number(y - x))
                    .map((value) => {
                        const own = blocks.filter(([other]) => other === value);
                        return [own.reduce((sum, [, length]) => sum + length, 0), own.length];
                    });
                const actual = eigenvalues(a);
                expect(
                    actual.map(({ multiplicity, vectors }) => [
                        multiplicity,
                        columnsOf(vectors ?? []),
                    ]),
                ).toEqual(expected);
            }),
            { numRuns: 60 },
        );
    });

    it('fasst zusammen, was durch Rundung zerfällt, und nur das', async () => {
        const angle = fc.double({ noNaN: true, min: 0.1, max: 3 });
        const rotation = ([x, y, z]: readonly number[]): number[][] =>
            [
                [
                    [Math.cos(x ?? 0), -Math.sin(x ?? 0), 0],
                    [Math.sin(x ?? 0), Math.cos(x ?? 0), 0],
                    [0, 0, 1],
                ],
                [
                    [1, 0, 0],
                    [0, Math.cos(y ?? 0), -Math.sin(y ?? 0)],
                    [0, Math.sin(y ?? 0), Math.cos(y ?? 0)],
                ],
                [
                    [Math.cos(z ?? 0), 0, -Math.sin(z ?? 0)],
                    [0, 1, 0],
                    [Math.sin(z ?? 0), 0, Math.cos(z ?? 0)],
                ],
            ].reduce((a, b) =>
                a.map((row) =>
                    row.map((_, c) =>
                        row.reduce((sum, value, k) => sum + value * (b[k]?.[c] ?? 0), 0),
                    ),
                ),
            );
        const values = fc.array(fc.integer({ min: -4, max: 4 }), { minLength: 3, maxLength: 3 });
        await fc.assert(
            fc.property(
                fc.array(angle, { minLength: 3, maxLength: 3 }),
                values,
                fc.integer({ min: -20, max: 20 }),
                (angles, diagonal, exponent) => {
                    const q = rotation(angles);
                    const size = 10 ** exponent;
                    const a = q.map((left) =>
                        q.map((right) =>
                            rounded(
                                size *
                                    left.reduce(
                                        (sum, value, k) =>
                                            sum + value * (diagonal[k] ?? 0) * (right[k] ?? 0),
                                        0,
                                    ),
                                size * 40 * Number.EPSILON,
                            ),
                        ),
                    );
                    const expected = [...new Set(diagonal)].sort((x, y) => y - x);
                    const actual = eigenvalues(a);
                    expect(
                        actual.map(({ multiplicity, vectors }) => [
                            multiplicity,
                            columnsOf(vectors ?? []),
                        ]),
                    ).toEqual(
                        expected.map((value) => {
                            const count = diagonal.filter((other) => other === value).length;
                            return [count, count];
                        }),
                    );
                    actual.forEach(({ re }, index) => {
                        expect(entryToNumber(re) / size).toBeCloseTo(expected[index] ?? NaN, 10);
                    });
                },
            ),
            { numRuns: 60 },
        );
    });

    it('bestimmt Singulärwerte hoher und breiter Matrizen gleich', () => {
        const wide = exact([
            [3, 0, 0],
            [0, 4, 0],
        ]);
        expect(singularValues(wide).map(entryToNumber)).toEqual([4, 3]);
        expect(singularValues(transpose(wide)).map(entryToNumber)).toEqual([4, 3]);
    });

    it('kennt Wurzeln exakter Matrizen auf 15 Ziffern und nennt eine wahre Schranke', async () => {
        const vector = fc.array(entry, { minLength: 2, maxLength: 5 });
        const { add: plus, multiply: by, negate, isZero } = RATIONALS;
        const isAtMost = (a: Rational, b: Rational): boolean => plus(b, negate(a)).n >= 0n;
        await fc.assert(
            fc.property(vector, fc.integer({ min: -40, max: 40 }), (values, exponent) => {
                const unit = fromNumber(2 ** exponent);
                const row = values.map((value) => by(value, unit));
                const square = row.map((value) => by(value, value)).reduce(plus);
                const norm = normOf([row]);
                if (isRational(norm)) {
                    expect(isZero(plus(by(norm, norm), negate(square)))).toBe(true);
                    return;
                }
                expect(certainDigits(norm)).toBeGreaterThanOrEqual(15);
                const [value, error] = [fromNumber(norm.value), fromNumber(norm.error)];
                const [low, high] = [plus(value, negate(error)), plus(value, error)];
                expect(isAtMost(by(low, low), square)).toBe(true);
                expect(isAtMost(square, by(high, high))).toBe(true);
            }),
        );
    });

    it('kennt Eigenvektoren einfacher Eigenwerte exakter Matrizen auf 15 Ziffern', async () => {
        const example = exact([
            [7, -9, 5],
            [4, -4, 6],
            [-4, 9, -3],
        ]);
        await fc.assert(
            fc.property(square, (a) => {
                for (const { multiplicity, vectors } of eigenvalues(a)) {
                    if (multiplicity > 1 || vectors === null) continue;
                    const column = vectors.map(([value]) => toRounded(value ?? ROUNDED.zero));
                    const digits = column.map((value) =>
                        value.error === 0 ? 15 : certainDigits(value),
                    );
                    expect(Math.min(...digits)).toBeGreaterThanOrEqual(15);
                }
            }),
            { examples: [[example]] },
        );
    });

    it('kennt die Kondition der Hilbert-Matrizen', () => {
        const hilbert = (n: number) =>
            Array.from({ length: n }, (_, row) =>
                Array.from({ length: n }, (__, column) => rational(1n, BigInt(row + column + 1))),
            );
        // Literaturwerte
        for (const [n, expected] of [
            [3, 524.0567775860608],
            [5, 476607.2502422621],
            [8, 15257575741.6],
        ] as const) {
            const condition = conditionOf(hilbert(n));
            const value = condition.type === 'known' ? entryToNumber(condition.value) : NaN;
            expect(Math.abs(value / expected - 1)).toBeLessThan(1e-11);
        }
    });

    it('ändert die Kondition beim Skalieren nicht, und die Norm wächst mit', async () => {
        // Mal 10²⁴ endet die Kondition auf eine andere letzte Ziffer.
        const lastDigit = exact([
            [3, -6, -4.5],
            [3, 0, -0.5],
            [4.5, -2.25, 0],
        ]).map((row, index) => (index === 2 ? [...row.slice(0, 2), rational(2n, 3n)] : row));
        await fc.assert(
            fc.property(square, fc.integer({ min: -150, max: 150 }), (a, exponent) => {
                const factor =
                    exponent < 0
                        ? rational(1n, 10n ** BigInt(-exponent))
                        : rational(10n ** BigInt(exponent));
                const scaled = scale(RATIONALS, factor, a);
                // Gerundet darf die letzte Stelle abweichen, die Schranken müssen sich treffen.
                const [before, after] = [conditionOf(a), conditionOf(scaled)];
                expect(after.type).toBe(before.type);
                if (before.type === 'known' && after.type === 'known') {
                    const [x, y] = [before, after].map(({ value }) => toRounded(value));
                    const distance = Math.abs((x?.value ?? NaN) - (y?.value ?? NaN));
                    expect(distance).toBeLessThanOrEqual((x?.error ?? 0) + (y?.error ?? 0));
                }
                const [norm, large] = [normOf(a), normOf(scaled)].map(entryToNumber);
                const expected = (norm ?? NaN) * 10 ** exponent;
                expect(Math.abs((large ?? NaN) - expected)).toBeLessThanOrEqual(1e-14 * expected);
            }),
            { examples: [[lastDigit, 24]] },
        );
    });
});

describe('Gerundete Einträge', () => {
    it('hält ein Ergebnis unter der kleinsten Gleitkommazahl nicht für genau null', () => {
        const tiny = rounded(1.5e-200);
        const settled = ROUNDED.add(tiny, ROUNDED.negate(tiny));
        for (const value of [
            ROUNDED.multiply(tiny, tiny),
            ROUNDED.multiply(settled, tiny),
            ROUNDED.divide(tiny, rounded(1e200)),
            rounded(1e-320),
        ]) {
            expect(isExactZero(value)).toBe(false);
            expect(value.error).toBeGreaterThan(0);
        }
        expect(isExactZero(ROUNDED.multiply(ROUNDED.zero, tiny))).toBe(true);
        expect(isExactZero(ROUNDED.divide(ROUNDED.zero, tiny))).toBe(true);
    });

    it('kennt den Rang trotz Rundung, bei jeder Einheit der Zeilen und Spalten', async () => {
        const factor = fc
            .double({ noNaN: true, min: 0.1, max: 10 })
            .map((value) => Math.sqrt(value));
        const exponents = (length: number) =>
            fc.array(fc.integer({ min: -12, max: 12 }), { minLength: length, maxLength: length });
        const vectors = (count: number, length: number) =>
            fc.array(fc.array(factor, { minLength: length, maxLength: length }), {
                minLength: count,
                maxLength: count,
            });
        const example = fc
            .integer({ min: 2, max: 6 })
            .chain((n) => fc.tuple(vectors(n, 2), vectors(2, n), exponents(n), exponents(n)));
        await fc.assert(
            fc.property(example, ([left, right, rows, columns]) => {
                const [a, b] = [inexact(left), inexact(right)];
                // Mitlaufende Schranken: Jeder Eintrag bringt den Fehler seiner Summe mit.
                const low = multiply(ROUNDED, a, b).map((row, r) =>
                    row.map((entry, c) =>
                        ROUNDED.multiply(
                            entry,
                            rounded(10 ** ((rows[r] ?? 0) + (columns[c] ?? 0))),
                        ),
                    ),
                );
                const rank = (matrix: Matrix<Rounded>) =>
                    reduce(ROUNDED, matrix).pivotColumns.length;
                expect(rank(low)).toBeLessThanOrEqual(2);
                expect(rank(low)).toBe(Math.min(rank(a), rank(b)));
            }),
        );
    });

    it('schließt das genaue Ergebnis immer in die Schranken ein', async () => {
        await fc.assert(
            fc.property(square, (a) => {
                const approximate = a.map((row) => row.map(toRounded));
                const exactly = toNumber(determinant(RATIONALS, a).value);
                const { value, error } = determinant(ROUNDED, approximate).value;
                expect(Math.abs(value - exactly)).toBeLessThanOrEqual(error);
                const { inverse } = invert(ROUNDED, approximate);
                const expected = invert(RATIONALS, a).inverse;
                // Regulär heißt es nur mit Beweis; bei Schranken um null bleibt es offen.
                if (inverse === null) return;
                if (expected === null) throw new Error('Singuläre Matrix invertiert');
                inverse.forEach((row, r) => {
                    row.forEach((entry, c) => {
                        const wanted = toNumber(entryAt(expected, r, c));
                        expect(Math.abs(entry.value - wanted)).toBeLessThanOrEqual(
                            entry.error + Number.EPSILON * Math.abs(wanted),
                        );
                    });
                });
            }),
        );
    });
});

describe('QR-Zerlegung', () => {
    it('verliert kleine Einträge neben großen nicht', () => {
        const { q, r } = decomposeQr(
            exact([
                [1e14, 1],
                [2, 1],
            ]),
        );
        const shorten = (matrix: Matrix) =>
            toNumbers(matrix).map((row) => row.map((value) => Number(value.toPrecision(12))));
        expect(shorten(r)).toEqual([
            [1e14, 1],
            [0, 1],
        ]);
        expect(shorten(q)).toEqual([
            [1, -2e-14],
            [2e-14, 1],
        ]);
    });

    it('zeigt bei gerundeten Einträgen keine Rundungsreste', () => {
        const [c, s] = [Math.cos(1), Math.sin(1)];
        const { r } = decomposeQr(
            inexact([
                [c, -s, 2 * c],
                [s, c, 2 * s],
                [0, 0, 0],
            ]),
        );
        expect(toNumbers(r).map((row) => row.map((value) => Number(value.toFixed(12))))).toEqual([
            [1, 0, 2],
            [0, 1, 0],
            [0, 0, 0],
        ]);
        expect(toNumbers(r)[1]?.[2]).toBe(0);
    });

    it('liefert orthogonales Q, oberes Dreieck R und A = Q·R', async () => {
        await fc.assert(
            fc.property(fc.oneof(anyMatrix, degenerate), (a) => {
                const { q, r } = decomposeQr(a);
                const product = (x: Matrix, y: Matrix) =>
                    inCommonField<Matrix>([x, y], (field, left, right) =>
                        multiply(field, left, right),
                    );
                expectClose(product(q, r), a);
                expectClose(product(transpose(q), q), unit(a.length));
                r.forEach((row, index) => {
                    for (const value of row.slice(0, index)) expect(value).toEqual(RATIONALS.zero);
                    expect(entryToNumber(row[index] ?? RATIONALS.zero)).toBeGreaterThanOrEqual(0);
                });
            }),
        );
    });
});

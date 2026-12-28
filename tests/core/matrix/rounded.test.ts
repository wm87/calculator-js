import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CalculatorError } from '../../../src/core/errors.ts';
import { add, fromNumber, rational, toNumber } from '../../../src/core/exact/rational.ts';
import { determinant, invert, reduce, solve } from '../../../src/core/matrix/elimination.ts';
import { parseEntry } from '../../../src/core/matrix/evaluate.ts';
import { writeEntry } from '../../../src/core/matrix/format.ts';
import {
    entryToNumber,
    isExactZero,
    RATIONALS,
    ROUNDED,
    rounded,
    SMALLEST_SHOWN,
    toRounded,
    type Entry,
    type Matrix,
    type Rounded,
} from '../../../src/core/matrix/field.ts';
import { columnsOf, multiply } from '../../../src/core/matrix/matrix.ts';
import { decomposeQr } from '../../../src/core/matrix/orthogonal.ts';
import { powerOfEntry, reciprocal, rootOfEntry } from '../../../src/core/matrix/power.ts';
import { conditionOf, normOf } from '../../../src/core/matrix/singular.ts';
import { eigenvalues } from '../../../src/core/matrix/spectral.ts';
import { toNumbers } from './numbers.ts';

/**
 * Schranken gelten, wenn sie für jede Matrix im Rahmen der Rundung gelten. Als Probe dienen
 * Matrizen aus diesem Rahmen, meist von seinen Ecken, mit denen genau gerechnet wird.
 */

type Exact = ReturnType<typeof fromNumber>;

interface Box {
    readonly rows: Matrix<Rounded>;
    /** Matrizen, die gerundet genau `rows` ergeben */
    readonly samples: readonly Matrix<Exact>[];
}

/** Anteile der halben Einheit, um die ein Eintrag daneben liegt; knapp unter 1, wegen `error` */
const offset = fc.oneof(
    { weight: 4, arbitrary: fc.constantFrom(-999n, 999n) },
    fc.bigInt({ min: -999n, max: 999n }),
);

const boxOf = (rows: number, columns: number, digits: number): fc.Arbitrary<Box> => {
    const table = <T>(entry: fc.Arbitrary<T>): fc.Arbitrary<T[][]> =>
        fc.array(fc.array(entry, { minLength: columns, maxLength: columns }), {
            minLength: rows,
            maxLength: rows,
        });
    const unit = 10n ** BigInt(digits);
    const largest = 5 * 10 ** digits;
    return fc
        .tuple(
            table(fc.integer({ min: -largest, max: largest })),
            fc.array(table(offset), { minLength: 3, maxLength: 3 }),
        )
        .map(([numerators, shifts]) => ({
            rows: numerators.map((row) =>
                row.map((n) => rounded(n / 10 ** digits, 0.5 / 10 ** digits)),
            ),
            samples: shifts.map((shift) =>
                numerators.map((row, r) =>
                    row.map((n, c) =>
                        add(rational(BigInt(n), unit), rational(shift[r]?.[c] ?? 0n, 2000n * unit)),
                    ),
                ),
            ),
        }));
};

const size = fc.integer({ min: 1, max: 4 });
const digits = fc.integer({ min: 1, max: 4 });
const square = fc.tuple(size, digits).chain(([n, count]) => boxOf(n, n, count));
const anyShape = fc
    .tuple(size, size, digits)
    .chain(([rows, columns, count]) => boxOf(rows, columns, count));

/** Für Vergleichswerte, die selbst gerundet sind */
const SLACK = 1e-9;

function expectInside(value: number, entry: Entry, slack = SLACK): void {
    const bounds = toRounded(entry);
    expect(Math.abs(value - bounds.value)).toBeLessThanOrEqual(
        bounds.error + slack * Math.max(1, Math.abs(value)),
    );
}

const expectAllInside = (values: Matrix, bounds: Matrix): void => {
    toNumbers(values).forEach((row, r) => {
        row.forEach((value, c) => {
            expectInside(value, bounds[r]?.[c] ?? ROUNDED.zero);
        });
    });
};

describe('Schranken gelten im ganzen Rahmen der Rundung', () => {
    it('Determinante, auch ohne Pivot in einer Spalte', async () => {
        await fc.assert(
            fc.property(square, ({ rows, samples }) => {
                const { value } = determinant(ROUNDED, rows);
                expect(isExactZero(value)).toBe(false);
                for (const sample of samples) {
                    expectInside(toNumber(determinant(RATIONALS, sample).value), value);
                }
            }),
            { numRuns: 100 },
        );
    });

    it('Determinante abhängiger Spalten', () => {
        const rows = [
            [1, 1, 2],
            [1, 1, 3],
            [1, 1, 5],
        ].map((row) => row.map((value) => rounded(value, 0.05)));
        const { value } = determinant(ROUNDED, rows);
        // [1.04 1 2; 1 1.04 3; 1 0.96 5] ergibt gerundet dieselbe Matrix.
        expect(isExactZero(value)).toBe(false);
        expectInside(158 / 625, value, 0);
        // Eine Spalte aus lauter Nullen ist dagegen ein Beweis.
        const root2 = rounded(Math.SQRT2);
        const known = determinant(ROUNDED, [
            [root2, ROUNDED.zero, ROUNDED.one],
            [root2, ROUNDED.zero, ROUNDED.one],
            [ROUNDED.one, ROUNDED.zero, rounded(2, 0)],
        ]);
        expect(isExactZero(known.value)).toBe(true);
    });

    it('Inverse, Rang und Lösung', async () => {
        await fc.assert(
            fc.property(square, ({ rows, samples }) => {
                const { inverse } = invert(ROUNDED, rows);
                const right = rows.map(() => [rounded(1, 0)]);
                const { particular, isOpen } = solve(ROUNDED, rows, right);
                expect(isOpen).toBe(inverse === null);
                if (inverse === null) return;
                for (const sample of samples) {
                    const exact = invert(RATIONALS, sample).inverse;
                    // Voller Rang und eine Inverse sind behauptet, also gibt es sie überall.
                    if (exact === null) throw new Error('Singuläre Matrix im Rahmen');
                    expectAllInside(exact, inverse);
                    const ones = sample.map(() => [rational(1n)]);
                    expectAllInside(multiply(RATIONALS, exact, ones), particular ?? []);
                }
            }),
            { numRuns: 100 },
        );
    });

    it('Norm und Kondition', async () => {
        await fc.assert(
            fc.property(anyShape, ({ rows, samples }) => {
                const [norm, condition] = [normOf(rows), conditionOf(rows)];
                for (const sample of samples) {
                    expectInside(entryToNumber(normOf(sample)), norm);
                    const exact = conditionOf(sample);
                    const value =
                        exact.type === 'known' ? entryToNumber(exact.value) : Number.MAX_VALUE;
                    if (condition.type === 'known') {
                        expectInside(value, condition.value);
                        const { value: middle, error } = toRounded(condition.value);
                        expect(middle - error).toBeGreaterThanOrEqual(1 - SLACK);
                    } else {
                        if (condition.type !== 'open') throw new Error('Unendlich ist unbewiesen');
                        expect(value * (1 + SLACK)).toBeGreaterThanOrEqual(condition.least);
                    }
                }
            }),
            { numRuns: 100 },
        );
    });

    it('QR-Zerlegung', async () => {
        await fc.assert(
            fc.property(anyShape, ({ rows, samples }) => {
                const { q, r, isOpen } = decomposeQr(rows);
                for (const sample of samples) {
                    // Q·R umfasst jede Matrix im Rahmen, gleich welche Spalten unabhängig sind.
                    expectAllInside(sample, multiply(ROUNDED, q.map(roundRow), r.map(roundRow)));
                    if (isOpen) continue;
                    const exact = decomposeQr(sample);
                    // Weitere Spalten von Q ergänzen nur zu einer Basis und sind frei wählbar.
                    const rank = Math.min(rows.length, columnsOf(rows));
                    const fixed = (matrix: Matrix): Entry[][] =>
                        matrix.map((row) => row.slice(0, rank));
                    expectAllInside(fixed(exact.q), fixed(q));
                    expectAllInside(exact.r, r);
                }
                // Eine 0 unter den Stufen ist bewiesen, sonst trägt sie ihre Schranke.
                const known = r.map((row) => row.filter(isExactZero).length);
                expect(known.every((count, row) => count <= Math.min(row, columnsOf(r)))).toBe(
                    true,
                );
            }),
            { numRuns: 100 },
        );
    });

    it('Eigenwerte und Eigenvektoren', async () => {
        const example = fc
            .tuple(size, fc.integer({ min: 1, max: 3 }))
            .chain(([n, count]) => boxOf(n, n, count));
        await fc.assert(
            fc.property(example, ({ rows, samples }) => {
                const discs = eigenvalues(rows);
                expect(discs.reduce((sum, { multiplicity }) => sum + multiplicity, 0)).toBe(
                    rows.length,
                );
                for (const sample of samples) {
                    const points = eigenvalues(sample);
                    for (const { re, im, multiplicity, isGroup, vectors } of discs) {
                        const [x, y] = [toRounded(re), toRounded(im)];
                        const inside = points.filter(
                            (point) =>
                                Math.hypot(
                                    entryToNumber(point.re) - x.value,
                                    entryToNumber(point.im) - y.value,
                                ) <=
                                x.error + SLACK,
                        );
                        const count = inside.reduce((sum, point) => sum + point.multiplicity, 0);
                        expect(count).toBe(multiplicity);
                        expect(isGroup).toBe(multiplicity > 1);
                        const [first] = inside;
                        if (multiplicity > 1 || vectors === null || first?.vectors == null)
                            continue;
                        // Beide so gestreckt, dass derselbe Eintrag 1 ist
                        const actual = toNumbers(first.vectors).map(([value = NaN]) => value);
                        const unit = vectors.findIndex(([value]) => {
                            const known = toRounded(value ?? ROUNDED.zero);
                            return known.value === 1 && known.error === 0;
                        });
                        const bounds = vectors.map(([value = ROUNDED.zero]) => value);
                        actual.forEach((value, index) => {
                            expectInside(
                                value / (actual[unit] ?? NaN),
                                bounds[index] ?? ROUNDED.zero,
                            );
                        });
                    }
                }
            }),
            { numRuns: 60 },
        );
    });

    it('beweist in QR genau die Nullen und Einsen, die in jeder Matrix im Rahmen stehen', async () => {
        // Viele genaue Nullen, sonst kleine ganze Zahlen und gerundete Einträge
        const cell = fc.oneof(
            { weight: 3, arbitrary: fc.constant(0) },
            fc.constantFrom(-2, -1, 1, 2, 3),
            fc.constantFrom(0.25, 1.5, -2.75),
        );
        const table = fc.tuple(size, size).chain(([rows, columns]) =>
            fc.array(fc.array(cell, { minLength: columns, maxLength: columns }), {
                minLength: rows,
                maxLength: rows,
            }),
        );
        const drift = fc.array(fc.integer({ min: -99, max: 99 }), { minLength: 16, maxLength: 16 });
        await fc.assert(
            fc.property(table, drift, (values, shifts) => {
                const isVague = (value: number): boolean => !Number.isInteger(value);
                const { q, r, isOpen } = decomposeQr(
                    values.map((row) =>
                        row.map((value) =>
                            isVague(value) ? rounded(value, 1e-6) : rational(BigInt(value)),
                        ),
                    ),
                );
                fc.pre(!isOpen);
                const sample = values.map((row, i) =>
                    row.map((value, k) => {
                        const shift = rational(BigInt(shifts[4 * i + k] ?? 0), 10n ** 8n);
                        return isVague(value) ? add(fromNumber(value), shift) : fromNumber(value);
                    }),
                );
                const exact = decomposeQr(sample);
                // Zu Nullzeilen von R ergänzt Q nur eine Basis, und die ist frei wählbar.
                const rank = exact.r.filter((row) => !row.every(isExactZero)).length;
                const fixed = q.map((row) => row.slice(0, rank));
                for (const [known, actual] of [
                    [fixed, exact.q],
                    [r, exact.r],
                ] as const) {
                    known.forEach((row, i) => {
                        row.forEach((entry, k) => {
                            const { value, error } = toRounded(entry);
                            if (error > 0) return;
                            expect(entryToNumber(actual[i]?.[k] ?? RATIONALS.zero)).toBe(value);
                        });
                    });
                }
            }),
            { numRuns: 300 },
        );
    });

    it.each([
        [
            [Math.SQRT2, 1],
            [2, 3],
        ],
        // Ein Eigenwert nahe 0 neben großen Einträgen
        [
            [1, 3, 1],
            [Math.SQRT2, Math.sqrt(3), 0.5],
            [Math.sqrt(3), 0.5, 0],
        ],
        [
            [Math.SQRT2, 0, 1, 2],
            [1, Math.sqrt(3), 0, -1],
            [2, 1, Math.PI, 0],
            [0, 1, Math.SQRT2, 3],
        ],
    ])('grenzt Eigenwerte von Matrizen mit Wurzeln auf 12 Stellen ein', (...values) => {
        const rows = values.map((row) =>
            row.map((value) => (Number.isInteger(value) ? rounded(value, 0) : rounded(value))),
        );
        for (const { re, im, vectors } of eigenvalues(rows)) {
            const bounds = [re, im, ...(vectors ?? []).flat()].map(toRounded);
            for (const { error } of bounds) expect(error).toBeLessThan(1e-12);
        }
    });

    it('trennt Eigenwerte, die in jeder Matrix im Rahmen verschieden sind', () => {
        const rows = [
            [3, 0.2, 2.5],
            [0.4, -1, 3.3],
            [2, 0.2, -3.3],
        ].map((row) => row.map((value) => rounded(value, 0.05)));
        const values = eigenvalues(rows);
        expect(values.map(({ multiplicity }) => multiplicity)).toEqual([1, 1, 1]);
        expect(values.map(({ re }) => entryToNumber(re).toFixed(4))).toEqual([
            '3.7828',
            '-0.9378',
            '-4.1450',
        ]);
        for (const { re } of values) expect(toRounded(re).error).toBeLessThan(0.5);
    });

    it('trennt die Eigenwerte jeder Dreiecksmatrix, deren Diagonale es erlaubt', async () => {
        const entry = fc.integer({ min: -50, max: 50 });
        await fc.assert(
            fc.property(entry, fc.integer({ min: 3, max: 40 }), entry, (first, gap, beside) => {
                // Die Eigenwerte stehen auf der Diagonale; ihre Bereiche sind 0.1 breit.
                const rows = [
                    [rounded(first / 10, 0.05), rounded(beside / 10, 0.05)],
                    [ROUNDED.zero, rounded((first + gap) / 10, 0.05)],
                ];
                const values = eigenvalues(rows).map(({ re }) => toRounded(re));
                expect(values).toHaveLength(2);
                [first + gap, first].forEach((n, index) => {
                    const { value, error } = values[index] ?? ROUNDED.zero;
                    expect(Math.abs(value - n / 10) + 0.05).toBeLessThanOrEqual(error * (1 + 1e-9));
                });
            }),
            { numRuns: 100 },
        );
    });

    const base = fc
        .tuple(fc.integer({ min: -50, max: 50 }), fc.integer({ min: 0, max: 3 }))
        .map(([n, count]) => ({ value: n / 10 ** count, error: 0.5 / 10 ** count }));
    const fraction = fc.double({ noNaN: true, min: -1, max: 1 });

    it('Potenz, Wurzel und Kehrwert', async () => {
        await fc.assert(
            fc.property(
                base,
                fc.oneof(fc.integer({ min: -6, max: 60 }), fc.constantFrom(0.5, 1 / 3, 1.5, -0.5)),
                fraction,
                ({ value, error }, exponent, share) => {
                    const number = rounded(value, error);
                    const point = value + share * error;
                    const isWhole = Number.isInteger(exponent);
                    // Sonst wäre die Basis oder der Kehrwert nicht im ganzen Rahmen erklärt.
                    const mayVanish = Math.abs(value) <= number.error;
                    fc.pre(exponent !== 0 && (exponent > 0 || !mayVanish));
                    fc.pre(isWhole || value > 0);
                    const result = powerOfEntry(number, fromNumber(exponent));
                    const { value: middle, error: bound } = toRounded(result);
                    const expected = Math.max(isWhole ? -Infinity : 0, point) ** exponent;
                    expect(Math.abs(expected - middle)).toBeLessThanOrEqual(
                        bound * (1 + 1e-9) + 1e-12 * Math.abs(expected),
                    );
                    // Was nicht null sein kann, sieht auch nicht so aus.
                    if (!mayVanish) {
                        expect(Math.abs(middle)).toBeGreaterThanOrEqual(bound * (1 - 1e-9));
                    }
                },
            ),
            { numRuns: 500 },
        );
        for (const value of [0, Math.sqrt(0.05)]) {
            expectInside(value, rootOfEntry(rounded(0, 0.05)), 0);
        }
        const tenth = toRounded(reciprocal(rounded(0.1, 0.05)));
        for (const value of [1 / 0.15, 1 / 0.05]) expectInside(value, tenth);
        expect(tenth.value - tenth.error).toBeGreaterThan(6);
    });

    it('Funktionen mit Stufen', async () => {
        const functions: readonly [string, (x: number) => number][] = [
            ['floor(_)', Math.floor],
            ['ceil(3_)', (x) => Math.ceil(3 * x)],
            ['round(_)', (x) => Math.sign(x) * Math.round(Math.abs(x))],
            ['sgn(_−1)', (x) => Math.sign(x - 1)],
            ['_ mod 3', (x) => x - 3 * Math.floor(x / 3)],
            ['7 mod _', (x) => 7 - x * Math.floor(7 / x)],
            ['max(0.4; 1−_; 1.2)', (x) => Math.max(0.4, 1 - x, 1.2)],
            ['2−min(2; _²)', (x) => 2 - Math.min(2, x * x)],
            ['max(1; min(3; _))', (x) => Math.max(1, Math.min(3, x))],
            ['floor(9sin(700_))', (x) => Math.floor(9 * Math.sin((700 * x * Math.PI) / 180))],
        ];
        let proven = 0;
        await fc.assert(
            fc.property(
                fc.constantFrom(...functions),
                fc.integer({ min: -500, max: 500 }),
                fc.integer({ min: 1, max: 3 }),
                fc.array(fc.double({ noNaN: true, min: -0.999, max: 0.999 }), { minLength: 9 }),
                ([source, compute], n, count, shares) => {
                    const text = (n / 10 ** count).toFixed(count);
                    let entry: Entry;
                    try {
                        entry = parseEntry(source.replace('_', `(≈${text})`), 'DEG');
                    } catch (error) {
                        if (!(error instanceof CalculatorError)) throw error;
                        // Eine Stufe liegt im Rahmen.
                        expect(error.message).toContain('zu ungenau');
                        return;
                    }
                    proven += 1;
                    const { value, error } = toRounded(entry);
                    for (const share of [-0.999, ...shares, 0.999]) {
                        const actual = compute(Number(text) + share * 0.5 * 10 ** -count);
                        expect(Math.abs(actual - value)).toBeLessThanOrEqual(error + 1e-12);
                    }
                },
            ),
            { numRuns: 500 },
        );
        expect(proven).toBeGreaterThan(50);
    });

    it('Werte mit Schranke, wie sie aus der Anzeige kopiert werden', async () => {
        const number = fc.double({ noNaN: true, min: -50, max: 50 });
        const share = fc.double({ noNaN: true, min: 0.51, max: 5 });
        await fc.assert(
            fc.property(number, share, fc.integer({ min: -30, max: 30 }), (n, part, exponent) => {
                const value = n * 10 ** exponent;
                const error = part * Math.abs(value);
                // Kleineres steht als 0 da.
                fc.pre(Math.abs(value) > SMALLEST_SHOWN);
                const { text } = writeEntry(rounded(value, error), 'decimal', 15);
                expect(text).toContain('±');
                for (const source of [text, `≈${text}`, text.replace('-', '−')]) {
                    const read = toRounded(parseEntry(source, 'DEG'));
                    // Der gelesene Bereich enthält den ursprünglichen. Er ist höchstens um eine
                    // Einheit der zweiten Ziffer größer und um das, was die Mitte verschiebt.
                    const slack = 1e-8 * error;
                    expect(read.value - read.error).toBeLessThanOrEqual(value - error + slack);
                    expect(read.value + read.error).toBeGreaterThanOrEqual(value + error - slack);
                    expect(read.error).toBeLessThanOrEqual(1.2 * error);
                }
            }),
        );
        for (const source of ['3.8 ± -1', '3.8 ±', '± 1', '3.8 ± 1 ± 1', '2·(3 ± 1)']) {
            expect(() => parseEntry(source, 'DEG')).toThrow(CalculatorError);
        }
    });

    it('Rechenschritte behalten ihre Schranken', async () => {
        const operand = fc.record({ base, share: fraction });
        await fc.assert(
            fc.property(operand, operand, (a, b) => {
                const [x, y] = [a, b].map(({ base: { value, error }, share }) => ({
                    entry: rounded(value, error),
                    point: value + share * error,
                }));
                if (x === undefined || y === undefined) return;
                const slack = 1e-12;
                expectInside(x.point + y.point, ROUNDED.add(x.entry, y.entry), slack);
                expectInside(x.point * y.point, ROUNDED.multiply(x.entry, y.entry), slack);
                if (Math.abs(y.entry.value) <= y.entry.error) return;
                const quotient = ROUNDED.divide(x.entry, y.entry);
                expect(Math.abs(x.point / y.point - quotient.value)).toBeLessThanOrEqual(
                    quotient.error * (1 + 1e-9) + slack,
                );
            }),
            { numRuns: 500 },
        );
    });
});

describe('Entscheidungen im Rahmen der Rundung', () => {
    const vague = (rows: readonly (readonly number[])[], error: number): Matrix<Rounded> =>
        rows.map((row) => row.map((value) => rounded(value, error)));

    it('unterscheidet offenen Rang und offene Stufen', () => {
        const rows = vague(
            [
                [1, 1, 2],
                [1, 1, 3],
            ],
            0.05,
        );
        // Voller Rang ist bewiesen, die zweite Spalte könnte aber auch einen Pivot haben.
        expect(reduce(ROUNDED, rows)).toMatchObject({
            pivotColumns: [0, 2],
            isOpen: true,
            isRankOpen: false,
        });
        const singular = reduce(
            ROUNDED,
            rows.map((row) => row.slice(0, 2)),
        );
        expect(singular).toMatchObject({ pivotColumns: [0], isOpen: true, isRankOpen: true });
        const known = [[rounded(Math.SQRT2), ROUNDED.zero]];
        expect(reduce(ROUNDED, known)).toMatchObject({ isOpen: false, isRankOpen: false });
    });

    it('lässt in R offen, was unter den Stufen nur gerundet null ist', () => {
        const { r, isOpen } = decomposeQr(
            vague(
                [
                    [2, 4],
                    [1, 2],
                ],
                0.005,
            ),
        );
        expect(isOpen).toBe(true);
        const corner = r[1]?.[1] ?? ROUNDED.zero;
        expect(isExactZero(corner)).toBe(false);
        // [2.004 4.004; 1.004 1.996] liegt im Rahmen.
        expect(toRounded(corner).error).toBeGreaterThan(0.0089);
    });

    it('rechnet QR auch mit Einträgen nahe an den Grenzen der Gleitkommazahlen', () => {
        for (const unit of [1e200, 1e-200]) {
            const rows = [
                [rounded(unit), ROUNDED.zero],
                [ROUNDED.zero, rounded(unit)],
            ];
            const { q, r, isOpen } = decomposeQr(rows);
            expect(isOpen).toBe(false);
            expect(toNumbers(q)).toEqual([
                [1, 0],
                [0, 1],
            ]);
            expect(entryToNumber(r[0]?.[0] ?? ROUNDED.zero) / unit).toBeCloseTo(1, 12);
        }
    });

    it('gibt gerundeten Wurzeln immer eine Schranke', () => {
        const row = [rational(10n ** 10n), rational(1n)];
        const other = [rational(1n), rational(1n)];
        // √(10²⁰ + 1) rundet auf eine ganze Zahl, ist aber keine.
        const values = [normOf([row]), decomposeQr([row, other]).r[0]?.[0]];
        for (const value of values) {
            const { value: length, error } = toRounded(value ?? RATIONALS.zero);
            expect(length).toBe(1e10);
            expect(error).toBeGreaterThan(5e-11);
        }
        const [eigen] = eigenvalues([
            [rational(0n), rational(10n ** 20n + 1n)],
            [rational(1n), rational(0n)],
        ]);
        expect(toRounded(eigen?.re ?? RATIONALS.zero).error).toBeGreaterThan(5e-11);
        expect(normOf([[rational(3n), rational(4n)]])).toEqual(rational(5n));
    });

    it('findet zu zerfallenden Eigenwerten enge Kreise', () => {
        // √2 mal ein Jordankästchen: Die Eigenwerte der gespeicherten Zahlen liegen 10⁻⁵ daneben.
        const root2 = rounded(Math.SQRT2);
        const rows = [
            [-1, 1, 0],
            [-1, -2, 1],
            [1, 0, -3],
        ].map((row) => row.map((value) => ROUNDED.multiply(root2, rounded(value, 0))));
        const [value, ...others] = eigenvalues(rows);
        expect(others).toEqual([]);
        expect(value).toMatchObject({ multiplicity: 3, isGroup: true });
        const { value: center, error } = toRounded(value?.re ?? RATIONALS.zero);
        expect(error).toBeLessThan(1e-3);
        expect(Math.abs(center + 2 * Math.SQRT2)).toBeLessThanOrEqual(error);
        expect(columnsOf(value?.vectors ?? [])).toBe(1);
    });
});

function roundRow(row: readonly Entry[]): Rounded[] {
    return row.map(toRounded);
}

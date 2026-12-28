import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { add, rational, ZERO, type Rational } from '../../../src/core/exact/rational.ts';
import type { InputBase } from '../../../src/core/radix/bases.ts';
import {
    explainConversion,
    explainDivision,
    explainMultiplication,
    explainPlaceValues,
    explainTwosComplement,
} from '../../../src/core/radix/derivation.ts';
import {
    describeInteger,
    formatInBase,
    longestValue,
    patternOf,
    toggleBit,
} from '../../../src/core/radix/inspect.ts';
import { WORD_WIDTHS, type WordFormat } from '../../../src/core/radix/word.ts';
import { readDecimal } from './decimal.ts';

const free: WordFormat = { width: null, isSigned: true };
const int8: WordFormat = { width: 8, isSigned: true };
const int32: WordFormat = { width: 32, isSigned: true };

const factsOf = (value: bigint, format: WordFormat): Record<string, string> =>
    Object.fromEntries(
        describeInteger(value, patternOf(rational(value), format)).map(({ label, text }) => [
            label,
            text,
        ]),
    );

describe('Bitmuster', () => {
    it('nimmt ohne feste Breite die kleinste passende', () => {
        expect(patternOf(rational(182n), free)).toEqual({ bits: 182n, width: 8, isSigned: false });
        expect(patternOf(rational(-1n), free)).toEqual({ bits: 255n, width: 8, isSigned: true });
        expect(patternOf(rational(300n), free)?.width).toBe(16);
        expect(patternOf(rational(-1n), int32)?.bits).toBe(0xffff_ffffn);
        expect(patternOf(rational(1n, 2n), free)).toBeNull();
        expect(patternOf(rational(1n << 200n), free)).toBeNull();
    });

    it('kehrt einzelne Bits um', async () => {
        const pattern = patternOf(rational(0n), int8);
        if (pattern === null) throw new Error('kein Muster');
        expect(toggleBit(pattern, 7)).toBe(-128n);
        expect(toggleBit({ ...pattern, isSigned: false }, 7)).toBe(128n);
        await fc.assert(
            fc.property(
                fc.bigInt({ min: -128n, max: 127n }),
                fc.integer({ min: 0, max: 7 }),
                (value, index) => {
                    const before = patternOf(rational(value), int8);
                    if (before === null) throw new Error('kein Muster');
                    const after = patternOf(rational(toggleBit(before, index)), int8);
                    if (after === null) throw new Error('kein Muster');
                    expect(toggleBit(after, index)).toBe(value);
                },
            ),
        );
    });

    it('kennt die längste Zahl eines Worts in jeder Basis', async () => {
        await fc.assert(
            fc.property(
                fc.constantFrom(...WORD_WIDTHS),
                fc.boolean(),
                fc.boolean(),
                fc.bigInt({ min: 0n, max: (1n << 128n) - 1n }),
                (width, isSigned, isFixed, bits) => {
                    const value = isSigned
                        ? BigInt.asIntN(width, bits)
                        : BigInt.asUintN(width, bits);
                    const format = isFixed ? { width, isSigned } : free;
                    const longest = longestValue({ width, isSigned });
                    for (const base of ['HEX', 'DEC', 'OCT', 'BIN'] as const) {
                        const lengthOf = (n: bigint): number =>
                            formatInBase(rational(n), base, format, true).length;
                        expect(lengthOf(value)).toBeLessThanOrEqual(lengthOf(longest.n));
                    }
                },
            ),
        );
    });

    it('schreibt negative Zahlen in festen Breiten als Muster', () => {
        expect(formatInBase(rational(-1n), 'HEX', free)).toBe('-1');
        expect(formatInBase(rational(-1n), 'HEX', int32)).toBe('FFFFFFFF');
        expect(formatInBase(rational(-1n), 'DEC', int32)).toBe('-1');
        expect(formatInBase(rational(-1n), 'HEX', int32, true)).toBe('FFFF FFFF');
        expect(formatInBase(rational(5n), 'BIN', int32, true)).toBe('0101');
        expect(formatInBase(rational(511n), 'OCT', int32, true)).toBe('777');
        expect(formatInBase(rational(1_234_567n), 'DEC', int32, true)).toBe('1 234 567');
    });
});

describe('Kennwerte', () => {
    it('beschreibt Typ, Bits, Bytes und Zeichen', () => {
        expect(factsOf(65n, int32)).toEqual({
            'Kleinster Typ': 'uint8 · int8',
            'Gesetzte Bits': '2 von 32, Parität gerade',
            Nullen: '25 führende, 0 folgende',
            'Big Endian': '00 00 00 41',
            'Little Endian': '41 00 00 00',
            Zeichen: 'A (U+0041)',
        });
        expect(factsOf(-2n, int8)).toMatchObject({
            'Kleinster Typ': 'int8',
            'Ohne Vorzeichen': '254',
            Zeichen: 'þ (U+00FE)',
        });
        expect(factsOf(0x1f600n, int32)['Zeichen']).toBe('😀 (U+1F600)');
        expect(factsOf(200n, { width: 8, isSigned: false })['Mit Vorzeichen']).toBe('−56');
    });

    it('lässt Steuerzeichen, Leerraum und Ersatzstellen weg', () => {
        for (const code of [0n, 7n, 0x20n, 0xd800n, 0x7fn, 0x110000n]) {
            expect(factsOf(code, int32)).not.toHaveProperty('Zeichen');
        }
    });

    it('bleibt bei riesigen Zahlen bei der Länge', () => {
        expect(factsOf(1n << 200n, free)).toEqual({
            'Kleinster Typ': 'mehr als 128 Bit',
            Länge: '201 Binärstellen',
        });
    });
});

describe('Rechenwege', () => {
    it('zerlegt in Stellenwerte', () => {
        expect(explainPlaceValues(rational(182n), 16)).toEqual({
            title: 'Stellenwerte zur Basis 16',
            rows: ['B → 11 · 16¹ = 176', '6 → 6 · 16⁰ = 6'],
            result: 'Summe: 182',
        });
        expect(explainPlaceValues(rational(-5n, 2n), 2)).toMatchObject({
            rows: ['1 → 1 · 2¹ = 2', '1 → 1 · 2⁻¹ = 0.5'],
            result: 'Summe: 2.5, mit Vorzeichen −2.5',
        });
    });

    it('fasst eine Periode als geometrische Reihe zusammen', () => {
        expect(explainPlaceValues(rational(1n, 10n), 16)).toMatchObject({
            rows: ['1 → 1 · 16⁻¹ = 0.0625', 'Periode 9 → 9 : (16¹ − 1) · 16⁻¹ = 0.0375'],
            result: 'Summe: 0.1',
        });
        expect(explainPlaceValues(rational(1n, 3n), 16)).toMatchObject({
            rows: ['Periode 5 → 5 : (16¹ − 1) = 0.(3)'],
            result: 'Summe: 0.(3)',
        });
        const { rows, result } = explainPlaceValues(rational(1n, 9973n), 16);
        expect(rows.at(-1)).toBe('… weitere Stellen …');
        expect(result).toBe('Summe: ≈ 0.000100270730974');
    });

    it('liest in fester Breite die Stellen des Bitmusters', () => {
        expect(explainPlaceValues(rational(-1n), 16, 8)).toMatchObject({
            rows: ['F → 15 · 16¹ = 240', 'F → 15 · 16⁰ = 15'],
            result: 'Summe: 255 − 2⁸ = −1',
        });
        expect(explainPlaceValues(rational(5n), 16, 8).result).toBe('Summe: 5');
    });

    it('nennt nur Stellenwerte, die zusammen die Summe ergeben', async () => {
        const fraction = fc
            .tuple(fc.bigInt({ min: -5000n, max: 5000n }), fc.bigInt({ min: 1n, max: 40n }))
            .map(([n, d]) => ({ value: rational(n, d), width: null }));
        const word = fc
            .bigInt({ min: -(1n << 31n), max: (1n << 31n) - 1n })
            .map((n) => ({ value: rational(n), width: 32 }));
        await fc.assert(
            fc.property(
                fc.oneof(fraction, word),
                fc.constantFrom(2, 8, 16),
                ({ value, width }, radix) => {
                    const { rows, result } = explainPlaceValues(value, radix, width);
                    const total = rows
                        .map((row) => readDecimal(row.split(' = ')[1] ?? ''))
                        .reduce(add, ZERO);
                    const [, sum = ''] = /^Summe: (\S+?)(?:,|$| )/.exec(result) ?? [];
                    expect(readDecimal(sum)).toEqual(total);
                    const isWrapped = width !== null && value.n < 0n;
                    const signed = isWrapped ? rational(total.n - (1n << 32n)) : total;
                    const expected =
                        isWrapped || value.n >= 0n ? signed : rational(-total.n, total.d);
                    expect(expected).toEqual(value);
                    expect(
                        result.endsWith(formatInBase(value, 'DEC', free).replace('-', '−')),
                    ).toBe(true);
                },
            ),
        );
    });

    it('teilt fortgesetzt', () => {
        expect(explainDivision(182n, 16)).toEqual({
            title: 'Ganzzahliger Teil: durch 16 teilen',
            rows: ['182 : 16 = 11  Rest 6', '11 : 16 = 0  Rest B'],
            result: 'Reste von unten nach oben: B6₁₆',
        });
        expect(explainDivision(0n, 2).rows).toEqual(['0 : 2 = 0  Rest 0']);
        const long = explainDivision(1n << 100n, 2);
        expect(long.rows).toHaveLength(41);
        expect(long.rows[20]).toBe('… 61 weitere Schritte …');
    });

    it('baut von einer langen Division nur die Zeilen, die zu sehen sind', async () => {
        /** Alle Schritte der Reihe nach, wie von Hand gerechnet */
        const divide = (value: bigint, base: bigint): string[] => {
            const rows: string[] = [];
            for (let rest = value; rest > 0n || rows.length === 0; rest /= base) {
                const digit = (rest % base).toString(Number(base)).toUpperCase();
                rows.push(`${rest} : ${base} = ${rest / base}  Rest ${digit}`);
            }
            return rows;
        };
        await fc.assert(
            fc.property(
                fc.bigInt({ min: 0n, max: 1n << 400n }),
                fc.constantFrom(2, 8, 16),
                (value, radix) => {
                    const all = divide(value, BigInt(radix));
                    const { rows } = explainDivision(value, radix);
                    expect(rows).toEqual(
                        all.length <= 41
                            ? all
                            : [
                                  ...all.slice(0, 20),
                                  `… ${all.length - 40} weitere Schritte …`,
                                  ...all.slice(-20),
                              ],
                    );
                },
            ),
        );
    });

    it('lässt nie nur einen einzigen Schritt aus', () => {
        const divided = (steps: bigint): readonly string[] =>
            explainDivision(1n << (steps - 1n), 2).rows;
        expect(divided(41n)).toHaveLength(41);
        expect(divided(41n).join()).not.toContain('…');
        expect(divided(42n)[20]).toBe('… 2 weitere Schritte …');
        const multiplied = (steps: bigint): readonly string[] =>
            explainMultiplication(rational(1n, 1n << steps), 2).rows;
        expect(multiplied(41n)).toHaveLength(41);
        expect(multiplied(41n).at(-1)).toBe('1/2 · 2 = 1  → 1');
        expect(multiplied(42n).at(-1)).toBe('… 2 weitere Schritte …');
    });

    it('kommt auch mit 20 000 Binärstellen zurecht', () => {
        const huge = 1n << 20_000n;
        const { rows, result } = explainDivision(huge, 2);
        expect(rows).toHaveLength(41);
        expect(rows[20]).toBe('… 19961 weitere Schritte …');
        expect(rows.at(-1)).toBe('1 : 2 = 0  Rest 1');
        expect(rows[0]).toMatch(/^\d{40}…\d{40} : 2 = \d{40}…\d{40} {2}Rest 0$/);
        expect(result).toBe(`Reste von unten nach oben: 1${'0'.repeat(39)}…${'0'.repeat(40)}₂`);
        const places = explainPlaceValues(rational(huge - 1n), 2);
        expect(places.rows).toHaveLength(41);
        expect(places.rows[20]).toBe('… 19960 weitere Schritte …');
        expect(places.rows[0]).toBe('1 → 1 · 2¹⁹⁹⁹⁹ ≈ 1.99013842017·10⁶⁰²⁰');
        const tiny = explainMultiplication(rational(1n, 3n ** 12_000n), 16);
        expect(tiny.rows.at(-1)).toBe('… weitere Schritte …');
    });

    it('multipliziert Nachkommastellen fort und erkennt die Periode', () => {
        const table = explainMultiplication(rational(1n, 10n), 2);
        expect(table.rows[0]).toBe('1/10 · 2 = 1/5  → 0');
        expect(table.rows).toHaveLength(5);
        expect(table.result).toBe('Ganze Teile von oben nach unten: 0.0(0011)');
        expect(explainMultiplication(rational(5n, 8n), 2).result).toBe(
            'Ganze Teile von oben nach unten: 0.101',
        );
    });

    it('sagt, wie viele Multiplikationen fehlen', () => {
        const { rows, result } = explainMultiplication(rational(1n, 61n), 2);
        expect(rows).toHaveLength(41);
        expect(rows[39]).toBe('37/61 · 2 = 74/61  → 1');
        expect(rows[40]).toBe('… 20 weitere Schritte …');
        expect(result).toMatch(/0\.\(\d{60}\)$/);
        // Hier ist auch die Länge der Periode unbekannt.
        expect(explainMultiplication(rational(1n, 9973n), 2).rows[40]).toBe('… weitere Schritte …');
    });

    it('schreibt jeden Multiplikationsschritt gekürzt und richtig', async () => {
        const read = (text: string): readonly [bigint, bigint] => {
            const [n = '', d = '1'] = text.split('/');
            return [BigInt(n), BigInt(d)];
        };
        await fc.assert(
            fc.property(
                fc.bigInt({ min: 1n, max: 5000n }),
                fc.bigInt({ min: 2n, max: 5000n }),
                fc.constantFrom(2, 16),
                (n, d, radix) => {
                    const steps = explainMultiplication(rational(n, d), radix).rows;
                    let rest = rational(n % d, d);
                    for (const row of steps.filter((step) => !step.startsWith('…'))) {
                        const [, before = '', after = '', digit = ''] =
                            /^(\S+) · \d+ = (\S+) {2}→ (\S)$/.exec(row) ?? [];
                        const next = rational(rest.n * BigInt(radix), rest.d);
                        expect(read(before)).toEqual([rest.n, rest.d]);
                        expect(read(after)).toEqual([next.n, next.d]);
                        expect(BigInt(Number.parseInt(digit, radix))).toBe(next.n / next.d);
                        rest = rational(next.n % next.d, next.d);
                    }
                },
            ),
        );
    });

    const conversion = (
        value: Rational,
        base: InputBase,
        format: WordFormat,
    ): readonly (readonly [string, string])[] =>
        explainConversion(value, base, format, patternOf(value, format)).map(
            ({ title, result }) => [title, result],
        );

    it('trägt nach der Umrechnung eines negativen Werts das Vorzeichen nach', () => {
        const tables = explainConversion(rational(-21n, 2n), 'DEC', free, null);
        expect(tables.at(-1)).toEqual({
            title: 'Vorzeichen',
            rows: ['Umgerechnet ist bis hier der Betrag 10.5.'],
            result: '−10.5 = −1010.1₂ = −A.8₁₆',
        });
        expect(conversion(rational(-1n, 10n), 'DEC', free).at(-1)?.[1]).toBe(
            '−0.1 = −0.0(0011)₂ = −0.1(9)₁₆',
        );
        expect(conversion(rational(-5n), 'HEX', free)).toEqual([
            ['Zweierkomplement in 8 Bit', '−5 = 251 − 2⁸'],
            ['Stellenwerte zur Basis 16', 'Summe: 5, mit Vorzeichen −5'],
            ['Ganzzahliger Teil: durch 2 teilen', 'Reste von unten nach oben: 101₂'],
            ['Vorzeichen', '−5₁₆ = −101₂'],
        ]);
        for (const value of [rational(21n, 2n), rational(0n)]) {
            expect(conversion(value, 'DEC', free).map(([title]) => title)).not.toContain(
                'Vorzeichen',
            );
        }
    });

    it('endet in fester Breite bei dem Muster, das die Ausgabe zeigt', async () => {
        expect(conversion(rational(-42n), 'DEC', int8)).toEqual([
            ['Zweierkomplement in 8 Bit', '−42 = 214 − 2⁸'],
            ['Ganzzahliger Teil: durch 2 teilen', 'Reste von unten nach oben: 11010110₂'],
            ['Ganzzahliger Teil: durch 16 teilen', 'Reste von unten nach oben: D6₁₆'],
        ]);
        const bases = [
            ['DEC', [2, 16]],
            ['HEX', [2]],
            ['OCT', [2]],
            ['BIN', [16]],
        ] as const;
        await fc.assert(
            fc.property(
                fc.bigInt({ min: -(1n << 31n), max: (1n << 31n) - 1n }),
                fc.constantFrom(...bases),
                (n, [base, radixes]) => {
                    const digits = conversion(rational(n), base, int32)
                        .filter(([title]) => title.startsWith('Ganzzahliger Teil'))
                        .map(([, result]) => /: ([\dA-F]+)/.exec(result)?.[1]);
                    const pattern = BigInt.asUintN(32, n);
                    expect(digits).toEqual(
                        radixes.map((radix) => pattern.toString(radix).toUpperCase()),
                    );
                },
            ),
        );
    });

    it('bildet das Zweierkomplement', () => {
        expect(explainTwosComplement(-5n, 8)).toEqual({
            title: 'Zweierkomplement in 8 Bit',
            rows: [
                'Betrag 5: 0000 0101',
                'Alle Bits umkehren: 1111 1010',
                'Eins addieren: 1111 1011',
            ],
            result: '−5 = 251 − 2⁸',
        });
        for (const width of WORD_WIDTHS) {
            expect(explainTwosComplement(-1n, width).rows[2]).toContain('1'.repeat(4));
        }
    });
});

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { rational } from '../../../src/core/exact/rational.ts';
import {
    explainDivision,
    explainMultiplication,
    explainPlaceValues,
    explainTwosComplement,
} from '../../../src/core/radix/derivation.ts';
import {
    describeInteger,
    formatInBase,
    patternOf,
    toggleBit,
} from '../../../src/core/radix/inspect.ts';
import { WORD_WIDTHS, type WordFormat } from '../../../src/core/radix/word.ts';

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
            result: 'Summe: −2.5',
        });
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

    it('multipliziert Nachkommastellen fort und erkennt die Periode', () => {
        const table = explainMultiplication(rational(1n, 10n), 2);
        expect(table.rows[0]).toBe('1/10 · 2 = 1/5  → 0');
        expect(table.rows).toHaveLength(5);
        expect(table.result).toBe('Ganze Teile von oben nach unten: 0.0(0011)');
        expect(explainMultiplication(rational(5n, 8n), 2).result).toBe(
            'Ganze Teile von oben nach unten: 0.101',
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

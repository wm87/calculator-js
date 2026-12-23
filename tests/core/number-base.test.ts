import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatInteger, NUMBER_BASE_NAMES, parseInteger } from '../../src/core/number-base.ts';

describe('number-base', () => {
    it('wandelt zwischen allen Basen um', () => {
        expect(NUMBER_BASE_NAMES.map((base) => formatInteger(182n, base))).toEqual([
            '182',
            '10110110',
            '266',
            'B6',
        ]);
        expect(parseInteger('-1111', 'BIN')).toBe(-15n);
        expect(parseInteger('−ff', 'HEX')).toBe(-255n);
    });

    it('akzeptiert Präfixe, Trennzeichen und Leerraum', () => {
        expect(parseInteger('0xFF', 'HEX')).toBe(255n);
        expect(parseInteger('0b1010_1010', 'BIN')).toBe(170n);
        expect(parseInteger('0o17', 'OCT')).toBe(15n);
        expect(parseInteger('+1 000', 'DEC')).toBe(1000n);
        expect(parseInteger('  ', 'DEC')).toBeNull();
    });

    it.each([
        ['102', 'BIN'],
        ['8', 'OCT'],
        ['1.5', 'DEC'],
        ['G', 'HEX'],
        ['-', 'DEC'],
        ['0x', 'HEX'],
    ] as const)('lehnt %s als %s ab', (source, base) => {
        expect(() => parseInteger(source, base)).toThrow(`Ungültige Ziffern für ${base}`);
    });

    it('ist für beliebig große Ganzzahlen verlustfrei', async () => {
        await fc.assert(
            fc.property(fc.bigInt(), fc.constantFrom(...NUMBER_BASE_NAMES), (value, base) => {
                expect(parseInteger(formatInteger(value, base), base)).toBe(value);
            }),
        );
    });
});

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    convertUnit,
    isUnitCategoryName,
    UNIT_CATEGORIES,
    UNIT_CATEGORY_NAMES,
} from '../../src/core/units.ts';

describe('units', () => {
    it.each([
        [1, 'length', 'km', 'm', 1000],
        [1, 'length', 'mi', 'km', 1.609344],
        [1, 'mass', 'lb', 'g', 453.59237],
        [0, 'temperature', 'C', 'F', 32],
        [-40, 'temperature', 'F', 'C', -40],
        [0, 'temperature', 'K', 'C', -273.15],
        [36, 'speed', 'kmh', 'mps', 10],
        [1, 'speed', 'kn', 'kmh', 1.852],
        [1, 'data', 'KiB', 'B', 1024],
        [1, 'data', 'B', 'bit', 8],
        [1, 'energy', 'kWh', 'kJ', 3600],
        [1, 'time', 'wk', 'd', 7],
    ] as const)('%d (%s) %s → %s', (value, category, from, to, expected) => {
        expect(convertUnit(value, category, from, to)).toBeCloseTo(expected, 9);
    });

    it('weist unmögliche Eingaben ab', () => {
        expect(() => convertUnit(-300, 'temperature', 'C', 'K')).toThrow('Nullpunkts');
        expect(() => convertUnit(1, 'length', 'm', 'kg')).toThrow('Unbekannte Einheit');
        expect(() => convertUnit(1, 'length', 'toString', 'm')).toThrow('Unbekannte Einheit');
        expect(() => convertUnit(1e308, 'length', 'km', 'mm')).toThrow('außerhalb');
        expect(isUnitCategoryName('constructor')).toBe(false);
    });

    it('ist in jeder Kategorie umkehrbar', async () => {
        for (const category of UNIT_CATEGORY_NAMES) {
            const unit = fc.constantFrom(...Object.keys(UNIT_CATEGORIES[category].units));
            await fc.assert(
                fc.property(fc.integer({ min: 1, max: 10_000 }), unit, unit, (value, from, to) => {
                    const there = convertUnit(value, category, from, to);
                    const back = convertUnit(there, category, to, from);
                    expect(Math.abs(back - value)).toBeLessThan(1e-9 * (value + 1000));
                }),
            );
        }
    });
});

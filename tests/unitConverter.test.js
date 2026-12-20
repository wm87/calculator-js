import { beforeEach, describe, expect, it } from 'vitest';
import {
    CATEGORY_LABELS,
    convertTemperature,
    convertUnit,
    populateCategories,
    units,
    updateUnits,
} from '../src/core/unitConverter.js';

describe('unitConverter', () => {
    beforeEach(() => {
        document.body.innerHTML = `
      <select id="category"></select>
      <select id="unitFrom"></select>
      <select id="unitTo"></select>
    `;
    });

    describe('temperature conversions & absolute zero guard', () => {
        it('converts freezing and boiling points accurately', () => {
            expect(convertTemperature(0, 'celsius', 'fahrenheit')).toBeCloseTo(32, 6);
            expect(convertTemperature(100, 'celsius', 'fahrenheit')).toBeCloseTo(212, 6);
            expect(convertTemperature(0, 'celsius', 'kelvin')).toBeCloseTo(273.15, 6);
            expect(convertTemperature(273.15, 'kelvin', 'celsius')).toBeCloseTo(0, 6);
            expect(convertTemperature(77, 'fahrenheit', 'celsius')).toBeCloseTo(25, 6);
        });

        it('returns NaN for temperatures below absolute zero (0 K)', () => {
            expect(convertTemperature(-1, 'kelvin', 'celsius')).toBeNaN();
            expect(convertTemperature(-300, 'celsius', 'kelvin')).toBeNaN();
            expect(convertTemperature(-500, 'fahrenheit', 'kelvin')).toBeNaN();
            expect(convertUnit(-1, 'temperature', 'kelvin', 'fahrenheit')).toBeNaN();
        });

        it('accepts the exact Fahrenheit absolute-zero boundary', () => {
            expect(convertTemperature(-459.67, 'fahrenheit', 'kelvin')).toBe(0);
            expect(convertTemperature(-459.68, 'fahrenheit', 'kelvin')).toBeNaN();
        });

        it('returns same value when source and target units match (if valid)', () => {
            expect(convertTemperature(21.5, 'celsius', 'celsius')).toBe(21.5);
            expect(convertTemperature(-5, 'kelvin', 'kelvin')).toBeNaN();
            expect(convertTemperature(20, 'invalid', 'invalid')).toBeNaN();
        });
    });

    describe('unit conversions across categories', () => {
        it('converts length, speed, energy, and data units accurately', () => {
            expect(convertUnit(1, 'length', 'km', 'm')).toBeCloseTo(1000, 6);
            expect(convertUnit(1, 'length', 'mile', 'km')).toBeCloseTo(1.609344, 6);
            expect(convertUnit(36, 'speed', 'kmh', 'ms')).toBeCloseTo(10, 6);
            expect(convertUnit(1, 'energy', 'kwh', 'joule')).toBeCloseTo(3_600_000, 6);
            expect(convertUnit(1, 'data', 'byte', 'bit')).toBe(8);
        });

        it('handles invalid numeric inputs and unknown categories/units', () => {
            expect(convertUnit(Number.NaN, 'length', 'm', 'km')).toBeNaN();
            expect(convertUnit(Number.POSITIVE_INFINITY, 'length', 'm', 'km')).toBeNaN();
            expect(convertUnit(10, 'unknown', 'm', 'km')).toBeNaN();
            expect(convertUnit(10, 'length', 'invalid', 'km')).toBeNaN();
            expect(convertUnit(10, 'length', 'm', 'invalid')).toBeNaN();
        });
    });

    describe('DOM select population', () => {
        it('populates all categories with German labels', () => {
            populateCategories('speed');
            const categorySelect = document.getElementById('category');

            expect(categorySelect.options).toHaveLength(Object.keys(units).length);
            expect(categorySelect.value).toBe('speed');
            expect(categorySelect.selectedOptions[0].textContent).toBe(CATEGORY_LABELS.speed);
        });

        it('populates independent option lists for temperature and falls back safely', () => {
            updateUnits('temperature');
            const fromSelect = document.getElementById('unitFrom');
            const toSelect = document.getElementById('unitTo');

            expect(Array.from(fromSelect.options).map((o) => o.value)).toEqual([
                'celsius',
                'fahrenheit',
                'kelvin',
            ]);
            expect(fromSelect.options[0]).not.toBe(toSelect.options[0]);

            updateUnits('does-not-exist');
            expect(Array.from(fromSelect.options).some((o) => o.value === 'm')).toBe(true);
        });
    });
});

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatRational } from '../../src/core/exact/decimal.ts';
import { parseRational, rational, type Rational } from '../../src/core/exact/rational.ts';
import { suggestUnit } from '../../src/core/units/catalog.ts';
import {
    findCategory,
    getCategory,
    nameOfDimension,
    UNIT_CATEGORIES,
} from '../../src/core/units/categories.ts';
import {
    convert,
    conversionFacts,
    conversionSteps,
    type Conversion,
} from '../../src/core/units/convert.ts';
import {
    dimension,
    isReciprocal,
    isSameDimension,
    writeBaseUnits,
    writeDimension,
} from '../../src/core/units/dimension.ts';
import { writeExact } from '../../src/core/units/factor.ts';
import { parseRequest, parseUnit } from '../../src/core/units/parse.ts';

const exact = (source: string): Rational => {
    const value = parseRational(source);
    if (value === null) throw new Error(source);
    return value;
};
const run = (value: string, from: string, to: string): Conversion =>
    convert(exact(value), parseUnit(from), parseUnit(to));
const result = (value: string, from: string, to: string): string =>
    formatRational(run(value, from, to).result);
const messageOf = (action: () => unknown): string => {
    try {
        action();
        return '';
    } catch (error) {
        return error instanceof Error ? error.message : '';
    }
};
/** Rechnet eine ganze Anfrage; ohne Ziel in der Einheit der Eingabe. */
const request = (source: string): string => {
    const { quantity, target } = parseRequest(source);
    if (quantity.unit === null) return formatRational(quantity.value);
    const to = target ?? quantity.unit;
    return `${formatRational(convert(quantity.value, quantity.unit, to).result)} ${to.text}`;
};

describe('Umrechnung', () => {
    it.each([
        ['1', 'km', 'm', '1000'],
        ['1', 'mi', 'km', '1.609344'],
        ['1', 'ly', 'au', '63241.0770843'],
        ['1', 'pc', 'ly', '3.26156377717'],
        ['1', 'ha', 'ac', '2.47105381467'],
        ['1', 'gal', 'l', '3.785411784'],
        ['1', 'galUK', 'l', '4.54609'],
        ['1', 'lb', 'g', '453.59237'],
        ['1', 'lb', 'oz', '16'],
        ['1', 'st', 'lb', '14'],
        ['1', 'gal', 'floz', '128'],
        ['0', '°C', '°F', '32'],
        ['-40', '°F', '°C', '-40'],
        ['0', 'K', '°C', '-273.15'],
        ['100', '°C', '°R', '671.67'],
        ['10', 'Δ°C', 'Δ°F', '18'],
        ['36', 'km/h', 'm/s', '10'],
        ['1', 'kn', 'km/h', '1.852'],
        ['1', 'gₙ', 'm/s²', '9.80665'],
        ['1', 'KiB', 'B', '1024'],
        ['1', 'TB', 'TiB', '0.909494701773'],
        ['100', 'Mbit/s', 'MB/s', '12.5'],
        ['1', 'kWh', 'MJ', '3.6'],
        ['1', 'kcal', 'kJ', '4.184'],
        ['1', 'BTU', 'J', '1055.05585262'],
        ['1', 'PS', 'W', '735.49875'],
        ['1', 'hp', 'W', '745.699871582'],
        ['1', 'atm', 'Torr', '760'],
        ['1', 'psi', 'Pa', '6894.75729317'],
        ['1', 'lbf·ft', 'N·m', '1.3558179483'],
        ['180', '°', 'rad', '3.14159265359'],
        ['1', 'U', 'gon', '400'],
        ['90', '°', 'gon', '100'],
        ['3000', 'rpm', 'Hz', '50'],
        ['1', 'g/cm³', 'kg/m³', '1000'],
        ['1000', 'mAh', 'C', '3600'],
        ['1', 'wk', 'd', '7'],
        ['5', 'l/(100 km)', 'mi/gal', '47.0429166667'],
        ['20', 'km/l', 'l/(100 km)', '5'],
        ['1', 'u', 'kg', '1.66053906892E-27'],
    ])('%s %s → %s = %s', (value, from, to, expected) => {
        // Vergleich mit so vielen Ziffern, wie die Sollwerte angeben
        const digits = expected.replace(/E.*$/, '').replace(/\D/g, '').replace(/^0+/, '').length;
        expect(formatRational(run(value, from, to).result, Math.max(digits, 1))).toBe(expected);
    });

    // Festgelegte Verhältnisse; ein Tippfehler in einem Faktor fiele hier sofort auf.
    it.each([
        ['ft', 'in', 12n],
        ['yd', 'ft', 3n],
        ['mi', 'ft', 5280n],
        ['in', 'mil', 1000n],
        ['ac', 'ft²', 43_560n],
        ['gal', 'in³', 231n],
        ['gal', 'qt', 4n],
        ['qt', 'pt', 2n],
        ['pt', 'cup', 2n],
        ['cup', 'tbsp', 16n],
        ['tbsp', 'tsp', 3n],
        ['bbl', 'gal', 42n],
        ['galUK', 'ptUK', 8n],
        ['lb', 'gr', 7000n],
        ['ozt', 'gr', 480n],
        ['tn', 'lb', 2000n],
        ['lt', 'lb', 2240n],
        ['kg', 'ct', 5000n],
        ['mph', 'mi/h', 1n],
        ['lbf', 'lb·gₙ', 1n],
        ['kp', 'kg·gₙ', 1n],
        ['psi', 'lbf/in²', 1n],
        ['at', 'kp/cm²', 1n],
        ['hp', 'ft·lbf/s', 550n],
        ['PS', 'kp·m/s', 75n],
        ['ly', 'c·a', 1n],
        ['kWh', 'kJ', 3600n],
        ['U', '°', 360n],
        ['°', '″', 3600n],
        ['T', 'G', 10_000n],
        ['V', 'W/A', 1n],
        ['Ω', 'V/A', 1n],
        ['S', '1/Ω', 1n],
        ['F', 'C/V', 1n],
        ['H', 'Wb/A', 1n],
        ['lx', 'lm/m²', 1n],
    ])('1 %s ist genau %s mal %d', (from, to, count) => {
        const { exact: ratio } = convert(rational(1n), parseUnit(from), parseUnit(to));
        expect(ratio).toEqual({ ratio: rational(count), pi: 0 });
    });

    it('rechnet mit zusammengesetzten Einheiten', () => {
        expect(result('1', 'kg·m/s²', 'N')).toBe('1');
        expect(result('1', 'N·m', 'J')).toBe('1');
        expect(result('1', 'V·A', 'W')).toBe('1');
        expect(result('1', 'J/(kg·K)', 'cal/(g·°C)')).toBe('0.000239005736138');
        expect(result('1', 'W·h', 'J')).toBe('3600');
        expect(result('1', 'Ω·F', 's')).toBe('1');
        expect(result('1', 'T·m²', 'Wb')).toBe('1');
        expect(result('300', 'kWh/a', 'W')).toBe('34.2231348392');
    });

    it('bleibt exakt, wo Gleitkommazahlen runden', () => {
        expect(run('0.1', 'km', 'm').result).toEqual(rational(100n));
        expect(run('1', 'km/h', 'm/s').result).toEqual(rational(5n, 18n));
        expect(writeExact(run('1', '°', 'rad').exact)).toBe('π/180');
        expect(writeExact(run('1', 'rad', '°').exact)).toBe('180/π');
        expect(writeExact(run('-90', '°', 'rad').exact)).toBe('−π/2');
        expect(writeExact(run('1', 'U', 'rad').exact)).toBe('2·π');
        expect(writeExact(run('1', 'km/h', 'm/s').exact)).toBe('5/18');
        expect(writeExact(run('1', 'rad', 'gon').exact)).toBe('200/π');
    });

    it('lehnt Unmögliches mit Begründung ab', () => {
        expect(messageOf(() => run('-300', '°C', 'K'))).toContain('Nullpunkts');
        expect(messageOf(() => run('-1', 'K', '°C'))).toContain('Nullpunkts');
        expect(messageOf(() => run('-1', 'K', 'K'))).toBe('');
        expect(messageOf(() => run('1', 'm/s', 'kg'))).toBe(
            'm/s (Geschwindigkeit, L·T⁻¹) lässt sich nicht in kg (Masse, M) umrechnen',
        );
        expect(messageOf(() => run('1', '°', 'mol²'))).toContain('° (Winkel, ohne Dimension)');
        expect(messageOf(() => run('0', 'km/l', 'l/(100 km)'))).toContain('Kehrwert von 0');
    });

    it('ist in jeder Kategorie exakt umkehrbar', async () => {
        for (const { units } of UNIT_CATEGORIES) {
            const unit = fc.constantFrom(...units.map((choice) => choice.unit));
            await fc.assert(
                fc.property(fc.integer({ min: 1, max: 10_000 }), unit, unit, (value, from, to) => {
                    const [a, b] = [parseUnit(from), parseUnit(to)];
                    const start = rational(BigInt(value), 7n);
                    const there = convert(start, a, b);
                    if (there.exact.pi !== 0 || there.result.n === 0n) return;
                    expect(convert(there.result, b, a).result).toEqual(start);
                }),
                { numRuns: 60 },
            );
        }
    });
});

describe('Einheiten lesen', () => {
    it.each([
        ['km/h', 'km/h'],
        ['kg*m/s^2', 'kg·m/s²'],
        ['kg m s-2', 'kg·m/s²'],
        ['kg·m·s⁻²', 'kg·m/s²'],
        ['J/kg·K', 'J·K/kg'],
        ['J/(kg K)', 'J/(kg·K)'],
        ['l/100 km', 'l/(100 km)'],
        ['1/min', '1/min'],
        ['m^(-1)', '1/m'],
        ['(m/s)²', 'm²/s²'],
        ['m·m', 'm²'],
        ['m/m', '1'],
        ['um', 'µm'],
        ['μs', 'µs'],
        ['Zoll', 'in'],
        ['MEILEN', 'mi'],
        ['Stunden', 'h'],
        ['min', 'min'],
        ['Pa', 'Pa'],
        ['ft', 'ft'],
        ['L', 'l'],
        ['MiB', 'MiB'],
        ['dam', 'dam'],
        ['1/(100 km)²', '1/((100 km)²)'],
    ])('%s → %s', (source, expected) => {
        expect(parseUnit(source).text).toBe(expected);
    });

    it('nennt Unbekanntes beim Namen und hilft bei der Schreibweise', () => {
        expect(messageOf(() => parseUnit('KM'))).toBe('Unbekannte Einheit: KM. Meintest du km?');
        expect(messageOf(() => parseUnit('blub'))).toBe('Unbekannte Einheit: blub.');
        expect(messageOf(() => parseUnit('KiN'))).toContain('Unbekannte Einheit');
        expect(messageOf(() => parseUnit('kmin'))).toContain('Unbekannte Einheit');
        expect(suggestUnit('hz')).toBe('Hz');
        expect(suggestUnit('mhz')).toBe('MHz');
    });

    it.each([
        ['m/', 'Einheit unvollständig'],
        ['(m', 'Einheit unvollständig'],
        ['', 'Einheit unvollständig'],
        ['m)', 'Nicht lesbar ab: )'],
        ['m/0 s', 'Nicht lesbar ab: s'],
        ['m^99', 'Exponent der Einheit zu groß'],
        ['('.repeat(40), 'Einheit zu tief verschachtelt'],
    ])('%s → %s', (source, expected) => {
        expect(messageOf(() => parseUnit(source))).toBe(expected);
    });
});

describe('Anfragen lesen', () => {
    it.each([
        ['182', '182'],
        ['-3,5', '-3.5'],
        ['1/4', '0.25'],
        ['5 1/2', '5.5'],
        ['5 1/2 in → mm', '139.7 mm'],
        ['5 ft 11 in → cm', '180.34 cm'],
        ['5 ft 11 in in cm', '180.34 cm'],
        ['5\'11" → cm', '180.34 cm'],
        ['5 in cm', '12.7 cm'],
        ['5 in nach cm', '12.7 cm'],
        ['1 h 30 min → s', '5400 s'],
        ['-1 h 30 min → min', '-90 min'],
        ['6° 30′ → °', '6.5 °'],
        ['100 km/h in mph', '62.1371192237 mph'],
        ['100 km/h to m/s', '27.7777777778 m/s'],
        ['72°F = °C', '22.2222222222 °C'],
        ['1e3 m -> km', '1 km'],
        ['1e3m → km', '1 km'],
        ['5eV → J', '8.01088317E-19 J'],
        ['3 N m', '3 N·m'],
        ['+7 l/100 km → km/l', '14.2857142857 km/l'],
    ])('%s → %s', (source, expected) => {
        expect(request(source)).toBe(expected);
    });

    it('zählt die geltenden Ziffern der Eingabe', () => {
        const digitsOf = (source: string): number =>
            parseRequest(source).quantity.significantDigits;
        expect(['0.050 m', '100 m', '1.5e3 m', '0 m', '5 1/2 in'].map(digitsOf)).toEqual([
            2, 3, 2, 1, 3,
        ]);
        expect(digitsOf('5 ft 11 in')).toBe(Number.POSITIVE_INFINITY);
        expect(digitsOf('1/3 m')).toBe(Number.POSITIVE_INFINITY);
    });

    it.each([
        ['abc', 'Ungültige Zahl.'],
        ['', 'Ungültige Zahl.'],
        ['1/0 m', 'Division durch null'],
        ['5 ft 3 kg', 'ft und kg lassen sich nicht zusammenzählen'],
        ['5 °C 3 K', '°C und K lassen sich nicht zusammenzählen'],
        ['5 ft 11', 'Einheit unvollständig'],
        ['5 m → ', 'Einheit unvollständig'],
        ['5 m )', 'Nicht lesbar ab: )'],
    ])('%s → %s', (source, expected) => {
        expect(messageOf(() => parseRequest(source))).toBe(expected);
    });
});

describe('Kategorien', () => {
    it('bieten nur eindeutig geschriebene Einheiten einer Größe an', () => {
        for (const { units, initial } of UNIT_CATEGORIES) {
            const parsed = units.map(({ unit }) => parseUnit(unit));
            expect(parsed.map(({ text }) => text)).toEqual(units.map(({ unit }) => unit));
            const [first] = parsed;
            for (const unit of parsed) {
                const isRelated =
                    first !== undefined &&
                    (isSameDimension(first.dimension, unit.dimension) ||
                        isReciprocal(first.dimension, unit.dimension));
                expect(isRelated).toBe(true);
            }
            expect(units.map(({ unit }) => unit)).toEqual(expect.arrayContaining([...initial]));
        }
        expect(new Set(UNIT_CATEGORIES.map(({ id }) => id)).size).toBe(UNIT_CATEGORIES.length);
    });

    it('finden sich zu Einheiten und Dimensionen', () => {
        expect(findCategory(parseUnit('mph'))?.id).toBe('speed');
        expect(findCategory(parseUnit('K'))?.id).toBe('temperature');
        const difference = getCategory('temperature-difference');
        expect(findCategory(parseUnit('K'), difference)).toBe(difference);
        expect(findCategory(parseUnit('kg·m'))).toBeUndefined();
        expect(getCategory('constructor')).toBeUndefined();
        expect(nameOfDimension(parseUnit('N·m').dimension)).toBe('Energie');
        expect(nameOfDimension(parseUnit('kg·m').dimension)).toBeNull();
    });

    it('schreibt Dimensionen und Basiseinheiten', () => {
        const energy = dimension(1, 2, -2);
        expect(writeDimension(energy)).toBe('M·L²·T⁻²');
        expect(writeBaseUnits(energy)).toBe('kg·m²·s⁻²');
        expect(writeBaseUnits(dimension())).toBe('1');
    });
});

describe('Erklärung', () => {
    const factsOf = (value: string, from: string, to: string): Record<string, string> =>
        Object.fromEntries(
            conversionFacts(run(value, from, to), 12).map(({ label, text }) => [label, text]),
        );

    it('nennt Genauigkeit, Faktor und Größe', () => {
        expect(factsOf('100', 'km/h', 'm/s')).toEqual({
            Exakt: '250/9 m/s',
            Faktor: '1 km/h = 5/18 m/s ≈ 0.277777777778 m/s',
            Größe: 'Geschwindigkeit: L·T⁻¹, in SI-Einheiten m·s⁻¹',
        });
        expect(factsOf('1', 'in', 'cm')).toMatchObject({
            Genauigkeit: 'exakt',
            Faktor: '1 in = 2.54 cm',
        });
        expect(factsOf('1', '°', 'rad')['Größe']).toBe('ohne Dimension');
        expect(factsOf('1', 'lbf', 'kp')['Genauigkeit']).toBe('exakt');
        expect(factsOf('1.2345678901', 'ly', 'ac/ft')['Genauigkeit']).toBe(
            'gerundet auf 12 Ziffern',
        );
    });

    it('weist auf Besonderheiten hin', () => {
        expect(factsOf('5', 'l/(100 km)', 'km/l')['Kehrwert']).toContain('sind Kehrwerte');
        expect(factsOf('1', 'u', 'kg')['Messwert']).toContain('CODATA');
        expect(factsOf('1', 'W/(m²·°C)', 'W/(m²·K)')['Temperatur']).toContain(
            'Temperaturdifferenz',
        );
        expect(factsOf('1', '°C', 'K')).not.toHaveProperty('Faktor');
    });

    it('zeigt den Weg über die SI-Einheiten', () => {
        expect(conversionSteps(run('100', 'km/h', 'mph'))).toEqual([
            {
                rule: 'Einheiten nachschlagen',
                lines: ['1 km = 1000 m', '1 h = 3600 s', '1 mph = 0.44704 m·s⁻¹'],
            },
            {
                rule: 'In SI-Einheiten umrechnen',
                lines: [
                    '1 km/h = 5/18 m·s⁻¹ ≈ 0.277777777778 m·s⁻¹',
                    '100 · 5/18 = 250/9 m·s⁻¹ ≈ 27.7777777778 m·s⁻¹',
                ],
            },
            {
                rule: 'In die Zieleinheit umrechnen',
                lines: ['250/9 : 0.44704 = 781250/12573 mph ≈ 62.1371192237 mph'],
            },
        ]);
    });

    it('verschiebt bei Temperaturen den Nullpunkt', () => {
        expect(conversionSteps(run('20', '°C', '°F'))).toEqual([
            {
                rule: 'Einheiten nachschlagen',
                lines: ['1 °C = 1 K', '1 °F = 5/9 K ≈ 0.555555555556 K'],
            },
            {
                rule: 'Nullpunkt verschieben und in Kelvin umrechnen',
                lines: ['(20 + 273.15) · 1 = 293.15 K'],
            },
            {
                rule: 'In die Zieleinheit umrechnen und Nullpunkt zurückschieben',
                lines: ['293.15 : 5/9 − 459.67 = 68 °F'],
            },
        ]);
    });

    it('bildet bei Verbrauch und Reichweite den Kehrwert', () => {
        const rules = conversionSteps(run('5', 'l/(100 km)', 'km/l')).map(({ rule }) => rule);
        expect(rules).toContain('Kehrwert bilden');
        expect(conversionSteps(run('5', 'm', 'm'))).toEqual([
            { rule: 'Gleiche Einheit', lines: ['5 m bleibt.'] },
        ]);
    });
});

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CalculatorError } from '../../src/core/errors.ts';
import { displayRational, formatRational, isExactWith } from '../../src/core/exact/decimal.ts';
import { parseRational, rational, toNumber, type Rational } from '../../src/core/exact/rational.ts';
import { suggestUnit } from '../../src/core/units/catalog.ts';
import {
    asDifference,
    findCategory,
    getCategory,
    nameOfDimension,
    nameOfUnit,
    UNIT_CATEGORIES,
} from '../../src/core/units/categories.ts';
import {
    canConvert,
    convert,
    conversionFacts,
    conversionSteps,
    digitsAfterShift,
    isExactResult,
    writeResult,
    type Conversion,
} from '../../src/core/units/convert.ts';
import {
    dimension,
    isReciprocal,
    isSameDimension,
    writeBaseUnits,
    writeDimension,
} from '../../src/core/units/dimension.ts';
import { evaluateFactor, MAX_PI_EXPONENT, writeExact } from '../../src/core/units/factor.ts';
import { parseRequest, parseUnit } from '../../src/core/units/parse.ts';
import { attachUnit } from '../../src/core/units/unit.ts';
import { messageOf } from './messages.ts';

const exact = (source: string): Rational => {
    const value = parseRational(source);
    if (value === null) throw new Error(source);
    return value;
};
const run = (value: string, from: string, to: string): Conversion =>
    convert(exact(value), parseUnit(from), parseUnit(to));
const result = (value: string, from: string, to: string): string =>
    formatRational(run(value, from, to).result);
/** Natürlicher Logarithmus, auch jenseits der größten Gleitkommazahl */
const logarithm = (value: bigint): number => {
    const digits = String(value);
    return Math.log(Number(`0.${digits.slice(0, 17)}`)) + digits.length * Math.LN10;
};
/** Lange Teile einer Eingabe; Einheiten fasst der Leser zusammen, deshalb sind es verschiedene. */
const LONG_WORD = 'xyz'.repeat(40);
const ONES = '1'.repeat(100);
const LONG_UNIT = 'mm·cm·dm·km·hm·Mm·Gm·µm·nm·pm·fm·am·Tm·Pm·Em·ms·µs·ns';
const LONG_RATIO = 'mm/cm·dm/km·hm/Mm·Gm/µm·nm/pm·fm/am·Tm/Pm·ms/µs·ns/ps·kg/mg';
/** Rechnet eine ganze Anfrage; ohne Ziel in der Einheit der Eingabe. */
const request = (source: string): string => {
    const { quantity, target } = parseRequest(source);
    if (quantity.unit === null) return formatRational(quantity.value);
    const to = target ?? quantity.unit;
    return `${formatRational(convert(quantity.amount, quantity.unit, to).result)} ${to.text}`;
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
        ['1', 'lbf·ft', 'N·m', '1.35581794833'],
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
        expect(result(value, from, to)).toBe(expected);
    });

    // Festgelegte Verhältnisse; die Größe jeder einzelnen Einheit prüft units/catalog.test.ts.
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

    it('zählt Umdrehungen in jeder Schreibweise gleich', () => {
        for (const [value, from, to, expected] of [
            ['3000', 'U/min', 'rpm', '3000'],
            ['3000', 'rpm', 'U/min', '3000'],
            ['3000', 'U/min', 'Hz', '50'],
            ['50', 'Hz', 'U/min', '3000'],
            ['1', 'U/s', 'Hz', '1'],
            ['3000', '1/min', 'rpm', '3000'],
            ['0.02', 's', 'rpm', '3000'],
            ['0.02', 'min/U', 'rpm', '50'],
            ['360', '°/s', 'Hz', '1'],
        ] as const) {
            expect(result(value, from, to)).toBe(expected);
        }
        expect(writeExact(run('3000', 'rpm', 'rad/s').exact)).toBe('100·π');
        expect(writeExact(run('1', 'rad/s', 'rpm').exact)).toBe('30/π');
        // Mit rad = 1 bleibt v = ω·r gültig.
        expect(result('5', 'rad·m/s', 'm/s')).toBe('5');
        expect(result('50', '%', 'rad')).toBe('0.5');
    });

    it.each([
        ['100', 'N·m·rpm', 'W', '10·π/3'],
        ['100', 'N·m·U/min', 'W', '10·π/3'],
        ['1', 'W', 'N·m·rpm', '30/π'],
        ['0.5', 'm·rpm', 'm/s', 'π/60'],
        ['5', 'kg·m²·rpm²', 'J', 'π^2/180'],
        ['2', 'rpm·min', '1', '4·π'],
        ['2', 'U', '1', '4·π'],
        ['2', 'rpm·min', 'U', '2'],
        ['3000', 'rpm', '1/min', '3000'],
        // Wellenlänge mal Frequenz: Hertz allein enthält keinen Winkel.
        ['5', 'm·Hz', 'm/s', '5'],
        ['100', 'N·m·Hz', 'W', '100'],
        // Winkel je Schwingung mal Frequenz
        ['5', 'rad·Hz', 'rad/s', '5'],
        ['5', 'U·Hz', 'rad/min', '600·π'],
    ])('rechnet in Produkten mit Drehzahlen: %s %s → %s = %s', (value, from, to, expected) => {
        expect(writeExact(run(value, from, to).exact)).toBe(expected);
    });

    it('behandelt rpm in jeder Zusammensetzung wie U/min', async () => {
        const part = fc.constantFrom('N', 'm', 'kg', 's', 'Hz', 'rad', '°', 'rpm', 'min');
        const power = fc.constantFrom('', '²', '⁻¹', '⁻²');
        const parts = fc
            .array(fc.tuple(part, power), { maxLength: 3 })
            .map((list) => list.map(([symbol, exponent]) => `·${symbol}${exponent}`).join(''));
        const plain = fc.constantFrom('', '·rad', '·rad²', '·Hz·s', '·U⁻¹', '·rpm·min');
        const spell = (unit: string): string => unit.replaceAll('rpm', '(U/min)');
        /** Schon N²·N²·N²·rpm enthält s⁻¹³; so große Exponenten lehnt der Parser zu Recht ab. */
        const isReadable = (unit: string): boolean =>
            messageOf(() => parseUnit(unit)) !== 'Exponent der Einheit zu groß';
        await fc.assert(
            fc.property(parts, plain, (rest, extra) => {
                // Das Ampere schließt reine Zeitpotenzen aus, denn dort sind 3000 rpm 3000 1/min.
                const from = `A·rpm${rest}`;
                const to = `${writeBaseUnits(parseUnit(from).dimension)}${extra}`;
                fc.pre(isReadable(to));
                const { exact: expected } = run('7', spell(from), spell(to));
                expect(run('7', from, to).exact).toEqual(expected);
                expect(run('7', from, spell(to)).exact).toEqual(expected);
                expect(run('7', spell(from), to).exact).toEqual(expected);
            }),
            { numRuns: 500 },
        );
    });

    describe('mit Winkeln und Raumwinkeln', () => {
        it.each([
            ['1', 'sr', 'rad²', '1'],
            ['1', 'sr', '°²', '32400/π^2'],
            ['1', 'sr', 'U²', '1/(4·π^2)'],
            ['1', 'Hz²·s²', 'sr', '4·π^2'],
            ['1', 'lm', 'cd·rad²', '1'],
            ['1', 'cd·°²', 'lm', 'π^2/32400'],
            ['1', 'lx', 'cd·rad²/m²', '1'],
            ['5', 'W/sr', 'mW/rad²', '5000'],
            ['1', 'Hz·s', 'rad', '2·π'],
            ['50', '%', 'sr', '0.5'],
        ])('%s %s → %s = %s', (value, from, to, expected) => {
            expect(writeExact(run(value, from, to).exact)).toBe(expected);
        });

        it.each([
            ['sr', '°', 'sr und ° zählen Winkel verschieden oft'],
            ['sr', 'rad', 'zählen Winkel verschieden oft'],
            ['°', '°²', 'zählen Winkel verschieden oft'],
            ['U', 'sr', 'zählen Winkel verschieden oft'],
            ['Hz·s', 'sr', 'zählen Winkel verschieden oft'],
            ['W/sr', 'W', 'Zwischen W/sr und W fehlt der Raumwinkel'],
            ['W/(m²·sr)', 'W/m²', 'fehlt der Raumwinkel'],
            ['sr/s', '1/s', 'fehlt der Raumwinkel'],
            ['cd·rad', 'lm', '1 lm = 1 cd·sr'],
        ])('lehnt %s → %s ab', (from, to, expected) => {
            expect(messageOf(() => run('1', from, to))).toContain(expected);
            expect(messageOf(() => run('1', to, from))).not.toBe('');
        });

        it('kommt über jeden Umweg zum selben Ergebnis', async () => {
            // Hertz fehlt hier: Es darf wegfallen oder Umdrehungen meinen, hat also zwei Lesarten.
            const symbols = ['rad', '°', 'U', 'sr', '(rpm·min)'] as const;
            const unit = fc
                .array(fc.tuple(fc.constantFrom(...symbols), fc.constantFrom('', '²', '⁻¹')), {
                    minLength: 1,
                    maxLength: 2,
                })
                .map((parts) => parts.map(([symbol, power]) => symbol + power).join('·'))
                // Reine Zahlen passen zu jedem Winkel und verbinden deshalb nichts.
                .filter((text) => Object.values(parseUnit(text).geometry).some((n) => n !== 0));
            const angles = (text: string): number => {
                const { angle, solid, turn } = parseUnit(text).geometry;
                return angle + turn + 2 * solid;
            };
            await fc.assert(
                fc.property(unit, unit, unit, (a, b, c) => {
                    const [first, second, third] = [a, b, c].map(parseUnit);
                    if (!first || !second || !third) return;
                    expect(canConvert(first, second)).toBe(angles(a) === angles(b));
                    if (!canConvert(first, second) || !canConvert(second, third)) return;
                    const there = convert(rational(7n), first, second).exact;
                    const around = convert(there, second, third).exact;
                    expect(around).toEqual(convert(rational(7n), first, third).exact);
                }),
                { numRuns: 400 },
            );
        });
    });

    it('lehnt ab, was nur der Dimension nach zusammenpasst', () => {
        expect(messageOf(() => run('3000', 'U/min', '1/min'))).toContain('Mehrdeutig: 1/min');
        expect(messageOf(() => run('2', 's', 'rad/s'))).toContain('Mehrdeutig: s');
        for (const [from, to] of [
            ['rad·rpm', 'rad/s'],
            ['h·″', 'min'],
            ['rad²/s²', '1/s²'],
        ] as const) {
            expect(messageOf(() => run('1', from, to))).toContain('zählen Winkel verschieden oft');
        }
        expect(messageOf(() => run('1', 'cd', 'lm'))).toContain('1 lm = 1 cd·sr');
        expect(messageOf(() => run('1', 'cd/m²', 'lx'))).toContain('Raumwinkel');
        expect(result('1', 'cd·sr', 'lm')).toBe('1');
        for (const [from, to] of [
            ['°C', 'Δ°C'],
            ['Δ°C', '°C'],
            ['°C', 'Δ°F'],
            ['Δ°F', '°F'],
        ] as const) {
            expect(messageOf(() => run('10', from, to))).toContain('eine Temperaturdifferenz');
            expect(canConvert(parseUnit(from), parseUnit(to))).toBe(false);
        }
        expect(result('10', 'Δ°C', 'K')).toBe('10');
        expect(result('10', 'K', 'Δ°F')).toBe('18');
        expect(asDifference(parseUnit('°F')).text).toBe('Δ°F');
        expect(asDifference(parseUnit('K')).text).toBe('K');
    });

    it('beachtet den Nullpunkt auch beim Kehrwert und bei π', () => {
        expect(result('5', '1/K', '°C')).toBe('-272.95');
        expect(result('5', '1/K', '°F')).toBe('-459.31');
        const inverse = run('20', '°C', '1/K').result;
        expect(convert(inverse, parseUnit('1/K'), parseUnit('°C')).result).toEqual(rational(20n));
        // 5π/180 K − 273.15 K
        const mixed = run('5', 'K·°', '°C');
        expect(formatRational(mixed.result)).toBe('-273.062733537');
        expect(isExactResult(mixed, 40)).toBe(false);
        expect(messageOf(() => run('-5', '1/K', '°C'))).toContain('Nullpunkts');
    });

    it('hält 0 auch mit π für exakt', () => {
        const zero = run('0', '°', 'rad');
        expect(zero.exact).toEqual({ ratio: rational(0n), pi: 0 });
        expect(isExactResult(zero, 12)).toBe(true);
    });

    it('unterscheidet Messwerte von festgelegten Größen', () => {
        expect(isExactResult(run('1', 'u', 'kg'), 40)).toBe(false);
        expect(isExactResult(run('1', 'kg', 'Da'), 40)).toBe(false);
        expect(isExactResult(run('1', 'u', 'Da'), 40)).toBe(true);
        expect(isExactResult(run('1', 'kg/u', 'g/u'), 40)).toBe(true);
        expect(run('1', 'g/u', 'u/g').isMeasured).toBe(true);
        // Null mal ein Messwert ist genau null.
        expect(isExactResult(run('0', 'u', 'kg'), 40)).toBe(true);
        expect(isExactResult(run('0', 'kg', 'u'), 40)).toBe(true);
    });

    it.each([
        ['120', 'kt', 'km/h', 'kn statt kt'],
        ['100', 'km/h', 'kt', 'kn statt kt'],
        ['20', 'C', 'K', '°C statt C'],
        ['68', 'F', '°C', '°F statt F'],
        ['2', 'g', 'm/s²', 'gₙ statt g'],
        ['20', 'qm', 'ha', 'm² statt qm'],
        ['5', 'T', 'kg', 't statt T'],
        // kG passte auch zum Tesla, ist aber ungebräuchlich.
        ['5', 'kg', 'T', 't statt T'],
        ['5', 'H', 'min', 'h statt H'],
    ])('%s %s → %s: fragt nach %s', (value, from, to, intended) => {
        expect(messageOf(() => run(value, from, to))).toMatch(
            new RegExp(` umrechnen\\. Meintest du ${intended}\\?$`),
        );
        const [suggestion = ''] = intended.split(' ');
        expect(parseUnit(suggestion).text).toBe(suggestion);
    });

    it.each([
        ['mA', 'h'],
        ['m', 'kg'],
        ['kg', 'm/s'],
    ])('rät bei %s → %s nichts Abwegiges', (from, to) => {
        expect(messageOf(() => run('1', from, to))).toMatch(/ umrechnen$/);
    });

    it.each([
        ['20', '°C', 'K', 0, '293'],
        ['0', '°C', 'K', 0, '273'],
        ['20.5', '°C', 'K', -1, '293.7'],
        ['293', 'K', '°C', 0, '20'],
        ['20', '°C', '°F', 0, '68'],
        ['20', '°C', '1/K', 0, '0.00341'],
        ['0.00341', '1/K', '°C', -5, '20.1'],
        ['0', '°C', '°C', 0, '0'],
        ['2.7E+6', 'K', '°C', 5, '2700000'],
        // Unter der letzten Stelle bleibt 0 oder eine Einheit davon.
        ['273', 'K', '°C', 0, '0'],
        ['274', 'K', '°C', 0, '1'],
        ['272', 'K', '°C', 0, '-1'],
        ['-273', '°C', 'K', 0, '0'],
        ['273.2', 'K', '°C', -1, '0.1'],
        ['3E+2', 'K', '°C', 2, '0'],
    ])(
        '%s %s → %s behält die Genauigkeit der letzten Stelle',
        (value, from, to, place, expected) => {
            const conversion = run(value, from, to);
            const digits = digitsAfterShift(conversion, place);
            expect(writeResult(conversion, digits, formatRational)).toBe(expected);
            const [shown, { n, d }] = [exact(expected), conversion.result];
            expect(isExactResult(conversion, digits)).toBe(shown.n === n && shown.d === d);
        },
    );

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
        ['kg/(m*s^2)', 'kg/(m·s²)'],
        ['kg/(m·s2)', 'kg/(m·s²)'],
        ['N/(m^2)', 'N/m²'],
        ['m^( -2 )', '1/m²'],
        ['(m/s)2', 'm²/s²'],
        ['kg/100 m²', 'kg/(100 m²)'],
        ['0,75 l', '(0.75 l)'],
        ['l/1 000 km', 'l/(1000 km)'],
        ['m/0.5 s', 'm/(0.5 s)'],
        ['m/2', 'm/(2)'],
        ['deg^2', '°²'],
        ['g0^2', 'gₙ²'],
        ['Nm', 'N·m'],
        ['kNm²', 'kN·m²'],
        ['Ncm', 'N·cm'],
        ['J/100 Nm', 'J/((100)·N·m)'],
        ['mAs', 'mA·s'],
        ['kVA', 'kV·A'],
        ['as', 'as'],
        ['fl oz', 'floz'],
        ['fl. oz./min', 'floz/min'],
        ['Kilogramm', 'kg'],
        ['Mebibyte', 'MiB'],
        ['\u2126', 'Ω'],
        ['k\u2126', 'kΩ'],
        ['\u212b', 'Å'],
        ['A\u030a', 'Å'],
        ['\u212a', 'K'],
        ['QiB', 'QiB'],
        ['kt', 'kt'],
        ['Grad Celsius', '°C'],
        ['grad fahrenheit', '°F'],
        ['Grad Rankine', '°R'],
        ['Grad Kelvin', 'K'],
        ['deg C', '°C'],
        ['° F', '°F'],
        ['°Celsius', '°C'],
        ['J/(kg Grad Celsius)', 'J/(kg·°C)'],
        ['Grad/s', '°/s'],
        ['Quadratdezimeter', 'dm²'],
        ['kubikmeter/h', 'm³/h'],
        ['Kilogramm je Quadratmeter', 'kg/m²'],
        ['Kilonewtonmeter', 'kN·m'],
        ['Milliamperesekunde', 'mA·s'],
        ['Meter je Sekunde²', 'm/s²'],
        ['Kilometer  pro  Stunde', 'km/h'],
        ['km pro h', 'km/h'],
        ['l auf 100 km', 'l/(100 km)'],
        ['W je m² je K', 'W/(m²·K)'],
        ['Jahr (365.25 Tage)', 'a'],
        ['3 Barrel (Erdöl)', '(3 bbl)'],
        ['km Pro h', 'km/h'],
        // Hinter einem Bruchstrich ist „Liter je Sekunde“ kein Volumenstrom mehr.
        ['Mol je Liter je Sekunde', 'mol/(l·s)'],
        ['Kilogramm pro Meter pro Sekunde', 'kg/(m·s)'],
        ['g/100 Liter je Minute', 'g/((100 l)·min)'],
        ['N/(Meter je Sekunde)', 'N·s/m'],
        ['l/Gallone (UK) je Stunde', 'l/(galUK·h)'],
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
        // Gebräuchliche Einheiten gehen vor: Millimeter statt Megameter
        expect(['MM', 'KW', 'MPA', 'gb', 'mib', 'KNM'].map(suggestUnit)).toEqual([
            'mm',
            'kW',
            'MPa',
            'Gbit oder GB',
            'Mibit oder MiB',
            null,
        ]);
    });

    it('bricht bei riesigen Potenzen sofort ab', () => {
        const nested = (depth: number): string => `${'('.repeat(depth)}km${'¹²)'.repeat(depth)}¹²`;
        expect(messageOf(() => parseUnit('((in¹²)¹²)¹²'))).toBe('Exponent der Einheit zu groß');
        expect(messageOf(() => parseUnit(nested(9)))).toBe('Exponent der Einheit zu groß');
        expect(messageOf(() => parseUnit('m^12·m'))).toBe('Exponent der Einheit zu groß');
        expect(parseUnit('m^12·m/m').text).toBe('m¹²');
        expect(messageOf(() => parseUnit('(9E999 m)^12'))).toBe('Einheit zu groß');
        expect(messageOf(() => parseUnit('m·'.repeat(300)))).toBe('Eingabe zu lang');
    });

    it.each([
        ['m/', 'Einheit unvollständig'],
        ['(m', 'Einheit unvollständig'],
        ['', 'Einheit unvollständig'],
        ['m)', 'Nicht lesbar ab: )'],
        ['m/0 s', 'Nicht lesbar ab: s'],
        ['m^99', 'Exponent der Einheit zu groß'],
        ['m^(2', 'Nicht lesbar ab: ^(2'],
        ['m2)', 'Nicht lesbar ab: )'],
        ['kg0', 'Hinter 0 fehlt die Einheit'],
        ['500 °C', 'Vor °C ist als Einheit kein Zähler möglich'],
        ['('.repeat(40), 'Einheit zu tief verschachtelt'],
    ])('%s → %s', (source, expected) => {
        expect(messageOf(() => parseUnit(source))).toBe(expected);
    });

    describe('in zufälligen Schreibweisen', () => {
        /** Unabhängig vom Verzeichnis: Größe in SI-Einheiten und Exponenten von kg, m, s, K, rad */
        const SIZES: Readonly<Record<string, readonly [number, ...number[]]>> = {
            m: [1, 0, 1, 0, 0],
            km: [1000, 0, 1, 0, 0],
            in: [0.0254, 0, 1, 0, 0],
            kg: [1, 1, 0, 0, 0],
            lb: [0.45359237, 1, 0, 0, 0],
            min: [60, 0, 0, 1, 0],
            l: [0.001, 0, 3, 0, 0],
            N: [1, 1, 1, -2, 0],
            K: [1, 0, 0, 0, 1],
            gₙ: [9.80665, 0, 1, -2, 0],
            '°': [Math.PI / 180, 0, 0, 0, 0],
            '%': [0.01, 0, 0, 0, 0],
        };
        interface Sample {
            readonly text: string;
            /** Logarithmus der Größe, damit auch hohe Potenzen vergleichbar bleiben */
            readonly size: number;
            readonly exponents: readonly number[];
        }
        const raised = (exponent: number): string =>
            String(exponent).replace(/./g, (sign) => '⁻¹²³'['-123'.indexOf(sign)] ?? '');
        const power = (exponent: number, style: number, isLetter: boolean): string => {
            const bare = isLetter ? String(exponent) : `^${exponent}`;
            return [raised(exponent), `^${exponent}`, `^(${exponent})`, bare][style] ?? '';
        };
        const scale = ({ size, exponents }: Sample, factor: number): Omit<Sample, 'text'> => ({
            size: size * factor,
            exponents: exponents.map((exponent) => exponent * factor),
        });
        const exponent = fc.constantFrom(-2, -1, 1, 2, 3);
        const style = fc.nat({ max: 3 });
        const symbol = fc
            .record({
                name: fc.constantFrom(...Object.keys(SIZES)),
                exponent: fc.option(exponent, { nil: null }),
                style,
                count: fc.option(fc.constantFrom('100', '0.5', '2,5', '1 000', '1.234,5', '3E-2'), {
                    nil: null,
                    freq: 4,
                }),
            })
            .map(({ name, exponent: n, style: kind, count }): Sample => {
                const [size, ...exponents] = SIZES[name] ?? [1];
                const suffix = n === null ? '' : power(n, kind, /\p{L}$/u.test(name));
                const values: Readonly<Record<string, number>> = {
                    '2,5': 2.5,
                    '1 000': 1000,
                    '1.234,5': 1234.5,
                };
                const amount = count === null ? 1 : (values[count] ?? Number(count));
                return {
                    text: `${count === null ? '' : `${count} `}${name}${suffix}`,
                    size: Math.log(size) * (n ?? 1) + Math.log(amount),
                    exponents: exponents.map((value) => value * (n ?? 1)),
                };
            });
        const operator = fc.constantFrom('·', '*', '×', '/', ' / ', ' · ', '⋅');
        const product = (part: fc.Arbitrary<Sample>): fc.Arbitrary<Sample> =>
            fc
                .tuple(part, fc.array(fc.tuple(operator, part), { maxLength: 2 }))
                .map(([first, rest]) =>
                    rest.reduce((left, [sign, right]) => {
                        const next = scale(right, sign.includes('/') ? -1 : 1);
                        return {
                            text: `${left.text}${sign}${right.text}`,
                            size: left.size + next.size,
                            exponents: left.exponents.map(
                                (value, index) => value + (next.exponents[index] ?? 0),
                            ),
                        };
                    }, first),
                );
        const group = fc
            .tuple(product(symbol), exponent, style)
            .map(([inner, n, kind]): Sample => ({
                ...scale(inner, n),
                text: `(${inner.text})${n === 1 ? '' : power(n, kind, true)}`,
            }));
        const expression = product(fc.oneof(symbol, group));

        /** Zu große Exponenten lehnt der Parser zu Recht ab; sie prüfen hier nichts. */
        const read = (text: string): ReturnType<typeof parseUnit> | null => {
            try {
                return parseUnit(text);
            } catch (error) {
                if (error instanceof Error && error.message.includes('zu groß')) return null;
                throw error;
            }
        };

        it('stimmen sie mit einer unabhängigen Rechnung überein', async () => {
            await fc.assert(
                fc.property(expression, ({ text, size, exponents }) => {
                    const unit = read(text);
                    if (unit === null) return;
                    const [mass, length, time, , temperature] = unit.dimension;
                    expect([mass, length, time, temperature].map((n) => (n ?? 0) + 0)).toEqual(
                        exponents.map((n) => n + 0),
                    );
                    const { n, d } = evaluateFactor(unit.factor);
                    expect(logarithm(n) - logarithm(d)).toBeCloseTo(size, 7);
                }),
                { numRuns: 1500 },
            );
        });

        it('ergibt der angezeigte Text wieder dieselbe Einheit', async () => {
            await fc.assert(
                fc.property(expression, ({ text }) => {
                    const unit = read(text);
                    if (unit === null) return;
                    const again = parseUnit(unit.text);
                    expect(again.text).toBe(unit.text);
                    expect(again.factor).toEqual(unit.factor);
                    expect(again.dimension).toEqual(unit.dimension);
                    expect(again.geometry).toEqual(unit.geometry);
                }),
                { numRuns: 1500 },
            );
        });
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
        ['1E3 m -> km', '1 km'],
        ['1E3m → km', '1 km'],
        ['1E−3 m → mm', '1 mm'],
        ['3·10^8 m/s → km/s', '300000 km/s'],
        ['3*10^(8) m/s → km/s', '300000 km/s'],
        ['8.01088317·10⁻¹⁹ J → eV', '5 eV'],
        ['10⁻³ m → mm', '1 mm'],
        ['–5 m', '-5 m'],
        ['5 m2 in ft2', '53.8195520835 ft²'],
        ['5 m^2 in cm^2', '50000 cm²'],
        ['1 m^3 in l', '1000 l'],
        ['9,81 m/s^2 in ft/s^2', '32.1850393701 ft/s²'],
        ['1 kg*m^2/s^2 in J', '1 J'],
        ['1 J/(kg·m^2) in 1/s²', '1 1/s²'],
        ['5 g0 in m/s2', '49.03325 m/s²'],
        ['-5 in cm', '-12.7 cm'],
        ['1/2 in cm', '1.27 cm'],
        ['1E3 in cm', '2540 cm'],
        ['5 ft 11 in cm', '180.34 cm'],
        ['5 in', '5 in'],
        ['5 lbf in → N·m', '0.564924145138 N·m'],
        ['5 lbf in in N·m', '0.564924145138 N·m'],
        ['5 kg/(m*s^2) → Pa', '5 Pa'],
        ['5 kg/100 m² → g/m²', '50 g/m²'],
        ['9 l → 0,75 l', '12 (0.75 l)'],
        ['12 · (0.75 l) → l', '9 l'],
        ['25 1/min', '25 1/min'],
        ['π/2 rad → °', '90 °'],
        ['2π/3 rad → °', '120 °'],
        ['0,5·π² rad² → °²', '16200 °²'],
        ['180/π ° → rad', '1 rad'],
        ['5 Nm → N·cm', '500 N·cm'],
        ['8 fl oz → ml', '236.5882365 ml'],
        ['5eV → J', '8.01088317E-19 J'],
        ['3 N m', '3 N·m'],
        ['+7 l/100 km → km/l', '14.2857142857 km/l'],
        ['20 Grad Celsius → K', '293.15 K'],
        ['20 Grad Celsius in Fahrenheit', '68 °F'],
        ['300 K in Grad Celsius', '26.85 °C'],
        ['20 deg Celsius → °F', '68 °F'],
        ['20 ° C → K', '293.15 K'],
        ['20 Grad K → °C', '-253.15 °C'],
        ['90 Grad → gon', '100 gon'],
        ['5 Newtonmeter → lbf·ft', '3.68781074639 lbf·ft'],
        ['100 Kilometer pro Stunde in Meilen pro Stunde', '62.1371192237 mph'],
        ['7 Liter auf 100 km → km/l', '14.2857142857 km/l'],
        // Hinter einem Winkel sind Striche Minuten und Sekunden, sonst Fuß und Zoll.
        ["6°30' → °", '6.5 °'],
        ['6°30\'15" → °', '6.50416666667 °'],
        ['6°30’15” → °', '6.50416666667 °'],
        ['6° 30‘ 15“ → °', '6.50416666667 °'],
        ["6°30'15'' → °", '6.50416666667 °'],
        ['6°30′15″ → °', '6.50416666667 °'],
        ["-6°30' → °", '-6.5 °'],
        ['5’11” → cm', '180.34 cm'],
        ["5'11'' → cm", '180.34 cm'],
        ['5′11″ → cm', '180.34 cm'],
        ['6°30′15′′ → °', '6.50416666667 °'],
        ['5′ → cm', '152.4 cm'],
        ["30' → °", '0.5 °'],
        ["30' → ″", '1800 ″'],
        // Auch ein Strich als Ziel richtet sich nach der Angabe.
        ["6,5 ° → '", '390 ′'],
        ["6°30' in ’", '390 ′'],
        ['6°30\' → "', '23400 ″'],
        ['3 °/s → "/s', '10800 ″/s'],
        ['2,54 m → ″', '100 in'],
        ["1 yd → '", '3 ft'],
        ['5\'11" → "', '71 in'],
        // Ziffern vor einer Einheit sind kein Exponent.
        ['1h30min → min', '90 min'],
        ['1h5min → min', '65 min'],
        ['5ft11in → cm', '180.34 cm'],
        ['5ft11in cm', '180.34 cm'],
        ['2kg300g → g', '2300 g'],
        ['3lb4oz → g', '1474.1752025 g'],
        ['1min2,5s → s', '62.5 s'],
        ['6ft0in → cm', '182.88 cm'],
        ['1h0min30s → s', '3630 s'],
        ['6ft2.5 in → cm', '189.23 cm'],
        ['1h30 min → min', '90 min'],
        ['1h30 min15 s → s', '5415 s'],
        ['6ft2 in → cm', '187.96 cm'],
        ['1m80 cm', '1.8 m'],
        ['1 g0 → m/s²', '9.80665 m/s²'],
        // Vor dem Bindewort sind sie es doch, wenn nur so Angabe und Ziel zusammenpassen.
        ['5 m2in cm2', '50000 cm²'],
        ['20 m2nach ha', '0.002 ha'],
        ['19,6133 m/s2in gₙ', '2 gₙ'],
        ['5 m2in cm', '505.08 cm'],
        ['5 m3/h → l/h', '5000 l/h'],
        ['5 in lbf → N·m', '0.564924145138 N·m'],
        ['10 in lbf in N·m', '1.12984829028 N·m'],
        ['5000 t → Kilotonne', '5 kt'],
        ['5 kt → t', '5000 t'],
    ])('%s → %s', (source, expected) => {
        expect(request(source)).toBe(expected);
    });

    it.each([
        '6,5 ° → ft',
        '6°30′ → in',
        '2 m → arcsec',
        "5' → kg",
        '5 m2in l',
        '5 W/m2 K → W/(m²·K)',
    ])('erzwingt bei %s keine passende Lesart', (source) => {
        expect(messageOf(() => request(source))).toContain('lässt sich nicht in');
    });

    it.each([
        ['12 345 m → km', '12.345 km'],
        ['101 325 Pa → bar', '1.01325 bar'],
        ['2 500 kcal → kJ', '10460 kJ'],
        ['1 013,25 hPa → bar', '1.01325 bar'],
        ['1 234.5 m', '1234.5 m'],
        ['1.234,5 km → m', '1234500 m'],
        ['1,234.5 km → m', '1234500 m'],
        ['1.250,75 kg → g', '1250750 g'],
        ['1,234,567 m → km', '1234.567 km'],
        ['1.000.000 m → km', '1000 km'],
        ['149 597 870,7 km → au', '1 au'],
        ['12\u00a0345\u202f678 m', '12345678 m'],
        ['3 000 1/min → Hz', '50 Hz'],
        ['3 000 1/2 in', '3000.5 in'],
        ['1 500 °C → K', '1773.15 K'],
        ['1 125/1000 in', '1.125 in'],
        ['7 l/1 000 km → l/100 km', '0.7 l/(100 km)'],
        // Ein einzelner Punkt ist wie überall in der App das Dezimalzeichen.
        ['1.234 km', '1.234 km'],
        ['1,234 km', '1.234 km'],
    ])('liest gegliederte Zahlen: %s → %s', (source, expected) => {
        expect(request(source)).toBe(expected);
    });

    it('liest Angaben aus mehreren Teilen mit und ohne Leerzeichen gleich', async () => {
        const number = fc.constantFrom('0', '1', '2', '3', '11', '30', '2,5', '0.25', '12.75');
        const units = fc.constantFrom(
            ['d', 'h', 'min', 's'],
            ['yd', 'ft', 'in'],
            ['kg', 'g', 'mg'],
            ['°', '′', '″'],
        );
        const parts = units.chain((symbols) =>
            fc
                .tuple(fc.array(number, { minLength: 2, maxLength: 4 }), fc.nat(9))
                .map(([numbers, start]) =>
                    numbers.map((n, index) => [n, symbols[(start + index) % symbols.length] ?? '']),
                ),
        );
        await fc.assert(
            fc.property(parts, (list) => {
                const spaced = list.map((part) => part.join(' ')).join(' ');
                const glued = list.map((part) => part.join('')).join('');
                expect(request(glued)).toBe(request(spaced));
                // In „1 h30 min“ sieht die Zahl wie ein Exponent aus; erst das Ziel entscheidet.
                const target = ` → ${list[0]?.[1] ?? ''}`;
                const mixed = list.map((part) => part.join(' ')).join('');
                expect(request(mixed + target)).toBe(request(spaced + target));
            }),
            { numRuns: 300 },
        );
    });

    it('zählt die geltenden Ziffern der Eingabe', () => {
        const digitsOf = (source: string): number =>
            parseRequest(source).quantity.significantDigits;
        expect(
            ['0.050 m', '100 m', '1.5E3 m', '0 m', '12 345,0 m', '3.0·10^8 m'].map(digitsOf),
        ).toEqual([2, 3, 2, 1, 6, 2]);
        for (const source of ['5 ft 11 in', '1/3 m', '5 1/2 in', '11/2 in', 'π/2 rad']) {
            expect(digitsOf(source)).toBe(Number.POSITIVE_INFINITY);
        }
    });

    it('meldet angefangene Zahlen beim Tippen nicht als Fehler', () => {
        const codeOf = (source: string): string => {
            try {
                parseRequest(source);
                return '';
            } catch (error) {
                return error instanceof CalculatorError ? error.code : 'Programmfehler';
            }
        };
        for (const source of [
            '5 3/4 in → mm',
            '3·10^8 m',
            '3*10^(-8) m',
            '8·10⁻¹⁹ J',
            'π/2 rad',
            '1h30s',
            '1h0min',
            '5 m2in cm2',
            '7 l auf 100 km',
        ]) {
            const prefixes = Array.from(source, (_, index) => source.slice(0, index + 1));
            expect(prefixes.filter((prefix) => codeOf(prefix) === 'syntax')).toEqual([]);
        }
        expect(messageOf(() => parseRequest('5 3/'))).toBe('Zahl unvollständig');
        expect(codeOf('5 3/x')).toBe('syntax');
    });

    it.each([
        'π³³³ rad',
        'π^99 rad',
        'π^13 rad',
        '1/π⁹⁹⁹ rad',
        '2/(3·π^99) rad',
        `π${'⁹'.repeat(300)} rad`,
    ])('bricht bei %s ab, statt zu potenzieren', (source) => {
        expect(messageOf(() => parseRequest(source))).toBe('Exponent von π zu groß');
    });

    it('rechnet hohe Potenzen von π genau und mit kurzen Zahlen', () => {
        // Euler: Die Summe aller 1/n¹² ist 691 · π¹² / 638512875.
        let sum = 0;
        for (let n = 40; n >= 1; n -= 1) sum += n ** -12;
        const above = evaluateFactor({ ratio: rational(691n, 638_512_875n), pi: 12 });
        expect(toNumber(above)).toBeCloseTo(sum, 14);
        const below = evaluateFactor({ ratio: rational(638_512_875n, 691n), pi: -12 });
        expect(toNumber(below)).toBeCloseTo(1 / sum, 14);
        const high = evaluateFactor({ ratio: rational(1n), pi: 36 });
        expect(String(high.n).length).toBeLessThan(80);
    });

    it('merkt sich Schreibweise und letzte Stelle der Zahl', () => {
        const read = (source: string): readonly unknown[] => {
            const { numberText, lastPlace, mixedText } = parseRequest(source).quantity;
            return [numberText, lastPlace, mixedText];
        };
        expect(read('5.00 ft in cm')).toEqual(['5.00', -2, null]);
        expect(read('−20 °C')).toEqual(['−20', 0, null]);
        expect(read('1 234,5 m')).toEqual(['1 234,5', -1, null]);
        expect(read('1.5E3 m')).toEqual(['1.5E3', 2, null]);
        expect(read('5 1/2 in')).toEqual(['5 1/2', null, null]);
        expect(read('5 ft 11 in cm')).toEqual([null, null, '5 ft 11 in']);
    });

    it('liest jede Ausgabe wieder ein und erhält denselben Wert', async () => {
        const units = fc.constantFrom(
            ...UNIT_CATEGORIES.flatMap(({ units: listed }) => listed.map(({ unit }) => unit)),
            '1/min',
            'kg/(100 m²)',
            '(0.75 l)',
            'm/(0.5 s)',
            '°²',
            'm/m',
        );
        const integer = fc.bigInt({ min: -(10n ** 30n), max: 10n ** 30n });
        const divisor = fc.bigInt({ min: 1n, max: 10n ** 12n });
        await fc.assert(
            fc.property(
                integer,
                divisor,
                units,
                fc.integer({ min: 1, max: 40 }),
                (n, d, text, digits) => {
                    const value = rational(n, d);
                    const unit = parseUnit(text);
                    const written = displayRational(value, digits);
                    const { quantity, target } = parseRequest(attachUnit(written, unit));
                    expect(target).toBeNull();
                    // Reine Zahlen stehen ohne Einheit da.
                    expect(quantity.unit?.text ?? '1').toBe(unit.text);
                    expect(displayRational(quantity.value, digits)).toBe(written);
                    if (isExactWith(value, digits)) expect(quantity.value).toEqual(value);
                    expect(parseRequest(formatRational(value, digits)).quantity.value).toEqual(
                        quantity.value,
                    );
                },
            ),
            { numRuns: 600 },
        );
    });

    it('liest auch exakte Ergebnisse mit Bruch und π wieder ein', async () => {
        const integer = fc.integer({ min: -5000, max: 5000 }).filter((n) => n !== 0);
        const divisor = fc.integer({ min: 1, max: 5000 });
        await fc.assert(
            fc.property(integer, divisor, fc.integer({ min: -20, max: 20 }), (n, d, pi) => {
                const amount = { ratio: rational(BigInt(n), BigInt(d)), pi };
                const written = writeExact(amount);
                expect(written === null).toBe(Math.abs(pi) > MAX_PI_EXPONENT);
                if (written === null) return;
                const { quantity } = parseRequest(attachUnit(written, parseUnit('rad')));
                expect(quantity.amount).toEqual(amount);
                expect(quantity.unit?.text).toBe('rad');
            }),
            { numRuns: 400 },
        );
    });

    it('schreibt lange ganze Zahlen ohne Nenner', () => {
        const long = 1_234_567_890_123_456_789_012_345_678n;
        const written = writeExact({ ratio: rational(-long), pi: 0 });
        expect(written).toBe('−1234567890123456789012345678');
        expect(parseRequest(`${written ?? ''} m`).quantity.value).toEqual(rational(-long));
    });

    it.each([
        ['abc', 'Ungültige Zahl.'],
        ['', 'Ungültige Zahl.'],
        ['1/0 m', 'Division durch null'],
        ['5 ft 3 kg', 'ft und kg lassen sich nicht zusammenzählen'],
        ['5 °C 3 K', '°C und K lassen sich nicht zusammenzählen'],
        ['5 ft 11', 'Einheit unvollständig'],
        ['5 Gy 3 Sv', 'Gy und Sv lassen sich nicht zusammenzählen'],
        ['1m80', 'Hinter 80 fehlt die Einheit'],
        ['1m80 in cm', 'Hinter 80 fehlt die Einheit'],
        ['2h15 → min', 'Hinter 15 fehlt die Einheit'],
        ['2h05 → min', 'Hinter 05 fehlt die Einheit'],
        ['0,24 W/m2K', 'Hinter W/m2 fehlt ein Malzeichen'],
        ['100 mbit/s → MB/s', 'Unbekannte Einheit: mbit. Meintest du Mbit?'],
        ['1 cB → bit', 'Unbekannte Einheit: cB.'],
        ['5 Watts', 'Unbekannte Einheit: Watts.'],
        ['2 Esslöffel → ml', 'Unbekannte Einheit: Esslöffel. Meintest du Esslöffel (US)?'],
        ['5 Short', 'Unbekannte Einheit: Short.'],
        ['5 m → ', 'Einheit unvollständig'],
        ['5 m )', 'Nicht lesbar ab: )'],
        ['5–10 km', 'Nicht lesbar ab: –10 km'],
        ['5·10 m', 'Nicht lesbar ab: ·10 m'],
        ['π rad 3 rad', 'Vielfache von π stehen nur vor einer einzelnen Einheit'],
        ['5 Hz 3 rad/s', 'Hz und rad/s lassen sich nicht zusammenzählen'],
        ['1E9999 m', 'Zehnerexponent zu groß'],
        ['2E m', 'Exponent fehlt, zum Beispiel 2E3.'],
        [
            '2e+3 m',
            'Zehnerpotenzen mit großem E schreiben: 2E+3. Das kleine e ist die Eulersche Zahl.',
        ],
        ['9'.repeat(500), 'Eingabe zu lang'],
        // So schreibt BIN ⅓; als Zahl und Einheit gelesen, hieße es „0 mal 3“.
        ['0.(3)', 'Periode als Bruch schreiben: 1/3 statt 0.(3)'],
        ['3.(142857) km', 'Periode als Bruch schreiben: 22/7 statt 3.(142857)'],
    ])('%s → %s', (source, expected) => {
        expect(messageOf(() => parseRequest(source))).toBe(expected);
    });

    it.each([
        ['5 @', LONG_WORD],
        ['5 m @', '$'.repeat(120)],
        ['5 m → @', LONG_WORD],
        ['5 m@', ONES],
        ['5@ 3 m', ONES],
        ['5@E m', ONES],
        ['5@e3 m', ONES],
        ["5@'345 m", ONES],
        ['@ 500/7 m', '123 '.repeat(30).trim()],
        ['5 kg → @', LONG_UNIT],
        ['5 @ 3 kg', LONG_UNIT],
        ['5 @2K', LONG_UNIT],
        ['5 cd·@ → lm·@', LONG_UNIT],
        ['5 1/s·@ → rad/s', LONG_RATIO],
        ['5 rad·Hz·@ → rad²·Hz', LONG_RATIO],
    ])('zitiert in „%s“ aus einem langen Teil nur den Anfang', (frame, part) => {
        const message = messageOf(() => {
            const { quantity, target } = parseRequest(frame.replaceAll('@', part));
            const unit = quantity.unit ?? parseUnit('m');
            convert(quantity.amount, unit, target ?? unit);
        });
        expect(message).toContain('…');
        // Dahinter steht höchstens noch ein kurzer Rest wie '345 oder ein Satzzeichen.
        const words = message.split(' ').map(({ length }) => length);
        expect(Math.max(...words)).toBeLessThan(50);
        expect(message.length).toBeLessThan(230);
    });

    it('zeigt das große E auch hinter einer langen Zahl', () => {
        expect(messageOf(() => parseRequest(`${ONES}e3 m`))).toContain('1…E3. Das kleine e');
    });

    it.each([
        '12 34 m',
        '12 3456 m',
        '1.23.456 m',
        '1.234.56 m',
        '0,123 456 m',
        '6 1 m',
        '1 .5 m',
        '3 1/2 3 m',
        '7 l/100 5 l',
        '5 km/1 00 m',
        '1/1 000 m',
    ])('lehnt %s ab, statt still zu multiplizieren', (source) => {
        expect(messageOf(() => parseRequest(source))).toContain('Zwei Zahlen hintereinander');
    });

    it('fragt nach, wo ein Leerzeichen Ziffern gliedern oder Zahlen trennen kann', () => {
        expect(messageOf(() => parseRequest('1 500/7 m'))).toBe(
            'Mehrdeutig: 1 500/7. Als Bruch ohne Leerzeichen: 1500/7',
        );
        expect(messageOf(() => parseRequest("12'345 m"))).toBe(
            "Mehrdeutig: 12'345. Ziffern mit Leerzeichen gliedern: 12 345",
        );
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
        expect(nameOfDimension(parseUnit('N·m').dimension)).toBe('Energie oder Drehmoment');
        expect(nameOfDimension(parseUnit('kg·m').dimension)).toBeNull();
    });

    it.each([
        ['l/(100 km)', 'mi/gal', 'Verbrauch'],
        ['N·m', 'N·cm', 'Drehmoment'],
        ['J', 'N·m', 'Energie'],
        ['kg·m²/s²', 'J', 'Energie'],
        ['kg·m²/s²', 'N·m', 'Drehmoment'],
        ['kg·m²/s²', 'g·m²/s²', 'Energie oder Drehmoment'],
        ['dm²', 'm²', 'Fläche'],
        ['dm²', 'dm²', 'Fläche'],
        ['MeV', 'mWh', 'Energie'],
        ['l/km', 'mi/gal', 'Verbrauch'],
        ['kHz', 's', 'Frequenz'],
        ['N·m·U/min', 'W', 'Leistung'],
        ['rad/s', 'Hz', null],
        ['K', '°C', 'Temperatur'],
        ['K', 'Δ°C', 'Temperaturdifferenz'],
        ['°', 'rad', 'Winkel'],
        ['%', '%', null],
        ['rad/s', 'U/min', null],
        ['m/m', '%', null],
        ['Bq', 'kBq', 'Aktivität'],
        ['1/s', 'Bq', 'Aktivität'],
        ['mHz', '1/s', 'Frequenz'],
        ['Gy', 'J/kg', 'Energiedosis'],
        ['J/kg', 'Sv', 'Äquivalentdosis'],
        ['Gy/h', 'Gy/h', null],
        ['ks', 'Bq', 'Zeit'],
        ['W/sr', 'mW/sr', null],
    ])('nennt die Größe von %s nach %s: %s', (unit, other, expected) => {
        expect(nameOfUnit(parseUnit(unit), parseUnit(other))).toBe(expected);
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

    it('warnt, wenn zwei Größen nur die Dimension teilen', () => {
        for (const [from, to, expected] of [
            ['Gy', 'Sv', 'Gy (Energiedosis) und Sv (Äquivalentdosis) haben nur'],
            ['Sv/h', 'Gy/h', 'Sv/h (Äquivalentdosis) und Gy/h (Energiedosis)'],
            ['Bq', 'rpm', 'Bq (Aktivität) und rpm (Frequenz)'],
            ['GBq', 'MHz', 'GBq (Aktivität) und MHz (Frequenz)'],
        ] as const) {
            expect(factsOf('1', from, to)['Andere Größe']).toContain(expected);
        }
        for (const [from, to] of [
            ['Gy', 'J/kg'],
            ['J/kg', 'Sv'],
            ['Bq', '1/s'],
            ['Bq', 'kBq'],
            ['Hz', 'rpm'],
        ] as const) {
            expect(factsOf('1', from, to)).not.toHaveProperty('Andere Größe');
        }
    });

    it('nennt Größe und Genauigkeit richtig', () => {
        expect(factsOf('7', 'l/(100 km)', 'mi/gal')['Größe']).toContain('Verbrauch: L²');
        expect(factsOf('5', 'N·m', 'lbf·ft')['Größe']).toContain('Drehmoment: M·L²·T⁻²');
        expect(messageOf(() => run('5', '%', 'kg'))).toBe(
            '% (ohne Dimension) lässt sich nicht in kg (Masse, M) umrechnen',
        );
        expect(factsOf('0', '°', 'rad')['Genauigkeit']).toBe('exakt');
        expect(factsOf('1', 'u', 'kg')).toMatchObject({
            Genauigkeit: 'Messwert, etwa 10 geltende Ziffern',
            Faktor: '1 u ≈ 1.66053906892·10⁻²⁷ kg',
        });
        expect(factsOf('1', 'u', 'Da')).not.toHaveProperty('Messwert');
        expect(factsOf('0', 'u', 'kg')).toMatchObject({
            Genauigkeit: 'exakt',
            Faktor: '1 u ≈ 1.66053906892·10⁻²⁷ kg',
        });
        expect(factsOf('9', 'l', '0.75 l')).toMatchObject({
            Genauigkeit: 'exakt',
            Faktor: '1 l = 4/3 · (0.75 l) ≈ 1.33333333333 · (0.75 l)',
        });
        expect(factsOf('3000', 'U/min', 'rpm')['Faktor']).toBe('1 U/min = 1 rpm');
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
                lines: ['T in K = T in °C + 273.15', 'T in K = (T in °F + 459.67) · 5/9'],
            },
            {
                rule: 'Nullpunkt verschieben und in Kelvin umrechnen',
                lines: ['(20 + 273.15) · 1 = 293.15 K'],
            },
            {
                rule: 'In die Zieleinheit umrechnen und Nullpunkt zurückschieben',
                lines: ['293.15 : (5/9) − 459.67 = 68 °F'],
            },
        ]);
    });

    const linesOf = (value: string, from: string, to: string): string[] =>
        conversionSteps(run(value, from, to)).flatMap(({ lines }) => lines);

    it('setzt nur ein Gleichheitszeichen, wo beide Seiten gleich sind', () => {
        const third = convert(rational(1n, 3n), parseUnit('km'), parseUnit('m'));
        expect(conversionSteps(third).flatMap(({ lines }) => lines)).toContain(
            '1/3 · 1000 = 1000/3 m ≈ 333.333333333 m',
        );
        expect(linesOf('1.23456789012345', 'm', 'km')).toContain(
            '1.23456789012345 · 1 = 1.23456789012345 m',
        );
        const long = convert(rational(10n ** 20n + 1n, 3n ** 40n), parseUnit('km'), parseUnit('m'));
        expect(conversionSteps(long)[1]?.lines[1]).toBe('8.22526333997 · 1000 ≈ 8225.26333997 m');
        expect(linesOf('1', 'u', 'kg')).toEqual([
            '1 u ≈ 1.66053906892·10⁻²⁷ kg',
            '1 u ≈ 1.66053906892·10⁻²⁷ kg',
            '1 · 1.66053906892·10⁻²⁷ ≈ 1.66053906892·10⁻²⁷ kg',
            '1.66053906892·10⁻²⁷ : 1 ≈ 1.66053906892·10⁻²⁷ kg',
        ]);
        expect(linesOf('0', '°', 'rad')).toContain('0 · π/180 = 0');
        expect(linesOf('0', 'u', 'kg').slice(1)).toEqual([
            '1 u ≈ 1.66053906892·10⁻²⁷ kg',
            '0 · 1.66053906892·10⁻²⁷ = 0 kg',
            '0 : 1 = 0 kg',
        ]);
        expect(linesOf('0', 'kg', 'u').at(-1)).toBe('0 : (1.66053906892·10⁻²⁷) = 0 u');
        expect(linesOf('0', 'm²', 'ly²').at(-1)).toBe('0 : (8.95054210748·10³¹) = 0 ly²');
    });

    it('nennt in Zusammensetzungen nur die Differenz von °C', () => {
        expect(linesOf('1', 'W/(m²·°C)', 'W/(m²·K)')).toContain('Δ 1 °C = 1 K');
    });

    it('zeigt den Schritt zwischen Umdrehungen und Radiant', () => {
        expect(linesOf('3000', 'rpm', 'rad/s')).toEqual([
            '1 rpm = 1/60 s⁻¹ ≈ 0.0166666666667 s⁻¹',
            '1 rad = 1',
            '1 rpm = 1/60 s⁻¹ ≈ 0.0166666666667 s⁻¹',
            '3000 · 1/60 = 50 s⁻¹',
            '1 Umdrehung = 2·π rad',
            '50 · 2·π = 100·π s⁻¹ ≈ 314.159265359 s⁻¹',
            '100·π : 1 = 100·π rad/s ≈ 314.159265359 rad/s',
        ]);
        expect(linesOf('3000', 'U/min', 'Hz')).toContain('100·π : (2·π) = 50 s⁻¹');
    });

    it('verschiebt den Nullpunkt auch nach dem Kehrwert', () => {
        expect(linesOf('5', '1/K', '°C').slice(-2)).toEqual([
            '1 : 5 = 0.2 K',
            '0.2 : 1 − 273.15 = −272.95 °C',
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

import { describe, expect, it } from 'vitest';
import { exp, integer, number, PI, power } from '../../../src/core/calculus/term.ts';
import { fromTerm, type Value } from '../../../src/core/calculus/value.ts';
import { rational } from '../../../src/core/exact/rational.ts';
import {
    answer,
    toValue,
    writeForField,
    type Answer,
    type Precision,
} from '../../../src/core/units/answer.ts';
import { conversionFacts, conversionSteps } from '../../../src/core/units/convert.ts';
import { parseRequest, parseUnit } from '../../../src/core/units/parse.ts';

const ask = (source: string, precision: Precision = 12): Answer => {
    const { quantity, target } = parseRequest(source);
    const unit = quantity.unit ?? parseUnit('m');
    return answer(quantity, unit, target ?? unit, precision);
};
const write = (source: string, precision?: Precision): string => {
    const { question, relation, text } = ask(source, precision);
    return `${question} ${relation} ${text}`;
};

describe('Antwort auf eine Anfrage', () => {
    it.each<readonly [source: string, precision: Precision, expected: string]>([
        ['5 ft 11 in → cm', 12, '5 ft 11 in = 180.34 cm'],
        ['1/3 km → m', 6, '1/3 km ≈ 333.333 m'],
        ['5.0 ft → cm', 'input', '5 ft ≈ 150 cm'],
        ['5 ft → cm', 'input', '5 ft ≈ 150 cm'],
        ['20 °C → K', 'input', '20 °C ≈ 293 K'],
        ['5 ft 11 in → m', 'input', '5 ft 11 in = 1.8034 m'],
        ['1 km → mi', 20, '1 km ≈ 0.62137119223733396962 mi'],
        ["5′11'' → cm", 12, '5\'11" = 180.34 cm'],
        // Ein Messwert hat nicht mehr Ziffern, als gemessen wurden.
        ['1 kg → u', 40, '1 kg ≈ 6.02214075367·10²⁶ u'],
        ['1 u → kg', 40, '1 u ≈ 1.66053906892·10⁻²⁷ kg'],
        ['0 u → kg', 40, '0 u = 0 kg'],
    ])('%s mit %s Ziffern: %s', (source, precision, expected) => {
        expect(write(source, precision)).toBe(expected);
    });
});

describe('ANS', () => {
    it('ist exakt, wo die Umrechnung es ist', () => {
        const angle = toValue(ask('90 ° → rad').conversion);
        expect(angle?.exact).not.toBeNull();
        expect(angle?.value).toBeCloseTo(Math.PI / 2, 15);
        expect(toValue(ask('1 u → kg').conversion)).toEqual({
            value: 1.66053906892e-27,
            exact: null,
        });
        expect(toValue(ask('0 u → kg').conversion)).toEqual(fromTerm(integer(0)));
    });

    it.each([
        ['1E300 u → kg', 1.66053906892e273],
        ['1E-280 u → kg', 1.66053906892e-307],
        // Hier hätte eine Gleitkommazahl keine oder nur noch einzelne Ziffern.
        ['1E400 u → kg', null],
        ['1E-300 u → kg', null],
        ['-1 u¹² → kg¹²', null],
    ])('trägt %s mit allen Ziffern oder gar nicht', (source, expected) => {
        expect(toValue(ask(source).conversion)?.value ?? null).toBe(expected);
    });

    it.each([
        ['≈1.5 m → cm', '≈ 1.5 m ≈ 150 cm', 150],
        ['≈ −1.5 ft → m', '≈ −1.5 ft ≈ −0.4572 m', -0.4572],
        ['≈5 ft 11 in → cm', '≈ 5 ft 11 in ≈ 180.34 cm', 180.34],
        ['≈-5 ft 11 in → cm', '≈ −5 ft 11 in ≈ −180.34 cm', -180.34],
        ['≈1/3 h → min', '≈ 1/3 h ≈ 20 min', 20],
        ['≈20 °C → °F', '≈ 20 °C ≈ 68 °F', 68],
        [
            '≈1.414213562373095 m → cm',
            '≈ 1.414213562373095 m ≈ 141.421356237 cm',
            141.4213562373095,
        ],
    ])('gilt nach %s als gerundet', (source, equation, value) => {
        const { question, relation, text, conversion, digits } = ask(source);
        expect(`${question} ${relation} ${text}`).toBe(equation);
        expect(toValue(conversion)).toEqual({ value, exact: null });
        expect(conversionFacts(conversion, digits)[0]).toEqual({
            label: 'Genauigkeit',
            text: 'gerundet, wie schon die Eingabe',
            tone: 'neutral',
        });
        // Auch im Rechenweg steht hinter der gerundeten Zahl kein Gleichheitszeichen.
        const lines = conversionSteps(conversion).slice(-1)[0]?.lines ?? [];
        expect(lines.join()).toMatch(/^[^=]*≈[^=]*$/);
    });

    it.each([
        ['≈0 m → cm', { value: 0, exact: null }],
        ['≈-273.15 °C → K', { value: 0, exact: null }],
        ['0 m → cm', fromTerm(integer(0))],
        // Das ist nicht null, sondern zu klein.
        ['≈1E-400 m → cm', null],
        ['≈1E400 m → cm', null],
    ])('unterscheidet bei %s null von zu klein', (source, expected) => {
        expect(toValue(ask(source).conversion)).toEqual(expected);
    });

    it('bleibt ohne ≈ in der Eingabe exakt', () => {
        const { relation, conversion } = ask('1.414213562373095 m → cm', 40);
        expect(relation).toBe('=');
        expect(toValue(conversion)?.exact).not.toBeNull();
    });

    it('zeigt zu einer gerundeten Eingabe keine erfundenen Ziffern', () => {
        expect(ask('≈1.414213562373095 m → ft', 40).digits).toBe(16);
        // Ein ANS wie ≈ 2 ist so sicher wie jedes andere, auch wenn seine Nullen fehlen.
        expect(ask('≈2 m → ft').text).toBe('6.56167979003 ft');
        expect(ask('≈2 m → ft', 'input').text).toBe('6.6 ft');
    });

    it.each(['5 ft ≈ 1.5 m', '≈', '≈≈5 m', '5 ≈m'])('liest %s nicht', (source) => {
        expect(() => parseRequest(source)).toThrow();
    });

    const ten = (exponent: bigint): Value => {
        const size = 10n ** (exponent < 0n ? -exponent : exponent);
        return fromTerm(number(exponent < 0n ? rational(1n, size) : rational(size)));
    };
    it.each<readonly [name: string, value: Value, expected: string | null]>([
        ['1/3', fromTerm(number(rational(1n, 3n))), '1/3'],
        ['−1/3', fromTerm(number(rational(-1n, 3n))), '-1/3'],
        ['10^400', ten(400n), '1E+400'],
        ['10^−400', ten(-400n), '1E-400'],
        ['π', fromTerm(PI), '≈3.1415926535897932'],
        // Mit der Reihe für e auf 1200 Stellen nachgerechnet: 1.97007111401704699…, 5.07595889754945676…
        ['e^1000', fromTerm(exp(integer(1000))), '≈1.970071114017047E+434'],
        ['e^−1000', fromTerm(exp(integer(-1000))), '≈5.0759588975494568E-435'],
        ['0,1 aus einer Messung', { value: 0.1, exact: null }, '≈0.1'],
        ['10^4000', ten(4000n), null],
        ['10^−4000', ten(-4000n), null],
        ['7^500', fromTerm(power(integer(7), integer(500))), null],
    ])('steht als %s lesbar im Eingabefeld oder gar nicht', (_, value, expected) => {
        const text = writeForField(value);
        expect(text).toBe(expected);
        if (text !== null) expect(() => parseRequest(text)).not.toThrow();
    });
});

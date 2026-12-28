import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toText, type Notation } from '../../../src/core/calculus/notation.ts';
import type { Value } from '../../../src/core/calculus/value.ts';
import { ANGLE_UNITS, FULL_TURN, type AngleUnit } from '../../../src/core/expression/evaluator.ts';
import { parseExpression } from '../../../src/core/expression/parser.ts';
import { evaluateExactly } from '../../../src/core/standard/exact.ts';
import { present, presentationText } from '../../../src/core/standard/result.ts';
import {
    ANGLE_FUNCTIONS,
    convertAngle,
    describeAngle,
    explainFunction,
    presentFunction,
    quadrantName,
    signOf,
    writeAngle,
    writeAngleWithDecimal,
    writeDegrees,
    type AngleFunction,
    type AngleReport,
} from '../../../src/core/trigonometry/angle.ts';
import { readTriangle } from '../../../src/core/trigonometry/given.ts';
import {
    ANGLES,
    PartError,
    SIDES,
    solveTriangle,
    type Part,
    type Triangle,
    type TriangleResult,
} from '../../../src/core/trigonometry/triangle.ts';
import { messageOf } from '../messages.ts';

const value = (source: string, angleUnit: AngleUnit = 'DEG'): Value =>
    evaluateExactly(parseExpression(source), { angleUnit, ans: null, variables: new Map() });
const show = (result: Value | null): string =>
    result === null ? '–' : presentationText(present(result));
const report = (source: string, unit: AngleUnit = 'DEG'): AngleReport =>
    describeAngle(value(source, unit), unit);

describe('Riesige Winkel und Winkel neben einem Pol', () => {
    it.each([
        ['10^30', 'DEG', '280', '≈ −0.984807753012', '≈ −5.67128181962'],
        ['170!', 'DEG', '0', '0', '0'],
        ['200!', 'DEG', '0', '0', '0'],
        ['36000000.001', 'DEG', '0.001', '≈ 0.0000174532925191', '≈ 0.0000174532925217'],
        ['89.999999999', 'DEG', '89.999999999', '≈ 1', '≈ 57295779513.1'],
        ['89.99999999999999999', 'DEG', '≈ 90', '≈ 1', '≈ 5729577951310000000'],
        // 10²² − 1591549430918953357688·2π
        ['1E22', 'RAD', '≈ 5.26300791462', '≈ −0.852200849767', '≈ −1.62877822561'],
        ['1E16', 'RAD', '≈ 2.24742524916', '≈ 0.779688006607', '≈ −1.24517343572'],
        ['31415926535897932π', 'RAD', '0', '0', '0'],
        ['1E7', 'RAD', '≈ 2.70754363632', '≈ 0.420547793191', '≈ −0.46353082785'],
        ['1E10', 'RAD', '≈ 5.77395423501', '≈ −0.487506025088', '≈ −0.558349637811'],
        ['1E15', 'RAD', '≈ 2.10969811707', '≈ 0.85827279317', '≈ −1.67241478213'],
        ['-1E-20', 'DEG', '≈ 360', '≈ −1.74532925199·10^(−22)', '≈ −1.74532925199·10^(−22)'],
    ] as const)('%s %s', (source, unit, principal, sine, tangent) => {
        const result = report(source, unit);
        expect(show(result.principal)).toBe(principal);
        expect(show(result.functions.sin)).toBe(sine);
        expect(show(result.functions.tan)).toBe(tangent);
        // Kopfzeile und Rechenweg stammen aus derselben Rechnung.
        expect(show(value(`sin(${source})`, unit))).toBe(sine);
    });

    it('bildet Kehrwerte auch dicht neben einer Achse', () => {
        const { quadrant, functions } = report('-1E-20');
        expect(quadrant).toBe(4);
        expect(show(functions.csc)).toBe('≈ −5.72957795131·10^21');
        expect(show(functions.cot)).toBe('≈ −5.72957795131·10^21');
    });

    it.each([
        ['π/2+1E-39', 'RAD', 2, '≈ 1.57079632679', '≈ −1·10^(−39)', '≈ −1·10^39'],
        ['π/2-1E-39', 'RAD', 1, '≈ 1.57079632679', '≈ 1·10^(−39)', '≈ 1·10^39'],
        ['39π/2+9E-39', 'RAD', 4, '≈ 1.57079632679', '≈ 9·10^(−39)', '≈ −1.11111111111·10^38'],
        ['√2/10^40+90', 'DEG', 2, '≈ 90', '≈ −2.46826829898·10^(−42)', '≈ −4.05142342271·10^41'],
        ['π+1E-400', 'RAD', 3, '1·10^(−400)', '≈ −1', '≈ 1·10^(−400)'],
        ['2π-1E-60', 'RAD', 4, '1·10^(−60)', '≈ 1', '≈ −1·10^(−60)'],
    ] as const)(
        'hält %s %s nicht für einen Winkel auf der Achse',
        (source, unit, quadrant, reference, cosine, tangent) => {
            const result = report(source, unit);
            expect(result.quadrant).toBe(quadrant);
            expect(show(result.reference)).toBe(reference);
            expect(show(result.functions.cos)).toBe(cosine);
            expect(show(result.functions.tan)).toBe(tangent);
            expect(show(value(`tan(${source})`, unit))).toBe(tangent);
        },
    );

    it('rechnet auch mit einem gerundeten Winkel wie die Ergebniszeile', () => {
        const angle: Value = { value: 1e15, exact: null };
        const { principal, functions } = describeAngle(angle, 'RAD');
        expect(show(principal)).toBe('≈ 2.10969811707');
        expect(show(functions.sin)).toBe('≈ 0.85827279317');
        const tiny = describeAngle({ value: -1e-10, exact: null }, 'RAD');
        expect(show(tiny.reference)).toBe('≈ 1·10^(−10)');
    });

    it('rechnet Winkel jenseits der Gleitkommazahlen um', () => {
        const degrees = convertAngle(value('10^400', 'RAD'), 'RAD', 'DEG');
        expect(toText(writeAngleWithDecimal(degrees, 'DEG'))).toMatch(
            /^≈ 5\.72957795131·10\S*401\S*°$/,
        );
        expect(toText(writeDegrees(degrees))).toMatch(/401/);
    });

    it('lehnt Winkel ab, deren Umdrehungen sich nicht mehr zählen lassen', () => {
        expect(messageOf(() => report('e^(e^20)', 'RAD'))).toContain('zu groß');
    });
});

describe('Winkelanalyse', () => {
    it.each([
        ['30', 'DEG', 0n, '30', 1, '30'],
        ['210', 'DEG', 0n, '210', 3, '30'],
        ['750', 'DEG', 2n, '30', 1, '30'],
        ['-100', 'DEG', -1n, '260', 3, '80'],
        ['90', 'DEG', 0n, '90', null, '90'],
        ['360', 'DEG', 1n, '0', null, '0'],
        ['5π/3', 'RAD', 0n, '(5·π)/3 ≈ 5.23598775598', 4, 'π/3 ≈ 1.0471975512'],
        ['2', 'RAD', 0n, '2', 2, '1.14159265359'],
        ['150', 'GON', 0n, '150', 2, '50'],
    ] as const)('%s %s', (source, unit, turns, principal, quadrant, reference) => {
        const result = report(source, unit);
        expect(result.turns).toBe(turns);
        expect(show(result.principal)).toBe(principal);
        expect(result.quadrant).toBe(quadrant);
        expect(show(result.reference)).toContain(reference);
    });

    it('bestimmt alle sechs Funktionen exakt und lässt Pole aus', () => {
        const valuesOf = (source: string): string[] => {
            const { functions } = report(source);
            return ANGLE_FUNCTIONS.map((name) => show(functions[name]).split(' ≈')[0] ?? '');
        };
        expect(valuesOf('150')).toEqual(['0.5', '−√(3)/2', '−√(3)/3', '−√(3)', '−(2·√(3))/3', '2']);
        expect(valuesOf('90')).toEqual(['1', '0', '–', '0', '–', '1']);
        expect(valuesOf('0')).toEqual(['0', '1', '0', '–', '1', '–']);
        const fifth = report('36').functions.sin;
        expect(fifth === null ? '' : presentationText(presentFunction(fifth))).toBe(
            '√(10 − 2·√(5))/4 ≈ 0.587785252292',
        );
    });

    it('rechnet zwischen den Winkelmaßen exakt um', () => {
        expect(show(convertAngle(value('45'), 'DEG', 'RAD'))).toBe('π/4 ≈ 0.785398163397');
        expect(show(convertAngle(value('45'), 'DEG', 'GON'))).toBe('50');
        expect(show(convertAngle(value('π', 'RAD'), 'RAD', 'DEG'))).toBe('180');
        const rough = { value: 1.234, exact: null };
        expect(convertAngle(rough, 'RAD', 'RAD')).toEqual(rough);
        expect(convertAngle(rough, 'RAD', 'DEG').value).toBeCloseTo((1.234 * 180) / Math.PI, 12);
    });

    it('schreibt Winkel mit Einheit und in Grad, Minuten, Sekunden', () => {
        expect(toText(writeAngle(value('30'), 'DEG'))).toBe('30°');
        expect(toText(writeAngle(value('50', 'GON'), 'GON'))).toBe('50 gon');
        expect(toText(writeAngle(value('π/2', 'RAD'), 'RAD'))).toBe('π/2');
        expect(toText(writeDegrees(value('12.51')))).toBe('12° 30′ 36″');
        expect(toText(writeDegrees(value('-0.5')))).toBe('−0° 30′ 0″');
    });

    it.each([
        // Gerundet wird auf Tausendstelsekunden; aus 59.9999… wird dabei die nächste Minute.
        ['100/3', 'DEG', '33° 20′ 0″'],
        ['1/7', 'DEG', '≈ 0° 8′ 34.286″'],
        ['0.99999999999', 'DEG', '≈ 1° 0′ 0″'],
        ['1', 'RAD', '≈ 57° 17′ 44.806″'],
        ['-π/7', 'RAD', '≈ −25° 42′ 51.429″'],
        ['100/3', 'GON', '30° 0′ 0″'],
        ['1E10', 'RAD', '≈ 572957795130° 49′ 23.552″'],
        ['1E15', 'DEG', '1000000000000000°'],
    ] as const)('schreibt %s %s als %s', (source, unit, expected) => {
        const degrees = convertAngle(value(source, unit), unit, 'DEG');
        expect(toText(writeDegrees(degrees))).toBe(expected);
    });

    it('gibt gerundete Winkel auch in Minuten und Sekunden nicht für exakt aus', () => {
        expect(toText(writeDegrees({ value: -0.5, exact: null }))).toBe('≈ −0° 30′ 0″');
    });

    it.each([
        ['180-100√3', 'DEG', '(180 − 100·√(3))° ≈ 6.79491924311°'],
        ['200-100√3', 'GON', '(200 − 100·√(3)) gon ≈ 26.7949192431 gon'],
        ['2π-1', 'RAD', '2·π − 1 ≈ 5.28318530718'],
        ['30', 'DEG', '30°'],
    ] as const)('schreibt %s %s mit Einheit hinter der ganzen Summe', (source, unit, expected) => {
        expect(toText(writeAngleWithDecimal(value(source, unit), unit))).toBe(expected);
    });

    it.each([
        ['atan(2)+atan(1/2)', '90', '0', '–'],
        ['atan(2)+atan(1/2)+270', '0', '1', '0'],
        // Machin: π/4 = 4·arctan(1/5) − arctan(1/239)
        ['16·atan(1/5)-4·atan(1/239)', '180', '−1', '0'],
        ['3·(atan(2)+atan(1/2))-720', '270', '0', '–'],
    ] as const)('erkennt %s als Winkel auf einer Achse', (source, principal, cosine, tangent) => {
        const result = report(source);
        expect(result.quadrant).toBeNull();
        expect(show(result.principal)).toBe(principal);
        expect(show(result.functions.cos)).toBe(cosine);
        expect(show(result.functions.tan)).toBe(tangent);
    });

    it('liest auch einen Winkel genau zwischen zwei Achsen, dem man es nicht ansieht', () => {
        // arctan(1/2) + arctan(1/3) = 45°
        const { quadrant, turns, reference } = report('atan(1/2)+atan(1/3)+720');
        expect([quadrant, turns, show(reference)]).toEqual([1, 2n, '45']);
    });

    it('nennt keinen Quadranten, wo er sich nicht entscheiden lässt', () => {
        // Gauß: π/4 = 12·arctan(1/18) + 8·arctan(1/57) − 5·arctan(1/239), hier viermal
        const source = '48·atan(1/18)+32·atan(1/57)-20·atan(1/239)';
        expect(messageOf(() => report(source))).toContain('nicht genau genug');
    });

    it('bestimmt zu gerundeten Winkeln alle sechs Funktionen', () => {
        const { functions } = describeAngle({ value: 45, exact: null }, 'DEG');
        expect(ANGLE_FUNCTIONS.map((name) => show(functions[name]))).toEqual([
            ...['≈ 0.707106781187', '≈ 0.707106781187', '≈ 1', '≈ 1'],
            ...['≈ 1.41421356237', '≈ 1.41421356237'],
        ]);
    });

    it('stimmt mit den Funktionen der Plattform überein', async () => {
        await fc.assert(
            fc.property(
                fc.double({ min: -1e4, max: 1e4, noNaN: true }),
                fc.constantFrom(...ANGLE_UNITS),
                (angle, unit) => {
                    const result = describeAngle({ value: angle, exact: null }, unit);
                    const radians = (angle / FULL_TURN[unit]) * 2 * Math.PI;
                    const [sine, cosine] = [Math.sin(radians), Math.cos(radians)];
                    const { sin, cos } = result.functions;
                    expect(sin?.value).toBeCloseTo(sine, 8);
                    expect(cos?.value).toBeCloseTo(cosine, 8);
                    expect(result.principal.value).toBeGreaterThanOrEqual(0);
                    expect(result.principal.value).toBeLessThanOrEqual(FULL_TURN[unit]);
                    if (result.quadrant === null) return;
                    // 10⁻³²⁰ und sein Kehrwert liegen außerhalb der normalen Gleitkommazahlen.
                    if (Math.min(Math.abs(sine), Math.abs(cosine)) < 1e-300) return;
                    for (const [name, numerator, denominator] of [
                        ['sin', sine, 1],
                        ['cos', cosine, 1],
                        ['tan', sine, cosine],
                        ['cot', cosine, sine],
                        ['sec', 1, cosine],
                        ['csc', 1, sine],
                    ] as const) {
                        const found = result.functions[name]?.value ?? NaN;
                        expect(Math.sign(found)).toBe(signOf(name, result.quadrant));
                        // Dicht neben einem Pol zählt schon der Rundungsfehler des Winkels.
                        if (Math.abs(denominator) < 1e-4) continue;
                        expect(found * denominator).toBeCloseTo(numerator, 6);
                    }
                },
            ),
        );
    });

    it('führt Werte auf den Bezugswinkel zurück', () => {
        const stepsOf = (source: string, name: AngleFunction, unit?: AngleUnit): string[] =>
            explainFunction(report(source, unit), name).map(
                ({ rule, formula }) => `${rule}: ${toText(formula)}`,
            );
        expect(stepsOf('930', 'cos')).toEqual([
            'Ganze Umdrehungen weglassen: 930° − 2 · 360° = 210°',
            'Bezugswinkel im III. Quadranten: 210° − 180° = 30°',
            'Im III. Quadranten ist cos negativ: cos(210°) = −cos(30°) = −√(3)/2',
        ]);
        expect(stepsOf('-60', 'tan')[0]).toBe(
            'Ganze Umdrehungen weglassen: −60° + 1 · 360° = 300°',
        );
        expect(stepsOf('3π/4', 'sin', 'RAD')).toEqual([
            'Bezugswinkel im II. Quadranten: π − (3·π)/4 = π/4',
            'Im II. Quadranten ist sin positiv: sin((3·π)/4) = sin(π/4) = √(2)/2',
        ]);
        expect(stepsOf('90', 'tan')).toEqual([
            'Der Schenkel liegt auf einer Achse: tan(90°) = nicht definiert',
        ]);
        expect(stepsOf('390', 'sin').at(-1)).toBe(
            'Im I. Quadranten ist sin positiv: sin(30°) = 0.5',
        );
        expect(stepsOf('20', 'sin')).toHaveLength(1);
        expect(stepsOf('20', 'sin')[0]).toContain('≈ 0.342020143326');
        expect(quadrantName(4)).toBe('IV');
    });

    /** Rechenschritte als Text, ohne den Namen der Regel */
    const formulasOf = (angle: Value, unit: AngleUnit): string[] =>
        explainFunction(describeAngle(angle, unit), 'sin').map(({ formula }) => toText(formula));

    it.each([
        ['-1', 'RAD', '2·π − (2·π − 1) = 1'],
        ['8', 'RAD', 'π − (8 − 2·π) = 3·π − 8'],
        ['-7', 'RAD', '2·π − (4·π − 7) = 7 − 2·π'],
        ['4+π/7', 'RAD', 'π/7 + 4 − π = 4 − (6·π)/7'],
        // Eine Gleichung, die sich nur wiederholt, zeigt stattdessen den Wert.
        ['5', 'RAD', '2·π − 5 ≈ 1.28318530718'],
        ['12', 'RAD', '2·π − (12 − 2·π) = 4·π − 12'],
        ['100√3', 'DEG', '180° − 100·√(3)° = (180 − 100·√(3))°'],
        ['100π', 'DEG', '360° − 100·π° = (360 − 100·π)°'],
        ['100√3', 'GON', '200 gon − 100·√(3) gon = (200 − 100·√(3)) gon'],
        ['210', 'DEG', '210° − 180° = 30°'],
    ] as const)(
        'klammert im Bezugswinkel von %s %s, was zusammengehört',
        (source, unit, formula) => {
            expect(formulasOf(value(source, unit), unit).at(-2)).toBe(formula);
        },
    );

    it('setzt ≈ nur zwischen die Seiten einer Gleichung', () => {
        expect(formulasOf(value('1E10', 'RAD'), 'RAD')).toEqual([
            '10000000000 − 1591549430 · 2·π ≈ 5.77395423501',
            '2·π − 5.77395423501 ≈ 0.509231072166',
            'sin(5.77395423501) ≈ −sin(0.509231072166) ≈ −0.487506025088',
        ]);
        expect(formulasOf({ value: 750, exact: null }, 'DEG')).toEqual([
            '750° − 2 · 360° ≈ 30°',
            'sin(30°) ≈ 0.5',
        ]);
    });

    it.each<readonly [source: string, unit: AngleUnit, formula: string]>([
        ['200!', 'DEG', 'φ − k · 360° = 0° mit k ≈ 2.19071629824·10^372'],
        ['8·10^30', 'RAD', '8·10^30 − k · 2·π ≈ 0.721914591184 mit k ≈ 1.27323954474·10^30'],
        // 2^100 = 360 · 3521251667300637226379731126 + 16
        ['2^100', 'DEG', 'φ − 3521251667300637226379731126 · 360° = 16°'],
        ['1E15·√2', 'DEG', 'φ − 3928371006591 · 360° ≈ 335.048801689°'],
        ['100·√35', 'DEG', '100·√(35)° − 1 · 360° = (100·√(35) − 360)°'],
    ])('zieht bei %s %s nichts Gerundetes voneinander ab', (source, unit, formula) => {
        expect(formulasOf(value(source, unit), unit)[0]).toBe(formula);
    });

    it.each<readonly [source: string, unit: AngleUnit, formulas: readonly string[]]>([
        [
            '90+1/10^13',
            'DEG',
            [
                '180° − (90° + 1·10^(−13)°) = 90° − 1·10^(−13)°',
                'sin(90° + 1·10^(−13)°) = sin(90° − 1·10^(−13)°) ≈ 1',
            ],
        ],
        [
            '180-10^-20',
            'DEG',
            [
                '180° − (180° − 1·10^(−20)°) = 1·10^(−20)°',
                'sin(180° − 1·10^(−20)°) = sin(1·10^(−20)°) ≈ 1.74532925199·10^(−22)',
            ],
        ],
        [
            'π/2+10^-15',
            'RAD',
            [
                'π − (π/2 + 1·10^(−15)) = π/2 − 1·10^(−15)',
                'sin(π/2 + 1·10^(−15)) = sin(π/2 − 1·10^(−15)) ≈ 1',
            ],
        ],
        [
            '200+10^-14',
            'GON',
            [
                '200 gon + 1·10^(−14) gon − 200 gon = 1·10^(−14) gon',
                'sin(200 gon + 1·10^(−14) gon) = −sin(1·10^(−14) gon) ≈ −1.57079632679·10^(−16)',
            ],
        ],
        // In zwölf Ziffern bliebe vom Abstand nur eine übrig: 90.0000000001°
        [
            '90.00000000014',
            'DEG',
            [
                '180° − (90° + 1.4·10^(−10)°) = 90° − 1.4·10^(−10)°',
                'sin(90° + 1.4·10^(−10)°) = sin(90° − 1.4·10^(−10)°) ≈ 1',
            ],
        ],
        // Winkel und Bezugswinkel stehen gleich da, obwohl 100.00000000014 mehr Stellen braucht.
        [
            '300-√2·10^-8',
            'GON',
            [
                '300 gon − 1.41421356237·10^(−8) gon − 200 gon ≈ 100 gon − 1.41421356237·10^(−8) gon',
                'sin(300 gon − 1.41421356237·10^(−8) gon) ≈ −sin(100 gon − 1.41421356237·10^(−8) gon) ≈ −1',
            ],
        ],
    ])('nennt bei %s %s den Abstand zur Achse', (source, unit, formulas) => {
        expect(formulasOf(value(source, unit), unit)).toEqual(formulas);
    });

    it('nennt auch von einem gerundeten Winkel den Abstand zur Achse', () => {
        // Die nächste Gleitkommazahl zu 90.0000000000001 liegt etwas näher an 90.
        expect(formulasOf({ value: 90.0000000000001, exact: null }, 'DEG')).toEqual([
            '180° − (90° + 9.94759830064·10^(−14)°) ≈ 90° − 9.94759830064·10^(−14)°',
            'sin(90° + 9.94759830064·10^(−14)°) ≈ sin(90° − 9.94759830064·10^(−14)°) ≈ 1',
        ]);
    });

    /** Liest eine Seite einer Gleichung als Eingabe und rechnet sie unabhängig von der Herleitung aus. */
    const evaluate = (source: string, unit: AngleUnit): number =>
        value(source.replaceAll(' gon', ''), unit).value;
    const sidesOf = (formula: Notation, unit: AngleUnit): number[] =>
        toText(formula)
            .split(/ [=≈] /)
            .map((side) => evaluate(side, unit));

    it('lässt sich dicht neben einer Achse mit den gezeigten Zahlen nachrechnen', async () => {
        const quarters = { DEG: '90', RAD: 'π/2', GON: '100' } as const;
        await fc.assert(
            fc.property(
                fc.constantFrom(...ANGLE_UNITS),
                fc.integer({ min: 1, max: 7 }),
                fc.constantFrom('+', '-'),
                fc.constantFrom('1', '7/3', '√2'),
                fc.integer({ min: 1, max: 30 }),
                fc.constantFrom<AngleFunction>('sin', 'cos', 'tan', 'cot'),
                (unit, axis, sign, factor, exponent, name) => {
                    const source = `${axis}·${quarters[unit]}${sign}${factor}·10^-${exponent}`;
                    for (const { formula } of explainFunction(report(source, unit), name)) {
                        const [first = NaN, ...others] = sidesOf(formula, unit);
                        // Ausgeschrieben steht ein Winkel erst ab 4·10⁻⁸ rechten Winkeln Abstand; auf
                        // zwölf Ziffern gerundet verfehlt er ihn um höchstens ein Zweitausendstel.
                        for (const other of others) {
                            expect(Math.abs(other / first - 1), source).toBeLessThan(2e-3);
                        }
                    }
                },
            ),
            { numRuns: 120 },
        );
    });

    it('enthält in keinem Schritt eine falsche Gleichung', async () => {
        await fc.assert(
            fc.property(
                fc.constantFrom('', '√2·', 'π·', '1/7+'),
                fc.integer({ min: -900, max: 900 }),
                fc.constantFrom(...ANGLE_UNITS),
                fc.constantFrom<AngleFunction>('sin', 'cos'),
                (factor, count, unit, name) => {
                    const source = `${factor}(${unit === 'RAD' ? count / 20 : count})`;
                    for (const { formula } of explainFunction(report(source, unit), name)) {
                        const [first = NaN, ...others] = sidesOf(formula, unit);
                        for (const other of others) {
                            const scale = Math.max(1, Math.abs(first));
                            expect(Math.abs(other - first) / scale).toBeLessThan(1e-9);
                        }
                    }
                },
            ),
            { numRuns: 60 },
        );
    });
});

describe('Dreiecke', () => {
    const solve = (parts: Partial<Record<Part, string>>, unit: AngleUnit = 'DEG'): TriangleResult =>
        solveTriangle(
            new Map(
                Object.entries(parts).map(([part, source]) => [part as Part, value(source, unit)]),
            ),
            unit,
        );
    const first = ({ triangles }: TriangleResult): Triangle => {
        const [triangle] = triangles;
        if (triangle === undefined) throw new Error('kein Dreieck');
        return triangle;
    };
    const written = ({ sides, angles }: Triangle): string[] =>
        [...SIDES.map((name) => sides[name]), ...ANGLES.map((name) => angles[name])].map(
            (part) => show(part).split(' ≈')[0] ?? '',
        );

    it('löst alle Kongruenzsätze exakt', () => {
        expect(solve({ a: '3', b: '4', c: '5' }).theorem).toBe('SSS');
        expect(show(first(solve({ a: '3', b: '4', c: '5' })).angles.γ)).toBe('90');
        expect(solve({ a: '1', b: '1', γ: '60' }).theorem).toBe('SWS');
        expect(written(first(solve({ a: '1', b: '1', γ: '60' })))).toEqual([
            '1',
            '1',
            '1',
            '60',
            '60',
            '60',
        ]);
        expect(solve({ a: '2', β: '45', γ: '30' }).theorem).toBe('WSW');
        expect(solve({ a: '2', α: '45', γ: '30' }).theorem).toBe('SWW');
        expect(written(first(solve({ a: '2', β: '45', γ: '30' })))).toEqual([
            '2',
            '2·√(3) − 2',
            '√(6) − √(2)',
            '105',
            '45',
            '30',
        ]);
    });

    it('findet bei SSW beide, eine oder keine Lösung', () => {
        const both = solve({ a: '5', b: '8', α: '30' });
        expect(both.theorem).toBe('SSW');
        expect(both.triangles.map(({ sides }) => show(sides.c).split(' ≈')[0])).toEqual([
            '4·√(3) + 3',
            '4·√(3) − 3',
        ]);
        expect(both.triangles.map(({ kind }) => kind)).toEqual([
            'stumpfwinklig bei γ',
            'stumpfwinklig bei β',
        ]);
        expect(solve({ a: '4', b: '8', α: '30' }).triangles).toHaveLength(1);
        expect(solve({ a: '9', b: '8', α: '30' }).triangles).toHaveLength(1);
        expect(solve({ c: '5', b: '8', γ: '30' }).triangles).toHaveLength(2);
        expect(messageOf(() => solve({ a: '3', b: '8', α: '30' }))).toBe(
            'Kein Dreieck möglich: a ist zu kurz für α und b',
        );
        expect(messageOf(() => solve({ a: '3', b: '8', α: '120' }))).toContain('zu kurz');
        expect(messageOf(() => solve({ a: '7.5', b: '8', α: '120' }))).toContain('längste Seite');
    });

    it('berechnet Fläche, Höhen, Um- und Inkreis', () => {
        const { area, perimeter, heights, inradius, circumradius, kind } = first(
            solve({ a: '3', b: '4', c: '5' }),
        );
        expect([area, perimeter, inradius, circumradius].map(show)).toEqual([
            '6',
            '12',
            '1',
            '2.5',
        ]);
        expect(SIDES.map((side) => show(heights[side]))).toEqual(['4', '3', '2.4']);
        expect(kind).toBe('rechtwinklig bei γ');
        expect(first(solve({ a: '2', b: '2', c: '2' })).kind).toBe('gleichseitig');
        expect(first(solve({ a: '2', b: '2', c: '1' })).kind).toBe('spitzwinklig, gleichschenklig');
    });

    it('leitet jeden Wert her, bevor er benutzt wird', () => {
        const rules = (result: TriangleResult, index = 0): string[] =>
            (result.triangles[index]?.steps ?? []).map(({ rule }) => rule);
        expect(rules(solve({ a: '3', b: '4', c: '5' }))).toEqual([
            'Kosinussatz für γ',
            'Umkehrfunktion anwenden',
            'Kosinussatz für β',
            'Umkehrfunktion anwenden',
            'Winkelsumme für α',
            'Fläche nach Heron, s ist der halbe Umfang',
        ]);
        const both = solve({ a: '5', b: '8', α: '30' });
        expect(rules(both, 1)).toEqual([
            'Sinussatz für β',
            'Auch der stumpfe Winkel hat diesen Sinus und passt',
            'Winkelsumme für γ',
            'Sinussatz für c',
            'Fläche nach Heron, s ist der halbe Umfang',
        ]);
        expect(toText(both.triangles[1]?.steps[1]?.formula ?? { type: 'text', text: '' })).toBe(
            'β_2 = 180° − arcsin(0.8) ≈ 126.869897646°',
        );
    });

    it('nennt zu exakten Größen im Rechenweg auch die Dezimalzahl', () => {
        const formulasOfSteps = (parts: Partial<Record<Part, string>>, unit: AngleUnit): string =>
            first(solve(parts, unit))
                .steps.map(({ formula }) => toText(formula))
                .join('\n');
        const inRadians = formulasOfSteps({ a: '1', β: '1', γ: '1' }, 'RAD');
        expect(inRadians).toContain('= π − 2 ≈ 1.14159265359');
        const inGon = formulasOfSteps({ a: '2', b: '2', c: '2' }, 'GON');
        expect(inGon).toContain('200/3 gon ≈ 66.6666666667 gon');
        expect(inGon).toContain('= √(3) ≈ 1.73205080757');
        expect(formulasOfSteps({ a: '3', b: '4', c: '5' }, 'DEG')).toContain('γ = 90°\n');
    });

    it.each<readonly [fields: Partial<Record<Part, string>>, code: string, message: string]>([
        [{ a: '3', b: '4$', c: '5' }, 'syntax', 'b: Ungültiges Zeichen: $'],
        [{ a: '3', b: '4', c: '1/0' }, 'domain', 'c: Division durch null'],
        [{ a: '3', b: '4+' }, 'incomplete', 'b: Ausdruck unvollständig'],
        [{ a: '3 cm' }, 'input', 'a: bitte nur Zahlen ohne Einheit'],
        [{ a: '3', b: '4', γ: 'Ans' }, 'ans-unavailable', 'γ: ANS ist noch nicht verfügbar'],
        [{ a: '3', b: '-4', c: '5' }, 'input', 'b: bitte eine Zahl größer als 0'],
        [{ a: '3', b: '4', γ: '200' }, 'input', 'γ: bitte einen Winkel kleiner als 180°'],
        [{ α: '400', β: '10', c: '1' }, 'input', 'α: bitte einen Winkel kleiner als 180°'],
    ])('nennt zu %o das Feld mit dem Fehler', (fields, code, message) => {
        const environment = { angleUnit: 'DEG', ans: null, variables: new Map() } as const;
        const read = (): unknown =>
            readTriangle(Object.entries(fields) as [Part, string][], environment);
        expect(read).toThrow(PartError);
        expect(read).toThrow(message);
        expect(read).toThrow(expect.objectContaining({ part: message.charAt(0), code }));
    });

    it('überspringt leere Felder und gibt Fehler des ganzen Dreiecks keinem Feld', () => {
        const environment = { angleUnit: 'DEG', ans: null, variables: new Map() } as const;
        const parts = [
            ['a', '3'],
            ['b', ' '],
            ['c', '5'],
            ['γ', '90'],
        ] as const;
        expect(show(first(readTriangle(parts, environment)).sides.b)).toBe('4');
        const impossible = [
            ['a', '1'],
            ['b', '2'],
            ['c', '4'],
        ] as const;
        expect(() => readTriangle(impossible, environment)).toThrow(
            expect.not.objectContaining({ part: expect.anything() as unknown }),
        );
    });

    it('rechnet in jedem Winkelmaß', () => {
        const triangle = first(solve({ a: '√2', b: '1', γ: 'π/4' }, 'RAD'));
        expect(show(triangle.angles.α)).toBe('π/2 ≈ 1.57079632679');
        expect(triangle.kind).toBe('rechtwinklig bei α, gleichschenklig');
        expect(show(first(solve({ a: '1', b: '1', γ: '100' }, 'GON')).sides.c)).toContain('√(2)');
    });

    it.each([
        [{ a: '1', b: '2' }, 'Noch eine Angabe fehlt'],
        [{ a: '1' }, 'Noch 2 Angaben fehlen'],
        [{ a: '1', b: '1', c: '1', α: '60' }, 'Bitte genau drei Angaben'],
        [{ α: '60', β: '60', γ: '60' }, 'Drei Winkel legen nur die Form fest'],
        [{ a: '1', β: '100', γ: '80' }, 'zusammen zu groß'],
        [{ a: '1', b: '2', c: '3' }, 'längste Seite ist zu lang'],
        [{ a: '0', b: '2', c: '3' }, 'a: bitte eine Zahl größer als 0'],
        [{ a: '1', b: '-2', c: '3' }, 'b: bitte eine Zahl größer als 0'],
        [{ a: '1', b: '1', γ: '180' }, 'γ: bitte einen Winkel kleiner als 180°'],
        [{ a: '1', b: '1', γ: '4·atan(1)' }, 'γ: bitte einen Winkel kleiner als 180°'],
    ])('lehnt %o ab', (parts, expected) => {
        expect(messageOf(() => solve(parts))).toContain(expected);
    });

    it.each<readonly [unit: AngleUnit, tooLarge: string, limit: string, large: string]>([
        ['DEG', '180', '180°', '179.9'],
        // Wer hier 60 eingibt, meint Grad; die Meldung nennt deshalb die Grenze im Bogenmaß.
        ['RAD', '60', 'π', '3.14'],
        ['GON', '200', '200 gon', '199.9'],
    ])('nennt zu einem Winkel in %s die Grenze im selben Maß', (unit, tooLarge, limit, large) => {
        expect(messageOf(() => solve({ a: '1', b: '1', γ: tooLarge }, unit))).toBe(
            `γ: bitte einen Winkel kleiner als ${limit}`,
        );
        expect(solve({ a: '1', b: '1', γ: large }, unit).theorem).toBe('SWS');
    });

    it('stellt aus drei beliebigen Teilen jedes Dreieck wieder her', async () => {
        const length = fc.double({ min: 1, max: 20, noNaN: true });
        const parts = fc
            .uniqueArray(fc.constantFrom<Part>(...SIDES, ...ANGLES), { minLength: 3, maxLength: 3 })
            .filter((names) => names.some((name) => (SIDES as readonly Part[]).includes(name)));
        await fc.assert(
            fc.property(
                length,
                length,
                fc.double({ min: 0.2, max: 2.9, noNaN: true }),
                parts,
                (a, b, γ, names) => {
                    const c = Math.sqrt(a * a + b * b - 2 * a * b * Math.cos(γ));
                    const α = Math.atan2(a * Math.sin(γ), b - a * Math.cos(γ));
                    const original: Record<Part, number> = { a, b, c, α, β: Math.PI - α - γ, γ };
                    // Fast entartete Dreiecke verlieren in der Eingabe selbst schon Genauigkeit.
                    fc.pre(Math.min(original.α, original.β) > 0.05);
                    const given = new Map(
                        names.map((name) => [name, { value: original[name], exact: null }]),
                    );
                    const { triangles } = solveTriangle(given, 'RAD');
                    const isFound = triangles.some(({ sides, angles }) =>
                        [
                            ...SIDES.map((name) => Math.abs(sides[name].value - original[name])),
                            ...ANGLES.map((name) => Math.abs(angles[name].value - original[name])),
                        ].every((difference) => difference < 1e-5),
                    );
                    expect(isFound).toBe(true);
                },
            ),
            { numRuns: 300 },
        );
    });
});

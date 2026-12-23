import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toText } from '../../../src/core/calculus/notation.ts';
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
    focusOf,
    presentFunction,
    quadrantName,
    signOf,
    writeAngle,
    writeDegrees,
    type AngleFunction,
    type AngleReport,
} from '../../../src/core/trigonometry/angle.ts';
import {
    ANGLES,
    SIDES,
    solveTriangle,
    type Part,
    type Triangle,
    type TriangleResult,
} from '../../../src/core/trigonometry/triangle.ts';

const value = (source: string, angleUnit: AngleUnit = 'DEG'): Value =>
    evaluateExactly(parseExpression(source), { angleUnit, ans: null, variables: new Map() });
const show = (result: Value | null): string =>
    result === null ? '–' : presentationText(present(result));
const report = (source: string, unit: AngleUnit = 'DEG'): AngleReport =>
    describeAngle(value(source, unit), unit);
const messageOf = (action: () => unknown): string => {
    try {
        action();
        return '';
    } catch (error) {
        return error instanceof Error ? error.message : '';
    }
};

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
        expect(toText(writeDegrees({ value: -0.5, exact: null }))).toBe('−0° 30′ 0″');
    });

    it('stimmt mit den Funktionen der Plattform überein', async () => {
        await fc.assert(
            fc.property(
                fc.double({ min: -1e4, max: 1e4, noNaN: true }),
                fc.constantFrom(...ANGLE_UNITS),
                (angle, unit) => {
                    const result = describeAngle({ value: angle, exact: null }, unit);
                    const radians = (angle / FULL_TURN[unit]) * 2 * Math.PI;
                    const { sin, cos } = result.functions;
                    expect(sin?.value).toBeCloseTo(Math.sin(radians), 8);
                    expect(cos?.value).toBeCloseTo(Math.cos(radians), 8);
                    expect(result.principal.value).toBeGreaterThanOrEqual(0);
                    expect(result.principal.value).toBeLessThanOrEqual(FULL_TURN[unit]);
                    if (result.quadrant === null) return;
                    for (const name of ANGLE_FUNCTIONS) {
                        const found = result.functions[name];
                        if (found === null || Math.abs(found.value) < 1e-9) continue;
                        expect(Math.sign(found.value)).toBe(signOf(name, result.quadrant));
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

    it('findet den Winkel, um den es geht', () => {
        const focus = (source: string): string => {
            const { angle, name, inverse } = focusOf(parseExpression(source));
            return [name, inverse, angle?.type].map((part) => part ?? '–').join(' ');
        };
        expect(focus('2·sin(30)+1')).toBe('sin – number');
        expect(focus('−cos(x)²')).toBe('cos – variable');
        expect(focus('asin(0.5)')).toBe('– sin –');
        expect(focus('√(tan(45))')).toBe('tan – number');
        expect(focus('(30+15)')).toBe('– – –');
        expect(focusOf(parseExpression('30+15')).isAngle).toBe(true);
        expect(focusOf(parseExpression('2·sinh(1)')).isAngle).toBe(false);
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
        [{ a: '0', b: '2', c: '3' }, 'a muss größer als 0 sein'],
        [{ a: '1', b: '-2', c: '3' }, 'b muss größer als 0 sein'],
    ])('lehnt %o ab', (parts, expected) => {
        expect(messageOf(() => solve(parts))).toContain(expected);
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

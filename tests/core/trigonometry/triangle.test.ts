import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toText } from '../../../src/core/calculus/notation.ts';
import { number } from '../../../src/core/calculus/term.ts';
import type { Value } from '../../../src/core/calculus/value.ts';
import { fromNumber } from '../../../src/core/exact/rational.ts';
import type { AngleUnit } from '../../../src/core/expression/evaluator.ts';
import { parseExpression } from '../../../src/core/expression/parser.ts';
import { evaluateExactly } from '../../../src/core/standard/exact.ts';
import { present, presentationText } from '../../../src/core/standard/result.ts';
import {
    ANGLES,
    SIDES,
    solveTriangle,
    type Part,
    type Triangle,
    type TriangleResult,
} from '../../../src/core/trigonometry/triangle.ts';
import { messageOf } from '../messages.ts';

type Parts = Partial<Record<Part, string>>;

const read = (source: string, unit: AngleUnit): Value => {
    // Mit ~ steht eine Zahl, die nur gerundet bekannt ist, etwa ein ANS aus einer Näherung.
    const isRounded = source.startsWith('~');
    const expression = parseExpression(source.replace('~', ''));
    const value = evaluateExactly(expression, { angleUnit: unit, ans: null, variables: new Map() });
    return isRounded ? { value: value.value, exact: null } : value;
};
const solve = (parts: Parts, unit: AngleUnit = 'DEG'): TriangleResult =>
    solveTriangle(
        new Map(Object.entries(parts).map(([part, source]) => [part as Part, read(source, unit)])),
        unit,
    );
const only = ({ triangles }: TriangleResult): Triangle => {
    const [triangle, ...others] = triangles;
    if (triangle === undefined || others.length > 0) throw new Error('nicht genau ein Dreieck');
    return triangle;
};
const show = (value: Value): string => presentationText(present(value)).replace(/^≈ /, '');
const measuresOf = (triangle: Triangle): Readonly<Record<string, string>> => {
    const { sides, angles, area, perimeter, circumradius, inradius } = triangle;
    const values = { ...sides, ...angles, area, perimeter, circumradius, inradius };
    return Object.fromEntries(Object.entries(values).map(([name, value]) => [name, show(value)]));
};

/** Erwartungen aus einer eigenen Rechnung mit 420 Dezimalstellen */
describe('Schmale, riesige und winzige Dreiecke', () => {
    it.each<readonly [Parts, Readonly<Record<string, string>>]>([
        [
            { a: '1', b: '1000', γ: '1' },
            { α: '0.00100095002868', c: '999.000152457', area: '8.72620321864' },
        ],
        [
            { a: '1', b: '10000', γ: '30' },
            { α: '0.00286503709276', circumradius: '9999.1339871' },
        ],
        [
            { a: '1000000', b: '1', α: '30' },
            { β: '0.0000286478897565', c: '1000000.86603' },
        ],
        [{ a: '1.496E11', b: '4E16', γ: '90' }, { α: '0.000214286215378' }],
        [
            { a: '1000', b: '1000', γ: '0.001' },
            { c: '0.0174532925197', area: '8.72664625953', circumradius: '500.000000019' },
        ],
        [
            { a: '1', b: '1', γ: '1E-10' },
            { c: '1.74532925199·10^(−12)', α: '90', β: '90' },
        ],
        [
            { a: '1', α: '1E-8', β: '1E-8' },
            { c: '2', area: '1.74532925199·10^(−10)' },
        ],
        [
            { a: '1', α: '1E-15', β: '1E-15' },
            { c: '2', circumradius: '28647889756500000' },
        ],
        [
            { a: '1', β: '90', γ: '89.9999999' },
            { α: '1·10^(−7)', b: '572957795.131' },
        ],
        [
            { a: '3', b: '4', c: '6.999999999' },
            { γ: '179.998042977', area: '0.000204939015282' },
        ],
        [
            { a: '1', b: '1', c: '1.999999999' },
            { γ: '179.996376297', α: '0.00181185163584' },
        ],
        [
            { a: '1000000', b: '1000000', c: '0.000001' },
            { γ: '5.72957795131·10^(−11)', area: '0.5' },
        ],
        [
            { a: '1E-170', b: '1E-170', c: '1E-170' },
            { α: '60', β: '60', γ: '60', area: '4.33012701892·10^(−341)' },
        ],
        [
            { a: '1E80', b: '1E80', c: '1E80' },
            { area: '4.33012701892·10^159', circumradius: '5.7735026919·10^79' },
        ],
        [
            { a: '1E155', b: '1E155', γ: '60' },
            { c: '1·10^155', area: '4.33012701892·10^309' },
        ],
        [
            { a: '3E160', b: '4E160', c: '5E160' },
            { γ: '90', area: '6·10^320', inradius: '1·10^160' },
        ],
        [
            { a: '1E-200', b: '1E-200', c: '1E-200' },
            { α: '60', circumradius: '5.7735026919·10^(−201)' },
        ],
        [
            { a: '1E300', b: '1E300', c: '1E300' },
            { γ: '60', perimeter: '3·10^300' },
        ],
    ])('%o', (parts, expected) => {
        expect(measuresOf(only(solve(parts)))).toMatchObject(expected);
    });

    it.each<readonly [Parts, string]>([
        [{ a: '1000', b: '1000', γ: '0.001' }, 'spitzwinklig, gleichschenklig'],
        [{ a: '1', b: '1', γ: '1E-10' }, 'spitzwinklig, gleichschenklig'],
        [{ a: '1', β: '90', γ: '89.9999999' }, 'rechtwinklig bei β'],
        // Beide Winkel sind als Gleitkommazahl 90°, der rechte liegt gegenüber der längeren Seite.
        [{ a: '1E-20', b: '1', γ: '90' }, 'rechtwinklig bei γ'],
        [{ a: '3E160', b: '4E160', c: '5E160' }, 'rechtwinklig bei γ'],
        [{ a: '3', b: '4', c: '5.0000000001' }, 'stumpfwinklig bei γ'],
        [{ a: '3', b: '4', c: '4.9999999999' }, 'spitzwinklig'],
        [{ a: '√2', b: '√3', c: '√5' }, 'rechtwinklig bei γ'],
        [{ a: '1', b: '1.0000000001', c: '1' }, 'spitzwinklig, gleichschenklig'],
        [{ α: '40.123', β: '40.123', c: '1' }, 'stumpfwinklig bei γ, gleichschenklig'],
        [{ a: '1', b: '1', γ: '60.0000000001' }, 'spitzwinklig, gleichschenklig'],
    ])('nennt %o %s', (parts, kind) => {
        expect(only(solve(parts)).kind).toBe(kind);
    });

    it.each<readonly [Parts, string]>([
        [{ a: '1E-400', b: '1', c: '1' }, 'zu groß oder zu klein'],
        [{ a: '1E400', b: '1', c: '1' }, 'zu groß oder zu klein'],
        [{ a: '1E300', α: '1E-20', β: '90' }, 'zu groß oder zu klein'],
        [{ a: '~1E-200', b: '~1E-200', c: '~1E-200' }, 'zu groß oder zu klein'],
        [{ a: '0', b: '1', c: '1' }, 'a: bitte eine Zahl größer als 0'],
        [{ a: '√2−√3', b: '1', c: '1' }, 'a: bitte eine Zahl größer als 0'],
    ])('lehnt %o mit einer klaren Meldung ab', (parts, message) => {
        expect(messageOf(() => solve(parts))).toContain(message);
    });
});

describe('Grenzfälle', () => {
    it('findet dicht über der Höhe zwei Lösungen, darauf eine und darunter keine', () => {
        const both = solve({ a: '4.000000001', b: '8', α: '30' });
        expect(both.triangles.map(({ sides }) => show(sides.c))).toEqual([
            '6.92829267299',
            '6.92811378756',
        ]);
        expect(both.triangles.map(({ kind }) => kind)).toEqual([
            'spitzwinklig',
            'stumpfwinklig bei β',
        ]);
        const { sides, angles, kind } = only(solve({ a: '4', b: '8', α: '30' }));
        expect([show(sides.c), show(angles.β), kind]).toEqual([
            '4·√(3) ≈ 6.92820323028',
            '90',
            'rechtwinklig bei β',
        ]);
        expect(messageOf(() => solve({ a: '3.999999999', b: '8', α: '30' }))).toContain('zu kurz');
    });

    it('unterscheidet bei fast gleichen Seiten eine und zwei Lösungen', () => {
        expect(solve({ a: '7.9999999999', b: '8', α: '30' }).triangles).toHaveLength(2);
        expect(solve({ a: '8', b: '8', α: '30' }).triangles).toHaveLength(1);
        expect(solve({ a: '8.0000000001', b: '8', α: '30' }).triangles).toHaveLength(1);
    });

    it.each<readonly [Parts, string]>([
        [{ a: '3', b: '4', c: '7' }, 'zu lang'],
        [{ a: '√2', b: '√8', c: '√18' }, 'zu lang'],
        [{ a: '1', β: '90', γ: '90' }, 'zu groß'],
        [{ a: '8', b: '8', α: '90' }, 'längste Seite'],
        [{ a: '7.9999999999', b: '8', α: '90' }, 'zu kurz'],
    ])('erkennt %o als entartet', (parts, message) => {
        expect(messageOf(() => solve(parts))).toContain(message);
    });

    it.each<readonly [Parts, string]>([
        [{ a: '1', α: 'atan(1/2)+atan(1/3)', β: '135' }, 'zusammen zu groß'],
        [{ a: '1', α: 'atan(1)+atan(2)', β: 'atan(3)' }, 'zusammen zu groß'],
        [{ a: '1', α: '16·atan(1/5)-4·atan(1/239)', β: '1E-9' }, 'α: bitte einen Winkel kleiner'],
        [{ a: '1', b: '1', α: 'atan(2)+atan(1/2)' }, 'längste Seite'],
        [{ a: 'ln(6)', b: 'ln(2)', c: 'ln(3)' }, 'zu lang'],
        // Gauß: Die Winkel ergeben genau 180°, der Beweis bräuchte aber zu hohe Vielfache.
        [
            { a: '1', α: '48·atan(1/18)+32·atan(1/57)-20·atan(1/239)-45', β: '45' },
            'lässt sich nicht entscheiden',
        ],
    ])('hält die exakten Angaben %o nicht für gerundet', (parts, message) => {
        expect(messageOf(() => solve(parts))).toContain(message);
    });

    it.each<readonly [Parts, string]>([
        [{ a: '1', β: '30', γ: 'atan(2)+atan(1/2)' }, 'rechtwinklig bei γ'],
        [{ a: '3', b: '4', γ: 'atan(2)+atan(1/2)' }, 'rechtwinklig bei γ'],
        [{ c: '1', α: 'atan(1/2)+atan(1/3)', β: '45' }, 'rechtwinklig bei γ, gleichschenklig'],
        [{ a: '2', b: '4', α: 'asin(3/5)+asin(4/5)-60' }, 'rechtwinklig bei β'],
        [{ a: '1', β: '30', γ: 'atan(2)+atan(1/2)+1E-30' }, 'stumpfwinklig bei γ'],
    ])('erkennt in %o besondere Winkel, die sich hinter Summen verbergen', (parts, kind) => {
        expect(only(solve(parts)).kind).toBe(kind);
    });

    it('sagt bei gerundeten Angaben, was nur ungefähr gilt', () => {
        const kindOf = (parts: Parts): string => only(solve(parts)).kind;
        expect(kindOf({ a: '~3', b: '4', c: '5' })).toBe('ungefähr rechtwinklig bei γ');
        expect(kindOf({ a: '~3', b: '3', c: '5' })).toBe('stumpfwinklig bei γ, gleichschenklig');
        expect(kindOf({ a: '~√2', b: '√2', c: '√2' })).toBe('ungefähr gleichseitig');
        const { sides, kind, rightAngle } = only(solve({ a: '~4', b: '8', α: '30' }));
        expect([kind, rightAngle]).toEqual(['ungefähr rechtwinklig bei β', 'β']);
        expect(sides.c.exact).toBeNull();
        expect(messageOf(() => solve({ a: '~1', b: '2', c: '3' }))).toContain('zu ungenau');
        // Gleiche Seiten schließen einen rechten Winkel an der Grundseite aus.
        expect(kindOf({ a: '1E-40', b: '~3', c: '~3' })).toBe('spitzwinklig, gleichschenklig');
    });
});

describe('Rechenweg im Dreieck', () => {
    const formulas = (result: TriangleResult, index = 0): string[] =>
        (result.triangles[index]?.steps ?? []).map(({ formula }) => toText(formula));

    it.each<readonly [Parts, AngleUnit, string]>([
        [{ a: '7', b: '7', α: '36' }, 'DEG', 'β = arcsin((b·sin(α))/a) = 36°'],
        [{ a: '5', b: '5', α: '40' }, 'GON', 'β = arcsin((b·sin(α))/a) = 40 gon'],
        [{ a: '5', b: '7', α: '40' }, 'DEG', 'β_1 = arcsin((b·sin(α))/a) ≈ 64.145274431°'],
        [{ a: '9', b: '8', α: '30' }, 'DEG', 'β = arcsin(4/9) ≈ 26.3877999612°'],
        [{ a: '4', b: '8', α: '30' }, 'DEG', 'β = arcsin(1) = 90°'],
    ])('schreibt zu %o in %s %s', (parts, unit, expected) => {
        expect(formulas(solve(parts, unit))).toContain(expected);
    });

    it('setzt nie ein ≈ in ein Argument', async () => {
        const length = fc.integer({ min: 1, max: 20 });
        await fc.assert(
            fc.property(length, length, fc.integer({ min: 1, max: 179 }), (a, b, α) => {
                const isPossible =
                    a > b || (α < 90 && a > b * Math.sin((α * Math.PI) / 180) + 0.01);
                fc.pre(isPossible);
                const { triangles } = solve({ a: String(a), b: String(b), α: String(α) });
                expect(triangles).toHaveLength(a >= b ? 1 : 2);
                for (const { steps } of triangles) {
                    for (const { formula } of steps) {
                        expect(toText(formula)).not.toMatch(/[(−+·/] ?≈/);
                    }
                }
            }),
            { numRuns: 40 },
        );
    });

    it('begründet, warum der stumpfe Winkel ausscheidet', () => {
        const step = (parts: Parts): string | undefined =>
            formulas(solve(parts)).find((formula) => formula.includes('≥'));
        expect(step({ a: '9', b: '8', α: '30' })).toBe('α + (180° − β) ≥ 180°');
        expect(step({ a: '5', b: '8', α: '30' })).toBeUndefined();
    });
});

/** Gleitkommaformeln, die von sich aus stabil sind; das Programm rechnet nach anderen Sätzen. */
describe('Vergleich über viele Größenordnungen', () => {
    const exactly = (value: number): Value => ({ value, exact: number(fromNumber(value)) });
    const size = fc
        .tuple(fc.double({ min: 1, max: 10, noNaN: true }), fc.integer({ min: -60, max: 60 }))
        .map(([mantissa, exponent]) => mantissa * 10 ** exponent);
    const expectClose = (actual: Value, expected: number): void => {
        expect(Math.abs(actual.value / expected - 1)).toBeLessThan(1e-13);
    };

    it('SWS: Halbwinkel und Arkustangens', async () => {
        /** Winkel von sehr spitz bis fast gestreckt; 3.1415 lässt noch Platz bis π. */
        const angle = fc.oneof(
            fc.double({ min: 0.01, max: 3.1415, noNaN: true }),
            fc.double({ min: -30, max: -2, noNaN: true }).map((exponent) => 10 ** exponent),
        );
        await fc.assert(
            fc.property(size, size, angle, (a, b, γ) => {
                const given = new Map<Part, Value>([
                    ['a', exactly(a)],
                    ['b', exactly(b)],
                    ['γ', exactly(γ)],
                ]);
                const { sides, angles, area, circumradius } = only(solveTriangle(given, 'RAD'));
                const half = Math.sin(γ / 2);
                const c = Math.hypot(a - b, 2 * Math.sqrt(a) * Math.sqrt(b) * half);
                expectClose(sides.c, c);
                expectClose(angles.α, Math.atan2(a * Math.sin(γ), b - a + 2 * a * half * half));
                expectClose(angles.β, Math.atan2(b * Math.sin(γ), a - b + 2 * b * half * half));
                expectClose(area, (a * b * Math.sin(γ)) / 2);
                expectClose(circumradius, c / Math.sin(γ) / 2);
            }),
            { numRuns: 150 },
        );
    });

    it('SSS: Winkel und Fläche nach Kahan', async () => {
        const share = fc.oneof(
            fc.double({ min: 0.001, max: 0.999, noNaN: true }),
            fc.double({ min: -12, max: -3, noNaN: true }).map((exponent) => 1 - 10 ** exponent),
        );
        await fc.assert(
            fc.property(size, size, share, (first, second, t) => {
                const [x, y] = [Math.max(first, second), Math.min(first, second)];
                const z = x - y + t * 2 * y;
                const [a = 0, b = 0, c = 0] = [x, y, z].sort((m, n) => n - m);
                fc.pre(c - (a - b) > 0);
                const given = new Map<Part, Value>([
                    ['a', exactly(a)],
                    ['b', exactly(b)],
                    ['c', exactly(c)],
                ]);
                const { angles, area } = only(solveTriangle(given, 'RAD'));
                // tan(γ/2) für den Winkel gegenüber der kürzesten Seite c
                const upper = (a - b + c) * (c - (a - b));
                const lower = (a + (b + c)) * (a - c + b);
                expectClose(angles.γ, 2 * Math.atan(Math.sqrt(upper) / Math.sqrt(lower)));
                const quarter = Math.sqrt(a + (b + c)) * Math.sqrt(c - (a - b));
                const rest = Math.sqrt(c + (a - b)) * Math.sqrt(a + (b - c));
                expectClose(area, (quarter * rest) / 4);
                const total = SIDES.reduce((sum, _, i) => sum + angles[ANGLES[i] ?? 'α'].value, 0);
                expect(total).toBeCloseTo(Math.PI, 14);
            }),
            { numRuns: 150 },
        );
    });
});

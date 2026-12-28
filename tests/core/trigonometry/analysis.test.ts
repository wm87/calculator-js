import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps } from '../../../src/core/budget.ts';
import { toLatex, toText } from '../../../src/core/calculus/notation.ts';
import type { Value } from '../../../src/core/calculus/value.ts';
import { CalculatorError } from '../../../src/core/errors.ts';
import type { AngleUnit } from '../../../src/core/expression/evaluator.ts';
import { parseExpression } from '../../../src/core/expression/parser.ts';
import { evaluateExactly, type Environment } from '../../../src/core/standard/exact.ts';
import type { Solution } from '../../../src/core/standard/solve.ts';
import { analyse, type Analysis } from '../../../src/core/trigonometry/analysis.ts';
import { convertAngle, describeAngle, writeAngle } from '../../../src/core/trigonometry/angle.ts';
import { createEntry, writeTitle } from '../../../src/core/trigonometry/entry.ts';
import { readTriangle } from '../../../src/core/trigonometry/given.ts';
import { writeLine, writeTriangle } from '../../../src/core/trigonometry/line.ts';
import { shortenAngle, shortenFunction } from '../../../src/core/trigonometry/overview.ts';
import { solutionsInTurn, writeSolutions } from '../../../src/core/trigonometry/solutions.ts';

const environmentOf = (unit: AngleUnit = 'DEG', ans: Value | null = null): Environment => ({
    angleUnit: unit,
    ans,
    variables: new Map(),
});
const read = (source: string, unit: AngleUnit = 'DEG'): Value =>
    evaluateExactly(parseExpression(source), environmentOf(unit));
const run = (source: string, unit: AngleUnit = 'DEG'): Analysis =>
    analyse(source, environmentOf(unit));
const headlineOf = ({ headline }: Analysis): string => headline.map(toText).join(' ');
const codeOf = (action: () => unknown): string => {
    try {
        action();
        return '';
    } catch (error) {
        return error instanceof CalculatorError ? error.code : String(error);
    }
};

describe('Ergebnis einer Eingabe', () => {
    it.each<readonly [source: string, unit: AngleUnit, headline: string, result: string]>([
        ['20+10', 'DEG', '30° = π/6 ≈ 0.523598775598', '30°'],
        ['100/3', 'DEG', '(100/3)° = (5·π)/27 ≈ 0.581776417331', '(100/3)° ≈ 33.3333333333°'],
        ['100', 'RAD', '100 = (18000/π)° ≈ 5729.57795131°', '100'],
        ['50', 'GON', '50 gon = 45°', '50 gon'],
        ['sin(30)', 'DEG', 'sin(30) = 0.5', '0.5'],
        ['sin(31)', 'DEG', 'sin(31) ≈ 0.51503807491', '≈ 0.51503807491'],
        ['sin(45)', 'DEG', 'sin(45) = √(2)/2 ≈ 0.707106781187', '√(2)/2 ≈ 0.707106781187'],
        ['tan(90)', 'DEG', 'tan(90) ist nicht definiert', 'nicht definiert'],
        ['sinh(0)+1', 'DEG', 'sinh(0) + 1 = 1', '1'],
        ['sin⁻¹(0.5)', 'DEG', 'arcsin(0.5) = 30°', '30°'],
        ['sin⁻¹(0.5)', 'RAD', 'arcsin(0.5) = π/6 ≈ 0.523598775598', 'π/6 ≈ 0.523598775598'],
        ['tan(x) = 1', 'DEG', 'tan(x) = 1: x = 45° + k·180°', 'x = 45° + k·180°'],
        ['tanh(x) = 1/2', 'DEG', '', 'x = ln(3)/2 ≈ 0.549306144334'],
        ['x² = 4', 'DEG', '', 'x_1 = −2, x_2 = 2'],
    ])('trennt bei %s (%s) das Ergebnis von der Kopfzeile', (source, unit, headline, result) => {
        const analysis = run(source, unit);
        expect(toText(analysis.result)).toBe(result);
        if (headline !== '') expect(headlineOf(analysis)).toBe(headline);
    });

    it('nennt zu einer Umkehrfunktion die Gleichung, zu der alle Lösungen gehören', () => {
        const { equation, answer, value, steps } = run('sin⁻¹(0.5)');
        expect(equation && toText(equation)).toBe('sin(x) = 0.5');
        expect(answer && toText(writeSolutions(answer))).toBe(
            'x_1 = 30° + k·360°, x_2 = 150° + k·360°',
        );
        expect(value?.value).toBe(30);
        expect(steps.map(({ rule, formula }) => `${rule}: ${toText(formula)}`).slice(0, 3)).toEqual(
            [
                'Die Umkehrfunktion liefert den Hauptwert: arcsin(0.5) = 30°',
                'Alle Winkel mit diesem Funktionswert lösen die Gleichung: sin(x) = 0.5',
                'Die Gleichung wiederholt sich mit der Periode p: p = 360°',
            ],
        );
        expect(run('tan(x) = 1').equation).toBeNull();
    });

    it.each<readonly [source: string, angle: number, name: string | null]>([
        // Nur diese vier von zwölf gefundenen Lösungen stehen in der Kopfzeile.
        ['x·sin(x) = 1', 7.58045350842, 'x_7'],
        // Von den beiden innersten ist −5.356° als Gleitkommazahl die kleinere.
        ['x·sin(x) = 1/2', 5.35627293549, 'x_7'],
        ['x·sin(x) = 0', 0, 'x_6'],
        // Eine vollständige Liste beginnt mit ihrer ersten Lösung.
        ['sin(x) = 1/2', 30, 'x_1'],
        ['tan(x) = 1', 45, null],
    ])(
        'zeigt von den Lösungen zu %s eine, die auch in der Kopfzeile steht',
        (source, angle, name) => {
            const { report, shownName, headline } = run(source);
            expect(report?.angle.value).toBeCloseTo(angle, 9);
            expect(shownName && toText(shownName)).toBe(name);
            if (name !== null) expect(headline.map(toText).join(' ')).toContain(`${name} `);
        },
    );

    it('unterscheidet eine Polstelle von Rechnungen, die an etwas anderem scheitern', () => {
        const pole = run('tan(90)');
        expect([pole.value, pole.name, pole.report?.quadrant]).toEqual([null, 'tan', null]);
        expect(pole.problem).toContain('nicht definiert');
        expect(codeOf(() => run('sin(30)+Ans'))).toBe('ans-unavailable');
        expect(codeOf(() => run('sin(30)·e^(e^30)'))).toBe('overflow');
        expect(codeOf(() => run('cos(x)'))).toBe('input');
        expect(codeOf(() => run('sin('))).toBe('incomplete');
    });

    it('schreibt nie „Infinity“, auch wenn eine Zahl nicht mehr hinzuschreiben ist', () => {
        const huge = run('10^9000·10^9000·10^9000·10^9000');
        expect(headlineOf(huge)).toBe('1·10^36000°');
        expect(toText(huge.result)).toBe('1·10^36000°');
    });

    it('rechnet die Reihe einer Integralfunktion nicht für jeden Funktionswert neu', () => {
        const value = read('Ei(1003)·Ei(1004)');
        const before = spentSteps();
        describeAngle(value, 'DEG');
        // Ein Schritt ist rund eine Mikrosekunde; jedes Mal von vorn wären es fast zwei Millionen.
        expect(spentSteps() - before).toBeLessThan(400_000);
    });
});

describe('Zeile zum Kopieren', () => {
    it.each<readonly [source: string, unit: AngleUnit, ans: string | null, line: string]>([
        ['20+10', 'DEG', null, '30° = π/6 ≈ 0.523598775598 (DEG)'],
        ['100', 'RAD', null, '100 = (18000/π)° ≈ 5729.57795131° (RAD)'],
        ['sin(31)', 'DEG', null, 'sin(31) ≈ 0.51503807491 (DEG)'],
        ['tan(100)', 'GON', null, 'tan(100) ist nicht definiert (GON)'],
        ['sin⁻¹(0.5)', 'DEG', null, 'arcsin(0.5) = 30° (DEG)'],
        ['sinh(1)', 'DEG', null, 'sinh(1) ≈ 1.17520119364 (DEG)'],
        ['sin(Ans)', 'DEG', '30', 'sin(Ans) = 0.5 (DEG, Ans = 30)'],
        ['sin(x) = Ans', 'DEG', '1', 'sin(x) = Ans: x = 90° + k·360° (DEG, Ans = 1)'],
        ['Ans²', 'DEG', '-30', '900° = 5·π ≈ 15.7079632679 (DEG)'],
        ['sin(5x) = 1/2', 'DEG', null, 'sin(5·x) = 1/2: x_1 = 6° + k·72°, x_2 = 30° + k·72° (DEG)'],
        ['tan(7x) = 0', 'DEG', null, 'tan(7·x) = 0: x = 0° + k·(180/7)° (DEG)'],
    ])('nennt zu %s in %s mit ANS = %s alles, wovon es abhängt', (source, unit, ans, line) => {
        const value = ans === null ? null : read(ans, unit);
        const analysis = analyse(source, environmentOf(unit, value));
        expect(toText(writeLine(analysis, value))).toBe(line);
    });

    it('enthält auch die Lösungen, für die in der Kopfzeile kein Platz ist', () => {
        const analysis = run('x·sin(x) = 1/2', 'RAD');
        expect(headlineOf(analysis)).toMatch(/und \d+ weitere/);
        const line = toText(writeLine(analysis, null));
        expect(line).not.toMatch(/und \d+ weitere/);
        for (const [index] of (analysis.answer?.solution.values ?? []).entries()) {
            expect(line).toContain(`x_${index + 1} `);
        }
    });

    it.each(['1', '√2', '-1/3', 'π/7', 'π²', 'ln(3)', '1+√2'])(
        'schreibt %s rad so in Grad, dass die Eingabe wieder diesen Winkel liest',
        (source) => {
            const angle = read(source, 'RAD');
            const written = toText(writeAngle(convertAngle(angle, 'RAD', 'DEG'), 'DEG'));
            expect(written).toContain('°');
            expect(read(written, 'RAD').value).toBeCloseTo(angle.value, 12);
        },
    );

    it('setzt das Gradzeichen in LaTeX hoch', () => {
        const latexOf = (source: string, unit: AngleUnit): string =>
            toLatex(writeLine(run(source, unit), null));
        // Zwei Hochstellungen hintereinander sind in LaTeX ein Fehler.
        expect(latexOf('sin⁻¹(10^-9)', 'DEG')).toContain('\\cdot 10^{-8}{}^{\\circ}');
        expect(latexOf('π²', 'DEG')).toMatch(/^\\pi\^\{2\}\{\}\^\{\\circ\} = /);
        expect(latexOf('tan(x) = 1', 'DEG')).toBe(
            '\\tan\\left(x\\right) = 1\\text{: }x = 45^{\\circ} + k \\cdot 180^{\\circ}\\text{ (DEG)}',
        );
        expect(latexOf('sin⁻¹(1)', 'GON')).toBe(
            '\\arcsin\\left(1\\right) = 100\\text{ gon}\\text{ (GON)}',
        );
    });

    it('nennt von einem Dreieck Seiten und Winkel', () => {
        const parts = [
            ['a', '3'],
            ['b', '4'],
            ['c', '5'],
        ] as const;
        const [triangle] = readTriangle(parts, environmentOf()).triangles;
        if (triangle === undefined) throw new Error('kein Dreieck');
        expect(toText(writeTriangle(triangle, 'DEG'))).toBe(
            'a = 3, b = 4, c = 5, α ≈ 36.8698976458°, β ≈ 53.1301023542°, γ = 90° (DEG)',
        );
        expect(toLatex(writeTriangle(triangle, 'DEG'))).toMatch(
            /^a = 3, b = 4, c = 5, \\alpha \\approx 36\.8698976458\^\{\\circ\}, .* = 90\^\{\\circ\}\\text\{ \(DEG\)\}$/,
        );
    });
});

describe('Kurze Zahlen neben dem Einheitskreis', () => {
    it.each<readonly [source: string, unit: AngleUnit, expected: string]>([
        ['30', 'DEG', '30°'],
        ['400', 'DEG', '40°'],
        ['arcsin(1/3)', 'DEG', '≈ 19.471°'],
        ['arcsin(1/3)', 'RAD', '≈ 0.33984'],
        ['arcsin(1/3)', 'GON', '≈ 21.635 gon'],
        ['30°15′20″', 'DEG', '≈ 30.256°'],
        ['359.876544', 'DEG', '359.876544°'],
        ['359.8765432', 'DEG', '≈ 359.88°'],
        ['100·√3', 'DEG', '≈ 173.21°'],
        ['5π/6', 'RAD', '(5·π)/6'],
        ['30', 'RAD', '30 − 8·π'],
        ['π+1/1000000000', 'RAD', '≈ 3.1416'],
        ['1E-9', 'DEG', '1·10^(−9)°'],
        ['1.234567E-9', 'DEG', '≈ 1.23·10⁻⁹°'],
        ['0.01471671', 'DEG', '0.01471671°'],
        // „gon“ nimmt der Zahl Platz weg.
        ['0.0147167', 'GON', '≈ 0.0147 gon'],
        ['400.0000193892808', 'GON', '≈ 1.9·10⁻⁵ gon'],
        ['0.00000000002138', 'GON', '≈ 2·10⁻¹¹ gon'],
        ['1/3', 'GON', '≈ 0.3333 gon'],
        // Über fünf Ziffern gerundet hieße es 1.75.
        ['1.7449996E-9', 'DEG', '≈ 1.74·10⁻⁹°'],
    ])('schreibt den Winkel %s (%s) als %s', (source, unit, expected) => {
        const { principal } = describeAngle(read(source, unit), unit);
        expect(toText(shortenAngle(principal, unit))).toBe(expected);
    });

    it.each<readonly [source: string, unit: AngleUnit, sin: string, tan: string]>([
        ['30', 'DEG', '0.5', '√(3)/3 [≈ 0.57735]'],
        ['90', 'DEG', '1', 'nicht definiert'],
        ['200', 'DEG', '≈ −0.34202', '≈ 0.36397'],
        // Kleine und große Werte als Zehnerpotenz; ein e hieße hier Eulersche Zahl.
        ['0.00001', 'DEG', '≈ 1.75·10⁻⁷', '≈ 1.75·10⁻⁷'],
        ['179.99999', 'DEG', '≈ 1.75·10⁻⁷', '≈ −1.75·10⁻⁷'],
        ['π+10^-9', 'RAD', '≈ −1·10⁻⁹', '≈ 1·10⁻⁹'],
        ['90.0000000000001', 'DEG', '≈ 1', '≈ −5.73·10¹⁴'],
        // Für Gleitkommazahlen wären diese Werte null und unendlich.
        ['90+10^-400', 'DEG', '≈ 1', '≈ −5.73·10⁴⁰¹'],
        ['10^-400', 'DEG', '≈ 1.75·10⁻⁴⁰²', '≈ 1.75·10⁻⁴⁰²'],
    ])('schreibt die Funktionswerte zu %s (%s) kurz', (source, unit, sin, tan) => {
        const { functions } = describeAngle(read(source, unit), unit);
        const [first, second] = [functions.sin, functions.tan].map((value) => {
            const { main, approximation } = shortenFunction(value);
            return approximation === null
                ? toText(main)
                : `${toText(main)} [${toText(approximation)}]`;
        });
        expect([first, second]).toEqual([sin, tan]);
    });
});

describe('Lösungen im Einheitskreis', () => {
    const placesOf = (source: string, unit: AngleUnit = 'DEG'): number[] => {
        const { answer } = run(source, unit);
        if (answer === null) throw new Error(`keine Gleichung: ${source}`);
        return [...solutionsInTurn(answer.solution, unit)].sort((a, b) => a - b);
    };
    const roots = (source: string): ((x: number) => number) => {
        const [left = '', right = ''] = source
            .split(' = ')
            .map((side) => side.replaceAll('x', '(X)'));
        return (x) =>
            read(left.replaceAll('X', x.toFixed(9))).value -
            read(right.replaceAll('X', String(x))).value;
    };

    it.each<readonly [source: string, places: readonly number[]]>([
        ['sin(x) = 1/2', [30, 150]],
        ['tan(x) = 1', [45, 225]],
        ['sin(3x) = 1', [30, 150, 270]],
        // Perioden, die nicht in einer Umdrehung aufgehen
        ['sin(1.2x) = 0', [0, 150, 300]],
        ['tan(0.7x) = 1', [450 / 7, 2250 / 7]],
        ['cos(1.1x) = 1', [0, 3600 / 11]],
        ['cos(2.5x) = -1', [72, 216]],
    ])('zeigt zu %s jede Lösung von 0° bis unter 360°', (source, places) => {
        const shown = placesOf(source);
        expect(shown).toHaveLength(places.length);
        const difference = roots(source);
        for (const [index, place] of places.entries()) {
            expect(shown[index]).toBeCloseTo(place, 5);
            expect(difference(shown[index] ?? NaN)).toBeCloseTo(0, 5);
        }
    });

    it.each<readonly [source: string, places: readonly number[]]>([
        // Der Schenkel zu x = 360° liegt bei 0°, der zu x ≈ 1002.5° bei 282.5°.
        ['sin(x/4) = 1', [0]],
        ['cos(x/3) = 0.9', [77.5258, 282.4742]],
        ['x·sin(x) = 0', [0, 180]],
        // Hier beginnen die Lösungen erst bei 585°.
        ['tan(x)+0·ln(x-500) = 1', [45, 225]],
    ])('zeigt zu %s die Lage der genannten Lösungen', (source, places) => {
        expect(placesOf(source).map((place) => Number(place.toFixed(4)))).toEqual(places);
    });

    // Reste mit ganzen Zahlen und mit π und √2 auf 60 Stellen nachgerechnet
    it.each<readonly [source: string, unit: AngleUnit, places: readonly number[]]>([
        ['x − 10^17 = 0', 'DEG', [280]],
        ['x − 10^19 = 0', 'DEG', [280]],
        ['x − 3·10^22 = 0', 'DEG', [120]],
        ['x − 10^16 = 0', 'RAD', [128.767982]],
        ['x + 1 = 10^309', 'DEG', [279]],
        ['x − 10^400 = 0', 'DEG', [280]],
        ['x + 200! = 3', 'DEG', [3]],
        ['x² = 2·10^40', 'DEG', [40.168872, 319.831128]],
    ])('zeigt %s (%s) auch weit außen an seinem Platz', (source, unit, places) => {
        expect(placesOf(source, unit)).toEqual(places);
    });

    it('zeigt den Punkt dort, wohin der Zeiger weist', async () => {
        const exponents = fc.integer({ min: 0, max: 330 });
        await fc.assert(
            fc.property(fc.integer({ min: 1, max: 999 }), exponents, (factor, exponent) => {
                const { answer, report } = run(`x − ${factor}·10^${exponent} = 0`, 'DEG');
                const expected = (BigInt(factor) * 10n ** BigInt(exponent)) % 360n;
                expect(report?.principal.value).toBe(Number(expected));
                expect(answer && solutionsInTurn(answer.solution, 'DEG')).toEqual([
                    Number(expected),
                ]);
            }),
            { numRuns: 60 },
        );
    });

    it('zeichnet keinen Punkt, wo sein Platz nicht feststeht', () => {
        const solutionOf = (value: number): Solution => ({
            unknown: 'x',
            values: [{ value, exact: null }],
            period: null,
            isIdentity: false,
            isComplete: true,
            hasMore: false,
            conditions: [],
        });
        expect(solutionsInTurn(solutionOf(3.6e12 + 90), 'DEG')).toEqual([90]);
        expect(solutionsInTurn(solutionOf(1e17), 'DEG')).toEqual([]);
        expect(solutionsInTurn(solutionOf(Infinity), 'DEG')).toEqual([]);
    });

    it('füllt den Kreis bei sehr kurzen Perioden nicht mit Punkten', () => {
        expect(placesOf('sin(12x) = 0')).toHaveLength(24);
        expect(placesOf('sin(13x) = 0')).toEqual([]);
    });
});

describe('Verlauf', () => {
    const entryOf = (
        source: string,
        ans: string | null,
        unit: AngleUnit = 'DEG',
    ): ReturnType<typeof createEntry> => {
        const environment = environmentOf(unit, ans === null ? null : read(ans, unit));
        return createEntry(analyse(source, environment), environment);
    };

    it.each<readonly [source: string, ans: string | null, title: string, result: string]>([
        ['20+10', null, '20+10  (DEG)', '30°'],
        ['Ans²', '1/3', '(1/3)²  (DEG)', '(1/9)° ≈ 0.111111111111°'],
        ['Ans^2', '-30', '(-30)^2  (DEG)', '900°'],
        ['cos(Ans)', '100·√3', 'cos((100·√(3)))  (DEG)', '≈ −0.992976003785'],
        // 2^100 mod 360 = 16; mit zwölf Ziffern wäre es 200.
        ['sin(Ans)', '2^100', 'sin((1267650600228229401496703205376))  (DEG)', '≈ 0.275637355817'],
        ['sin(Ans)', '12345.678901234', 'sin((12345.678901234))  (DEG)', '≈ 0.962791327855'],
        // Lässt sich ANS nicht genau hinschreiben, steht sein Wert daneben.
        ['sin(Ans)', 'sin(31)', 'sin(Ans)  (DEG, Ans ≈ 0.51503807491)', '≈ 0.00898898912131'],
        ['cos(Ans)', '50!', 'cos(Ans)  (DEG, Ans ≈ 3.04140932017·10^64)', '1'],
    ])('hält %s mit ANS = %s fest', (source, ans, title, result) => {
        const entry = entryOf(source, ans);
        expect(writeTitle(entry)).toBe(title);
        expect(toText(entry.result)).toBe(result);
    });

    it.each([
        ['sin(Ans)', '2^100'],
        ['Ans mod 360', '2^100'],
        ['(Ans-1/3)·10^20', '1/3+10^-20'],
        ['tan(Ans)', '90-√2·10^-9'],
        ['cos(Ans)', '50!'],
        ['sin(x) = Ans', 'arsinh(0.5)'],
        ['sin^Ans(0.5)', '-1'],
        ['Ans', 'e^π'],
        ['arctan(Ans)', '-1/7'],
    ])('ergibt %s mit ANS = %s beim Wiederöffnen dasselbe', (source, ans) => {
        for (const unit of ['DEG', 'RAD', 'GON'] as const) {
            const entry = entryOf(source, ans, unit);
            const again = analyse(entry.source, environmentOf(entry.unit, entry.ans));
            expect(toText(again.result), unit).toBe(toText(entry.result));
        }
    });
});

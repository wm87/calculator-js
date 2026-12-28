import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { findAntiderivative } from '../../../src/core/calculus/integrate.ts';
import { formatTerm, toText } from '../../../src/core/calculus/notation.ts';
import { reportAntiderivative, reportIntegral } from '../../../src/core/calculus/reports.ts';
import { term } from './arbitrary.ts';
import { TABLE } from './integral-table.ts';
import {
    evaluateBrackets,
    findErrors,
    integrate,
    splitLine,
    valueAt,
    type Line,
} from './step-oracle.ts';

/** Rechenweg als Textzeilen; `null`, wenn es keine Stammfunktion gibt */
function linesOf(source: string): readonly string[] | null {
    const result = findAntiderivative(term(source));
    return result.type === 'found'
        ? result.antiderivative.steps.map(({ formula }) => toText(formula))
        : null;
}

/** Was an einem Rechenweg nicht stimmt; im Idealfall nichts */
function findFlaws(source: string): readonly string[] {
    const lines = linesOf(source);
    if (lines === null) return [];
    const flaws: string[] = [];
    const parsed = lines.map(splitLine);
    for (const [index, line] of lines.entries()) {
        const errors = findErrors(line);
        if (errors === null) flaws.push(`nirgends auswertbar: ${line}`);
        else if (errors.length > 0) flaws.push(`falsch: ${line} (${errors[0] ?? ''})`);
        const { left, right, announced }: Line = parsed[index] ?? splitLine(line);
        if (left === right) flaws.push(`Leerschritt: ${line}`);
        for (const integral of announced) {
            const isSolved = parsed.slice(index + 1).some((later) => later.left === integral);
            if (!isSolved) flaws.push(`nie gelöst: ${integral} aus ${line}`);
        }
    }
    const integrand = term(source);
    const body = formatTerm(integrand);
    const start = integrand.type === 'sum' ? `∫ (${body}) dx` : `∫ ${body} dx`;
    if (parsed[0]?.left !== start) flaws.push(`beginnt nicht mit ${start}`);
    const { result } = reportAntiderivative(source, null);
    const [, antiderivative = ''] = toText(result).split(' dx = ');
    const last = lines.at(-1)?.replace(/ \+ C$/u, '');
    const end = antiderivative.replace(/ \+ C$/u, '');
    if (last?.endsWith(` = ${end}`) !== true) flaws.push(`endet nicht mit ${end}`);
    return flaws;
}

describe('Auswerter für Rechenwege', () => {
    it.each([
        '∫ e^(−|x|) dx = ∫ e^(−u) du  mit  u = |x|',
        '∫ 1/(|2·x − 1| + 1) dx = (2·x − 1)/|2·x − 1|·∫ 1/(u + 1) du  mit  u = |2·x − 1|',
        '∫ cos(x)·sin(x) dx = ∫ u du  mit  u = cos(x)',
        '∫ x^2 dx = x^3/2',
        '∫ x·ln(x) dx = (x^2·ln(x))/2 + ∫ x/2 dx  mit  g′ = x,  g = x^2/2',
        '∫ x·ln(x) dx = (x^2·ln(x))/2 − ∫ x/2 dx  mit  g′ = x,  g = x^2',
    ])('erkennt %s als falsch', (line) => {
        expect(findErrors(line)).not.toEqual([]);
    });

    it.each([
        '∫ e^(−|x|) dx = x/|x|·∫ e^(−u) du  mit  u = |x|',
        '∫ x·ln(x) dx = (x^2·ln(x))/2 − ∫ x/2 dx  mit  g′ = x,  g = x^2/2',
        '∫ sin(x)/x dx = Si(x)',
    ])('bestätigt %s', (line) => {
        expect(findErrors(line)).toEqual([]);
    });
});

describe('Rechenweg der Stammfunktionen', () => {
    describe.each(Object.entries(TABLE))('%s', (_, sources) => {
        it.each(sources)('∫ %s dx', (source) => {
            expect(findFlaws(source)).toEqual([]);
        });
    });

    it.each([
        'x²+1/x',
        'x+1/x²',
        '3x',
        '-x',
        'sin(x)·cos(x)',
        '(x²-1)/(x-1)',
        '1/(x²+4x+4)',
        'cot(x)',
        'x²+√x-1/x',
        '1/(x-1)-1/(x+1)',
        'x-sin(x)',
        'e^(-|2x-1|)',
        '1/(1+|2x-1|)',
        '1/(4+|3-x|)',
        'arctan|x|',
        'e^|x|',
        'x²·e^x/(x+1)',
        'e^x/(x+1)²',
        'x·e^x·ln(x)',
        'x·arctan(x)²',
        '1/(sin(x)²·cos(x)²)',
        '1/(3+2cos(x)+2sin(x))',
        '(3x³+√2-1)·e^((√2+1)x³)',
        '(x+1/x)·x',
        '((x+1)^5-1)/x',
        // Vielfache von |ax + b|, in denen auch x selbst vorkommt
        'x·|x|',
        'x²·|x|',
        'x·|2x-1|',
        '|x|·sin(x)',
        '|x|·cos(x)',
        'x/(1+|x|)',
        '|x|/(x²+1)',
        '|x|+x/|x|',
        '(x²-1)/|x-1|',
        '(3x+1)/|2x-1|',
        'e^x·|x|',
        '|x|·|x-1|',
        // Der Betrag fällt weg, wo der Integrand nur auf einer Seite des Knicks definiert ist.
        'ln(-x)/|x|',
        '√(3x-1)·|x|',
        '√(1-x)·|x-2|',
        // Reduktionsformeln
        'tan(x)^4',
        'cos(x)³/sin(x)³',
        '1/tan(x)³',
        'tanh(x)^5',
        'cosh(x)³/sinh(x)³',
        '1/tanh(2x)^4',
        '1/cos(x)^5',
        '1/sin(2x+1)³',
        '1/cosh(x)^5',
        '1/sinh(x)^4',
        // Logarithmen mit linearem Argument
        '(x+1)·ln(x+1)',
        'x·ln(2x+1)²',
        '|x+1|·ln(-2x-2)',
        '(x²-x)·ln(3-x)',
        // Ansatz für Wurzeln aus quadratischen Termen
        'x²·√(x²+1)',
        '(3-2x)/√(3-x²)',
        'x²/(x²+1)^(3/2)',
        '-√(x²-1)',
        // Wurzeln aus Quadraten
        '1/(x·√(x²-4x+4))',
        'x²/√(3x²-6x+3)',
        '√(e^(2x)-2e^x+1)',
        // Ausmultiplizierte Winkelfunktionen
        '(1+cos(x))³',
        '(sin(x)-cos(x))²',
        '(1+cos(x))·(1-sin(x))',
        // Lineare Nenner mit irrationalen Nullstellen
        '1/((x-√2)(x-√3))',
        '(2x+1)/((x-π)(3x+√5))',
    ])('∫ %s dx, einzeln gemeldet', (source) => {
        expect(linesOf(source)).not.toBeNull();
        expect(findFlaws(source)).toEqual([]);
    });

    it('stimmt für zufällige Produkte und Quotienten', async () => {
        const polynomial = fc.constantFrom('1', 'x', 'x+1', 'x²', '2x-1', 'x²+1', 'x²-1', 'x³');
        const other = fc.constantFrom(
            'e^x',
            'e^(-x)',
            'sin(x)',
            'cos(2x)',
            'ln(x)',
            '√x',
            '√(x+1)',
            'arctan(x)',
            'tan(x)',
            '|x|',
            '1/(x+2)',
            '1/(x²+x+1)',
        );
        await fc.assert(
            fc.property(polynomial, polynomial, other, (p, q, f) => {
                expect(findFlaws(`(${p})·(${f})/(${q})`)).toEqual([]);
                expect(findFlaws(`(${f})-(${p})/(${q})`)).toEqual([]);
            }),
            { numRuns: 60 },
        );
    });

    it.each([
        ['x²+1/x', ['Summenregel', 'Potenzregel', 'Grundintegral', 'Zusammenfassen']],
        ['(x²-1)/(x-1)', ['Kürzen', 'Potenzregel']],
        ['3x', ['Potenzregel']],
        ['x/(x²-1)', ['Zähler als Vielfaches der Ableitung des Nenners']],
        ['(1+cos(x))²', ['Ausmultiplizieren', 'Summenregel', 'Additionstheoreme']],
        ['(x²+1)²', ['Ausmultiplizieren', 'Potenzregel']],
        ['x·(x²+1)', ['Ausmultiplizieren', 'Potenzregel']],
        ['x³-2x', ['Potenzregel']],
        ['|x|+x/|x|', ['Summenregel', 'Grundintegral', 'Grundintegral', 'Zusammenfassen']],
        ['(x²+x)/|x|', ['Fallunterscheidung nach dem Vorzeichen', 'Potenzregel', 'Zusammenfassen']],
        ['tanh(x)²', ['Reduktionsformel', 'Potenzregel', 'Zusammenfassen']],
        ['tan(x)³', ['Reduktionsformel', 'Grundintegral', 'Zusammenfassen']],
        [
            'x²·√(x²+1)',
            [
                'Ansatz „Polynom mal Wurzel“ mit Koeffizientenvergleich',
                'Wurzel aus einem quadratischen Term',
                'Zusammenfassen',
            ],
        ],
        [
            'x²/(x²+1)^(3/2)',
            [
                'Ansatz „Polynom durch Wurzel“ mit Koeffizientenvergleich',
                'Wurzel aus einem quadratischen Term',
            ],
        ],
        ['1/√(x²+1)', ['Wurzel aus einem quadratischen Term']],
        ['√(x²-4x+4)', ['Quadrat unter der Wurzel', 'Grundintegral mit linearem Inneren']],
        ['e^x/(x²-1)', ['Partialbruchzerlegung', 'Integralfunktion', 'Integralfunktion']],
        ['x·cos(x)/(x+1)', ['Polynomdivision', 'Grundintegral', 'Integralfunktion']],
        ['(1-2x³)/(x³+x+1)²', ['Faktorregel', 'Hermite-Reduktion']],
        [
            '1/(2+cos(x))',
            [
                'Weierstraß-Substitution',
                'Faktorregel',
                'Quadratischer Nenner',
                'Rücksubstitution',
                'Stetig fortsetzen: Zwischen den Polen des Tangens ändert sich nur C',
            ],
        ],
    ])('∫ %s dx nennt die Regeln %j', (source, expected) => {
        const rules = reportAntiderivative(source, null).steps.map(({ rule }) => rule);
        expect(rules.slice(0, expected.length)).toEqual(expected);
    });

    it.each([
        ['1/(x·ln(x))', 'u = ln(x)'],
        ['1/(x·ln(x)²)', 'u = ln(x)'],
        ['cot(x)', 'u = sin(x)'],
        ['cos(x)/√(sin(x))', 'u = sin(x)'],
        ['x/√(1-x²)', 'u = 1 − x^2'],
        ['x·√(x²+1)', 'u = x^2 + 1'],
        ['1/(arctan(x)·(1+x²))', 'u = arctan(x)'],
        ['x·(x²+1)^20', 'u = x^2 + 1'],
        ['x·(x+1)^20', 'u = x + 1'],
        ['x·(x²+1)^30', 'u = x^2 + 1'],
        ['ln(x+1)/√(x+1)', 'u = x + 1'],
        ['ln(x+1)²/(x+1)', 'u = ln(x + 1)'],
        ['sin(ln(x+1))', 'u = ln(x + 1)'],
        ['1/(1+e^(-x))', 'u = e^x'],
        // Hier ist der Kehrwert die einfachste Wahl.
        ['e^(1/x)/x²', 'u = 1/x'],
        ['sin(1/x)/x²', 'u = 1/x'],
    ])('∫ %s dx substituiert %s', (source, expected) => {
        const [first = ''] = linesOf(source) ?? [];
        expect(first.split('  mit  ')[1]).toBe(expected);
    });
});

describe('Hauptsatz im Rechenweg bestimmter Integrale', () => {
    it.each([
        ['x²', '0', '1'],
        ['1/(2+cos(x))', '0', '2π'],
        ['1/(1+sin²(x))', '0', 'π'],
        // F springt bei π, 3π und 5π.
        ['1/(3+2cos(x)+2sin(x))', '0', '2π'],
        ['1/(3+2cos(x)+2sin(x))', '2π', '0'],
        ['1/(3+2cos(x)+2sin(x))', '1', '20'],
        // F ist an der unteren Grenze nicht definiert.
        ['e^(-|x|)', '0', '1'],
        ['1/(1+|x-1|)', '1', '2'],
        ['e^(-|x|)', '-1', '2'],
        ['x·e^(-x)', '3', '1'],
        ['1/(x^4+1)²', '-2', '3'],
        ['(1-2x³)/(x³+x+1)²', '0', '4'],
    ])('∫ %s von %s bis %s', (source, from, to) => {
        const report = reportIntegral(source, from, to, null);
        const last = toText(report.steps.at(-1)?.formula ?? { type: 'text', text: '' });
        const [, evaluation = '', written = ''] = / dx = (\[.*\]_.*?) = (.*)$/u.exec(last) ?? [];
        const [a = NaN, b = NaN] = [from, to].map((bound) =>
            valueAt(bound.replace(/(\d)π/u, '$1·π').replace('-', '−'), 0),
        );
        const expected = integrate(formatTerm(term(source)), a, b);
        expect(evaluateBrackets(evaluation)).toBeCloseTo(expected, 6);
        expect(valueAt(written, 0)).toBeCloseTo(expected, 6);
        expect(report.value?.value).toBeCloseTo(expected, 9);
    });
});

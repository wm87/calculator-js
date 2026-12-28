import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    isSameFormula,
    operator,
    row,
    toLatex,
    toText,
    type Notation,
} from '../../../src/core/calculus/notation.ts';
import { fraction, integer, squareRoot } from '../../../src/core/calculus/term.ts';
import { fromTerm, type Value } from '../../../src/core/calculus/value.ts';
import { CalculatorError } from '../../../src/core/errors.ts';
import { parseExpression } from '../../../src/core/expression/parser.ts';
import { evaluateExactly, type Environment } from '../../../src/core/standard/exact.ts';
import {
    chain,
    describe as detailsOf,
    present,
    writeExactly,
} from '../../../src/core/standard/result.ts';
import { explain } from '../../../src/core/standard/steps.ts';
import { writeExpression } from '../../../src/core/standard/write.ts';
import { readLatex } from '../latex-reader.ts';

const VARIABLES: ReadonlyMap<string, Value> = new Map([
    ['a', fromTerm(integer(3))],
    ['h', fromTerm(integer(5))],
    ['r', fromTerm(integer(2))],
    ['w', fromTerm(squareRoot(integer(18)))],
    ['x', fromTerm(integer(-3))],
    ['y', { value: 0.7071, exact: null }],
]);
const ENVIRONMENT: Environment = {
    angleUnit: 'DEG',
    ans: fromTerm(fraction(1, 3)),
    variables: VARIABLES,
};

const calculate = (source: string, environment = ENVIRONMENT): Value =>
    evaluateExactly(parseExpression(source), environment);
const formulaOf = (source: string): Notation => writeExpression(parseExpression(source));

/** Das führende ≈ sagt nur, dass die Zeile gerundet ist. */
const readable = (text: string): string => text.replace(/^≈ /, '');

/** Kopierte Zeile, wie sie die Details weitergeben */
function lineOf(source: string): Notation {
    const { main, approximation } = present(calculate(source));
    const line = chain(formulaOf(source), main);
    return approximation === null ? line : row(line, operator(' ≈ '), approximation);
}

function stepsOf(source: string): string[] {
    return explain(parseExpression(source), ENVIRONMENT).map(({ formula }) =>
        toText(chain(row(), formula)).trim(),
    );
}

describe('Formel und Ergebnis bedeuten dasselbe', () => {
    it.each([
        ['5÷2E3', '5 ÷ (2·10^3)', '5 \\div \\left(2 \\cdot 10^{3}\\right)'],
        ['2E3÷5', '2·10^3 ÷ 5', '2 \\cdot 10^{3} \\div 5'],
        ['3×2E3', '3 × 2·10^3', '3 \\times 2 \\cdot 10^{3}'],
        ['2E3²', '(2·10^3)^2', '\\left(2 \\cdot 10^{3}\\right)^{2}'],
        ['7E-2^3', '(7·10^(−2))^3', '\\left(7 \\cdot 10^{-2}\\right)^{3}'],
        ['7 mod 2E1', '7 mod (2·10^1)', '7 \\bmod \\left(2 \\cdot 10^{1}\\right)'],
        [
            '2E1 nCr 1E0',
            '(2·10^1) nCr (1·10^0)',
            '\\left(2 \\cdot 10^{1}\\right) \\mathbin{\\mathrm{nCr}} \\left(1 \\cdot 10^{0}\\right)',
        ],
        ['5 nPr 2', '5 nPr 2', '5 \\mathbin{\\mathrm{nPr}} 2'],
        ['exp(3)²', '(e^3)^2', '\\left(\\mathrm{e}^{3}\\right)^{2}'],
        ['2²^3', '(2^2)^3', '\\left(2^{2}\\right)^{3}'],
        ['3²²', '3^22', '3^{22}'],
        ['8²^−1', '(8^2)^(−1)', '\\left(8^{2}\\right)^{-1}'],
        ['5²%', '(5^2)%', '\\left(5^{2}\\right)\\%'],
        ['3²!', '(3^2)!', '\\left(3^{2}\\right)!'],
        ['3!!', '(3!)!', '\\left(3!\\right)!'],
        ['30°²', '(30°)^2', '\\left(30^{\\circ}\\right)^{2}'],
        ['4×−3', '4 × (−3)', '4 \\times \\left(-3\\right)'],
        ['−4×3', '−4 × 3', '-4 \\times 3'],
        ['5−−4×3', '5 − (−4) × 3', '5 - \\left(-4\\right) \\times 3'],
        ['12.5%×8', '12.5% × 8', '12.5\\% \\times 8'],
        ['∛8²', '∛(8)^2', '\\sqrt[3]{8}^{2}'],
        ['∛(−8)', '∛(−8)', '\\sqrt[3]{-8}'],
        ['∛(∛512)', '∛(∛(512))', '\\sqrt[3]{\\sqrt[3]{512}}'],
        ['∛(sin(90)²)', '∛(sin(90)^2)', '\\sqrt[3]{\\sin\\left(90\\right)^{2}}'],
        ['∛8!', '∛(8)!', '\\sqrt[3]{8}!'],
        ['log(8;2)', 'log(8; 2)', '\\log_{2}\\left(8\\right)'],
        ['log2(8)²', 'log(8; 2)^2', '\\log_{2}\\left(8\\right)^{2}'],
        ['log(8;1/2)', 'log(8; 1/2)', '\\log_{\\frac{1}{2}}\\left(8\\right)'],
        ['asinh(1)', 'arsinh(1)', '\\operatorname{arsinh}\\left(1\\right)'],
        ['ggT(12;18)', 'ggT(12; 18)', '\\operatorname{ggT}\\left(12; 18\\right)'],
        ['πr²', 'π·r^2', '\\pi r^{2}'],
        ['4/3πr³', '4/3·π·r^3', '\\frac{4}{3}\\pi r^{3}'],
        ['1/3πr²h', '1/3·π·r^2·h', '\\frac{1}{3}\\pi r^{2}h'],
        ['2πa', '2·π·a', '2\\pi a'],
        ['πe', 'π·e', '\\pi\\mathrm{e}'],
        ['r²3', 'r^2·3', 'r^{2} \\cdot 3'],
        ['2Ans', '2·Ans', '2\\text{Ans}'],
        ['30°15′20″', '30° 15′ 20″', "30^{\\circ}\\,15'\\,20''"],
        ['5!/3', '5!/3', '\\frac{5!}{3}'],
    ])('%s → %s', (source, text, latex) => {
        const formula = formulaOf(source);
        expect([toText(formula), toLatex(formula)]).toEqual([text, latex]);
        const { value } = calculate(source);
        expect(calculate(readable(text)).value).toBeCloseTo(value, 9);
        const [read = ''] = readLatex(latex);
        expect(calculate(read).value).toBeCloseTo(value, 9);
    });

    it.each([
        ['1−6', '1 − 6 = −5', '1 - 6 = -5'],
        ['1E-9', '1·10^(−9) = 1·10^(−9)', '1 \\cdot 10^{-9} = 1 \\cdot 10^{-9}'],
        ['5^48', '5^48 ≈ 3.5527136788·10^33', '5^{48} \\approx 3.5527136788 \\cdot 10^{33}'],
        ['1÷3', '1 ÷ 3 = 1/3 ≈ 0.333333333333', '1 \\div 3 = \\frac{1}{3} \\approx 0.333333333333'],
    ])('kopiert %s mit seinem Ergebnis', (source, text, latex) => {
        const line = lineOf(source);
        expect([toText(line), toLatex(line)]).toEqual([text, latex]);
    });

    it('erkennt ein Ergebnis, das nur die Eingabe wiederholt', () => {
        const repeats = (source: string): boolean =>
            isSameFormula(formulaOf(source), present(calculate(source)).main);
        for (const source of ['√2', '∛2', '2^(1/3)', '2ln(5)', 'e', 'π/2', '3√2']) {
            expect([source, repeats(source)]).toEqual([source, true]);
        }
        expect(repeats('√8')).toBe(false);
    });
});

describe('Jede Zeile des Rechenwegs ist wahr', () => {
    it.each([
        ['(√8+√2)²', '= (3·√(2))^2', '= 18'],
        ['w²', '= (3·√(2))^2', '= 18'],
        ['−(√8+√2+1)', '= −(3·√(2) + 1)', '= −3·√(2) − 1'],
        ['−(1+√2)', '= −(√(2) + 1)', '= −√(2) − 1'],
        ['−(2−5)', '= −(−3)', '= 3'],
        ['6÷(√8+√2)', '= 6 ÷ (3·√(2))', '= √(2)'],
        ['(1÷3)²', '= (1/3)^2', '= 1/9'],
        ['(2/3)^2', '= 4/9'],
        ['(e^2)^3', '= e^6'],
        ['(10^40)^2', '= (1·10^40)^2', '= 1·10^80'],
        ['5−(2−5)×4', '= 5 − (−12)', '= 17'],
        ['(2−5)×4', '= −3 × 4', '= −12'],
        ['1+cos(20)×2', '≈ 1 + 1.87938524157', '≈ 2.87938524157'],
        ['−cos(20)', '≈ −0.939692620786'],
        ['2(1+2)', '= 2·3', '= 6'],
        ['6÷2(1+2)', '= 3·3', '= 9'],
        ['3√16', '= 3·4', '= 12'],
        ['(2+3)(4+5)', '= 5·9', '= 45'],
        ['2sin(30)', '= 2·0.5', '= 1'],
        ['2a', '= 2·3', '= 6'],
        ['a h', '= 3·5', '= 15'],
        ['2a²', '= 2·9', '= 18'],
    ])('%s endet mit %s', (source, ...expected) => {
        expect(stepsOf(source).slice(-expected.length)).toEqual(expected);
    });

    it('nennt gerundete Werte in jeder Zeile gerundet', () => {
        expect(stepsOf('1+cos(20)×2')[0]).toBe('≈ 1 + 0.939692620786 × 2');
        expect(stepsOf('y+1')).toEqual(['≈ 0.7071 + 1', '≈ 1.7071']);
    });

    it('lässt Schritte aus, nach denen noch dasselbe dasteht', () => {
        expect(stepsOf('(2/3)^2')).toEqual(['= 4/9']);
        expect(stepsOf('(√2+√3)×2')).toEqual(['= 2·√(2) + 2·√(3)']);
    });

    it('benennt eine Funktion wie in der Formel', () => {
        const [first] = explain(parseExpression('asinh(1)+asin(1)'), ENVIRONMENT);
        expect(first?.rule).toBe('arsinh berechnen');
    });
});

/** Zufällige Eingaben; die Vorrangregeln entscheiden, was zusammengehört. */
const sources: fc.Arbitrary<string> = fc.letrec<{ node: string }>((tie) => {
    const node = tie('node');
    const wrap = (prefix: string, suffix: string) => node.map((a) => `${prefix}${a}${suffix}`);
    const leaves = '1 2 3 7 0.5 2,5 2E3 7E-2 1E1 π e a h r w x y Ans 30° 30°15′ √2 ∛8 12.5%';
    return {
        node: fc.oneof(
            { depthSize: 'small', withCrossShrink: true },
            fc.constantFrom(
                ...leaves.split(' '),
                '(5 nCr 2)',
                '(17 mod 5)',
                'ggT(12; 18)',
                '6 nPr 2',
            ),
            ...['+', '−', '×', '÷', '/', '', '·', ' mod ', '−−'].map((operator) =>
                fc.tuple(node, node).map(([a, b]) => `${a}${operator}${b}`),
            ),
            fc
                .tuple(node, fc.constantFrom('2', '3', '−1', '−2', '(1/2)', '(1/3)'))
                .map(([a, b]) => `${a}^${b}`),
            fc.tuple(node, fc.constantFrom('2', '10', 'e')).map(([a, b]) => `log(${a}; ${b})`),
            fc.tuple(node, node).map(([a, b]) => `(${a})(${b})`),
            wrap('(', ')'),
            wrap('(', ')²'),
            wrap('', '²'),
            wrap('', '³'),
            wrap('', '!'),
            wrap('', '%'),
            wrap('−', ''),
            wrap('−(', ')'),
            wrap('√(', ')'),
            wrap('∛(', ')'),
            wrap('∛', ''),
            wrap('|', '|'),
            ...['sin', 'cos', 'tan⁻¹', 'exp', 'ln', 'log2', 'asinh', 'tanh', 'cot'].map((name) =>
                wrap(`${name}(`, ')'),
            ),
        ),
    };
}).node;

describe('Zufällige Rechnungen', () => {
    const calculations = fc
        .tuple(sources, fc.constantFrom<Environment['angleUnit']>('DEG', 'RAD', 'GON'))
        .map(([source, angleUnit]) => ({ source, environment: { ...ENVIRONMENT, angleUnit } }));
    /** `null` ohne Wert, etwa bei 1/0 oder 3!!! */
    const attempt = (source: string, environment: Environment): Value | null => {
        try {
            return calculate(source, environment);
        } catch (error) {
            if (error instanceof CalculatorError) return null;
            throw error;
        }
    };
    const valueOf = (source: string, environment: Environment): Value => {
        const value = attempt(source, environment);
        fc.pre(value !== null && Math.abs(value.value) < 1e12);
        return value;
    };
    /**
     * Wert einer geschriebenen Formel. `null` heißt nur, dass ein Zwischenwert zu groß ist: Aus
     * e^(−2000) wird 1/e^2000. Alles andere wäre ein Fehler der Schreibweise.
     */
    const reread = (source: string, environment: Environment): number | null => {
        try {
            return calculate(readable(source), environment).value;
        } catch (error) {
            if (error instanceof CalculatorError && error.code === 'overflow') return null;
            throw error;
        }
    };
    const expectSame = (
        source: string,
        environment: Environment,
        expected: number,
        tolerance: number,
    ): void => {
        const value = reread(source, environment);
        if (value === null) return;
        const scale = Math.max(1, Math.abs(expected));
        expect([source, Math.abs(value - expected) <= tolerance * scale]).toEqual([source, true]);
    };
    /** Zahlen einer Zeile, die gerundet sein können: Hochzahlen, 5! und 5 nCr 2 sind ganz und genau. */
    const ROUNDABLE =
        /(?<![\d.])\d+\.\d+(?![\d!])|(?<![^e]\^|[\d.]|n[CP]r )(?!10\^)\d+(?![\d.!]| n[CP]r)/g;
    /**
     * Wie weit eine gerundete Zeile vom genauen Wert abweichen darf, bezogen auf ihre Größe. Jede
     * Zahl wird für sich um gut eine Einheit der zwölften Ziffer verschoben und die Wirkung addiert;
     * gemeinsam verschoben höbe sie sich in a·(b ÷ c) auf. Das Siebtel trifft keine Periode: Zwei
     * große runde Zahlen haben oft denselben Sinus. `NaN`, wenn der Wert dabei nicht definiert ist.
     */
    const slackOf = (source: string, environment: Environment): number => {
        const shown = attempt(readable(source), environment)?.value ?? NaN;
        const scale = Math.max(1, Math.abs(shown));
        return [...source.matchAll(ROUNDABLE)].reduce((slack, { 0: digits, index }) => {
            const [before, after] = [source.slice(0, index), source.slice(index + digits.length)];
            const nudged = `${before}(${digits}×(1+1/70000000000))${after}`;
            const value = attempt(readable(nudged), environment)?.value ?? NaN;
            return slack + Math.abs(value - shown) / scale;
        }, 1e-9);
    };
    const expectTrueSteps = (source: string, environment: Environment, value: number): void => {
        for (const { formula } of explain(parseExpression(source), environment)) {
            const copies = readBack(formula);
            // Lesbar ist auch eine Zeile, die sich nicht genau genug nachrechnen lässt.
            for (const copy of copies) parseExpression(readable(copy));
            const written = toText(formula);
            const isRounded = written.startsWith('≈');
            // Genauer als die zwölf Ziffern eines gerundeten Werts, der ohne ≈ nicht stehen darf
            const tolerance = isRounded ? slackOf(written, environment) : 1e-14;
            // Ein gerundeter Operand kann bei mod über den Sprung rutschen.
            if (isRounded && (written.includes('mod') || !(tolerance < 1e-6))) continue;
            for (const copy of copies) expectSame(copy, environment, value, tolerance);
        }
    };
    const readBack = (formula: Notation): readonly [text: string, latex: string] => {
        const [latex = ''] = readLatex(toLatex(formula));
        return [toText(formula), latex];
    };

    it('ergeben als Text und als LaTeX wieder denselben Wert', async () => {
        await fc.assert(
            fc.property(calculations, ({ source, environment }) => {
                const { value } = valueOf(source, environment);
                for (const copy of readBack(formulaOf(source))) {
                    expectSame(copy, environment, value, 1e-9);
                }
            }),
            { numRuns: 200 },
        );
    });

    it('lassen sich mit ihrem Ergebnis weitergeben', async () => {
        await fc.assert(
            fc.property(calculations, ({ source, environment }) => {
                const result = valueOf(source, environment);
                const { main, approximation } = present(result);
                for (const copy of [...readBack(main), ...readBack(approximation ?? main)]) {
                    expectSame(copy, environment, result.value, 1e-11);
                }
            }),
            { numRuns: 100 },
        );
    });

    it.each([
        // Die Verschiebungen der drei Zahlen höben sich gemeinsam auf.
        ['sin((1×(5 nCr 2)!)(∛(30°15′)÷1))', 'RAD'],
        // sin(296921657964000000000) ist in GON null, der genaue Wert ist es nicht.
        ['sin(exp(2·y·30°))', 'GON'],
    ] as const)('beurteilen den Rechenweg von %s in %s richtig', (source, angleUnit) => {
        const environment = { ...ENVIRONMENT, angleUnit };
        expectTrueSteps(source, environment, calculate(source, environment).value);
    });

    it('haben einen Rechenweg aus wahren Gleichungen', async () => {
        await fc.assert(
            fc.property(calculations, ({ source, environment }) => {
                expectTrueSteps(source, environment, valueOf(source, environment).value);
            }),
            { numRuns: 100 },
        );
    });
});

describe('Schreibweise zum Einsetzen', () => {
    it.each([
        ['1/3', '1/3'],
        ['3·√2', '3·√(2)'],
        ['−0.25', '-0.25'],
        // Gerundet angezeigt, aber genau bekannt: alle Ziffern, kurz geschrieben
        ['1.23456789012345', '1.23456789012345'],
        ['1.23456789012345E-20', '1.23456789012345E-20'],
        ['2^120', '1329227995784915872903807060280344576'],
        ['1.2345678901234E60', '1.2345678901234E+60'],
        ['1/7^30', '1/22539340290692258087863249'],
        ['200!', null],
        ['1/7^50', null],
        ['sin(31)', null],
    ])('%s → %s', (source, expected) => {
        const value = calculate(source);
        const written = writeExactly(value);
        expect(written).toBe(expected);
        if (written !== null) expect(calculate(written).exact?.key).toBe(value.exact?.key);
    });

    it('gibt es für einen nur gerundet bekannten Wert nicht', () => {
        expect(writeExactly({ value: 0.5, exact: null })).toBeNull();
    });
});

describe('Darstellungen in den Details', () => {
    const facts = (source: string): Record<string, string> =>
        Object.fromEntries(
            detailsOf(calculate(source)).map(({ label, content }) => [label, toText(content)]),
        );

    it.each([
        ['999999998', '999.999998·10^6'],
        ['999999.8', '999.9998·10^3'],
        ['999999.5', '999.9995·10^3'],
        ['999999999998', '999.999999998·10^9'],
        ['0.00099999999', '999.99999·10^(−6)'],
        ['−47000', '−47·10^3'],
        ['999999999999.9', '≈ 1·10^12'],
        ['200!', '≈ 788.657867365·10^372'],
        ['1/3', '≈ 333.333333333·10^(−3)'],
    ])('schreibt %s technisch als %s', (source, expected) => {
        expect(facts(source)['Technisch']).toBe(expected);
    });

    it('hält die technische Mantisse zwischen 1 und 1000', async () => {
        const digits = fc.integer({ min: 1, max: 999_999_999 });
        await fc.assert(
            fc.property(digits, fc.integer({ min: -40, max: 30 }), (value, exponent) => {
                const written = facts(`${value}E${exponent}`)['Technisch'];
                fc.pre(written !== undefined);
                const [, mantissa, size] = /([\d.]+)·10\^\(?(−?\d+)/.exec(written) ?? [];
                expect(Number(mantissa)).toBeGreaterThanOrEqual(1);
                expect(Number(mantissa)).toBeLessThan(1000);
                expect(Math.abs(Number(size?.replace('−', '-')) % 3)).toBe(0);
            }),
        );
    });

    it('zerlegt ganze Zahlen bis zur Grenze der vollständigen Zerlegung', () => {
        expect(facts('999999937×999999929')['Primfaktoren']).toBe('999999929 · 999999937');
        expect(facts('2^50')['Primfaktoren']).toBe('2^50');
        expect(facts('10^18')['Primfaktoren']).toBe('2^18 · 5^18');
        expect(facts('10^18+9')['Primfaktoren']).toBeUndefined();
    });

    it('kennzeichnet gerundete Werte', () => {
        expect(facts('7÷3')).toMatchObject({
            Kehrwert: '≈ 0.428571428571',
            'Grad/Min./Sek.': '2° 20′ 0″',
        });
        expect(facts('8')['Kehrwert']).toBe('0.125');
        expect(facts('1/7')['Grad/Min./Sek.']).toBe('≈ 0° 8′ 34.286″');
        expect(facts('√2')['Grad/Min./Sek.']).toBe('≈ 1° 24′ 51.169″');
        expect(facts('7÷3')['40 Ziffern']).toBe(`≈ 2.${'3'.repeat(39)}`);
        expect(facts('√2')['15 Ziffern']).toBe('≈ 1.4142135623731');
        expect(facts('2^−30')['40 Ziffern']).toBe('9.31322574615478515625·10⁻¹⁰');
    });

    it('schreibt Zahlen und Brüche mit bekannten LaTeX-Befehlen', () => {
        for (const source of ['360', '−1E-7', '10^40/7', '1.75', '√2']) {
            for (const { label, content } of detailsOf(calculate(source))) {
                if (/Ziffern|Gemischte/.test(label)) continue;
                expect(() => readLatex(toLatex(chain(content)))).not.toThrow();
            }
        }
    });
});

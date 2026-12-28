import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { explainDerivative } from '../../../src/core/calculus/differentiate.ts';
import { compareTerms } from '../../../src/core/calculus/identity.ts';
import { findAntiderivative } from '../../../src/core/calculus/integrate.ts';
import {
    operator,
    parentheses,
    row,
    superscript,
    symbol,
    text,
    toLatex,
    toText,
    writeFormatted,
    writeTerm,
} from '../../../src/core/calculus/notation.ts';
import { toFunction } from '../../../src/core/calculus/numeric.ts';
import {
    reportAntiderivative,
    reportDerivative,
    reportIntegral,
    reportTangent,
} from '../../../src/core/calculus/reports.ts';
import { call, integer, power, quotient, X } from '../../../src/core/calculus/term.ts';
import { readLatex } from '../latex-reader.ts';
import { smoothSource, term } from './arbitrary.ts';

describe('Zahlen und Zeichen', () => {
    it.each([
        ['1.5', '1.5', '1.5'],
        ['-2', '−2', '-2'],
        ['1.5E-7', '1.5·10^(−7)', '1.5 \\cdot 10^{-7}'],
        ['-3E+33', '−3·10^33', '-3 \\cdot 10^{33}'],
    ])('setzt %s', (source, expected, latex) => {
        const written = writeFormatted(source);
        expect([toText(written), toLatex(written)]).toEqual([expected, latex]);
    });

    it('klammert die Basis eines Exponenten, wo sie mehr als ein Zeichen ist', () => {
        const two = writeFormatted('2');
        const bases = [
            symbol('x'),
            text('Ans'),
            parentheses(symbol('x')),
            writeFormatted('2E3'),
            superscript(symbol('x'), two),
            writeTerm(quotient(X, integer(3))),
            writeTerm(power(X, quotient(integer(1), integer(3)))),
            writeTerm(call('sin', X)),
            row(operator('−'), symbol('x')),
        ];
        expect(bases.map((base) => toText(superscript(base, two)))).toEqual([
            'x^2',
            'Ans^2',
            '(x)^2',
            '(2·10^3)^2',
            '(x^2)^2',
            '(x/3)^2',
            '(x^(1/3))^2',
            'sin(x)^2',
            '(−x)^2',
        ]);
    });

    it('trennt LaTeX-Befehle von folgenden Buchstaben', () => {
        const tight = { type: 'times', isTight: true } as const;
        const product = (...names: readonly string[]): string =>
            toLatex(row(...names.flatMap((name) => [tight, symbol(name)])));
        expect(product('π', 'r')).toBe('\\pi r');
        expect(product('π', 'e')).toBe('\\pi\\mathrm{e}');
        expect(product('α', 'β', 'γ')).toBe('\\alpha\\beta\\gamma');
        expect(product('r', 'π')).toBe('r\\pi');
    });

    it('schreibt kleine Ergebnisse in ANA ohne typografische Zeichen', () => {
        expect(toLatex(reportIntegral('x³', '0', '1/1000', null).result)).toBe(
            '\\int_{0}^{\\frac{1}{1000}} x^{3} dx = \\frac{1}{4000000000000} = 2.5 \\cdot 10^{-13}',
        );
    });
});

/** Befehle aus LaTeX und amsmath, mit denen die Berichte auskommen */
const COMMANDS: ReadonlySet<string> = new Set(
    [
        'alpha approx arccos arcsin arctan beta bmod cdot circ cos cosh cot csc div frac gamma geq',
        'in infty int left leq lim ln log mapsto mathbf mathbin mathrm mid neq operatorname pi pm',
        'quad right sec sim sin sinh sqrt tan tanh text times to',
    ].flatMap((line) => line.split(' ')),
);

describe('LaTeX der Berichte', () => {
    it.each([
        ['Ableitung', reportDerivative('x²·ln(x)/(1+√x)', 2, null)],
        ['Stammfunktion', reportAntiderivative('1/(x²-1)+cot(x)', null)],
        ['Integralfunktion', reportAntiderivative('e^(-x²)', null)],
        ['Integral mit γ', reportIntegral('e^(-x)·ln(x)', '0', '1', null)],
        ['uneigentliches Integral', reportIntegral('1/√(1-x)', '0', '1', null)],
        ['divergentes Integral', reportIntegral('1/x', '-1', '2', null)],
        ['Tangente', reportTangent('x^(1/3)+x/1000', '8', null)],
        ['Knick', reportTangent('|x|', '0', null)],
    ])('%s benutzt nur bekannte Befehle', (_, { result, facts, steps }) => {
        const formulas = [
            result,
            ...facts.map(({ content }) => content),
            ...steps.map(({ formula }) => formula),
        ];
        for (const formula of formulas) {
            const math = toLatex(formula).replace(/\\text\{[^{}]*\}/g, '');
            const unknown = [...math.matchAll(/\\([a-zA-Z]+)|[^ -~]|(?<!\\)%/g)].filter(
                ([, command]) => command === undefined || !COMMANDS.has(command),
            );
            expect(unknown.map(([found]) => found)).toEqual([]);
        }
    });
});

/** Schritte einer Rechnung als Text, ohne die Namen der Regeln */
const derivativeSteps = (source: string): string[] =>
    explainDerivative(term(source)).map(({ formula }) => toText(formula));

function integralSteps(source: string): string[] {
    const found = findAntiderivative(term(source));
    if (found.type !== 'found') throw new Error(`Keine Stammfunktion: ${source}`);
    return found.antiderivative.steps.map(({ formula }) => toText(formula));
}

/** Zahlenwert einer Seite; jede Ableitung (u)′ ist ein zentraler Differenzenquotient. */
function valueAt(side: string, x: number): number {
    const end = side.indexOf(')′');
    if (end < 0) return toFunction(term(side))(x);
    let start = end;
    for (let depth = 1; depth > 0;) {
        start -= 1;
        if (side[start] === ')') depth += 1;
        if (side[start] === '(') depth -= 1;
    }
    const inner = toFunction(term(side.slice(start + 1, end)));
    const step = 1e-5;
    const slope = (inner(x + step) - inner(x - step)) / (2 * step);
    if (!Number.isFinite(slope)) return NaN;
    const written = `(${String(slope).replace('e', 'E')})`;
    return valueAt(`${side.slice(0, start)}${written}${side.slice(end + 2)}`, x);
}

describe('Vorgezogenes Minuszeichen', () => {
    it.each([
        ['(1+√2)/(1-x)', '(−(√(2) + 1))·(1/(x − 1))′'],
        ['(1+π)/(1/x-x)', '(−(π + 1))·(1/(x − 1/x))′'],
        ['(1+√2)·sin(1-x)', '(−(√(2) + 1))·(sin(x − 1))′'],
    ])('klammert die Summe in der Ableitung von %s', (source, expected) => {
        expect(derivativeSteps(source)[0]).toContain(expected);
    });

    it.each(['(1+√2)/(1-x)', '(1+√2)·e^x/(1-e^x)'])(
        'klammert die Summe im Integral von %s',
        (source) => {
            expect(integralSteps(source).join('\n')).toContain('= (−(√(2) + 1))·∫');
        },
    );
});

describe('Zufällige Terme', () => {
    it('bedeuten als LaTeX dasselbe', async () => {
        await fc.assert(
            fc.property(smoothSource, (source) => {
                const value = term(source);
                const [latex = ''] = readLatex(toLatex(writeTerm(value)));
                expect([latex, compareTerms(term(latex), value)]).not.toContain('refuted');
            }),
            { numRuns: 60 },
        );
    });

    it('haben Ableitungsschritte aus wahren Gleichungen', async () => {
        const constants = fc.constantFrom('', '(1+√2)·', '(-1-π)·', '(√3-2)/', '-');
        await fc.assert(
            fc.property(constants, smoothSource, (factor, source) => {
                for (const step of derivativeSteps(`${factor}(1+(${source})²)·sin(1-x)`)) {
                    const [left = '', right = ''] = step.split(' = ');
                    for (const x of [-1.31, 0.37, 1.73]) {
                        const [a, b] = [valueAt(left, x), valueAt(right, x)];
                        if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a) > 1e6)
                            continue;
                        const isEqual = Math.abs(a - b) <= 1e-3 * Math.max(1, Math.abs(a));
                        expect([step, x, isEqual]).toEqual([step, x, true]);
                    }
                }
            }),
            { numRuns: 40 },
        );
    });
});

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toExtendedFunction } from '../../src/core/calculus/numeric.ts';
import { parseFunction } from '../../src/core/calculus/parse.ts';
import { fraction } from '../../src/core/calculus/term.ts';
import { fromTerm } from '../../src/core/calculus/value.ts';
import { createPlotFunction } from '../../src/core/curve/plot-function.ts';
import { CalculatorError } from '../../src/core/errors.ts';
import {
    parseExpression,
    parseFunctionTerm,
    type Expression,
} from '../../src/core/expression/parser.ts';
import type { FunctionName } from '../../src/core/expression/tokenizer.ts';
import { parseEntry } from '../../src/core/matrix/evaluate.ts';
import { entryToNumber } from '../../src/core/matrix/field.ts';
import { evaluateExactly } from '../../src/core/standard/exact.ts';
import { smoothSource } from './calculus/arbitrary.ts';
import { compileFunction, evaluate } from './float.ts';

const POSITION = 8;
const x = fromTerm(fraction(POSITION, 1));
const ans = fromTerm(fraction(7, 1));

/** Alle Wege, auf denen ein Text zu einer reellen Zahl wird, mit x = 8, ANS = 7 im Bogenmaß */
const READERS = {
    'STD und TRIG': (source) =>
        evaluateExactly(parseExpression(source), {
            angleUnit: 'RAD',
            ans,
            variables: new Map([['x', x]]),
        }).value,
    Gleitkomma: (source) =>
        evaluate(source, { angleUnit: 'RAD', ans: 7, variables: new Map([['x', POSITION]]) }),
    'MAT-Zelle': (source) => entryToNumber(parseEntry(source, 'RAD')),
    ANA: (source) => toExtendedFunction(parseFunction(source, ans).term)(POSITION),
    PLOT: (source) => createPlotFunction(source, ans).value(POSITION),
    'PLOT numerisch': (source) => compileFunction(source, ans)(POSITION),
} satisfies Record<string, (source: string) => number>;
type Reader = keyof typeof READERS;

const LONG_SUM = Array.from({ length: 3000 }, () => '1').join('+');

/** Zellen haben kein x und bekommen ANS schon als Zahl; das Komma in `5,` trennt dort Zellen. */
const readersOf = (source: string): readonly Reader[] =>
    (Object.keys(READERS) as Reader[]).filter(
        (name) => name !== 'MAT-Zelle' || !(/x|ans/i.test(source) || source === '5,'),
    );

const outcomeOf = (reader: Reader, source: string): number | string =>
    valueOrMessage(() => READERS[reader](source));

const valueOrMessage = (compute: () => number): number | string => {
    try {
        return compute();
    } catch (error) {
        if (error instanceof CalculatorError) return error.message;
        throw error;
    }
};

function expectEverywhere(source: string, expected: number, readers = readersOf(source)): void {
    for (const reader of readers) {
        const outcome = outcomeOf(reader, source);
        expect(outcome, reader).toBeTypeOf('number');
        const size = Math.max(Math.abs(expected), 1e-300);
        expect(Math.abs(Number(outcome) - expected) / size, reader).toBeLessThan(1e-12);
    }
}

describe('Eine Sprache für STD, TRIG, MAT-Zellen, ANA und PLOT', () => {
    it.each([
        // Zahlen
        ['1,25+0.5', 1.75],
        [',5', 0.5],
        [',5°', Math.PI / 360],
        ['sin(,5°)', Math.sin(Math.PI / 360)],
        ['2+,5°', 2 + Math.PI / 360],
        [',5°30′', Math.PI / 180],
        ['ln(,5E1)', Math.log(5)],
        ['2·,5', 1],
        ['(,5)+(-,5)·2', -0.5],
        ['5.', 5],
        ['2E3', 2000],
        ['2E+3', 2000],
        ['1E−3', 0.001],
        ['2e+3', 2 * Math.E + 3],
        ['0,5x', 4],
        // Hochgestellte Ziffern bilden einen Exponenten.
        ['10²³', 1e23],
        ['6.022·10²³', 6.022e23],
        ['2³²', 2 ** 32],
        ['2²³', 2 ** 23],
        ['x²³', 8 ** 23],
        ['x⁻¹²', 8 ** -12],
        ['4⁻¹', 0.25],
        ['(x²)³', 8 ** 6],
        // Vorrang
        ['2^3 nCr 2', 28],
        ['10^3 nCr 2', 499_500],
        ['2^5 nPr 2', 992],
        ['5² nCr 2', 300],
        ['5 nCr 2^1', 10],
        ['3! nCr 2', 15],
        ['2·5 nCr 2', 20],
        ['2^3^2', 512],
        ['2^-2', 0.25],
        ['2^-3^2', 2 ** -9],
        ['2^3!', 64],
        ['-x²', -64],
        ['1/2x', 4],
        ['200+10%x', 200.8],
        // Prozent und Rest
        ['50%', 0.5],
        ['10%x', 0.8],
        ['20%(x+1)', 1.8],
        ['50%·x', 4],
        ['x%', 0.08],
        ['-7 mod 3', 2],
        ['7,5 mod 2', 1.5],
        // Logarithmen
        ['log2 x', 3],
        ['log2x', 3],
        ['log10 x', Math.log10(8)],
        ['log10x', Math.log10(8)],
        ['log10(1000)', 3],
        ['LOG10 (100)', 2],
        ['log₂(x)', 3],
        ['log₃(9)', 2],
        ['log_3(9)', 2],
        ['log 10', 1],
        ['log 10(3)', 3],
        ['log 10x', 8],
        ['lg(100)', 2],
        ['lg x', Math.log10(8)],
        ['lg10(x)', Math.log10(8)],
        ['log(9; 3)', 2],
        ['elog2(x)', 3 * Math.E],
        ['elog10(x)', Math.E * Math.log10(8)],
        ['x^elog2(x)', 8 ** Math.E * 3],
        ['sinlog2(x)', Math.sin(3)],
        ['lnlog2(x)', Math.log(3)],
        ['πlog2(x)', 3 * Math.PI],
        ['2log2(4)', 4],
        ['Anslog2(8)', 21],
        ['Anslog(8; 2)', 21],
        // Argumente
        ['log(8, 2)', 3],
        ['log(8,2)', Math.log10(8.2)],
        ['log(π,2)', Math.log2(Math.PI)],
        ['log(√(16),2)', 2],
        ['log((8),2)', 3],
        ['log(5!,2)', Math.log2(120)],
        ['log(16, e)', Math.log(16)],
        ['log(8, π)', Math.log(8) / Math.log(Math.PI)],
        ['log(x,2)', 3],
        ['log(2,5)', Math.log10(2.5)],
        ['ggT(12, 18)', 6],
        ['kgV(4; 6)', 12],
        ['max(0,5; 0,25)', 0.5],
        ['max(1; 2; 3)', 3],
        ['min(π,3)', 3],
        ['max(|-7|,5)', 7],
        ['max(√2; 1,5)', 1.5],
        // Namen der Funktionen
        ['arsinh(1)', Math.asinh(1)],
        ['arcsinh(1)', Math.asinh(1)],
        ['arcosh(2)', Math.acosh(2)],
        ['arccosh(2)', Math.acosh(2)],
        ['arkcosh(2)', Math.acosh(2)],
        ['artanh(0.5)', Math.atanh(0.5)],
        ['arctanh(0,5)', Math.atanh(0.5)],
        ['asinh(1)', Math.asinh(1)],
        ['arksin(0.5)', Math.PI / 6],
        ['arcsin(0.5)', Math.PI / 6],
        ['Sin(x)', Math.sin(8)],
        ['Sinh(1)', Math.sinh(1)],
        ['SIN(x)', Math.sin(8)],
        ['Cos(x)', Math.cos(8)],
        ['Si(x)', 1.574186821706942],
        ['erf(1)', 0.8427007929497149],
        ['sqrt(16)', 4],
        ['cbrt(-8)', -2],
        ['∛(-8)', -2],
        ['∛(x²)', 4],
        ['sgn(-3)', -1],
        ['floor(1,5)', 1],
        ['ceil(1,5)', 2],
        ['round(-2,5)', -3],
        ['round(-0,5)', -1],
        ['round(2,5)', 3],
        // Exponent am Namen
        ['sin²(2)', Math.sin(2) ** 2],
        ['sin^2(2)', Math.sin(2) ** 2],
        ['sin²2', Math.sin(2) ** 2],
        ['sin²x', Math.sin(8) ** 2],
        ['cos²(1)+sin²(1)', 1],
        ['log²(100)', 4],
        ['ln²(2)', Math.log(2) ** 2],
        ['sin^-1(1)', Math.PI / 2],
        ['sin^(-1)(1)', Math.PI / 2],
        ['sin⁻¹(1)', Math.PI / 2],
        ['sinh⁻¹(1)', Math.asinh(1)],
        ['tanh^-1(0.5)', Math.atanh(0.5)],
        ['sin⁻²(2)', Math.sin(2) ** -2],
        // Ohne Klammern gilt eine Funktion nur für den nächsten Operanden.
        ['sin x²', Math.sin(8) ** 2],
        ['sin x^2', Math.sin(8) ** 2],
        ['cos x³', Math.cos(8) ** 3],
        ['ln x²', Math.log(8) ** 2],
        ['√x²', 8],
        ['sin 2x', 8 * Math.sin(2)],
        ['sin -x', -Math.sin(8)],
        ['√-(-9)', 3],
        ['√16+9', 13],
        // Fehlendes Malzeichen
        ['2Ans', 14],
        ['Ans2', 14],
        ['2Ans+1', 15],
        ['3Ans²', 147],
        ['AnsAns', 49],
        ['xAns', 56],
        ['2√3', 2 * Math.sqrt(3)],
        ['√(4)5', 10],
        ['(x+1)2', 18],
        ['x2', 16],
        ['3!·x', 48],
        ['x(x+1)', 72],
        ['2|x-1|', 14],
        ['x|x|', 64],
        ['|x||x|', 64],
        ['||x|-9|', 1],
        ['2|x|', 16],
        // Zeichen aus Textverarbeitungen
        ['–5', -5],
        ['5–3', 2],
        ['5−3', 2],
        ['2⋅3', 6],
        ['2∙3', 6],
        ['2·3', 6],
        // Winkel in Grad gelten in jedem Winkelmaß.
        ['sin(30°)', 0.5],
        ['30°15′', (30.25 * Math.PI) / 180],
        ['x°', (8 * Math.PI) / 180],
    ])('%s = %d', (source, expected) => {
        expectEverywhere(source, expected);
    });

    it.each([
        ['max(0,5x;1)', 4],
        ['min(x;2,5)', 2.5],
        ['min(x, 1)', 1],
        ['max(x,1)', 8],
        ['max(|x|,5)', 8],
        ['floor(x)+0,5', 8.5],
        ['x mod 0,75', 0.5],
        ['round(x)*1,5', 12],
        ['sgn x', 1],
        ['∛(x)', 2],
        ['2|x|+max(x; 0)', 24],
        ['sin²(x)+floor(x)', Math.sin(8) ** 2 + 8],
        ['5!+floor(x)', 128],
        ['sin x²+floor(x)', Math.sin(8) ** 2 + 8],
        ['log10(x)+floor(x)', Math.log10(8) + 8],
        ['erf(x)+floor(x)', 9],
        ['√-(-x)+floor(x)', Math.sqrt(8) + 8],
    ])('%s = %d, nur ohne Ableitung', (source, expected) => {
        const readers = readersOf(source).filter((reader) => reader !== 'ANA');
        expectEverywhere(source, expected, readers);
        expect(outcomeOf('ANA', source)).toMatch(/nicht differenzierbar|nur für Werte ≥ 0/);
    });

    it.each([
        ['', 'Ausdruck unvollständig'],
        ['x+', 'Ausdruck unvollständig'],
        ['5,', 'Ausdruck unvollständig'],
        ['max(1,', 'Ausdruck unvollständig'],
        ['log(8;2', 'Ausdruck unvollständig'],
        ['log2', 'Ausdruck unvollständig'],
        ['|x', 'Ausdruck unvollständig'],
        ['1 000', 'Operator fehlt vor „000“'],
        ['2 3', 'Operator fehlt vor „3“'],
        ['1.2.3', 'Operator fehlt vor „.3“'],
        ['(1 2)', 'Operator fehlt vor „2)“'],
        ['1 23456789·x', 'Operator fehlt vor „23456789…“'],
        [')', 'Operand fehlt vor „)“'],
        ['2+×x', 'Operand fehlt vor „×x“'],
        ['²', 'Operand fehlt vor „²“'],
        ['x)', 'Schließende Klammer ohne Gegenstück'],
        ['|3)', 'Betragsstrich fehlt vor „)“'],
        ['x#', 'Ungültiges Zeichen: #'],
        // Kommas
        ['3x,5', 'Komma nur in Zahlen und zwischen Argumenten'],
        ['0,1,2', 'Komma nur in Zahlen und zwischen Argumenten'],
        ['(1, 2)', 'Komma nur in Zahlen und zwischen Argumenten'],
        ['(1; 2)', 'Semikolon nur zwischen Argumenten'],
        ['max(1,2)', 'Argumente mit Semikolon trennen: max(1; 2)'],
        ['max(1,2,3)', 'Argumente mit Semikolon trennen: max(1; 2)'],
        ['3,5,5°', 'Komma nur in Zahlen und zwischen Argumenten'],
        ['ggT(12,18)', 'Argumente mit Semikolon trennen: ggT(12; 18)'],
        ['log(1,2,3)', 'Argumente mit Semikolon trennen: log(8; 2)'],
        // Zahl der Argumente
        ['ggT(12)', 'ggT braucht zwei Zahlen: ggT(12; 18)'],
        ['max(x)', 'max braucht mindestens 2 Argumente'],
        ['sin(1;2)', 'sin nimmt nur ein Argument'],
        ['floor(x; 2)', 'floor nimmt nur ein Argument'],
        ['log(1;2;3)', 'log nimmt höchstens 2 Argumente'],
        // Eine Basis im Namen und eine zweite als Argument
        ['log2(9;3)', 'log2 nimmt nur ein Argument'],
        ['log10(8;2)', 'log10 nimmt nur ein Argument'],
        ['lg(8;2)', 'lg nimmt nur ein Argument'],
        ['log3(9)', 'Eine andere Basis steht hinter dem Semikolon: log(9; 3)'],
        ['log5(25)', 'Eine andere Basis steht hinter dem Semikolon: log(9; 3)'],
        ['log25', 'Eine andere Basis steht hinter dem Semikolon: log(9; 3)'],
        ['log2+1', 'Das Argument fehlt: log2(…)'],
        // Das große E
        ['6.022E 23', 'Exponent fehlt, etwa 2E3; die Eulersche Zahl ist das kleine e'],
        ['2E', 'Exponent fehlt, etwa 2E3; die Eulersche Zahl ist das kleine e'],
        ['E^x', 'Exponent fehlt, etwa 2E3; die Eulersche Zahl ist das kleine e'],
        // Namen
        ['cot⁻¹(1)', 'arccot wird nicht unterstützt'],
        ['coth(1)', 'coth wird nicht unterstützt'],
        ['floor⁻¹(x)', 'floor⁻¹ wird nicht unterstützt'],
        ['30°15', 'Minuten mit ′ und Sekunden mit ″ abschließen'],
        ['30°15′20', 'Minuten mit ′ und Sekunden mit ″ abschließen'],
    ])('„%s“ → %s', (source, message) => {
        for (const reader of readersOf(source)) {
            // Eine leere Zelle ist null.
            if (source === '' && reader === 'MAT-Zelle') continue;
            expect(outcomeOf(reader, source), reader).toBe(message);
        }
    });

    it.each([
        ['0.(3)', '1/3'],
        ['3.(142857)', '22/7'],
        ['2·0.(9)+1', '1'],
    ])('liest %s nicht als Produkt mit null', (source, fractionText) => {
        for (const reader of readersOf(source)) {
            expect(outcomeOf(reader, source), reader).toContain(
                `Periode als Bruch schreiben: ${fractionText} statt `,
            );
        }
    });

    it('liest eine Zahl vor einer Klammer sonst weiter als Faktor', () => {
        expectEverywhere('2.5(3)', 7.5);
        expectEverywhere('5.(1+1)', 10);
    });

    it('zitiert lange Eingaben nur gekürzt', () => {
        for (const source of ['a'.repeat(5000), `${'a'.repeat(5000)}(2)`, `f${'x'.repeat(5000)}`]) {
            for (const reader of readersOf(source)) {
                expect(String(outcomeOf(reader, source)).length, reader).toBeLessThan(150);
            }
        }
    });

    it('nennt unbekannte Funktionen, statt sie in Variablen zu zerlegen', () => {
        for (const reader of readersOf('foo(2)')) {
            expect(outcomeOf(reader, 'foo(2)'), reader).toMatch(/^Unbekannte.*foo/);
        }
        // Mit Werten für a und b ist ab(3) dagegen ein Produkt.
        const variables = new Map([
            ['a', 2],
            ['b', 5],
        ]);
        expect(evaluate('ab(3)', { variables })).toBe(30);
    });

    it.each([
        ['2πr(r+h)', {}, 'r hat noch keinen Wert. Mit „r = 5“ zuweisen.'],
        ['pir(3)', {}, 'r hat noch keinen Wert. Mit „r = 5“ zuweisen.'],
        ['er(3)', {}, 'r hat noch keinen Wert. Mit „r = 5“ zuweisen.'],
        ['ab(3)', { a: 2 }, 'b hat noch keinen Wert. Mit „b = 5“ zuweisen.'],
        ['mg(h)', { m: 2, h: 3 }, 'g hat noch keinen Wert. Mit „g = 5“ zuweisen.'],
        ['mg(3)', {}, 'Unbekannte Funktion: mg. Für ein Produkt erst „m = 5“ zuweisen.'],
        ['πfoo(2)', {}, 'Unbekannte Funktion: foo. Für ein Produkt erst „f = 5“ zuweisen.'],
        ['mein(2)', { m: 1 }, 'Unbekannte Funktion: mein. Für ein Produkt erst „i = 5“ zuweisen.'],
    ])(
        'fragt bei %s mit %o nach dem einen fehlenden Wert und nur sonst nach einer Funktion',
        (source, values, message) => {
            const numbers = Object.entries<number>(values);
            const variables = new Map(numbers);
            const exact = new Map(numbers.map(([name, n]) => [name, fromTerm(fraction(n, 1))]));
            const environment = { angleUnit: 'DEG', ans, variables: exact } as const;
            expect(valueOrMessage(() => evaluate(source, { variables }))).toBe(message);
            expect(
                valueOrMessage(() => evaluateExactly(parseExpression(source), environment).value),
            ).toBe(message);
        },
    );

    it.each([
        'f',
        'F',
        'S',
        'E',
        'e',
        'gewinn',
        'Ekin',
        'f1',
        'x1',
        'x_1',
        'x₁',
        'e_max',
        'E_kin',
        'E_pot',
        'K_f',
        'f_max',
        'max_wert',
        'min_1',
        'pi_1',
        'Si_n',
        'ln_1',
        'log_neu',
        'Umsatz2024',
        'sinus',
        'fläche',
    ])('entfernt den Namen %s vor dem Term', (name) => {
        expect(parseFunctionTerm(`${name}(x) = 2x`).source).toBe('2x');
    });

    it.each([
        'x',
        'sin',
        'arsinh',
        'ln',
        'log2',
        'log3',
        'log_3',
        'log₃',
        'xlog_3',
        'xsin',
        'max',
        'erf',
        'Si',
        'pi',
        'exp',
        'coth',
    ])('hält %s(x) = … für eine Gleichung', (name) => {
        expect(() => parseFunctionTerm(`${name}(x) = 2x`)).toThrow('Gleichungen löst STD');
    });

    it('unterscheidet Halbfertiges beim Tippen von Fehlern', () => {
        const codeOf = (source: string): string => {
            try {
                parseExpression(source);
                return '';
            } catch (error) {
                return error instanceof CalculatorError ? error.code : '';
            }
        };
        for (const source of ['5,', '2E', '2E-', 'log3', '30°15', 'sin²', 'max(1;', '|x']) {
            expect(codeOf(source), source).toBe('incomplete');
        }
        for (const source of ['5,x', '2Ex', 'log3(', 'x#', '1 2']) {
            expect(codeOf(source), source).toBe('syntax');
        }
    });

    it('rechnet glatte Terme überall gleich', async () => {
        await fc.assert(
            fc.property(smoothSource, fc.integer({ min: -5, max: 5 }), (source, position) => {
                const variables = new Map([['x', position]]);
                const expected = evaluate(source, { angleUnit: 'RAD', variables });
                const others = [
                    toExtendedFunction(parseFunction(source).term),
                    createPlotFunction(source).value,
                    compileFunction(source),
                ];
                for (const f of others) {
                    const error = Math.abs(f(position) - expected);
                    expect(error).toBeLessThanOrEqual(1e-7 * Math.max(1, Math.abs(expected)));
                }
            }),
            { numRuns: 150 },
        );
    });
});

describe('Sehr lange und sehr tiefe Ausdrücke', () => {
    it.each([
        ['Summe', LONG_SUM],
        ['Prozente', `1${'%'.repeat(5000)}`],
        ['Klammern', '('.repeat(10_000)],
        ['geschlossene Klammern', `${'('.repeat(300)}1${')'.repeat(300)}`],
        ['Vorzeichen', '-'.repeat(10_000)],
        ['Funktionen', 'sin '.repeat(900)],
        ['Ziffern', `1+${'7'.repeat(300_000)}`],
        ['Faktoren', Array.from({ length: 100 }, () => '7'.repeat(3000)).join('×')],
    ])('%s: nur eine Meldung, kein Absturz', (_, source) => {
        for (const reader of readersOf(source)) {
            expect(outcomeOf(reader, source), reader).toBe('Ausdruck zu lang');
        }
    });

    it('rechnet lange Eingaben bis zur Grenze', () => {
        const ones = Array.from({ length: 500 }, () => '1').join('+');
        expectEverywhere(ones, 500);
        expectEverywhere(`1${'²'.repeat(200)}`, 1);
        expectEverywhere(`${'√'.repeat(90)}1`, 1);
        // Ableitungen wachsen mit jeder Ebene; Funktionsterme enden deshalb früher.
        const [calculators, functions] = [
            ['STD und TRIG', 'Gleitkomma', 'MAT-Zelle'],
            ['ANA', 'PLOT'],
        ] as const;
        const deep = `${'√'.repeat(190)}1`;
        expectEverywhere(deep, 1, calculators);
        for (const reader of functions) expect(outcomeOf(reader, deep)).toBe('Ausdruck zu lang');
    });
});

// --- Schreiben und wieder lesen ------------------------------------------------------------------

/** Rangstufen der Grammatik */
const SUM = 1;
const PRODUCT = 2;
const SIGNED = 3;
const CHOICE = 4;
const POWER = 5;
const POSTFIX = 6;
const OPERAND = 7;

type Binary = Extract<Expression, { readonly type: 'binary' }>;
/** Wählt eine von mehreren gleichbedeutenden Schreibweisen. */
type Pick = <T>(...options: readonly T[]) => T;

const isFunctionPower = ({ operator, left }: Binary): boolean =>
    operator === '^' && left.type === 'call' && left.name !== 'abs';

const LEVELS: Readonly<Record<Binary['operator'], number>> = {
    '+': SUM,
    '-': SUM,
    '×': PRODUCT,
    '÷': PRODUCT,
    mod: PRODUCT,
    nCr: CHOICE,
    nPr: CHOICE,
    '^': POWER,
};

function levelOf(expression: Expression): number {
    if (expression.type === 'negate') return SIGNED;
    if (expression.type === 'postfix') return POSTFIX;
    if (expression.type !== 'binary') return OPERAND;
    const isRaised = expression.operator === '^' && expression.isCompact;
    return isRaised ? POSTFIX : LEVELS[expression.operator];
}

const SPELLINGS: Readonly<Partial<Record<FunctionName, readonly string[]>>> = {
    acos: ['acos', 'arccos', 'arcos', 'cos⁻¹', 'cos^-1', 'cos^(−1)'],
    acosh: ['acosh', 'arcosh', 'arccosh', 'arkcosh', 'cosh⁻¹'],
    asin: ['asin', 'arcsin', 'arksin', 'sin⁻¹', 'Sin^−1'],
    asinh: ['asinh', 'arsinh', 'arcsinh', 'sinh⁻¹'],
    atan: ['atan', 'arctan', 'tan⁻¹'],
    atanh: ['atanh', 'artanh', 'arctanh', 'tanh^-1'],
    ggT: ['ggT', 'gcd'],
    kgV: ['kgV', 'lcm'],
    sign: ['sign', 'sgn'],
    sin: ['sin', 'SIN', 'Sin'],
    '√': ['√', 'sqrt'],
    '∛': ['∛', 'cbrt'],
};
const SUPERSCRIPT_DIGITS = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const SUBSCRIPT_DIGITS = '₀₁₂₃₄₅₆₇₈₉';
const convertDigits = (digits: string, target: string): string =>
    digits.replace(/\d/g, (digit) => target.charAt(Number(digit)));

function writeRaised(exponent: Expression): string {
    if (exponent.type === 'negate') return `⁻${writeRaised(exponent.operand)}`;
    return exponent.type === 'number' ? convertDigits(exponent.text, SUPERSCRIPT_DIGITS) : '';
}

/** Schreibt den Baum mit so wenigen Klammern wie nötig und in zufälliger Schreibweise. */
function write(expression: Expression, minimum: number, pick: Pick): string {
    const text = writeBare(expression, pick);
    const isWrapped =
        levelOf(expression) < minimum ||
        pick(false, false, false, false, false, false, false, true);
    return isWrapped ? `(${pick('', ' ')}${text})` : text;
}

function writeBare(expression: Expression, pick: Pick): string {
    const minus = pick('-', '−', '–');
    switch (expression.type) {
        case 'number':
            return pick(expression.text, expression.text.replace('.', ','));
        case 'angle': {
            const { degrees, minutes, seconds } = expression;
            const rest = seconds === '0' ? '' : `${seconds}${pick('″', '"', '′′')}`;
            const middle = minutes === '0' && seconds === '0' ? '' : `${minutes}${pick('′', "'")}`;
            return `${degrees}°${middle}${rest === '' ? '' : pick('', ' ')}${rest}`;
        }
        case 'constant':
            return expression.name === 'e' ? 'e' : pick('π', 'pi');
        case 'ans':
            return pick('Ans', 'ans');
        case 'variable':
            return pick(expression.name, expression.name.toUpperCase());
        case 'group':
            return write(expression.body, SUM, pick);
        case 'negate':
            return `${minus}${write(expression.operand, SIGNED, pick)}`;
        case 'postfix': {
            const operand = write(expression.operand, POSTFIX, pick);
            // 30° ist ein Winkel, (30)° eine Zahl mit Gradzeichen.
            const isAngle = expression.operator === '°' && /[\d.]$/.test(operand);
            return `${isAngle ? `(${operand})` : operand}${expression.operator}`;
        }
        case 'binary':
            return writeBinary(expression, minus, pick);
        case 'call':
            return writeCall(expression.name, expression.values, '', pick);
    }
}

function writeBinary(expression: Binary, minus: string, pick: Pick): string {
    const { operator, left, right, isCompact } = expression;
    const space = pick('', ' ');
    switch (operator) {
        case '+':
        case '-': {
            const symbol = operator === '+' ? '+' : minus;
            return `${write(left, SUM, pick)}${space}${symbol}${space}${write(right, PRODUCT, pick)}`;
        }
        case '×':
            if (isCompact) return writeImplicit(left, right, pick);
            return `${write(left, PRODUCT, pick)}${pick('×', '*', '·', '⋅', '∙')}${write(right, SIGNED, pick)}`;
        case '÷':
            return `${write(left, PRODUCT, pick)}${isCompact ? '/' : '÷'}${write(right, SIGNED, pick)}`;
        case 'mod':
            return `${write(left, PRODUCT, pick)} mod ${write(right, SIGNED, pick)}`;
        case 'nCr':
        case 'nPr':
            return `${write(left, CHOICE, pick)} ${pick(operator, operator.toLowerCase())} ${write(right, POWER, pick)}`;
        case '^':
            return writePower(expression, pick);
    }
}

/** Zwischen zwei Ziffern oder Buchstaben braucht es Klammern oder einen Abstand. */
function writeImplicit(left: Expression, right: Expression, pick: Pick): string {
    const [a, b] = [write(left, PRODUCT, pick), write(right, CHOICE, pick)];
    if (/[\d.°′″'"]$/.test(a) && /^[\d.]/.test(b)) return `${a}(${b})`;
    const isBarBeside = a.includes('|') || b.startsWith('|');
    if (isBarBeside) return `(${a})(${b})`;
    return `${a}${/\p{L}$/u.test(a) && /^\p{L}/u.test(b) ? ' ' : ''}${b}`;
}

function writePower(expression: Binary, pick: Pick): string {
    const { left, right, isCompact } = expression;
    const isInverse = right.type === 'negate' && right.operand.type === 'number';
    if (left.type === 'call' && isFunctionPower(expression) && !isInverse && pick(true, false)) {
        // sin²(x) und sin^2(x) sind dasselbe wie sin(x)² und sin(x)^2.
        const exponent = isCompact ? writeRaised(right) : `^${write(right, OPERAND, pick)}`;
        return writeCall(left.name, left.values, exponent, pick);
    }
    const base = write(left, POSTFIX, pick);
    if (!isCompact) return `${base}^${writeExponent(right, pick)}`;
    return `${/[⁰¹²³⁴-⁹]$/.test(base) ? `(${base})` : base}${writeRaised(right)}`;
}

const writeExponent = (exponent: Expression, pick: Pick): string =>
    exponent.type === 'negate'
        ? `-${writeExponent(exponent.operand, pick)}`
        : write(exponent, POWER, pick);

function writeCall(
    name: FunctionName,
    values: readonly Expression[],
    exponent: string,
    pick: Pick,
): string {
    const [value, base] = values;
    if (value === undefined) throw new Error('Argument fehlt');
    const list = (parts: readonly Expression[]): string =>
        `(${parts.map((part) => write(part, SUM, pick)).join(pick('; ', ';', ', '))})`;
    if (name === 'abs' && exponent === '') {
        const body = write(value, SUM, pick);
        if (!body.includes('|') && pick(true, false)) return `|${body}|`;
    }
    if (name === 'log' && base?.type === 'number' && /^\d+$/.test(base.text)) {
        const isNamed = base.text === '2' || base.text === '10';
        const head = pick(
            `log${convertDigits(base.text, SUBSCRIPT_DIGITS)}`,
            `log_${base.text}`,
            ...(isNamed ? [`log${base.text}`] : []),
            ...(base.text === '10' ? ['lg'] : []),
        );
        if (pick(true, false)) return `${head}${exponent}${list([value])}`;
    }
    // Ein zweiter Exponent hinter sin⁻¹ gäbe es in keiner Schreibweise.
    const spellings = (SPELLINGS[name] ?? [name]).filter(
        (spelling) => exponent === '' || !/[⁻^]/.test(spelling),
    );
    const head = `${pick(...spellings)}${exponent}`;
    if (values.length > 1 || pick(true, false)) return `${head}${list(values)}`;
    return `${head} ${writePlain(value, pick)}`;
}

const writePlain = (value: Expression, pick: Pick): string =>
    value.type === 'negate' ? `-${writePlain(value.operand, pick)}` : write(value, OPERAND, pick);

/** Klammern gehören zur Schreibweise und nicht zur Bedeutung. */
function withoutGroups(expression: Expression): Expression {
    switch (expression.type) {
        case 'group':
            return withoutGroups(expression.body);
        case 'negate':
        case 'postfix':
            return { ...expression, operand: withoutGroups(expression.operand) };
        case 'binary': {
            const [left, right] = [withoutGroups(expression.left), withoutGroups(expression.right)];
            return { ...expression, left, right };
        }
        case 'call':
            return { ...expression, values: expression.values.map(withoutGroups) };
        default:
            return expression;
    }
}

const numeral = (text: string): Expression => ({ type: 'number', text });
const digits = fc.integer({ min: 0, max: 999 }).map(String);

const tree = fc.letrec<{ node: Expression }>((tie) => {
    const node = tie('node');
    const part = fc.integer({ min: 0, max: 59 }).map(String);
    const call = (names: readonly FunctionName[], minLength: number, maxLength: number) =>
        fc
            .tuple(fc.constantFrom(...names), fc.array(node, { minLength, maxLength }))
            .map(([name, values]): Expression => ({ type: 'call', name, values }));
    const raised = fc
        .tuple(digits, fc.boolean())
        .map(([text, isNegative]): Expression =>
            isNegative ? { type: 'negate', operand: numeral(text) } : numeral(text),
        );
    return {
        node: fc.oneof(
            { depthSize: 'small', withCrossShrink: true },
            digits.map(numeral),
            fc.tuple(digits, digits).map(([a, b]) => numeral(`${a}.${b}`)),
            fc.constantFrom<Expression[]>(
                { type: 'constant', name: 'e' },
                { type: 'constant', name: 'π' },
                { type: 'variable', name: 'x' },
                { type: 'ans' },
            ),
            fc.tuple(part, part, part).map(([degrees, minutes, seconds]): Expression => ({
                type: 'angle',
                degrees,
                minutes,
                seconds,
            })),
            node.map((operand): Expression => ({ type: 'negate', operand })),
            fc
                .tuple(fc.constantFrom('!', '%', '°'), node)
                .map(([operator, operand]): Expression => ({ type: 'postfix', operator, operand })),
            fc
                .tuple(fc.constantFrom('+', '-', 'mod', 'nCr', 'nPr', '^'), node, node)
                .map(([operator, left, right]): Expression => ({
                    type: 'binary',
                    operator,
                    left,
                    right,
                    isCompact: false,
                })),
            fc
                .tuple(fc.constantFrom('×', '÷'), node, node, fc.boolean())
                .map(([operator, left, right, isCompact]): Expression => ({
                    type: 'binary',
                    operator,
                    left,
                    right,
                    isCompact,
                })),
            fc.tuple(node, raised).map(([left, right]): Expression => ({
                type: 'binary',
                operator: '^',
                left,
                right,
                isCompact: true,
            })),
            call(['sin', 'acos', 'asinh', 'tan', 'cot', 'ln', '√', '∛', 'abs', 'exp'], 1, 1),
            call(['floor', 'round', 'sign', 'erf', 'Si', 'Ei', 'atanh', 'acosh', 'log'], 1, 1),
            call(['log', 'ggT', 'kgV'], 2, 2),
            call(['max', 'min'], 2, 4),
        ),
    };
}).node;

/** Folge zufälliger Entscheidungen über die Schreibweise */
const pickFrom = (choices: readonly number[]): Pick => {
    let index = 0;
    return (...options) => {
        const choice = choices[index++ % choices.length] ?? 0;
        const option = options[choice % options.length];
        if (option === undefined) throw new Error('Keine Auswahl');
        return option;
    };
};

describe('Zufällige Syntaxbäume', () => {
    it.each(['variables', 'function'] as const)(
        'werden geschrieben und genau so wieder gelesen (%s)',
        async (vocabulary) => {
            const choices = fc.array(fc.nat({ max: 59 }), { minLength: 1, maxLength: 40 });
            await fc.assert(
                fc.property(tree, choices, (expression, decisions) => {
                    const source = write(expression, SUM, pickFrom(decisions));
                    const read = withoutGroups(parseExpression(source, vocabulary));
                    expect(read, source).toEqual(expression);
                }),
                { numRuns: 1500 },
            );
        },
    );
});

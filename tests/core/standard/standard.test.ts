import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps, withBudget } from '../../../src/core/budget.ts';
import { toText } from '../../../src/core/calculus/notation.ts';
import { fromTerm, type Value } from '../../../src/core/calculus/value.ts';
import { fraction } from '../../../src/core/calculus/term.ts';
import { parseExpression, variablesOf } from '../../../src/core/expression/parser.ts';
import { evaluateExactly, type Environment } from '../../../src/core/standard/exact.ts';
import {
    describe as detailsOf,
    present,
    presentationText,
} from '../../../src/core/standard/result.ts';
import { parseStatement, solve } from '../../../src/core/standard/solve.ts';
import { explain } from '../../../src/core/standard/steps.ts';
import { writeExpression } from '../../../src/core/standard/write.ts';
import { evaluate } from '../float.ts';
import { messageOf } from '../messages.ts';

const environment = (changes: Partial<Environment> = {}): Environment => ({
    angleUnit: 'DEG',
    ans: null,
    variables: new Map(),
    ...changes,
});
const run = (source: string, changes?: Partial<Environment>): Value =>
    evaluateExactly(parseExpression(source), environment(changes));
const result = (source: string, changes?: Partial<Environment>): string =>
    presentationText(present(run(source, changes)));

describe('exakte Standardrechnung', () => {
    it.each([
        ['1/3+1/6', '0.5'],
        ['1/3+1/4', '7/12 ≈ 0.583333333333'],
        ['0.1+0.2', '0.3'],
        ['√8+√2', '3·√(2) ≈ 4.24264068712'],
        ['1/(√2+1)', '√(2) − 1 ≈ 0.414213562373'],
        ['(√2+1)^3', '5·√(2) + 7 ≈ 14.0710678119'],
        ['√(3+2√2)', '√(2) + 1 ≈ 2.41421356237'],
        ['1/(√1+√2)+1/(√2+√3)', '√(3) − 1 ≈ 0.732050807569'],
        ['1/(√1+√2)+1/(√2+√3)+1/(√3+√4)', '1'],
        ['√(30021^2+40028^2)', '50035'],
        ['∛(10007^3)', '10007'],
        ['2^64', '18446744073709551616'],
        ['100!', '≈ 9.33262154439·10^157'],
        ['200!', '≈ 7.88657867365·10^374'],
        ['200!÷198!', '39800'],
        ['sin(60)', '√(3)/2 ≈ 0.866025403784'],
        ['cos(20)', '≈ 0.939692620786'],
        ['asin(0.5)', '30'],
        ['atan(1)+acos(0)', '135'],
        ['ln(8)', '3·ln(2) ≈ 2.07944154168'],
        ['ln(e^3)', '3'],
        ['log(1000)', '3'],
        ['log(8; 4)', '1.5'],
        ['log(0.01)', '−2'],
        ['log2(10)', '≈ 3.32192809489'],
        ['∛(-8)', '−2'],
        ['∛2', '2^(1/3) ≈ 1.25992104989'],
        ['49 nCr 6', '13983816'],
        ['5 nPr 2', '20'],
        ['3 nCr 5', '0'],
        ['ggT(84; 36)', '12'],
        ['kgV(4; 6)', '12'],
        ['kgV(0; 6)', '0'],
        ['-7 mod 3', '2'],
        ['7.5 mod 2', '1.5'],
        ['|3−5|·2', '4'],
        ['12.5%', '0.125'],
        ['exp(0)', '1'],
        ['floor(-2.5)', '−3'],
        ['ceil(2.1)', '3'],
        ['round(-2.5)', '−3'],
        ['round(2.4)', '2'],
        ['sign(√2−2)', '−1'],
        ['sign(√2·√3−√6)', '0'],
        ['max(√2; 1.4; ln(4))', '√(2) ≈ 1.41421356237'],
        ['min(√2; 1.4; ln(4))', '2·ln(2) ≈ 1.38629436112'],
        ['max(asinh(1); 1/2)', '≈ 0.88137358702'],
        ['erf(1)', '≈ 0.84270079295'],
        ['Si(π)', '≈ 1.85193705198'],
        ['10²³', '100000000000000000000000'],
        ['2^3 nCr 2', '28'],
        ['sin²(30)+cos²(30)', '1'],
        ['sin^-1(1/2)', '30'],
        ['floor(π)', '3'],
        ['round(√10)', '3'],
        ['ceil(e)', '3'],
        ['sinh(0)', '0'],
        ['asinh(1)', '≈ 0.88137358702'],
        ['acosh(2)+atanh(0.5)', '≈ 1.86626404126'],
        ['2E3+1', '2001'],
        ['10^21+1', '1000000000000000000001'],
        ['1E-7×2', '2·10^(−7)'],
        ['−√2', '−√(2) ≈ −1.41421356237'],
        ['5²+2³', '33'],
        ['sin(30°15′)', '≈ 0.503773977046'],
        ['30°15′20″+0°0′40″', '454/15 ≈ 30.2666666667'],
        ['(45/2)°', '22.5'],
        ['cot(45)', '1'],
        ['cot(90)', '0'],
        ['sec(60)', '2'],
        ['csc(30)', '2'],
    ])('%s = %s', (source, expected) => {
        expect(result(source)).toBe(expected);
    });

    it('rechnet im Bogenmaß', () => {
        expect(result('sin(π/6)', { angleUnit: 'RAD' })).toBe('0.5');
        expect(result('asin(1)', { angleUnit: 'RAD' })).toBe('π/2 ≈ 1.57079632679');
        expect(result('sign(acos(cos(0.7))−0.7)', { angleUnit: 'RAD' })).toBe('0');
    });

    it('rechnet in Gon und mit Grad in jedem Winkelmaß', () => {
        expect(result('sin(50)', { angleUnit: 'GON' })).toBe('√(2)/2 ≈ 0.707106781187');
        expect(result('tan(50)', { angleUnit: 'GON' })).toBe('1');
        expect(result('acos(0)', { angleUnit: 'GON' })).toBe('100');
        expect(result('90°', { angleUnit: 'GON' })).toBe('100');
        expect(result('sin(30°)', { angleUnit: 'RAD' })).toBe('0.5');
        expect(result('180°', { angleUnit: 'RAD' })).toBe('π ≈ 3.14159265359');
        expect(
            result('x°', {
                angleUnit: 'RAD',
                variables: new Map([['x', fromTerm(fraction(60, 1))]]),
            }),
        ).toBe('π/3 ≈ 1.0471975512');
    });

    it('führt ANS und Variablen exakt weiter', () => {
        const third = fromTerm(fraction(1, 3));
        expect(result('ans×3', { ans: third })).toBe('1');
        expect(result('r²', { variables: new Map([['r', third]]) })).toBe('1/9 ≈ 0.111111111111');
        const rough: Value = { value: 0.3333, exact: null };
        expect(result('ans×3', { ans: rough })).toBe('≈ 0.9999');
        expect(messageOf(() => run('ans'))).toBe('ANS ist noch nicht verfügbar');
        expect(messageOf(() => run('2r'))).toBe('r hat noch keinen Wert. Mit „r = 5“ zuweisen.');
    });

    it.each([
        ['1/0', 'Division durch null'],
        ['0^0', '0⁰ ist nicht definiert'],
        ['9^9^9', 'Ergebnis zu groß'],
        ['√(-1)', 'Nicht definiert'],
        ['cot(180)', 'Kotangens nicht definiert'],
        ['sec(90)', 'Sekans nicht definiert'],
        ['csc(0)', 'Kosekans nicht definiert'],
        ['log(5; 1)', 'Logarithmus zur Basis 1 ist nicht definiert'],
        ['2.5 nCr 2', 'nCr nur für ganze Zahlen ≥ 0'],
        ['ggT(1.5; 2)', 'ggT nur für ganze Zahlen'],
        ['ggT(12)', 'ggT braucht zwei Zahlen: ggT(12; 18)'],
        ['sin(1; 2)', 'sin nimmt nur ein Argument'],
        ['(1; 2)', 'Semikolon nur zwischen Argumenten'],
        ['1; 2', 'Semikolon nur zwischen Argumenten'],
        ['|3', 'Ausdruck unvollständig'],
        ['|3)', 'Betragsstrich fehlt vor „)“'],
        ['ggT(1 2', 'Operator fehlt vor „2“'],
        ['foo(2)', 'Unbekannte Funktion: foo. Für ein Produkt erst „f = 5“ zuweisen.'],
        ['det(2)', 'Unbekannte Funktion: det. Für ein Produkt erst „d = 5“ zuweisen.'],
        ['Ci(-1)', 'Nicht definiert'],
        ['1E9999', 'Zahl zu groß'],
        ['1E−9999', 'Zahl zu klein'],
    ])('%s meldet „%s“', (source, expected) => {
        expect(messageOf(() => run(source))).toBe(expected);
    });

    it.each([
        ['1E−1300×10^1301', '10'],
        ['1÷1E−1300÷10^1300', '1'],
        ['ceil(1E−2000)', '1'],
        ['floor(1−1E−2000)', '0'],
        ['1E0005', '100000'],
        ['0E9999', '0'],
        ['0E−9999', '0'],
    ])('liest auch lange Exponenten genau: %s = %s', (source, expected) => {
        expect(result(source)).toBe(expected);
    });

    // Alle haben einen Wert, aber welchen, entschiede in Gleitkomma der letzte Rundungsfehler.
    it.each([
        'sign(asinh(1)−ln(1+√2))',
        'sign(atanh(tanh(2))−2)',
        'sign(atanh(tanh(20))−20)',
        'ggT(atanh(tanh(2)); 4)',
        'kgV(4; atanh(tanh(2)))',
        '(atanh(tanh(2)))!',
        'asinh(sinh(3))!',
        'atanh(tanh(2)) nCr 1',
        '5 nPr atanh(tanh(2))',
        'floor(atanh(tanh(2)))',
    ])('rät nicht bei %s', (source) => {
        expect(messageOf(() => run(source, { angleUnit: 'RAD' }))).toBe(
            'Der Wert lässt sich nicht genau genug bestimmen',
        );
    });

    // Genau bekannt und nur zu groß; das ist etwas anderes als ungenau.
    it.each([
        '(9^9^9)!',
        '(10^20000)!',
        '(e^100000)!',
        'ggT(9^9^9; 3)',
        'ggT(10^9700; 10)',
        'kgV(12^9000; 5)',
        '9^9^9 nCr 2',
        '1000! nCr 300',
        'floor(9^9^9)',
        'sign(9^9^9−9^9^9)',
        'max(9^9^9; 9^9^9)',
    ])('nennt bei %s als Grund die Größe', (source) => {
        expect(messageOf(() => run(source))).toBe('Zwischenergebnis zu groß');
    });

    it.each([
        ['sign(asinh(1)−0.88)', 1],
        ['sign(atanh(tanh(2))−2.0000001)', -1],
        ['max(atanh(tanh(20)); 20)', 20],
        ['min(asinh(1); ln(1+√2))', Math.asinh(1)],
    ])('entscheidet %s, wo es für das Ergebnis reicht', (source, expected) => {
        expect(run(source, { angleUnit: 'RAD' }).value).toBeCloseTo(expected, 12);
    });

    it('stimmt für zufällige Rechnungen mit Gleitkommazahlen überein', async () => {
        const small = fc.integer({ min: 1, max: 40 });
        const operators = fc.constantFrom('+', '-', '×', '÷');
        await fc.assert(
            fc.property(small, small, small, operators, operators, (a, b, c, first, second) => {
                const source = `(${a}${first}√${b})${second}${c}²`;
                const { value, exact } = run(source);
                expect(exact).not.toBeNull();
                expect(value).toBeCloseTo(evaluate(source), 9);
            }),
        );
    });
});

describe('Aufwand der Vorschau', () => {
    const telescope = (count: number): string =>
        Array.from({ length: count }, (_, k) => `1/(√${k + 1}+√${k + 2})`).join('+');
    const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53];

    it.each([
        ['Teleskopsumme', telescope(24), '4'],
        ['Summe', PRIMES.map((p) => `1/(1+√${p})`).join('+'), '≈ 3.33220293563'],
        ['Produkt', PRIMES.map((p) => `(1+√${p})`).join('·'), '≈ 266084871160'],
    ])('%s vieler Wurzelausdrücke', (_, source, expected) => {
        const shown = withBudget(
            20_000,
            () => result(source),
            () => 'zu aufwendig',
        );
        expect(shown).toBe(expected);
    });
});

describe('Formelsatz der Eingabe', () => {
    it.each([
        ['3/4+√2', '3/4 + √(2)'],
        ['(1+2)/(3)', '(1 + 2)/3'],
        ['8÷4', '8 ÷ 4'],
        ['2^(3+1)', '2^(3 + 1)'],
        ['2π', '2·π'],
        ['-x²', '−x^2'],
        ['5!', '5!'],
        ['log(8;2)', 'log(8; 2)'],
        ['log2 8', 'log(8; 2)'],
        ['lg(8)', 'log(8; 10)'],
        ['10²³', '10^23'],
        ['x⁻¹', 'x^(−1)'],
        ['sin²(30)', 'sin(30)^2'],
        ['sin^-1(0,5)', 'arcsin(0.5)'],
        ['max(1,5; 2)', 'max(1.5; 2)'],
        ['asin(0,5)', 'arcsin(0.5)'],
        ['ggT(12;18)', 'ggT(12; 18)'],
        ['|x|', '|x|'],
        ['exp(2)', 'e^2'],
        ['2E-3', '2·10^(−3)'],
        ['ans+1', 'Ans + 1'],
        ['.5', '0.5'],
        ['30°15′', '30° 15′'],
        ['30°0′5"', '30° 0′ 5″'],
        ['-12,5°', '−12.5°'],
    ])('%s → %s', (source, expected) => {
        expect(toText(writeExpression(parseExpression(source)))).toBe(expected);
    });

    it('findet alle Variablen', () => {
        expect(variablesOf(parseExpression('a·(b−a)!+ggT(c;2)−√d²·π·ans'))).toEqual([
            'a',
            'b',
            'c',
            'd',
        ]);
    });
});

describe('Rechenweg', () => {
    const stepsOf = (source: string, changes?: Partial<Environment>): string[] =>
        explain(parseExpression(source), environment(changes)).map(
            ({ rule, formula }) => `${rule}: ${toText(formula)}`,
        );

    it('folgt den Vorrangregeln', () => {
        expect(stepsOf('3+4×(2−5)^2÷√16')).toEqual([
            'Subtrahieren: 3 + 4 × (−3)^2 ÷ √(16)',
            'Potenzieren: 3 + 4 × 9 ÷ √(16)',
            'Multiplizieren: 3 + 36 ÷ √(16)',
            'Wurzel ziehen: 3 + 36 ÷ 4',
            'Dividieren: 3 + 9',
            'Addieren: 12',
        ]);
    });

    it('setzt Werte ein und benennt jede Operation', () => {
        const variables = new Map([['r', { value: 3, exact: fraction(3, 1) }]]);
        expect(stepsOf('r²', { variables })).toEqual(['Wert einsetzen: 3^2', 'Quadrieren: 9']);
        expect(stepsOf('|−2|³')).toEqual(['Betrag: 2^3', 'Hoch drei: 8']);
        expect(stepsOf('5!−sin(30)')).toEqual([
            'Fakultät: 120 − sin(30)',
            'sin berechnen: 120 − 0.5',
            'Subtrahieren: 119.5',
        ]);
        expect(stepsOf('10%·(5 nCr 2)')).toHaveLength(3);
        expect(stepsOf('7')).toEqual([]);
        expect(stepsOf(Array.from({ length: 40 }, () => '1').join('+'))).toEqual([]);
    });

    it.each([
        ['√30', ['Wurzel ziehen: ≈ 5.47722557505']],
        ['ln(30)', ['ln berechnen: ≈ 3.40119738166']],
        ['2√30', ['Multiplizieren: ≈ 10.9544511501']],
        ['√2+√3', ['Addieren: ≈ 3.14626436994']],
        ['1/3', ['Dividieren: ≈ 0.333333333333']],
        ['(√30)', ['Wurzel ziehen: ≈ 5.47722557505']],
        ['−(√30)', ['Wurzel ziehen: ≈ −5.47722557505']],
        ['−√30', ['Wurzel ziehen: ≈ −5.47722557505']],
        ['((ln(30)))', ['ln berechnen: ≈ 3.40119738166']],
        ['(1/7)', ['Dividieren: ≈ 0.142857142857']],
        ['−1/7', ['Dividieren: ≈ −0.142857142857']],
        ['(√2)+(√3)', ['Addieren: ≈ 3.14626436994']],
        // Hier hat sich etwas geändert.
        ['−(−√2)', ['Vorzeichen auflösen: √(2)']],
        ['(√2)·2+1', ['Multiplizieren: 2·√(2) + 1']],
        // Am Ende steht das Ergebnis ohne überflüssige Klammern.
        ['5!−((e))', ['Fakultät: 120 − e']],
    ])('wiederholt bei %s nicht bloß die Eingabe', (source, expected) => {
        expect(stepsOf(source)).toEqual(expected);
    });

    it('zeigt mehr Ziffern oder den Teil selbst, wo zwölf nicht zum Ergebnis führen', () => {
        expect(stepsOf('ln(1+1E−13)×1E13')).toEqual([
            'Addieren: ln(1.0000000000001) × 1·10^13',
            'ln berechnen: ≈ 1·10^(−13) × 1·10^13',
            'Multiplizieren: ≈ 1',
        ]);
        expect(stepsOf('(√2×10^12+1)−√2×10^12').slice(-2)).toEqual([
            'Multiplizieren: ≈ 1414213562374.0950488 − 1414213562373.0950488',
            'Subtrahieren: 1',
        ]);
        // 158 Ziffern läse niemand.
        expect(stepsOf('(100!+1)−100!')).toEqual(['Subtrahieren: 1']);
    });

    // Auch wo das Ergebnis als Gleitkommazahl ∞ oder 0 wäre, muss die Zeile dazu passen.
    it.each([
        ['((√2×10^13+1)−√2×10^13)×10^400', 'DEG', '14142135623731.950488 − 14142135623730.950488'],
        ['((√2×10^13+1)−√2×10^13)×10^−400', 'DEG', '14142135623731.950488 − 14142135623730.950488'],
        ['(ln(1+1E−13)×1E13)×10^350', 'RAD', '1·10^(−13) × 1·10^13'],
    ] as const)('zeigt in %s genug Ziffern', (source, angleUnit, expected) => {
        const lines = stepsOf(source, { angleUnit }).join('\n');
        expect(lines).toContain(expected);
        expect(lines).not.toMatch(/14142135623700|ln\(1\)/);
    });

    it('zeigt statt 158 gleicher Ziffern auch vor einem riesigen Faktor nur die Differenz', () => {
        expect(stepsOf('((100!+1)−100!)×10^400')[0]).toBe('Subtrahieren: 1 × 10^400');
    });

    it('rechnet lange Rechenwege mit vertretbarem Aufwand nach', () => {
        const source = [2000, 1999, 1998, 1997].map((n) => `(√(${n}!)+1)−√(${n}!)`).join('+');
        const before = spentSteps();
        expect(stepsOf(source).at(-1)).toBe('Subtrahieren: 4');
        expect(spentSteps() - before).toBeLessThan(250_000);
    });

    it('kennzeichnet auch riesige gerundete Zwischenwerte', () => {
        expect(stepsOf('sinh(5000)÷cosh(5000)+2')).toEqual([
            'sinh berechnen: ≈ 1.48381419201·10^2171 ÷ cosh(5000) + 2',
            'cosh berechnen: ≈ 1.48381419201·10^2171 ÷ (1.48381419201·10^2171) + 2',
            'Dividieren: ≈ 1 + 2',
            'Addieren: ≈ 3',
        ]);
        // Jenseits von etwa 10^9600 lässt sich die Zeile nicht mehr nachrechnen.
        expect(stepsOf('1+1÷sinh(30000)')).toEqual(['Addieren: ≈ 1']);
    });

    it('führt auch bei Auslöschung in jeder Zeile zum Ergebnis', async () => {
        const [size, small] = [fc.integer({ min: 0, max: 40 }), fc.integer({ min: 1, max: 99 })];
        await fc.assert(
            fc.property(small, size, small, (radicand, exponent, summand) => {
                const big = `√${radicand}×10^${exponent}`;
                for (const line of stepsOf(`(${big}+${summand})−${big}`)) {
                    const [, formula = ''] = line.split(': ');
                    const { value } = run(formula.replace(/^≈ /, ''));
                    expect([line, Math.abs(value - summand) < 1e-4]).toEqual([line, true]);
                }
            }),
        );
    });
});

describe('Details', () => {
    const facts = (source: string): Record<string, string> =>
        Object.fromEntries(
            detailsOf(run(source)).map(({ label, content }) => [label, toText(content)]),
        );

    it('zeigt Brüche, Perioden und Winkel', () => {
        expect(facts('7÷3')).toMatchObject({
            'Gemischte Zahl': '2 1/3',
            Periode: '3',
            'Grad/Min./Sek.': '2° 20′ 0″',
            Kehrwert: '≈ 0.428571428571',
        });
        expect(facts('12.51')['Als Bruch']).toBe('1251/100');
        expect(facts('−1.75')).toMatchObject({
            'Gemischte Zahl': '−1 3/4',
            'Grad/Min./Sek.': '−1° 45′ 0″',
        });
    });

    it('zerlegt ganze Zahlen', () => {
        expect(facts('360')['Primfaktoren']).toBe('2^3 · 3^2 · 5');
        expect(facts('97')['Primfaktoren']).toBe('Primzahl');
        expect(facts('999999999989')['Primfaktoren']).toBe('Primzahl');
        expect(facts('100160063')['Primfaktoren']).toBe('10007 · 10009');
        expect(facts('10007^2')['Primfaktoren']).toBe('10007^2');
        expect(facts('999983×1000003')['Primfaktoren']).toBe('999983 · 1000003');
        expect(facts('−12')['Primfaktoren']).toBe('−2^2 · 3');
        expect(facts('100!')).toMatchObject({ Stellen: '158' });
        expect(facts('100!')['Alle Ziffern']).toHaveLength(158);
        expect(facts('47000')['Technisch']).toBe('47·10^3');
        expect(facts('0.00012')['Technisch']).toBe('120·10^(−6)');
        expect(facts('0')).toEqual({});
    });

    it('nähert irrationale Zahlen durch Brüche an', () => {
        expect(facts('π')).toMatchObject({
            '15 Ziffern': '≈ 3.14159265358979',
            Näherungsbruch: '355/113',
        });
        expect(facts('−√2')['Näherungsbruch']).toBe('−1393/985');
        expect(facts('sin(36)')['Exakt']).toBe('√(10 − 2·√(5))/4');
    });
});

describe('Gleichungen und Zuweisungen', () => {
    const solutionsOf = (source: string, changes?: Partial<Environment>) => {
        const scope = environment(changes);
        const statement = parseStatement(source, new Set(scope.variables.keys()));
        if (statement.type !== 'equation') throw new Error(statement.type);
        return solve(statement, scope);
    };
    const valuesOf = (source: string, changes?: Partial<Environment>): string[] =>
        solutionsOf(source, changes).values.map((value) => presentationText(present(value)));

    it.each([
        ['2x+3=7', ['2']],
        ['x²=5x−6', ['2', '3']],
        ['x²=2', ['−√(2) ≈ −1.41421356237', '√(2) ≈ 1.41421356237']],
        ['x³−x=0', ['−1', '0', '1']],
        ['e^x=5', ['ln(5) ≈ 1.60943791243']],
        ['2^x=8', ['3']],
        ['|x−3|=2', ['1', '5']],
        ['t·3=12', ['4']],
        ['cos(x)=x/100', ['≈ 55.9670123471']],
        ['x²=−1', []],
        ['√x=−2', []],
        ['1/x=0', []],
        ['x^π=0', ['0']],
        ['lg(x)=2', ['100']],
        ['log₂ x = 3', ['8']],
        ['log(x; 3) = −1', ['1/3 ≈ 0.333333333333']],
        ['arsinh(x) = 1', ['(e^2 − 1)/(2·e) ≈ 1.17520119364']],
        ['arcosh(x) = 1', ['(e^2 + 1)/(2·e) ≈ 1.54308063482']],
        ['1/2 = artanh(x)', ['≈ 0.46211715726']],
        ['lg(2x+1) = 1', ['4.5']],
        ['log2(x²) = 6', ['−8', '8']],
        ['x^√2=2', ['≈ 1.63252691944']],
    ])('%s', (source, expected) => {
        expect(valuesOf(source)).toEqual(expected);
    });

    // Eine Suche auf einem Raster fände hier keine oder nicht alle Lösungen.
    it.each([
        ['arcosh(x) = −1', []],
        ['lg(x) + lg(x−3) = 1', [5]],
        ['x·lg(x) = 5', [6.270919555562]],
        ['1000·lg(x) = x', [1.002310570642, 3550.260181586587]],
        ['lg(x) = 7', [1e7]],
        ['artanh(x) = x/2', [0]],
        ['Ei(x) = 1', [0.677549917814]],
        ['Ei(x) = 0', [0.372507410781]],
        ['Ci(x) = 0,2', [0.801981062611, 2.759838017104]],
        ['Si(x) = 1', [1.064839725537]],
        ['erfi(x) = 1', [0.731697153468]],
        ['log(x; −2) = 1', []],
    ])('nennt zu %s alle Lösungen %j oder keine einzige', (source, expected) => {
        const message = messageOf(() => solutionsOf(source));
        if (message === '') {
            const values = solutionsOf(source).values.map(({ value }) => value);
            expect(values).toHaveLength(expected.length);
            for (const [index, value] of expected.entries()) {
                expect(values[index]).toBeCloseTo(value, 9);
            }
        } else {
            expect(message).toBe('Diese Gleichung lässt sich hier nicht auflösen');
        }
    });

    it.each(['sin²(x) = 1/4', 'sin^2(x) = 1/4', 'sin(x)² = 1/4'])(
        'liest den Exponenten am Funktionsnamen: %s',
        (source) => {
            expect(valuesOf(source)).toEqual(['30', '150']);
        },
    );

    it('liest lg und arsinh auch dann als Funktion, wenn die Buchstaben Werte haben', () => {
        const variables = new Map(
            ['a', 'g', 'l', 'r'].map((name) => [name, fromTerm(fraction(9, 2))]),
        );
        expect(result('lg(100)', { variables })).toBe('2');
        expect(result('arsinh(1)', { variables })).toBe('≈ 0.88137358702');
        expect(result('ag(2)', { variables })).toBe('40.5');
    });

    it('gibt bei periodischen Gleichungen die bewiesene Periode an', () => {
        const periodOf = (source: string, changes?: Partial<Environment>): string | null => {
            const { period } = solutionsOf(source, changes);
            return period === null ? null : presentationText(present(period));
        };
        expect(periodOf('sin(x)=0.5')).toBe('360');
        expect(valuesOf('sin(x)=0.5')).toEqual(['30', '150']);
        expect(periodOf('tan(x)=1')).toBe('180');
        expect(valuesOf('tan(x)=1')).toEqual(['45']);
        expect(valuesOf('sin(900x)=0')).toEqual(['0', '0.2']);
        expect(valuesOf('sin(x)=cos(x)', { angleUnit: 'GON' })).toEqual(['50', '250']);
        expect(valuesOf('cos(x)=0', { angleUnit: 'RAD' })).toEqual([
            'π/2 ≈ 1.57079632679',
            '(3·π)/2 ≈ 4.71238898038',
        ]);
        expect(periodOf('x²=4')).toBeNull();
    });

    it('erkennt Identitäten und Widersprüche', () => {
        expect(solutionsOf('2x=x+x').isIdentity).toBe(true);
        expect(solutionsOf('x=x+1')).toMatchObject({ values: [], isIdentity: false });
    });

    it('benutzt gespeicherte Variablen, aber löst nach x auf', () => {
        const variables = new Map([
            ['a', fromTerm(fraction(2, 1))],
            ['x', fromTerm(fraction(9, 1))],
        ]);
        expect(valuesOf('a·x=6', { variables })).toEqual(['3']);
    });

    it('unterscheidet Zuweisung, Gleichung und Fehler', () => {
        const typeOf = (source: string, ...known: string[]): string =>
            parseStatement(source, new Set(known)).type;
        expect(typeOf('r=2.5')).toBe('assignment');
        expect(typeOf('r=2a', 'a')).toBe('assignment');
        expect(typeOf('r=r+1', 'r')).toBe('equation');
        expect(typeOf('1+1')).toBe('calculation');
        expect(messageOf(() => typeOf('a·b=4'))).toBe(
            'Nur eine Unbekannte möglich, hier sind es a und b',
        );
        // Ein Name vor einer Klammer ist kein Produkt aus f, o und o.
        expect(messageOf(() => typeOf('foo(x)=2'))).toBe(
            'Unbekannte Funktion: foo. Für ein Produkt zu viele Unbekannte: f, o, x',
        );
        // In Formeln wie dieser steht vor der Klammer dagegen ein Produkt.
        expect(messageOf(() => typeOf('2πr(r+h)=100'))).toBe(
            'Nur eine Unbekannte möglich, hier sind es r und h',
        );
        expect(messageOf(() => typeOf('xy(x−1)=0'))).toBe(
            'Nur eine Unbekannte möglich, hier sind es x und y',
        );
        expect(typeOf('ax(x+1)=0', 'a')).toBe('equation');
        expect(messageOf(() => typeOf('5=5'))).toContain('keine Unbekannte');
        expect(messageOf(() => typeOf('1=2=3'))).toBe('Nur ein Gleichheitszeichen erlaubt');
        expect(messageOf(() => typeOf('x='))).toBe('Ausdruck unvollständig');
        expect(messageOf(() => valuesOf('floor(x)=2'))).toBe(
            'Diese Gleichung lässt sich hier nicht auflösen',
        );
        expect(messageOf(() => valuesOf('sin(90x)=0'))).toBe('');
        expect(messageOf(() => valuesOf('sin(1/x)=0'))).toContain('Zu viele Lösungen');
        expect(messageOf(() => valuesOf('x=y·2', { variables: new Map() }))).toContain(
            'Unbekannte',
        );
    });

    it('findet zu ganzzahligen Lösungen genau diese', async () => {
        const root = fc.integer({ min: -9, max: 9 });
        await fc.assert(
            fc.property(root, root, (a, b) => {
                const source = `x²−(${a + b})x+(${a * b})=0`;
                const expected = [...new Set([a, b])].sort((p, q) => p - q);
                expect(solutionsOf(source).values.map(({ value }) => value)).toEqual(expected);
            }),
            { numRuns: 40 },
        );
    });
});

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toText } from '../../../src/core/calculus/notation.ts';
import { fromTerm, type Value } from '../../../src/core/calculus/value.ts';
import { fraction } from '../../../src/core/calculus/term.ts';
import { evaluate } from '../../../src/core/expression/evaluator.ts';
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
const messageOf = (action: () => unknown): string => {
    try {
        action();
        return '';
    } catch (error) {
        return error instanceof Error ? error.message : '';
    }
};

describe('exakte Standardrechnung', () => {
    it.each([
        ['1/3+1/6', '0.5'],
        ['1/3+1/4', '7/12 ≈ 0.583333333333'],
        ['0.1+0.2', '0.3'],
        ['√8+√2', '3·√(2) ≈ 4.24264068712'],
        ['1/(√2+1)', '√(2) − 1 ≈ 0.414213562373'],
        ['(√2+1)^3', '5·√(2) + 7 ≈ 14.0710678119'],
        ['√(3+2√2)', '√(2) + 1 ≈ 2.41421356237'],
        ['2^64', '18446744073709551616'],
        ['100!', '≈ 9.33262154439·10¹⁵⁷'],
        ['200!', '≈ 7.88657867365·10³⁷⁴'],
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
        ['floor(π)', '3'],
        ['round(√10)', '3'],
        ['ceil(e)', '3'],
        ['sinh(0)', '0'],
        ['asinh(1)', '≈ 0.88137358702'],
        ['acosh(2)+atanh(0.5)', '≈ 1.86626404126'],
        ['2E3+1', '2001'],
        ['10^21+1', '1000000000000000000001'],
        ['1E-7×2', '2·10⁻⁷'],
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
        ['|3)', 'Operator fehlt'],
        ['ggT(1 2', 'Operator fehlt'],
    ])('%s meldet „%s“', (source, expected) => {
        expect(messageOf(() => run(source))).toBe(expected);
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

describe('Formelsatz der Eingabe', () => {
    it.each([
        ['3/4+√2', '3/4 + √(2)'],
        ['(1+2)/(3)', '(1 + 2)/3'],
        ['8÷4', '8 ÷ 4'],
        ['2^(3+1)', '2^(3 + 1)'],
        ['2π', '2·π'],
        ['-x²', '−x^2'],
        ['5!', '5!'],
        ['log(8;2)', 'log_2(8)'],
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
            Kehrwert: '0.428571428571',
        });
        expect(facts('12.51')['Als Bruch']).toBe('1251/100');
        expect(facts('−1.75')).toMatchObject({
            'Gemischte Zahl': '−1 3/4',
            'Grad/Min./Sek.': '−1° 45′ 0″',
        });
    });

    it('zerlegt ganze Zahlen', () => {
        expect(facts('360')['Primfaktoren']).toBe('2³ · 3² · 5');
        expect(facts('97')['Primfaktoren']).toBe('Primzahl');
        expect(facts('−12')['Primfaktoren']).toBe('−2² · 3');
        expect(facts('100!')).toMatchObject({ Stellen: '158' });
        expect(facts('100!')['Alle Ziffern']).toHaveLength(158);
        expect(facts('47000')['Technisch']).toBe('47·10³');
        expect(facts('0.00012')['Technisch']).toBe('120·10⁻⁶');
        expect(facts('0')).toEqual({});
    });

    it('nähert irrationale Zahlen durch Brüche an', () => {
        expect(facts('π')).toMatchObject({
            '15 Ziffern': '3.14159265358979',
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
    ])('%s', (source, expected) => {
        expect(valuesOf(source)).toEqual(expected);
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
        expect(messageOf(() => typeOf('5=5'))).toContain('keine Unbekannte');
        expect(messageOf(() => typeOf('1=2=3'))).toBe('Nur ein Gleichheitszeichen erlaubt');
        expect(messageOf(() => typeOf('x='))).toBe('Ausdruck unvollständig');
        expect(messageOf(() => valuesOf('floor(x)=2'))).toBe(
            'Diese Gleichung lässt sich hier nicht auflösen',
        );
        expect(messageOf(() => valuesOf('sin(90x)=0'))).toBe('');
        expect(messageOf(() => valuesOf('sin(x²)=0'))).toContain('Zu viele Lösungen');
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

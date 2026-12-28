import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { toText } from '../../../src/core/calculus/notation.ts';
import {
    call,
    expand,
    integer,
    squareRoot,
    sum,
    product,
    ONE,
} from '../../../src/core/calculus/term.ts';
import { fromTerm, type Value } from '../../../src/core/calculus/value.ts';
import { CalculatorError } from '../../../src/core/errors.ts';
import { BallArithmetic } from '../../../src/core/exact/ball.ts';
import type { AngleUnit } from '../../../src/core/expression/evaluator.ts';
import { parseExpression } from '../../../src/core/expression/parser.ts';
import { evaluateExactly, evaluateResult } from '../../../src/core/standard/exact.ts';
import { explain } from '../../../src/core/standard/steps.ts';
import {
    describe as detailsOf,
    present,
    presentationText,
} from '../../../src/core/standard/result.ts';

const run = (source: string, angleUnit: AngleUnit = 'DEG', ans: Value | null = null): Value =>
    evaluateExactly(parseExpression(source), { angleUnit, ans, variables: new Map() });
const result = (source: string, angleUnit?: AngleUnit): string =>
    presentationText(present(run(source, angleUnit)));
function errorOf(source: string, angleUnit?: AngleUnit): string {
    try {
        return `Ergebnis ${result(source, angleUnit)}`;
    } catch (error) {
        if (error instanceof CalculatorError) return `${error.code}: ${error.message}`;
        throw error;
    }
}

describe('Exakte Ergebnisse gewinnen gegen Gleitkommazahlen', () => {
    it.each([
        ['2^100 mod 7', '2'],
        ['2^64 mod 10', '6'],
        ['2^60 mod 1000', '976'],
        ['100! mod 101', '100'],
        ['20! mod 23', '11'],
        ['28! mod 29', '28'],
        ['(7^7000) mod 13', '9'],
        ['123456789*987654321 mod 10', '9'],
        ['0.3 mod 0.1', '0'],
        ['floor(4.35*100)', '435'],
        ['floor(0.29*100)', '29'],
        ['round(1.005*100)', '101'],
        ['ceil(1.1*1.1*100)', '121'],
        ['floor(√3*√3)', '3'],
        ['floor(log(1000;10))', '3'],
        ['10^20+1−10^20', '1'],
        ['10^15+0.1−10^15', '0.1'],
        ['(10^10+1)²−10^20', '20000000001'],
        ['12345678901234567890 − 12345678901234567889', '1'],
        ['10^12+π−10^12', 'π ≈ 3.14159265359'],
        ['√(0.1+0.2−0.3)', '0'],
        ['ggT(10^20; 15)', '5'],
        ['ggT(12345678901234567890; 9876543210)', '90'],
        ['ggT(2^64; 6^40)', '1099511627776'],
        ['kgV(10^16; 3)', '30000000000000000'],
        ['kgV(2^60; 3)', '3458764513820540928'],
        ['(10^50) nCr 2', '≈ 5·10^99'],
        ['100! nCr 3', '≈ 1.35475172841·10^473'],
        ['((0.1+0.2)*10)!', '6'],
        ['1E-305', '1·10^(−305)'],
    ])('%s = %s', (source, expected) => {
        expect(result(source)).toBe(expected);
    });

    it('rechnet mit großen ganzen Zahlen wie BigInt', async () => {
        const large = fc.bigInt({ min: 1n, max: 10n ** 30n });
        const modulo = (a: bigint, b: bigint): bigint => ((a % b) + b) % b;
        const wholeOf = (source: string): bigint | null => {
            const { exact } = run(source);
            return exact?.type === 'number' && exact.value.d === 1n ? exact.value.n : null;
        };
        await fc.assert(
            fc.property(large, large, large, (a, b, c) => {
                expect(wholeOf(`(${a}·${b}−${c}) mod 9973`)).toBe(modulo(a * b - c, 9973n));
                expect(wholeOf(`(${a}+${b})−${a}`)).toBe(b);
                const quotient = a * b >= c ? (a * b) / c : 0n;
                fc.pre(quotient < 10n ** 30n);
                expect(wholeOf(`floor(${a}·${b}/${c})`)).toBe(quotient);
            }),
        );
    });

    it('rundet irrationale Werte jeder Größe', () => {
        expect(result('round(π·10^9)')).toBe('3141592654');
        expect(result('floor(10^29·π)')).toBe('314159265358979323846264338327');
        expect(result('round(−√2·10^9)')).toBe('−1414213562');
        expect(result('10π mod 3')).toBe('10·π − 30 ≈ 1.4159265359');
        expect(result('2√2 mod √2')).toBe('0');
        expect(result('floor(ln(6)−ln(2)−ln(3))')).toBe('0');
        expect(result('floor(asinh(1)·10)')).toBe('≈ 8');
        expect(errorOf('floor(asinh(1)−ln(1+√2))')).toContain('nicht genau genug bestimmen');
    });
});

const OPEN = 'undecided: Der Wert lässt sich nicht genau genug bestimmen';

describe('Bewiesene Definitionsfehler', () => {
    it.each([
        ['1/(0.3−0.2−0.1)', 'Division durch null'],
        ['1/(0.1+0.2−0.3)', 'Division durch null'],
        ['1/(√2*√2−2)', 'Division durch null'],
        ['1/(√3*√3−3)', 'Division durch null'],
        ['1/(sin(60)²+cos(60)²−1)', 'Division durch null'],
        ['1/(sin(1)²+cos(1)²−1)', 'Division durch null'],
        ['ln(√2*√2−2)', 'Logarithmus nur für Werte > 0'],
        ['(0.1+0.2−0.3)^0', '0⁰ ist nicht definiert'],
        ['5 mod (0.1+0.2−0.3)', 'Modulo durch null'],
        ['0^(−√2)', 'Division durch null'],
        ['√(-1)²', 'Nicht definiert'],
        ['0*tan(90)', 'Tangens nicht definiert'],
        ['asinh(1)·tan(12345678901234567890)', 'Tangens nicht definiert'],
        ['atanh(1)', 'Nicht definiert'],
        ['acosh(0.5)', 'Nicht definiert'],
        ['(0.1−√3)^(10^20+π)', 'Nicht definiert'],
        ['log(5; 1)', 'Logarithmus zur Basis 1 ist nicht definiert'],
        ['2.5 nCr 2', 'nCr nur für ganze Zahlen ≥ 0'],
        ['(10^20+0.5) nCr 2', 'nCr nur für ganze Zahlen ≥ 0'],
        ['ggT(1.5; 2)', 'ggT nur für ganze Zahlen'],
        ['(−3)!', 'Fakultät nur für ganze Zahlen ≥ 0'],
        // Als Gleitkommazahl sind diese Werte ganz.
        ['exp(−2E3)!', 'Fakultät nur für ganze Zahlen ≥ 0'],
        ['(1+exp(−2E3))!', 'Fakultät nur für ganze Zahlen ≥ 0'],
        ['(asinh(1)·exp(−2E3))!', 'Fakultät nur für ganze Zahlen ≥ 0'],
        ['5 nCr exp(−2E3)', 'nCr nur für ganze Zahlen ≥ 0'],
        ['ggT(exp(−2E3); 4)', 'ggT nur für ganze Zahlen'],
        ['kgV(4; asinh(1)·exp(−2E3))', 'kgV nur für ganze Zahlen'],
        // arctan 2 + arctan ½ = 90°
        ['tan(atan(2)+atan(1/2))', 'Tangens nicht definiert'],
        ['tan(asin(1/3)+acos(1/3))', 'Tangens nicht definiert'],
        ['1/(atan(2)+atan(1/2)−90)', 'Division durch null'],
    ])('%s: %s', (source, expected) => {
        expect(errorOf(source)).toBe(`domain: ${expected}`);
        if (!source.includes('90')) expect(errorOf(source, 'RAD')).toBe(`domain: ${expected}`);
    });

    it('lässt offen, ob eine Zahl ganz ist, wenn es keine Rechnung zeigt', () => {
        expect(errorOf('(1+exp(−1E9))!')).toBe(OPEN);
        expect(result('((log(2)+log(5))·5)!')).toBe('120');
        expect(present(run('Ans!', 'DEG', { value: 5, exact: null })).plain).toBe('120');
    });

    it.each([
        ['atan(2)+atan(1/2)', '90', 'π/2 ≈ 1.57079632679'],
        ['atan(2)+atan(3)', '135', '(3·π)/4 ≈ 2.35619449019'],
        ['4·atan(1/5)−atan(1/239)', '45', 'π/4 ≈ 0.785398163397'],
        ['2·asin(0.6)−acos(0.28)', '0', '0'],
        ['asin(1/3)+acos(1/3)', '90', 'π/2 ≈ 1.57079632679'],
        ['atan(1/2)+atan(1/3)', '45', 'π/4 ≈ 0.785398163397'],
    ])('erkennt %s als %s° oder %s', (source, degrees, radians) => {
        expect(result(source, 'DEG')).toBe(degrees);
        expect(result(`${source}−${degrees}`, 'DEG')).toBe('0');
        expect(result(source, 'RAD')).toBe(radians);
        expect(run(`${source}−(${radians.split(' ≈ ')[0] ?? ''})`, 'RAD').value).toBe(0);
    });

    it('verwechselt keinen Winkel mit einem fast gleichen', () => {
        expect(run('atan(2)+atan(1/2)−90+10^(−40)').value).toBe(1e-40);
        expect(result('atan(1/5)−asin(1/5)')).toContain('≈ −0.227');
    });

    it('hält 0^√2 für null und nicht für einen Fehler', () => {
        expect(result('0^√2')).toBe('0');
        expect(result('|10^10−√(10^20+1)|')).toBe('≈ 5·10^(−11)');
    });

    it('zeigt statt eines Rundungsrests, dass ein Wert offen bleibt', () => {
        expect(errorOf('1/(asinh(1)−ln(1+√2))')).toBe(OPEN);
        expect(result('asinh(1)−ln(1+√2)')).toBe('≈ 0');
    });

    // ln(cosh 1 + sinh 1) ist 1, nur zeigt das keine Rechnung: Die Klammern sind vielleicht null.
    it.each([
        '0/(ln(cosh(1)+sinh(1))−1)',
        '0·(1/(ln(cosh(1)+sinh(1))−1))',
        '(ln(cosh(1)+sinh(1))−1)/(ln(cosh(1)+sinh(1))−1)',
        '(ln(cosh(1)+sinh(1))−1)^0',
        '0·(ln(cosh(1)+sinh(1))−1)^(−2)',
        '0·(ln(cosh(1)+sinh(1))−1)^(1/3)',
        '0·√(ln(cosh(1)+sinh(1))−1)',
        '0·ln(ln(cosh(1)+sinh(1))−1)',
        '0·cot(ln(cosh(1)+sinh(1))−1)',
        '0·csc(ln(cosh(1)+sinh(1))−1)',
        '0/log(5; ln(cosh(1)+sinh(1)))',
        '0·log(5; ln(cosh(1)+sinh(1)))',
        '0·asin(ln(cosh(1)+sinh(1)))',
        '0·acos(−ln(cosh(1)+sinh(1)))',
    ])('%s hebt eine mögliche Lücke nicht weg', (source) => {
        expect(errorOf(source, 'RAD')).toBe(OPEN);
    });

    it.each([
        ['tan', 'π/2'],
        ['sec', 'π/2'],
    ])('%s hat vielleicht auch dicht neben %s keinen Wert', (name, angle) => {
        expect(errorOf(`0·${name}(${angle}+ln(cosh(1)+sinh(1))−1)`, 'RAD')).toBe(OPEN);
    });

    it.each([
        ['√((ln(cosh(1)+sinh(1))−1)²)', '≈ 0'],
        ['√|ln(cosh(1)+sinh(1))−1|+1', '≈ 1'],
        ['0·asin(1−e^(−5000))', '0'],
        ['0·(ln(cosh(1)+sinh(1))−1)^3', '0'],
        ['0/e^(e^100)', '0'],
        ['0/e^(−(10^400))', '0'],
        ['0/(2·e^(−(10^400)))', '0'],
    ])('%s hat trotzdem den Wert %s', (source, expected) => {
        expect(result(source, 'RAD')).toBe(expected);
    });

    it('sagt auch hinter einer möglichen Lücke, wenn eine Zahl nur zu groß ist', () => {
        const tooLarge = 'overflow: Zwischenergebnis zu groß';
        expect(errorOf('tan(10^2000)', 'RAD')).toBe(tooLarge);
        expect(errorOf('sin(10^2000)/sin(10^2000)', 'RAD')).toBe(tooLarge);
    });

    // In Gleitkomma ist tanh(750) = 1; das beweist nichts über den wahren Wert.
    it.each([
        ['√2+5/(1−tanh(750))', '≈ 6.91294121063·10^651'],
        ['ln(3)−ln(1−tanh(750))+1', '≈ 1501.40546511'],
        ['floor(5/(1−tanh(750)))', 'overflow: Zwischenergebnis zu groß'],
        ['1/(1−tanh(1500))', OPEN],
        ['ln(1−tanh(1500))', OPEN],
        ['log(2; 1+10^(−2000))', OPEN],
    ])('%s hält einen Rundungsrest nicht für einen Beweis', (source, expected) => {
        expect(errorOf(source).replace('Ergebnis ', '')).toBe(expected);
    });
});

describe('Ränder des Definitionsbereichs', () => {
    it.each([
        ['asin(log(2)+log(5))', '90'],
        ['asin(−log(2)−log(5))', '−90'],
        ['acos(log(2)+log(5))', '0'],
        ['√(log(2)+log(5)−1)', '0'],
        ['∛(ln(6)−ln(2)−ln(3))', '0'],
        ['√(cos(20)−cos(40)−cos(80))', '0'],
        ['cos(20)−cos(40)−cos(80)', '0'],
        ['floor(4·cos(36)−√5)', '1'],
        ['4·cos(36)−√5', '1'],
        ['√(log(2)+log(5)+3)', '2'],
        ['sin(29+log(2)+log(5))', '0.5'],
        ['(3·log(2)+3·log(5))!', '6'],
        ['(−8)^(log(2)+log(5))', '−8'],
        ['(−8)^(log(2)+log(5)+0.5)', 'domain: Nicht definiert'],
        ['(−8)^√2', 'domain: Nicht definiert'],
        ['(−8)^(asinh(1)/ln(1+√2))', OPEN],
        ['tan(89+log(2)+log(5))', 'domain: Tangens nicht definiert'],
        ['1/(ln(6)−ln(2)−ln(3))', 'domain: Division durch null'],
        ['1/(tan(20)·tan(40)·tan(80)−√3)', 'domain: Division durch null'],
        ['1/(2^√2−4^(√2/2))', 'domain: Division durch null'],
        ['√(3^π−9^(π/2))', '0'],
        ['ln(cos(20)−cos(40)−cos(80))', 'domain: Logarithmus nur für Werte > 0'],
        ['5 mod (ln(6)−ln(2)−ln(3))', 'domain: Modulo durch null'],
        ['(ln(6)−ln(2)−ln(3))^0', 'domain: 0⁰ ist nicht definiert'],
        ['log(5; log(2)+log(5))', 'domain: Logarithmus zur Basis 1 ist nicht definiert'],
    ])('%s: %s', (source, expected) => {
        expect(errorOf(source).replace('Ergebnis ', '')).toBe(expected);
    });
});

describe('Große Zwischenwerte', () => {
    it.each([
        ['√2*200!/199!', '200·√(2) ≈ 282.842712475'],
        ['e^1000/e^999', 'e ≈ 2.71828182846'],
        ['(200!)/(199!)*π', '200·π ≈ 628.318530718'],
        ['10^309*π/10^309', 'π ≈ 3.14159265359'],
        ['2^20001÷2^20000', '2'],
        ['10^6000/10^5999', '10'],
        ['1001!/1000!', '1001'],
        ['2000!/1999!', '2000'],
        ['2^30000/2^29999', '2'],
        ['2^30000−2^30000', '0'],
        ['0×2^30000', '0'],
        ['ln(10^400)', '400·ln(10) ≈ 921.034037198'],
        ['log(200!)', '≈ 374.89688864'],
        ['√(200!)', '≈ 2.80830530278·10^187'],
        ['1/1E-400', '1·10^400'],
        ['9^9^9/9^9^9', '≈ 1'],
        ['√2·200!', '≈ 1.1153306521·10^375'],
        ['e^1000', 'e^1000 ≈ 1.97007111402·10^434'],
        ['π·10^(−400)', '≈ 3.14159265359·10^(−400)'],
    ])('%s = %s', (source, expected) => {
        expect(result(source)).toBe(expected);
    });

    it('behält den exakten Wert auch jenseits der Gleitkommazahlen', () => {
        const huge = run('√2·200!');
        expect(huge.value).toBe(Infinity);
        expect(presentationText(present(run('ans/200!', 'DEG', huge)))).toBe(
            '√(2) ≈ 1.41421356237',
        );
        expect(errorOf('ans+1')).toContain('ANS');
    });

    it.each([
        ['9^9^9', 'Ergebnis zu groß'],
        ['e^(10^20)', 'Ergebnis zu groß'],
        ['cosh(3000)²−sinh(3000)²', 'Zwischenergebnis zu groß'],
        ['√(10^3000+10^1500)−10^1500', 'Zwischenergebnis zu groß'],
        ['5001!/5000!', 'Zwischenergebnis zu groß'],
        ['floor(e^(10^20))', 'Zwischenergebnis zu groß'],
        ['1000! nCr 300', 'Zwischenergebnis zu groß'],
        ['1000! nCr 2000', 'Zwischenergebnis zu groß'],
        ['1000! nPr 2000', 'Zwischenergebnis zu groß'],
        ['(10^300) nCr 2000', 'Zahl zu groß für nCr'],
    ])('%s nennt den wahren Grund: %s', (source, expected) => {
        expect(errorOf(source)).toBe(`overflow: ${expected}`);
    });
});

describe('Garantierte Ziffern', () => {
    const digitsOf = (source: string, angleUnit?: AngleUnit): string => {
        const detail = detailsOf(run(source, angleUnit)).find(
            ({ label }) => label === '15 Ziffern',
        );
        return detail === undefined ? '' : toText(detail.content);
    };

    // Vergleichswerte aus einer unabhängigen Rechnung mit 900 Stellen
    it.each([
        ['√1000001−1000', '0.000499999875000062'],
        ['π×10^15 − 3141592653589793', '0.23846264338328'],
        ['√(10^20+1)−10^10', '5·10⁻¹¹'],
        ['1−cos(0.01)', '1.52308709506722·10⁻⁸'],
        ['tan(89.9999999)', '572957795.130823'],
        ['ln(1+1E-10)', '9.9999999995·10⁻¹¹'],
        ['(1+1E-9)^(10^9)', '2.7182818270999'],
        ['√29−(8.46−e)', '−0.356553364406451'],
        ['tan(89.999999999)', '57295779513.0823'],
        ['sec(89.999999)', '57295779.5130823'],
        ['cot(0.000001)', '57295779.5130823'],
        ['sin(36000000.001)', '0.0000174532925190572'],
        ['sin(10^30)', '−0.984807753012208'],
        ['cos(10^30)', '0.17364817766693'],
        ['asinh(1E-9)', '1·10⁻⁹'],
        ['log(80)', '1.90308998699194'],
    ])('%s ≈ %s', (source, expected) => {
        expect(digitsOf(source)).toBe(`≈ ${expected}`);
    });

    it.each([
        ['sin(1E22)', '−0.852200849767189'],
        ['tan(1E16)', '−1.24517343571841'],
        ['sin(10^30)', '−0.0901169019121381'],
        ['cos(1E-9)−1', '−5·10⁻¹⁹'],
    ])('im Bogenmaß: %s ≈ %s', (source, expected) => {
        expect(digitsOf(source, 'RAD')).toBe(`≈ ${expected}`);
    });

    // Hier löschen sich bis zu 2000 Bits aus, bevor die erste Ziffer feststeht.
    it.each([
        ['cosh(700)²−sinh(700)²', 1],
        ['cosh(708)²−sinh(708)²', 1],
        ['cosh(750)²−sinh(750)²', 1],
        ['√(10^1220+10^610)−10^610', 0.5],
        ['√(10^1400+10^700)−10^700', 0.5],
        ['(1−tanh(712))·e^1424+√2·π', 2 + Math.SQRT2 * Math.PI],
    ])('%s übersteht die Auslöschung', (source, expected) => {
        expect(run(source).value).toBeCloseTo(expected, 14);
    });

    it('verspricht keine 15 Ziffern, wo weniger feststehen', () => {
        const si = (argument: number): Value => fromTerm(call('Si', integer(argument)));
        expect(presentationText(present(si(5000)))).toBe('≈ 1.57076543263');
        expect(detailsOf(si(5000)).map(({ label }) => label)).not.toContain('15 Ziffern');
        expect(detailsOf(si(5)).map(({ label }) => label)).toContain('15 Ziffern');
    });

    it('reduziert riesige Winkel exakt', () => {
        expect(result('sin(1E16)²+cos(1E16)²', 'RAD')).toBe('1');
        expect(result('sin(31415926535897932π)', 'RAD')).toBe('0');
        expect(result('sin(170!)')).toBe('0');
    });
});

describe('Rechenaufwand', () => {
    it('multipliziert viele Klammern nicht aus', () => {
        const primes = [3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53];
        const factors = primes.map((prime) => sum(ONE, squareRoot(integer(prime))));
        expect(expand(product(...factors)).type).toBe('product');
        const source = primes.map((prime) => `(1+√${prime})`).join('·');
        expect(result(source)).toBe('≈ 110215962377');
        expect(result('(π+e)^20×(π+√2)^20×(e+√3)^20×(π+√5)^20')).toBe('≈ 1.28466065605·10^56');
    });

    it.each(['asinh', 'atanh', 'cot'])(
        'verschachteltes %s rechnet jedes Argument einmal',
        (name) => {
            const nest = (count: number): string =>
                `${`${name}(`.repeat(count)}0.001${')'.repeat(count)}`;
            const spies = (['ln', 'wave'] as const).map((method) =>
                vi.spyOn(BallArithmetic.prototype, method),
            );
            const countCalls = (depth: number): number => {
                spies.forEach((spy) => spy.mockClear());
                run(nest(depth), 'RAD');
                return spies.reduce((total, { mock }) => total + mock.calls.length, 0);
            };
            const [short, long] = [countCalls(5), countCalls(10)];
            spies.forEach((spy) => {
                spy.mockRestore();
            });
            // Doppelte Tiefe kostet höchstens viermal so viel, nicht das 32-Fache.
            expect(long).toBeLessThanOrEqual(4 * short);
        },
    );

    it('zählt große Auswahlen, solange ihr Ergebnis nicht zu lang ist', () => {
        expect(result('100000 nCr 2000')).toBe('≈ 5.48724984233·10^4255');
        expect(result('100000 nPr 2000')).toBe('≈ 1.81972299782·10^9991');
        expect(result('100000 nCr 98000')).toBe(result('100000 nCr 2000'));
        expect(result('(10^300) nCr 0')).toBe('1');
        expect(errorOf('100000 nCr 50000')).toContain('zu groß');
    });

    it('bricht wiederholtes Quadrieren mit ANS ab', () => {
        const square = parseExpression('Ans×Ans');
        let ans: Value = fromTerm(integer(7));
        let presses = 0;
        expect(() => {
            for (; presses < 40; presses += 1) {
                ans = evaluateExactly(square, { angleUnit: 'DEG', ans, variables: new Map() });
            }
        }).toThrow('Ergebnis zu groß');
        // 7^(2^16) hat 55385 Ziffern.
        expect(presses).toBe(16);
    });

    it('behält von einem großen gerundeten ANS die Stellen hinter dem Komma', () => {
        const chain = (start: number, ...sources: readonly string[]): string => {
            let ans: Value = { value: start, exact: null };
            for (const source of sources) {
                const expression = parseExpression(source);
                ans = evaluateResult(expression, { angleUnit: 'DEG', ans, variables: new Map() });
            }
            return presentationText(present(ans));
        };
        // Lösung von x⁵ = x + 1
        const root = 1.1673039782614187;
        // 2^100 lässt durch 360 geteilt den Rest 16: cos(1,1673…° − 16°)
        expect(chain(root, 'Ans−2^100', 'cos(Ans)')).toBe('≈ 0.966677460244');
        expect(chain(root, 'Ans−2^100', 'Ans+2^100')).toBe('≈ 1.16730397826');
        expect(chain(root, 'Ans·10^300', 'Ans÷10^300')).toBe('≈ 1.16730397826');
        // Aus gesammelten Rundungen wird weiter eine glatte Zahl.
        expect(chain(5, 'Ans÷7·10^40', 'Ans÷10^40', 'Ans·7', 'Ans!')).toBe('≈ 120');
    });

    it('multipliziert aus, solange das Ergebnis kurz bleibt', () => {
        const { exact } = run('(√2+1)·(√2−1)·(√3+√2)·(√3−√2)·(√5+1)');
        expect(exact).toEqual(sum(squareRoot(integer(5)), ONE));
    });
});

describe('Rechenweg großer Zwischenwerte', () => {
    const stepsOf = (source: string): string[] =>
        explain(parseExpression(source), {
            angleUnit: 'DEG',
            ans: null,
            variables: new Map(),
        }).map(({ formula }) => toText(formula));

    it.each([
        ['9^9^9/9^9^9', ['9^387420489/9^(9^9)', '9^387420489/9^387420489', '≈ 1']],
        ['log(10^40000)', ['≈ 40000']],
        ['2^40000/2^39999', ['≈ 2']],
        // Als Bruch wäre die Potenz zu lang, ihr Wert ist trotzdem eine gewöhnliche Zahl.
        ['1.0001^10000×2', ['≈ 2.71814592683 × 2', '≈ 5.43629185365']],
    ])('%s lässt stehen, was sich allein nicht zeigen lässt', (source, expected) => {
        expect(stepsOf(source)).toEqual(expected);
        expect(result(source)).toBe(expected.at(-1));
    });
});

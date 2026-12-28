import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps, withBudget } from '../../../src/core/budget.ts';
import { toText } from '../../../src/core/calculus/notation.ts';
import { preciseValue } from '../../../src/core/calculus/precise.ts';
import { subtract, sum } from '../../../src/core/calculus/term.ts';
import { CalculatorError } from '../../../src/core/errors.ts';
import {
    add,
    divide,
    fromNumber,
    multiply,
    ONE,
    rational,
    type Rational,
} from '../../../src/core/exact/rational.ts';
import type { AngleUnit } from '../../../src/core/expression/evaluator.ts';
import { describeOutcome, remarksOn } from '../../../src/core/standard/domain.ts';
import { analyse } from '../../../src/core/trigonometry/analysis.ts';
import { present, presentationText } from '../../../src/core/standard/result.ts';
import { parseStatement, solve, type Solution } from '../../../src/core/standard/solve.ts';
import { term } from '../calculus/arbitrary.ts';

const solutionOf = (
    source: string,
    angleUnit: AngleUnit = 'RAD',
    ans: number | null = null,
): Solution => {
    const statement = parseStatement(source, new Set());
    if (statement.type !== 'equation') throw new Error(statement.type);
    const rounded = ans === null ? null : { value: ans, exact: null };
    return solve(statement, { angleUnit, ans: rounded, variables: new Map() });
};
const write = ({ values }: Solution): string =>
    values.map((value) => presentationText(present(value))).join('; ');
const written = (source: string, angleUnit?: AngleUnit): string =>
    write(solutionOf(source, angleUnit));
const outcome = (source: string, angleUnit: AngleUnit = 'RAD'): string =>
    toText(describeOutcome(solutionOf(source, angleUnit), angleUnit, 'jede Zahl'));

/** Vergleicht mit unabhängig bestimmten Dezimalwerten; die Liste muss bewiesen vollständig sein. */
function expectRoots(source: string, expected: readonly number[], angleUnit?: AngleUnit): Solution {
    const solution = solutionOf(source, angleUnit);
    const label = `${source}: ${solution.values.map(({ value }) => value).join('; ')}`;
    expect(solution.values, label).toHaveLength(expected.length);
    const sorted = expected.toSorted((a, b) => a - b);
    for (const [index, { value }] of solution.values.entries()) {
        const target = sorted[index] ?? NaN;
        expect(Math.abs(value - target), label).toBeLessThanOrEqual(1e-9 * Math.abs(target));
    }
    expect(solution.isComplete, label).toBe(true);
    return solution;
}

describe('Gleichungen mit bekannten Lösungen', () => {
    it.each<[string, readonly number[]]>([
        ['sinh(x)=1', [0.881373587019543]],
        ['cosh(x)=2', [-1.3169578969248166, 1.3169578969248166]],
        ['cosh(x)=1', [0]],
        ['cosh(x)=0.5', []],
        ['tanh(x)=0.5', [0.5493061443340549]],
        ['tanh(x)=1', []],
        ['asin(x)=0.5', [0.479425538604203]],
        ['asin(x)=2', []],
        ['acos(x)=1', [0.5403023058681398]],
        ['acos(x)=-1', []],
        ['asinh(x)=1', [1.1752011936438014]],
        ['acosh(x)=1', [1.5430806348152437]],
        ['atanh(x)=0.5', [0.46211715726000974]],
        ['1/x=x²', [1]],
        ['1/x=x', [-1, 1]],
        ['x+1/x=5/2', [0.5, 2]],
        ['1/(x-1)+1/(x+1)=1', [1 - Math.SQRT2, 1 + Math.SQRT2]],
        ['(x+1)/(x-2)=x', [(3 - Math.sqrt(13)) / 2, (3 + Math.sqrt(13)) / 2]],
        ['x·e^x=1', [0.5671432904097838]],
        ['x·e^x=-0.001', [-9.11800647040274, -0.001001001502671886]],
        ['ln(x)+x=3', [2.207940031569323]],
        ['ln(x)=x-2', [0.15859433956303937, 3.1461932206205825]],
        ['e^x+x=2', [0.4428544010023886]],
        ['e^x=x+2', [-1.8414056604369606, 1.1461932206205827]],
        ['e^x=3x', [0.6190612867359451, 1.5121345516578424]],
        ['e^x=3x^2', [-0.4589622675369485, 0.9100075724887091, 3.7330790286328144]],
        ['x·ln(x)=2', [2.3457507549227654]],
        ['x·ln(x)=1', [1.7632228343518968]],
        ['x^x=2', [1.5596104694623694]],
        ['x^x=4', [2]],
        ['2^x=x²', [-0.7666646959621231, 2, 4]],
        ['2^x=100-x', [6.546181705060446]],
        ['x·2^x=8', [2]],
        ['2^x+3^x=13', [2]],
        ['3^x=5·2^x', [Math.log(5) / Math.log(1.5)]],
        ['e^x+e^(-x)=4', [-1.3169578969248166, 1.3169578969248166]],
        ['√x=x', [0, 1]],
        ['√(x-1)=x-3', [5]],
        ['√(1-x²)=x', [Math.SQRT1_2]],
        ['√(x+1)+√(x-2)=3', [3]],
        ['√(x+√x)=2', [((Math.sqrt(17) - 1) / 2) ** 2]],
        ['√(1+√(1+x))=x', [(1 + Math.sqrt(5)) / 2]],
        ['x³-2x-1=0', [-1, (1 - Math.sqrt(5)) / 2, (1 + Math.sqrt(5)) / 2]],
        ['∛(∛(∛(x+1)+1)+1)=1', [-2]],
        ['|x-2|=x/2', [4 / 3, 4]],
        ['|x|=x^2', [-1, 0, 1]],
        ['||x|-3|=1', [-4, -2, 2, 4]],
        ['sin(x)=x/2', [-1.895494267033981, 0, 1.895494267033981]],
        [
            'sin(x)=x/10',
            [
                -8.423203932360492, -7.068174358095818, -2.852341894450092, 0, 2.852341894450092,
                7.068174358095818, 8.423203932360492,
            ],
        ],
        ['x²=sin(x)', [0, 0.8767262153950625]],
        ['atan(sinh(x))=sin(x)', [0]],
        ['e^x=x+1', [0]],
        ['e^x=e·x', [1]],
        ['ln(x)=x-1', [1]],
        ['e^x=x', []],
        ['e^x=x^10', [-0.9127652716086226, 1.1183255915896297, 35.77152063957297]],
        ['(x-π)^4=16', [Math.PI - 2, Math.PI + 2]],
        ['x³=π·x', [-Math.sqrt(Math.PI), 0, Math.sqrt(Math.PI)]],
        ['√2·x³-5x+1=0', [-1.9732898764292723, 0.20234320825412663, 1.7709466681751458]],
        ['x^3-π*x+1=0', [-1.914161588791582, 0.329719883447429, 1.5844417053441526]],
        ['x^15=x', [-1, 0, 1]],
        ['x^15-x-1=0', [1.0489849347570344]],
        ['x^21-3x+1=0', [-1.0708796815399442, 0.3333333333651997, 1.0361607586022763]],
        ['1000*(1+x/100)^20=2000', [-203.5264923841377, 3.5264923841377]],
        ['x^1500=x²', [-1, 0, 1]],
        ['x^3000-2x^1500+1=0', [-1, 1]],
        ['x^2001-3x+1=0', [-1.0006933007924719, 0.33333333333333337, 1.0003467203264131]],
    ])('%s', (source, expected) => {
        expectRoots(source, expected);
    });

    it('verliert beim Logarithmieren keine Lösung, bei der beide Seiten null sind', () => {
        const { values } = solutionOf('x^2·e^x=(x^2-x)·3^x');
        expect(values.map(({ value }) => value.toFixed(6))).toEqual([
            '-2.955449',
            '0.000000',
            '3.459578',
        ]);
    });

    it('findet alle 14 Lösungen von (x − 1)·…·(x − 14) = 1 ohne lange Zerlegung', () => {
        const factors = Array.from({ length: 14 }, (_, index) => `(x-${index + 1})`).join('');
        const { values, isComplete } = withBudget(
            400_000,
            () => solutionOf(`${factors}=1`),
            () => {
                throw new Error('zu aufwendig');
            },
        );
        expect(values.map(({ value }) => Math.round(value))).toEqual(
            Array.from({ length: 14 }, (_, index) => index + 1),
        );
        // Die Steigung bei 14 ist 13!; so nah liegt die letzte Lösung an der ganzen Zahl.
        expect((values.at(-1)?.value ?? 0) - 14).toBeCloseTo(1 / 6_227_020_800, 14);
        expect(isComplete).toBe(true);
    });

    it('verliert bei Ersetzungen wie t = e^x keine Stellen nahe 0', () => {
        // Mit x ≈ 10⁻⁹ ist t = 1 + x nur auf sieben Stellen von x genau.
        const root = 1e-9 - 1.25e-18;
        expectRoots('e^(3x)+e^x=2+4·10^(-9)', [root]);
        expectRoots('(e^(3x)+e^x)/x=(2+4·10^(-9))/x', [root]);
        // (1 + x)^(1/2) + (1 + x)^(3/2) = 2 + 2x + …
        expectRoots('√(1+x)+(1+x)^(3/2)=2+2·10^(-12)', [1e-12 - 1.25e-25]);
    });

    it.each([
        ['2x=4000000', '2000000'],
        ['0.05·x=60000', '1200000'],
        ['x-5=2000000', '2000005'],
        ['x/3=299792458', '899377374'],
        ['x^2=10^14', '−10000000; 10000000'],
        ['x^2=1E320', '−1·10^160; 1·10^160'],
        ['1/x=0.0000001', '10000000'],
        ['√x=2000', '4000000'],
        ['ln(x)=20', 'e^20 ≈ 485165195.41'],
        ['x=x^2/10^7', '0; 10000000'],
        ['x²-10000001x+10000000=0', '1; 10000000'],
        ['x·(x-2000000)=0', '0; 2000000'],
        ['x^2=1E-20', '−1·10^(−10); 1·10^(−10)'],
        ['x²-3·10^(-10)·x+2·10^(-20)=0', '1·10^(−10); 2·10^(−10)'],
        ['(x-1)(x-1.0000000001)=0', '1; 1.0000000001'],
        ['x²-2x+0.99999999999999999999=0', '0.9999999999; 1.0000000001'],
        ['x^15=1', '1'],
        ['x^16=65536', '−2; 2'],
        ['x^20=2', '−2^(1/20) ≈ −1.03526492384; 2^(1/20) ≈ 1.03526492384'],
        ['x^100=10', '−2^(1/100)·5^(1/100) ≈ −1.02329299228; 2^(1/100)·5^(1/100) ≈ 1.02329299228'],
        ['x^15+x=0', '0'],
        ['√(x^2-3)=0', '−√(3) ≈ −1.73205080757; √(3) ≈ 1.73205080757'],
        ['√(7-x^2)=0', '−√(7) ≈ −2.64575131106; √(7) ≈ 2.64575131106'],
        ['√(x-0.1-0.2)=0', '0.3'],
        ['1/(x^2-2)=10^12', '≈ −1.41421356237; ≈ 1.41421356237'],
        ['ln(x^2-2)=-30', '−√(1/e^30 + 2) ≈ −1.41421356237; √(1/e^30 + 2) ≈ 1.41421356237'],
        ['∛x=-2', '−8'],
        ['∛(x-1)=-3', '−26'],
        ['∛(x^2-9)=-2', '−1; 1'],
        ['∛x=x', '−1; 0; 1'],
        ['log(x)=2', '100'],
        ['log2(x)=10', '1024'],
        ['log(x;3)=4', '81'],
        ['log(x)+log(x-3)=1', '5'],
        ['√x=x-2', '4'],
        ['x/x=0', ''],
        ['√(x/x)=e^x', ''],
        ['√(∛x)=1/5', '0.000064'],
        ['∛(1/x)=4000', '1.5625·10^(−11)'],
        ['1/∛x=16.1', '1000/4173281 ≈ 0.000239619618233'],
        ['1/∛x=-2', '−0.125'],
        ['1/∛x=0', ''],
        ['√x·∛x=32', '64'],
        ['∛x·∛x=9', '−27; 27'],
        ['∛(x²)=4', '−8; 8'],
        ['∛(x-x)=x-4', '4'],
        ['ln(∛x)=5+x', ''],
        ['ln(∛x)=x/e-2/3', '≈ 0.161792703346; e ≈ 2.71828182846'],
    ])('%s hat die Lösungen %s', (source, expected) => {
        expect(written(source)).toBe(expected);
        expect(solutionOf(source).isComplete).toBe(true);
    });
});

describe('hohe Potenzen von Winkelfunktionen', () => {
    // Zuerst muss die Gleichung ein Polynom in sin x und cos x werden, und das zählt als Aufwand.
    it.each(['(tan(x)+1)^60-sin(x)^60=0', '(tan(x)+1)^30-sin(x)^30=1', '(tan(x)+2)^28=cos(x)^30'])(
        'die Lösungen von %s sind vollständig',
        (source) => {
            const { values, isComplete } = solutionOf(source, 'DEG');
            expect(values.length).toBeGreaterThan(0);
            expect(isComplete).toBe(true);
        },
    );
});

describe('hohe Potenzen von Vielfachen derselben Summe', () => {
    it.each([
        ['(10x-20)^50=(x-2)^50', '2'],
        ['(3x-6)^81=(x-2)^81', '2'],
        ['(1+x/12)^60=(1+x/12)^10', '−24; −12; 0'],
        ['(1+x/365)^365=(1+x/365)^10', '−365; 0'],
        ['(x/3+1)^90=(x/3+1)^30', '−6; −3; 0'],
    ])('%s hat genau die Lösungen %s', (source, expected) => {
        const solution = solutionOf(source);
        expect(write(solution)).toBe(expected);
        expect(solution.isComplete).toBe(true);
    });

    it.each([
        '(2x+2)^130=2^130*(x+1)^130',
        '(1+x/365)^365=(365+x)^365/365^365',
        '(2x+2)^200*(3x+3)^200=(3x+3)^200*(2x+2)^200',
    ])('%s gilt für jede Zahl', (source) => {
        expect(outcome(source)).toContain('jede Zahl');
    });

    // 1.01·1.01^699 ist dieselbe Zahl wie 1.01^700: An dieser Stelle steht eine Lücke, keine Lösung.
    it.each([
        ['(x-1.01^700)/(x-1.01·1.01^699)=0', ''],
        ['(x²-1.0201^700)/(x-1.01^700)=0', '≈ −1059.16018758'],
        ['(x-1.0001^7000)/(x-1.0001·1.0001^6999)=0', ''],
        ['x·(1+x/20)^1000=1.05^1000', '1'],
        ['(5/x)^1000=1', '−5; 5'],
        ['2^800/x^800=1', '−2; 2'],
        ['√x·(1+x/100)^700=1.01^700', '1'],
        ['1.01^x=1.21^2000/1.1^4000', '0'],
    ])('%s hat genau die Lösungen „%s“', (source, expected) => {
        expect(write(solutionOf(source))).toBe(expected);
    });

    it.each(['(-1.01x)^700=(1.01x)^700', '1.01^3650·x=1.01·1.01^3649·x', 'x·1.21^2000=x·1.1^4000'])(
        '%s gilt für jede Zahl',
        (source) => {
            expect(outcome(source)).toContain('jede Zahl');
        },
    );

    // Hier ist schon 5000^5000 zu lang; trotzdem darf keine Lösung fehlen.
    it('findet auch die doppelte Lösung von (1+x/5000)^5000=(1+x/5000)^10', () => {
        expect(write(solutionOf('(1+x/5000)^5000=(1+x/5000)^10'))).toBe('−10000; −5000; 0');
    });
});

describe('Lösungen hoher Potenzen', () => {
    // Die Dezimalwerte hat eine Halbierung mit 60 Stellen ohne den Kern bestimmt.
    it.each<[string, readonly number[]]>([
        ['(1-x/3)^3650-(1-x/3)^3649=1', [-0.005227204898449271, 5.999430266038029]],
        ['(1+x/12)^480-2*(1+x/12)^479=-2', [0.017413860210742784, 12]],
        ['(1-x/12)^365-2*(1-x/12)^366=-1', [0, 23.96400116171241]],
        ['(1-x/12)^730-(1-x/12)^729=1', [-0.08229493320780411, 23.988603403515484]],
        ['100*(1+x/12)^365=500*((1+x/12)^365-1)/(x/12)', [60]],
        ['(1+x/1200)^365=5*((1+x/1200)^365-1)/(x/1200)', [6000]],
        ['((x-3)/20)^1000-2*((x-3)/20)^999=-1', [23, 43]],
        ['(1+x/365)^730-(1+x/365)^729=500', [-732.7731003928429, 5.271007970864637]],
        ['(1+x/100)^480-2*(1+x/100)^479=-2', [0.14511550175618987, 100]],
    ])('findet alle Lösungen von %s', (source, expected) => {
        const start = spentSteps();
        expectRoots(source, expected);
        expect(spentSteps() - start).toBeLessThan(60_000);
    });

    it.each<[string, readonly number[]]>([
        // Dicht an ±1000 − 3 heben sich im Bruch Zahlen auf, die sich um 10^(−16) unterscheiden.
        [
            '((x+3)/1000)^1000/(1+((x+3)/1000)^1002)=0.5',
            [-1000 * Math.SQRT2 - 3, -1003, 997, 1000 * Math.SQRT2 - 3],
        ],
        [
            '(1+x/12)^3*((1-x/100)^366-10*(1-x/100)^368)=-2',
            [-11.999993380728581, 0.4366306402958349, 197.29952848412228],
        ],
        // Die letzte Lösung liegt nur 10^(−2000) unter 52, wo der Suchbereich eine Grenze hat.
        ['(2x-4)^1000/(1+(2x-4)^1001)=0.01', [1.502302220916388, 2.497707687732296, 52]],
        ['(1-x/365)^999/((1-x/365)^1000-2)=0.01', [-36135, 728.5698700352954]],
    ])('beweist auch die Liste von %s', (source, expected) => {
        expectRoots(source, expected);
    });

    // Neben x steht hier eine Potenz mit anderer Basis; bewiesen ist die Liste nicht.
    it.each<[string, readonly number[]]>([
        ['(1+x/12)^365-(1+x/12)^366=x', [-24.081974283436335, 0]],
        ['(1-x/1000)^360-(1-x/1000)^361=x', [-19.37348593887274, 0, 2019.3734859388726]],
        ['((x+6)/5000)^360=1000*(9x-7)^1000', [0.7675428812866045, 0.7880238142533482]],
        ['(1+x/12)^360=500*((x+3)/5000)^300', [-12.063378968149634, -11.937356270320839]],
        // Mit L = ln x bleibt etwa (L − 10)·(L − 20)·(L − 30) = −0,5: drei Größenordnungen auf einmal.
        [
            '√(x^2+x)-x+ln(x)^3=60*ln(x)^2-1100*ln(x)+6000',
            [21971.48961475841, 487597096.6802841, 10659781762273.816],
        ],
        // Die größere Lösung liegt weit außen: u = (x + 1)/1200 ist dort fast genau 1000.
        [
            '((x+1)/1200)^730-1000*((x+1)/1200)^729+100*((x+1)/1200)^721=1',
            [-1189.8670012022012, 1199999],
        ],
    ])('findet auch die von %s', (source, expected) => {
        const { values } = solutionOf(source);
        expect(values).toHaveLength(expected.length);
        for (const [index, { value }] of values.entries()) {
            const target = expected[index] ?? NaN;
            const tolerance = 1e-12 * Math.max(1000, Math.abs(target));
            expect(Math.abs(value - target)).toBeLessThan(tolerance);
        }
    });

    it.each<[string, readonly number[]]>([
        ['(x³-x²)*e^x=x*3^x', [-0.5923639560690325, 0, 1.6967159178059519, 91.48257126405089]],
        ['(x³-x²)*e^x=2x', [0, 1.3705843146]],
        ['(e^x+4x+8)*(x^4-x^2)/√(x-1)=1', [1.0011462610575883]],
        ['(1+x/3)^3*((7x-4)^366-2*(7x-4)^368)=-2', [-3, 0.4284583898915664, 0.7143059507054139]],
    ])('verliert bei %s keinen mehrfachen Faktor', (source, expected) => {
        const { values } = solutionOf(source);
        expect(values.map(({ value }) => value.toFixed(8))).toEqual(
            expected.map((value) => value.toFixed(8)),
        );
    });

    // Weiter außen liegen zwischen zwei Stützstellen viele Schwingungen und die Treffer zufällig.
    it('nennt bei endlos vielen Lösungen die ersten statt eines Fehlers', () => {
        const { values, isComplete } = solutionOf('(x^4-3x^2)*cos(3x)=x^3*(ln(x)+ln(x))');
        expect(isComplete).toBe(false);
        // Aus einer Halbierung auf 200 000 gleichen Abschnitten bis 16
        expect(values.map(({ value }) => value.toFixed(6))).toEqual([
            ...['0.436760', '1.337812', '4.005295', '4.405348', '5.996240', '6.586014'],
            ...['8.045523', '8.720025', '10.112022', '10.839521', '12.186812', '12.951813'],
            ...['14.266445', '15.059822'],
        ]);
    });

    it('findet jede Lösung von uⁿ − c·uⁿ⁻¹ = d mit u = 1 + x/k', async () => {
        const powerOf = ({ n, d }: Rational, exponent: number): Rational =>
            rational(n ** BigInt(exponent), d ** BigInt(exponent));
        const equation = fc.record({
            k: fc.constantFrom(3, 12, 100, 365, 1000),
            n: fc.integer({ min: 30, max: 400 }),
            c: fc.integer({ min: 1, max: 5 }),
            planted: fc.integer({ min: -3000, max: 3000 }),
        });
        await fc.assert(
            fc.property(equation, ({ k, n, c, planted }) => {
                const base = add(ONE, rational(BigInt(planted), BigInt(k)));
                const left = (u: Rational): Rational =>
                    multiply(powerOf(u, n - 1), add(u, rational(BigInt(-c))));
                const d = left(base);
                // Außerhalb des Zahlenbereichs bleibt die Liste richtig, aber ohne Beweis.
                fc.pre(Math.abs(n * Math.log10(Math.abs(1 + planted / k))) < 280);
                const signAt = (u: Rational): number => {
                    const { n: over } = add(left(u), rational(-d.n, d.d));
                    return over > 0n ? 1 : over < 0n ? -1 : 0;
                };
                // Steigend oder fallend ist die linke Seite nur zwischen 0, c·(n − 1)/n und ±∞.
                const turn = rational(BigInt(c * (n - 1)), BigInt(n));
                const signs = [n % 2 === 0 ? 1 : -1, signAt(rational(0n)), signAt(turn), 1];
                fc.pre(!signs.includes(0));
                const count = signs.slice(1).filter((sign, index) => sign !== signs[index]).length;

                const u = `(1+x/${k})`;
                const right = `(${u}^${n}-${c}*${u}^${n - 1})`;
                const start = `(1+(${planted})/${k})`;
                const source = `${right}=${start}^${n}-${c}*${start}^${n - 1}`;
                const { values, isComplete } = solutionOf(source);
                expect(values, source).toHaveLength(count);
                expect(isComplete, source).toBe(true);
                const nearest = Math.min(...values.map(({ value }) => Math.abs(value - planted)));
                expect(nearest, source).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(planted)));
                for (const { value } of values) {
                    const [low, high] = [-1, 1].map((side) => {
                        const x = value + side * 1e-9 * Math.max(1e-3, Math.abs(value));
                        return signAt(add(ONE, divide(fromNumber(x), rational(BigInt(k)))));
                    });
                    expect((low ?? 0) * (high ?? 0), `${source} bei ${value}`).toBe(-1);
                }
            }),
            { numRuns: 60 },
        );
    });
});

describe('periodische Gleichungen', () => {
    it.each<[AngleUnit, string, string, string]>([
        ['DEG', 'sin(2x)=sin(x)', '0; 60; 180; 300', '360'],
        ['DEG', 'sin(x)+sin(2x)=0', '0; 120; 180; 240', '360'],
        ['DEG', 'sin(x)+sin(2x)+sin(3x)=0', '0; 90; 120; 180; 240; 270', '360'],
        ['DEG', 'tan(2x)=tan(x)', '0', '180'],
        ['DEG', 'tan(x)=sin(x)', '0; 180', '360'],
        ['DEG', 'tan(x)+tan(2x)=tan(3x)', '0; 60; 120', '180'],
        ['DEG', 'cos(x)+cos(2x)=2', '0', '360'],
        ['DEG', 'cos(x)=cos(4x)', '0; 72; 120; 144; 216; 240; 288', '360'],
        ['DEG', 'cos(2x)=1-2sin(x)²+sin(x)', '0; 180', '360'],
        ['DEG', '2sin(x)²+3cos(x)=3', '0; 60; 300', '360'],
        ['DEG', 'sin(x)·cos(x)=1/2', '45', '180'],
        ['DEG', 'sin(x)^4+cos(x)^4=1/2', '45', '90'],
        ['DEG', 'sin(x)^4+cos(x)^4=1', '0', '90'],
        ['DEG', 'sin(x)^5+cos(x)^5=1', '0; 90', '360'],
        ['DEG', 'cos(2x)+sin(x)=9/8', '≈ 14.4775121859; ≈ 165.522487814', '360'],
        ['DEG', 'cos(x)+sec(x)=2', '0', '360'],
        ['DEG', 'sin(x)+sin(2x)=1.7', '≈ 44.44221304; ≈ 63.0018672757', '360'],
        [
            'DEG',
            'sin(x)+cos(2x)=1.1',
            '≈ 7.94350474009; ≈ 21.2109902979; ≈ 158.789009702; ≈ 172.05649526',
            '360',
        ],
        ['DEG', 'cot(x)=0', '90', '180'],
        ['DEG', 'cot(2x)=0', '45', '90'],
        ['DEG', 'cot(x)²=0', '90', '180'],
        ['DEG', 'cot(x)+cos(x)=0', '90; 270', '360'],
        ['GON', 'cot(x)=0', '100', '200'],
        ['DEG', '1/tan(x)=0', '', ''],
        ['GON', 'cot(3x)=-2', '≈ 56.8277588233', '200/3 ≈ 66.6666666667'],
        [
            'RAD',
            '2sin(x)=√(2-√2)',
            'π/8 ≈ 0.392699081699; (7·π)/8 ≈ 2.74889357189',
            '2·π ≈ 6.28318530718',
        ],
        ['DEG', 'tan(x)=10^10', '≈ 89.9999999943', '180'],
        ['DEG', 'sin(x+20°)=1', '70', '360'],
        ['DEG', 'tan(x-10)=1', '55', '180'],
        ['DEG', 'sin(x/100000)=0.5', '3000000; 15000000', '36000000'],
        ['DEG', 'asin(x)=30', '0.5', ''],
        ['DEG', 'acos(x)=60', '0.5', ''],
        ['DEG', 'sin(x)=x/100', '≈ −98.818021361; 0; ≈ 98.818021361', ''],
        ['RAD', 'sin(x)^3+cos(x)^3=1', '0; π/2 ≈ 1.57079632679', '2·π ≈ 6.28318530718'],
        ['RAD', 'sin(cos(x))=cos(sin(x))', '', ''],
    ])('%s: %s', (unit, source, expected, period) => {
        const solution = solutionOf(source, unit);
        expect(written(source, unit)).toBe(expected);
        expect(solution.period === null ? '' : presentationText(present(solution.period))).toBe(
            period,
        );
        expect(solution.isComplete).toBe(true);
    });

    it('löst verschobene Winkel für jede ganze Verschiebung', () => {
        for (let shift = 1; shift <= 90; shift += 1) {
            const expected = [30 - shift, 150 - shift].map((x) => (x + 360) % 360);
            const { values, period } = solutionOf(`sin(x+${shift})=1/2`, 'DEG');
            expect(values.map(({ value }) => value)).toEqual(expected.toSorted((a, b) => a - b));
            expect(period?.value).toBe(360);
        }
    });

    it('stimmt für sin(mx) = sin(nx) und cos(mx) = cos(nx) mit den Formeln überein', async () => {
        const factor = fc.integer({ min: 1, max: 7 });
        /** a·x = b + k·360 für alle ganzen k, auf eine Umdrehung zurückgeführt */
        const family = (a: number, b: number): number[] =>
            Array.from({ length: Math.abs(a) }, (_, k) => (b + 360 * k) / a);
        await fc.assert(
            fc.property(factor, factor, fc.boolean(), (m, n, isSine) => {
                fc.pre(m !== n);
                const angles = [...family(m - n, 0), ...family(m + n, isSine ? 180 : 0)];
                const name = isSine ? 'sin' : 'cos';
                const { values, period, isComplete } = solutionOf(
                    `${name}(${m}x)=${name}(${n}x)`,
                    'DEG',
                );
                const turn = period?.value ?? NaN;
                const reduced = new Set(
                    angles.map((x) => ((((x % turn) + turn) % turn) + 1e-9).toFixed(6)),
                );
                expect(values.map(({ value }) => (value + 1e-9).toFixed(6))).toEqual(
                    [...reduced].toSorted((a, b) => Number(a) - Number(b)),
                );
                expect(360 / turn).toBeCloseTo(Math.round(360 / turn), 9);
                expect(isComplete).toBe(true);
            }),
            { numRuns: 40 },
        );
    });
});

describe('Lösungen am Rand des Definitionsbereichs', () => {
    /** Neben der angegebenen Stelle liegt die wahre Lösung näher, als Gleitkommazahlen reichen. */
    it.each<[string, readonly number[]]>([
        ['ln(x-1)+x=-40', [1]],
        ['ln(x-1)=-x²·40', [1]],
        ['ln(x-10)+√x=-40', [10]],
        ['ln(x-1000)+x=970', [1000]],
        ['x+log(x-2)=-17', [2]],
        // Der Abstand e^(−5001) ist auch als Zahl mit Tausenden von Stellen nicht mehr darstellbar.
        ['ln(x-1)+x=-5000', [1]],
        ['ln(x+50)=x', [-50, 3.98877617638]],
        ['ln(x+7)=6x', [-7, 0.332042351025]],
        ['ln(x+7)=40x', [-7, 0.0488215110324]],
        ['log(x+20)=x', [-20, 1.32896988096]],
        ['∛(x+5·10^6)=-8/x', [-5_000_000, -0.0467842839573]],
        ['ln(x^5-x-1)=-90', [1.16730397826142]],
        ['√(x^5-x-1)=0', [1.16730397826142]],
    ])('%s', (source, expected) => {
        expectRoots(source, expected);
    });

    it('ln x + x = −n hat auch dicht über null eine Lösung', async () => {
        await fc.assert(
            fc.property(fc.integer({ min: 1, max: 740 }), (n) => {
                const { values, isComplete } = solutionOf(`ln(x)+x=-${n}`);
                expect(values).toHaveLength(1);
                const x = values[0]?.value ?? NaN;
                expect(Math.abs(Math.log(x) + x + n)).toBeLessThan(n > 700 ? 0.1 : 1e-12 * n);
                expect(isComplete).toBe(true);
            }),
        );
        expect(written('ln(x)+x=-600')).toBe('≈ 2.650396553·10^(−261)');
        expect(written('ln(-x)+x=-600').split('; ')[1]).toBe('≈ −2.650396553·10^(−261)');
    });

    it('verspricht nichts über Lösungen, die keine Gleitkommazahl fasst', () => {
        const { values, isComplete } = solutionOf('e^(-1/x)·ln(x-4)=777');
        expect(values).toEqual([]);
        expect(isComplete).toBe(false);
        expect(written('ln(x)+atan(x)=711.35')).toMatch(/^≈ 1\.79139568986·10\^308$/);
    });

    it('ln(x + a) = b·x hat für a·b > 1 + ln b zwei Lösungen', async () => {
        const factor = fc.integer({ min: 1, max: 60 });
        await fc.assert(
            fc.property(factor, factor, (a, b) => {
                fc.pre(a * b > 1.01 + Math.log(b));
                const { values, isComplete } = solutionOf(`ln(x+${a})=${b}x`);
                expect(values).toHaveLength(2);
                const [left, right] = values.map(({ value }) => value);
                // Links liegt sie zwischen −a und dem Hochpunkt 1/b − a, rechts zwischen ihm und a + 1.
                expect(left).toBeGreaterThanOrEqual(-a);
                expect(left).toBeLessThan(1 / b - a);
                expect(right).toBeGreaterThan(1 / b - a);
                expect(isComplete).toBe(true);
            }),
            { numRuns: 60 },
        );
    });

    it.each([
        ['√(x²·(x-5))=x', '0; 6'],
        ['√(x³-5x²)=x', '0; 6'],
        ['√((x-1)²·(x-3))=0', '1; 3'],
        ['∛(∛(x+x))=x/6-√x', '0; ≈ 54.3242758337'],
        ['∛x+e^x=1', '0'],
        ['∛(x-1)=√(x-1)', '1; 2'],
    ])('%s hat auch dort Lösungen, wo eine Wurzel null ist: %s', (source, expected) => {
        expect(written(source)).toBe(expected);
        expect(solutionOf(source).isComplete).toBe(true);
    });

    it('findet Lösungen in unendlich vielen Lücken', () => {
        expect(solutionOf('∛(sin(x))=x').values).toHaveLength(3);
    });
});

describe('Zahlen, von denen keine Ziffer bekannt ist', () => {
    it.each(['x-cos(1E2000)=0', 'sin(x)=cos(1E2000)', 'x-sin(e^5000)=0', 'x²=cos(1E2000)+2'])(
        'lassen bei %s offen, ob es Lösungen gibt',
        (source) => {
            const { values, isComplete } = solutionOf(source, 'RAD');
            expect(values).toEqual([]);
            expect(isComplete).toBe(false);
        },
    );
});

describe('Lösungen neben riesigen Zahlen', () => {
    it.each<[string, string, readonly number[]]>([
        ['sinh', '40', [Math.asinh(Math.E)]],
        ['sinh', '308', [Math.asinh(Math.E)]],
        ['sinh', '310', [Math.asinh(Math.E)]],
        ['cosh', '100', [-Math.acosh(Math.E), Math.acosh(Math.E)]],
        ['cosh', '310', [-Math.acosh(Math.E), Math.acosh(Math.E)]],
        ['tanh', '-310', [Math.atanh(1 / Math.E)]],
    ])('löst %s(x + 10^%s) wie ohne die Verschiebung', (name, exponent, expected) => {
        const isBelow = exponent.startsWith('-');
        const large = `10^${exponent.replace('-', '')}`;
        const source = `${name}(x${isBelow ? '-' : '+'}${large})=${isBelow ? '1/e' : 'e'}`;
        for (const unit of ['RAD', 'DEG'] as const) {
            const { values, isComplete } = solutionOf(source, unit);
            expect(isComplete).toBe(true);
            const near = values.map(({ exact }) => {
                if (exact === null) return NaN;
                const offset = term(large);
                return preciseValue(isBelow ? subtract(exact, offset) : sum(exact, offset)).value;
            });
            expect(near).toHaveLength(expected.length);
            for (const [index, value] of near.toSorted((a, b) => a - b).entries()) {
                expect(value).toBeCloseTo(expected[index] ?? NaN, 12);
            }
        }
    });

    it.each([
        'sinh(1E9000+x)=e^3',
        'acos(x-1E9000)=1/3',
        'sinh(√(x+1E310))·x²=e',
        'arctan(√(x+1E310))+e^(x+1E310)=e',
        'tan(x+1E300)/cos(1E310·x)=1/2',
        'sin(1E310·x)·cos((1E310+1)·x)=1/2',
    ])('scheitert an %s nicht mit einem Programmfehler', (source) => {
        for (const unit of ['RAD', 'DEG'] as const) {
            let failure: unknown = null;
            try {
                solutionOf(source, unit);
            } catch (error) {
                failure = error;
            }
            expect(failure === null || failure instanceof CalculatorError, String(failure)).toBe(
                true,
            );
        }
    });
});

it.each(['sinh(x+1E310)=e', 'cosh(x+1E310)=e', 'sinh(1E9000+x)=e^3', 'acos(x-1E9000)=1/3'])(
    'löst %s auch in TRIG',
    (source) => {
        for (const angleUnit of ['RAD', 'DEG', 'GON'] as const) {
            const environment = { angleUnit, ans: null, variables: new Map() };
            expect(() => analyse(source, environment)).not.toThrow();
        }
    },
);

it.each(['sin(10^16·x)+cos(x)=0', 'sin(10^20·x)·cos(x)=1/2'])(
    'listet zu %s keine zufällige Auswahl von Lösungen auf',
    (source) => {
        expect(() => solutionOf(source, 'RAD')).toThrow('Zu viele Lösungen');
    },
);

describe('Lücken im Definitionsbereich', () => {
    it.each<[AngleUnit, string, readonly number[]]>([
        // Bei 45° ist cos 2x = 0. Daneben hat die linke Seite den Wert 2 + sin 45°.
        ['DEG', 'sin(4x)/cos(2x)+sin(x)=1', [11.735947715, 90, 201.572044405, 236.69200788]],
        ['DEG', 'sin(4x)/cos(2x)+cos(x)=2', [15.6142410319, 64.2442807876]],
        [
            'DEG',
            'sin(4x)/cos(2x)+sin(3x)=0.3',
            [2.46017413038, 74.9271174787, 195.301837595, 278.699397581],
        ],
        [
            'RAD',
            '-2cos(x)^3+0.5·tan(2x)·sin(4x)-cos(2x)·sin(x)=1',
            [1.10979247939, Math.PI / 2, 4.09726047857],
        ],
        // Bei 15° und 51° wechselt die linke Seite das Vorzeichen über einen Pol hinweg.
        [
            'DEG',
            '0.5·cos(3x+60)^2+tan(5x)^2·sec(5x+15)^3=0',
            [
                29.9741767835, 41.0446592977, 101.368838222, 112.387006618, 174.76219119,
                182.532176868, 251.418955311, 253.220881323, 320.092611946, 328.481181898,
            ],
        ],
        ['RAD', '(x^5-x-1)²/(x^5-x-1)=0', []],
        ['RAD', '(x²-2)/(x-√2)=0', [-Math.SQRT2]],
        ['RAD', 'x·ln(x)=0', [1]],
    ])('%s: %s', (unit, source, expected) => {
        const { values, isComplete } = solutionOf(source, unit);
        const label = values.map(({ value }) => value).join('; ');
        expect(values, label).toHaveLength(expected.length);
        for (const [index, { value }] of values.entries()) {
            expect(Math.abs(value - (expected[index] ?? NaN)), label).toBeLessThan(1e-8);
        }
        expect(isComplete).toBe(true);
    });
});

describe('periodische Gleichungen mit anderem Definitionsbereich', () => {
    const listed = (source: string, angleUnit: AngleUnit = 'RAD'): string => {
        const solution = solutionOf(source, angleUnit);
        const period =
            solution.period === null ? '' : ` + k·${toText(present(solution.period).main)}`;
        return [
            solution.values.map((value) => toText(present(value).main)).join('; ') + period,
            ...remarksOn(solution, angleUnit).map(toText),
        ].join(', ');
    };

    it.each<[AngleUnit, string, string]>([
        ['RAD', 'cos(x)=x/x', '2·π + k·2·π, nur für x ≠ 0'],
        ['RAD', 'x·cos(x)/x=1', '2·π + k·2·π, nur für x ≠ 0'],
        ['RAD', '√(x/x)=cos(x)', '2·π + k·2·π, nur für x ≠ 0'],
        ['RAD', 'sin(x)+1/x=1/x', 'π; 2·π + k·2·π, nur für x ≠ 0'],
        ['DEG', 'sin(x)/x=0', '180; 360 + k·360, nur für x ≠ 0'],
        ['RAD', '(√x)²=x+sin(x)', '0; π + k·2·π, nur für x ≥ 0'],
        ['RAD', 'sin(x)+√(x-10^6)=√(x-10^6)', '318310·π; 318311·π + k·2·π, nur für x ≥ 1000000'],
        ['RAD', 'sin(x)+√(10^6-x²)=√(10^6-x²)', '0; π + k·2·π, nur für |x| ≤ 1000'],
        ['RAD', 'sin(x)+√(5-x)=√(5-x)', '0; π + k·2·π, nur für x ≤ 5'],
        ['RAD', 'cos(x)+1/(x·(x-2π))=1+1/(x·(x-2π))', '−2·π + k·2·π, nur für x ≠ 0, x ≠ 2·π'],
        ['RAD', 'sin(x)+√(100-x²)=√(100-x²)', '−3·π; −2·π; −π; 0; π; 2·π; 3·π'],
        ['RAD', 'cos(x)+asin(x)=1+asin(x)', '0'],
        ['RAD', 'sin(x)+√(-1-x²)=√(-1-x²)', ''],
        // Hier wiederholt sich der Definitionsbereich mit der Gleichung.
        ['RAD', 'sin(x)+√(tan(x))=√(tan(x))', '0; π + k·2·π'],
        ['RAD', 'cos(x)+√(sin(x))=√(sin(x))', 'π/2 + k·2·π'],
        ['RAD', 'sin(x)+1/sin(2x)=1/sin(2x)', ''],
        ['RAD', '|ln(|tan(x)|)|=1', '≈ 0.352513421778; ≈ 1.21828290502 + k·π/2'],
        ['DEG', '|tan(x)-1/tan(x)|=0', '45 + k·90'],
        ['DEG', '√3/|tan(x)-1/tan(x)|=3/2', '30; 60 + k·90'],
    ])('%s: %s: %s', (unit, source, expected) => {
        expect(listed(source, unit)).toBe(expected);
        expect(solutionOf(source, unit).isComplete).toBe(true);
    });
});

describe('Aufwand', () => {
    it.each<[AngleUnit, string, number]>([
        ['DEG', '2·cos(x+10)+cot(2x)+tan(5x)^2·cot(4x+47)^2=1.125', 14],
        ['DEG', 'tan(4x)^2·cot(2x+47)+3·sin(5x)^3=2', 12],
        ['DEG', '-cot(x+10)^3·sec(5x)^2+sec(5x+47)^2+cos(x)=1.125', 12],
        ['DEG', 'cos(5x)^3-cot(3x)·cos(2x+47)^2+sec(3x)^3·sec(2x+60)^3=0', 6],
    ])('%s: %s wird mit begrenztem Aufwand vollständig gelöst', (unit, source, count) => {
        const start = spentSteps();
        const { values, isComplete } = solutionOf(source, unit);
        expect(spentSteps() - start).toBeLessThan(800_000);
        expect(values).toHaveLength(count);
        expect(isComplete).toBe(true);
    });

    it.each<[AngleUnit, string]>([
        ['RAD', 'sinh((cosh(x)-(x+x)))=e^(√x)'],
        ['RAD', '2^(∛x)=cos(x)'],
        ['RAD', '∛(x²)=tan(x)'],
        ['DEG', 'x/π+cos(x)=√x'],
        ['DEG', '1/√x+ln(x-6)=4·10^3'],
    ])('%s: %s bricht ehrlich ab', (unit, source) => {
        const start = spentSteps();
        expect(solutionOf(source, unit).isComplete).toBe(false);
        expect(spentSteps() - start).toBeLessThan(1_500_000);
    });

    it.each<[string, number]>([
        ['|tan(x²+5x+2)|=2', 11],
        ['|tan(x²+x+5)|=√3/2', 11],
        ['|sin(x²+x+5)|=1/3', 11],
        ['|cos(x²+3x+7)|=0.7', 11],
        ['sin(ln(x))²=0.2', 88],
    ])('prüft viele exakte Kandidaten schnell: %s', (source, count) => {
        const start = spentSteps();
        expect(solutionOf(source).values).toHaveLength(count);
        expect(spentSteps() - start).toBeLessThan(250_000);
    });

    // Weit außen heben sich die Seiten in Gleitkommazahlen auf, sind zu klein oder zu groß.
    it.each<[string, readonly number[]]>([
        ['Ei(x)=e^x', []],
        ['Ei(x)=1/x', [0.7778493188]],
        ['Ei(-x)=-e^(-x)', [-0.1502529966, 0.4348182044]],
        ['erf(x)=tanh(x)', [0]],
        ['erfi(x)=e^x', [1.4828028433]],
    ])('beweist %s, ohne dort jede Stelle zu teilen', (source, expected) => {
        const start = spentSteps();
        const { values, isComplete } = solutionOf(source);
        expect(spentSteps() - start).toBeLessThan(600_000);
        expect(values.map(({ value }) => value.toFixed(9))).toEqual(
            expected.map((value) => value.toFixed(9)),
        );
        expect(isComplete).toBe(true);
    });

    it('rechnet hohe Potenzen mit π und Wurzeln in den Koeffizienten zu Ende', () => {
        const start = spentSteps();
        expectRoots(
            '(-x²+3x+e)^10-3=(√(3)·x²+7x+π)^10',
            [-13.04670949558443, -1.349269945943361, -0.462691663792778, -0.11487369398308],
        );
        expect(spentSteps() - start).toBeLessThan(200_000);
    });

    it('behält beim Abbruch, was schon gefunden ist', () => {
        const { values } = solutionOf('∛(x²)=tan(x)');
        expect(values.length).toBeGreaterThan(8);
        expect(values.some(({ value }) => value === 0)).toBe(true);
    });
});

describe('Zufallsgleichungen in allen Größenordnungen', () => {
    /** Vier geltende Ziffern mal Zehnerpotenz, als Text und als Zahl */
    const size = fc
        .tuple(fc.integer({ min: 1000, max: 9999 }), fc.integer({ min: -15, max: 9 }))
        .map(([digits, exponent]) => ({
            text: `(${digits}·10^(${exponent}))`,
            value: Number(`${digits}e${exponent}`),
        }));
    const signed = fc
        .tuple(size, fc.boolean())
        .map(([{ text, value }, isNegative]) =>
            isNegative ? { text: `(-${text})`, value: -value } : { text, value },
        );
    const small = fc
        .integer({ min: -400, max: 400 })
        .filter((value) => value !== 0)
        .map((value) => ({ text: `(${value / 100})`, value: value / 100 }));
    const positive = small.map(({ value }) => ({
        text: `(${Math.abs(value)})`,
        value: Math.abs(value),
    }));
    const isDistinct = (a: number, b: number): boolean => a !== b;
    /** Steht √x statt t in der Gleichung, gehört zu jeder positiven Nullstelle t die Lösung t². */
    const squares = (roots: readonly number[]): number[] =>
        roots.filter((root) => root > 0).map((root) => root * root);

    it('algebraische Gleichungen von 10⁻¹² bis 10¹³', async () => {
        await fc.assert(
            fc.property(signed, signed, size, ({ text: a, value: p }, { text: b, value: q }, c) => {
                fc.pre(isDistinct(p, q));
                expectRoots(`(x-${a})·(x-${b})=0`, [p, q]);
                expectRoots(`(x-${a})·(x-${b})·(x²+${c.text})=0`, [p, q]);
                expectRoots(`${b}·x=${b}·${a}`, [p]);
                expectRoots(`1/x=1/${a}`, [p]);
                expectRoots(`x+${a}²/x=2·${a}`, [p]);
                expectRoots(`√x=√${c.text}`, [c.value]);
                expectRoots(`∛x=∛${a}`, [p]);
            }),
            { numRuns: 25 },
        );
    });

    it('Polynome aus linearen und quadratischen Faktoren', async () => {
        const digit = fc.integer({ min: -9, max: 9 });
        await fc.assert(
            fc.property(digit, digit, digit, fc.integer({ min: 1, max: 4 }), (r, b, c, a) => {
                const discriminant = b * b - 4 * a * c;
                const roots = [-1, 1]
                    .filter(() => discriminant >= 0)
                    .map((sign) => (-b + sign * Math.sqrt(discriminant)) / (2 * a));
                const source = `(x-(${r}))·(${a}x²+(${b})x+(${c}))`;
                const expected = [...new Set([r, ...roots].map((x) => Number(x.toPrecision(14))))];
                expectRoots(`${source}=0`, expected);
                // Ausmultipliziert und durch andere Umformungen muss dasselbe herauskommen.
                expectRoots(`${source}·√2=0`, expected);
                expectRoots(`${source}/(x²+1)=0`, expected);
                const cubic = [a, b - a * r, c - b * r, -c * r];
                const [k3, k2, k1, k0] = cubic;
                expectRoots(`${k3}x³+(${k2})x²+(${k1})x+(${k0})=0`, expected);
                expectRoots(`${k3}/√x+(${k2})/x+(${k1})/√x³+(${k0})/x²=0`, squares(expected));
            }),
            { numRuns: 60 },
        );
    });

    it('ausmultiplizierte Polynome mit schlecht unterscheidbaren Summanden', async () => {
        const multiply = (a: readonly bigint[], b: readonly bigint[]): bigint[] => {
            const result = Array.from({ length: a.length + b.length - 1 }, () => 0n);
            for (const [i, x] of a.entries()) {
                for (const [j, y] of b.entries()) result[i + j] = (result[i + j] ?? 0n) + x * y;
            }
            return result;
        };
        /** Vorzeichen bei n/2 aus einer Rechnung mit ganzen Zahlen */
        const signAtHalf = (polynomial: readonly bigint[], n: number): number => {
            const degree = polynomial.length - 1;
            const total = polynomial.reduce(
                (sum, value, k) => sum + value * BigInt(n) ** BigInt(k) * 2n ** BigInt(degree - k),
                0n,
            );
            return total > 0n ? 1 : -1;
        };
        const roots = fc.uniqueArray(fc.integer({ min: -12, max: 12 }), {
            minLength: 5,
            maxLength: 9,
        });
        await fc.assert(
            fc.property(roots, fc.constantFrom(-1n, 1n), (integers, shift) => {
                const product = integers.reduce<bigint[]>(
                    (result, root) => multiply(result, [BigInt(-root), 1n]),
                    [1n],
                );
                const [constant = 0n, ...others] = product;
                const polynomial = [constant + shift, ...others];
                const source = polynomial.map((value, k) => `(${value})·x^${k}`).join('+');
                const { values, isComplete } = solutionOf(`${source.replace('·x^0', '')}=0`);
                expect(isComplete).toBe(true);
                // Zwischen zwei halben Zahlen mit verschiedenem Vorzeichen liegt eine Nullstelle.
                for (let n = -27; n < 27; n += 2) {
                    if (signAtHalf(polynomial, n) === signAtHalf(polynomial, n + 2)) continue;
                    const inside = values.filter(({ value }) => value > n / 2 && value < n / 2 + 1);
                    expect(inside.length, `${source} bei ${(n + 1) / 2}`).toBeGreaterThan(0);
                }
            }),
            { numRuns: 40 },
        );
    });

    it('streng monotone transzendente Gleichungen', async () => {
        await fc.assert(
            fc.property(small, positive, ({ text: a, value: p }, { text: b, value: q }) => {
                expectRoots(`e^x+x=e^${a}+${a}`, [p]);
                expectRoots(`2^x+3^x=2^${a}+3^${a}`, [p]);
                expectRoots(`atan(x)+x=atan(${a})+${a}`, [p]);
                expectRoots(`x³+π·x=${a}³+π·${a}`, [p]);
                expectRoots(`ln(x)+x=ln(${b})+${b}`, [q]);
                expectRoots(`√(x+${b}²)+x=√(${b}+${b}²)+${b}`, [q]);
            }),
            { numRuns: 25 },
        );
    });

    it('Gleichungen mit mehreren bekannten Lösungen', async () => {
        await fc.assert(
            fc.property(small, small, fc.integer({ min: 15, max: 33 }), (a, b, n) => {
                const degree = n - (n % 2);
                fc.pre(isDistinct(a.value, b.value));
                expectRoots(`(e^x-e^${a.text})·(e^x-e^${b.text})=0`, [a.value, b.value]);
                expectRoots(`cosh(x)=cosh(${a.text})`, [a.value, -a.value]);
                expectRoots(`x^${degree}=${a.text}^${degree}`, [a.value, -a.value]);
                expectRoots(`(x-${a.text})²·e^x=0`, [a.value]);
                // Jede weitere Lösung muss die Probe bestehen, die bekannte darf nicht fehlen.
                const source = `x·e^x=${a.text}·e^${a.text}`;
                const { values, isComplete } = solutionOf(source);
                expect(isComplete, source).toBe(true);
                const target = a.value * Math.exp(a.value);
                for (const { value } of values) {
                    expect(value * Math.exp(value)).toBeCloseTo(target, 9);
                }
                const distances = values.map(({ value }) => Math.abs(value - a.value));
                expect(Math.min(...distances), source).toBeLessThan(1e-7);
            }),
            { numRuns: 25 },
        );
    });
});

describe('Gleichungen mit gerundeten Werten', () => {
    it.each<[string, number, string]>([
        ['x²=Ans', 2.25, '≈ −1.5; ≈ 1.5'],
        ['x²=−Ans', 2.25, ''],
        ['x²=Ans·x', 0.7, '0; ≈ 0.7'],
        ['x+Ans=2Ans−x', 0.5, '≈ 0.25'],
        ['e^x=Ans', 2, '≈ 0.69314718056'],
        ['x³−Ans·x=0', 2, '≈ −1.41421356237; 0; ≈ 1.41421356237'],
        ['Ans/x=Ans', 3, '1'],
        ['x²=Ans', 5e-324, '≈ −2.2360679775·10^(−162); ≈ 2.2360679775·10^(−162)'],
    ])('%s mit Ans ≈ %d: %s', (source, ans, expected) => {
        const solution = solutionOf(source, 'RAD', ans);
        expect(write(solution)).toBe(expected);
        expect(solution.isComplete).toBe(true);
    });

    it('unterscheidet gerundete Winkel und ihre exakte Periode', () => {
        const wave = solutionOf('sin(x)=Ans', 'DEG', 0.5);
        expect(write(wave)).toBe('≈ 30; ≈ 150');
        expect(wave.period?.exact).not.toBeNull();
        const fast = solutionOf('sin(Ans·x)=0', 'DEG', 0.5);
        expect(write(fast)).toBe('0; ≈ 360');
        expect(fast.period).toEqual({ value: 720, exact: null });
    });

    it('nennt im Zweifel auch eine exakte Lösung gerundet', () => {
        const { values, isComplete } = solutionOf('Ans!·x=240', 'RAD', 5);
        expect(values).toEqual([{ value: 2, exact: null }]);
        expect(isComplete).toBe(true);
    });

    it('benutzt auch gerundete Speicherwerte', () => {
        const statement = parseStatement('x²=a·b', new Set(['a', 'b']));
        if (statement.type !== 'equation') throw new Error(statement.type);
        const variables = new Map([
            ['a', { value: 8, exact: null }],
            ['b', { value: 0.5, exact: null }],
        ]);
        const solution = solve(statement, { angleUnit: 'RAD', ans: null, variables });
        expect(write(solution)).toBe('≈ −2; ≈ 2');
    });

    it('gibt keine Lösung aus, die es nur zu groß für eine Gleitkommazahl gibt', () => {
        expect(() => solutionOf('2x=Ans·Ans', 'RAD', 1e200)).toThrow('Lösung zu groß');
    });

    it('stimmt mit der Umkehrfunktion überein', async () => {
        const size = fc.double({ min: 1e-6, max: 1e6, noNaN: true });
        await fc.assert(
            fc.property(size, (ans) => {
                const cube = solutionOf('x³+Ans³=0', 'RAD', ans);
                expect(cube.values).toHaveLength(1);
                expect((cube.values[0]?.value ?? 0) / -ans).toBeCloseTo(1, 12);
                expect(cube.values[0]?.exact).toBeNull();
                const [low, high] = solutionOf('(x−Ans)²=Ans²', 'RAD', ans).values;
                expect(low?.value).toBe(0);
                expect((high?.value ?? 0) / (2 * ans)).toBeCloseTo(1, 12);
            }),
            { numRuns: 40 },
        );
    });
});

describe('Gleichungen mit Integralfunktionen', () => {
    /** Umkehrwerte aus Tabellen; die Lösungen müssen vollständig sein. */
    it.each<[string, readonly number[]]>([
        ['erf(x)=1/2', [0.4769362762044699]],
        ['erf(x)=0', [0]],
        ['erf(x)=1', []],
        ['erf(x)=-2', []],
        ['1-erf(x)=10^(-20)', [6.6015806223551]],
        ['erf(x²)=1/2', [-0.69060573, 0.69060573]],
        ['erf(x)=erf(2x-1)', [1]],
        ['erf(x)+erf(x²)=2', []],
        ['erf(ln(x))=0', [1]],
        ['erfi(x)=1', [0.7316972]],
        ['Ei(x)=0', [0.3725074107813666]],
        ['Ei(x)=-0.1', [-1.5001316578, 0.3474003033]],
        ['Ei(x)=ln(x)', []],
        ['Si(x)=1', [1.0648397255]],
        ['Si(x)=2', []],
        ['Ci(x)=1/2', []],
        ['Ci(x)=0.3', [0.9361684967, 2.4555488431]],
        ['Ci(x)=-2', [0.0760953295]],
        // Weit außen verlässt schon x³ die Gleitkommazahlen.
        ['Ei(x³)=x', [-0.727666868, 0.8567488985]],
        ['Ei(x³)+x=1', [0.7591334536]],
        ['Ei(2x³)=x', [-0.6123734728, 0.6552848292]],
        ['Ei(x^5)=x', [-0.8075590452, 0.9172454195]],
        ['Ei(x³+0.5)=erf(x)', [-0.9430162475, -0.6448130461]],
    ])('%s', (source, expected) => {
        const { values, isComplete } = solutionOf(source);
        expect(values.map(({ value }) => value.toFixed(7))).toEqual(
            expected.map((value) => value.toFixed(7)),
        );
        expect(isComplete).toBe(true);
    });

    it('kennt ihren Definitionsbereich', () => {
        expect(outcome('Ei(x)=Ei(x)')).toContain('x ≠ 0');
        expect(outcome('Ci(x−1)=Ci(x−1)')).toContain('x > 1');
    });

    it('erbt die Periode des Arguments', () => {
        const solution = solutionOf('erf(sin(x))=0.5', 'DEG');
        expect(write(solution)).toBe('≈ 28.4854958201; ≈ 151.51450418');
        expect(solution.period?.value).toBe(360);
    });

    it('bleibt ehrlich, wo es unendlich viele Lösungen gibt', () => {
        const { values, isComplete } = solutionOf('Ci(x)=0');
        expect(values[0]?.value).toBeCloseTo(0.6165054856, 9);
        expect(values[1]?.value).toBeCloseTo(3.3841804226, 9);
        expect(isComplete).toBe(false);
    });

    it('macht jede Lösung von erf(x) = erf(a), auch mit gerundetem a', async () => {
        await fc.assert(
            fc.property(fc.integer({ min: -30, max: 30 }), (n) => {
                const { values, isComplete } = solutionOf(`erf(x)=erf(${n / 10})`);
                expect(values).toHaveLength(1);
                expect(values[0]?.value).toBeCloseTo(n / 10, 9);
                expect(isComplete).toBe(true);
            }),
        );
    });
});

describe('sehr viele Lösungen', () => {
    it.each<[AngleUnit, string, string]>([
        ['DEG', 'x·sin(x)=0', '−900; −720; −540; −360; −180; 0; 180; 360; 540; 720; 900'],
        ['DEG', 'x·cos(x)=0', '−810; −630; −450; −270; −90; 0; 90; 270; 450; 630; 810'],
        ['DEG', '(x-1)·sin(x)=0', '−900; −720; −540; −360; −180; 0; 1; 180; 360; 540; 720; 900'],
        ['DEG', 'sin(√x)=0', Array.from({ length: 11 }, (_, k) => (180 * k) ** 2).join('; ')],
    ])('%s: %s nennt die innersten: %s', (unit, source, expected) => {
        const solution = solutionOf(source, unit);
        expect(write(solution)).toBe(expected);
        expect(solution.isComplete).toBe(false);
        expect(remarksOn(solution, unit).map(toText)).toEqual([
            'weitere Lösungen liegen weiter außen',
        ]);
    });

    it.each<[string, (k: number) => number]>([
        ['sin(x²)=0', (k) => Math.sign(k) * Math.sqrt(Math.abs(k) * Math.PI)],
        ['∛(sin(x²))=0', (k) => Math.sign(k) * Math.sqrt(Math.abs(k) * Math.PI)],
        ['sin(x³)=0', (k) => Math.cbrt(k * Math.PI)],
        ['sin(e^x)=0', (k) => Math.log((k + 6) * Math.PI)],
    ])('%s lässt keine der innersten aus', (source, expected) => {
        const { values, hasMore } = solutionOf(source);
        expect(values.map(({ value }) => value.toFixed(9))).toEqual(
            Array.from({ length: 11 }, (_, index) => expected(index - 5).toFixed(9)),
        );
        expect(hasMore).toBe(true);
    });

    it('hält Pole nicht für Lösungen', () => {
        for (const right of [1, 2, -5]) {
            const { values } = solutionOf(`tan(ln(x))=${right}`);
            expect(values.length).toBeGreaterThan(20);
            for (const { value } of values) {
                const turns = (Math.log(value) - Math.atan(right)) / Math.PI;
                expect(Math.abs(turns - Math.round(turns)), String(value)).toBeLessThan(1e-9);
            }
        }
    });

    it.each(['sin(ln(x))²=0.2', '|tan(ln(x))|=1/2', '|sin(ln(x))|=1/2'])(
        '%s führt jede Lösung nur einmal auf',
        (source) => {
            const { values } = solutionOf(source);
            expect(values.length).toBeGreaterThan(20);
            for (const [index, { value }] of values.slice(1).entries()) {
                expect(value / (values[index]?.value ?? NaN)).toBeGreaterThan(1.001);
            }
        },
    );

    it('prüft die innersten zuerst, wenn das Budget nicht für alle reicht', () => {
        // Neben jedem Pol des Sinus liegt eine Lösung; die Suche findet Hunderte bis −1048497.
        const source = 'e^(2x+1)/sin(x-3)-e^(-3)/sin(-5)=1/(x+1)²+(x/2+2)²-2';
        const { values, isComplete } = solutionOf(source, 'DEG');
        expect(values.at(-1)?.value).toBe(-2);
        expect(values.at(-2)?.value).toBeCloseTo(-7.1906996288, 9);
        expect(isComplete).toBe(false);
    });

    it('beachtet den Definitionsbereich', () => {
        expect(written('sin(x²)/x=0').split('; ')).not.toContain('0');
        const { values, isComplete } = solutionOf('x·sin(x)+√(100-x²)=√(100-x²)');
        expect(values).toHaveLength(7);
        expect(isComplete).toBe(true);
        const [first] = solutionOf('x·sin(x)+√(x-10^6)=√(x-10^6)').values;
        expect(first?.value).toBeCloseTo(318310 * Math.PI, 6);
    });
});

describe('fast gleiche Lösungen', () => {
    it.each([
        '(x^5-x-1)·(x^5-x-1-10^(-15))=0',
        '(x^5-x-1)²=10^(-32)',
        '(x^5-x-1)·(x^5-x-1-10^(-13))=0',
    ])('%s hat zwei', (source) => {
        const { values, isComplete } = solutionOf(source);
        expect(values).toHaveLength(2);
        for (const { value } of values) expect(value).toBeCloseTo(1.16730397826142, 12);
        expect(isComplete).toBe(true);
    });

    // Neben der gerundeten liegt eine exakte Lösung, die sich leichter erraten lässt.
    it.each([
        ['(x-1)·(x^5+x-2.0000003)=0', '1; ≈ 1.00000005'],
        ['(x-1)·(x³+x-2.0000003)=0', '1; ≈ 1.000000075'],
        ['(x-1)·(e^x+x-3.7182818)=0', '≈ 0.999999992346; 1'],
        ['(x-1)·(erf(x)-0.8427007)=0', '≈ 0.999999776083; 1'],
        ['x·(e^(5x)+e^x-2.0000003)=0', '0; ≈ 4.99999945833·10^(−8)'],
        [
            '(x²-2)·(x^5-x-4.24264)=0',
            '−√(2) ≈ −1.41421356237; ≈ 1.41421352621; √(2) ≈ 1.41421356237',
        ],
        ['(x-√3)·(x-1.7320508075689)=0', '√(3) ≈ 1.73205080757; ≈ 1.73205080757'],
        ['(x-π)·(x-3.14159265)=0', '3.14159265; π ≈ 3.14159265359'],
        [
            '(x²-2)·(x²-2.0000000000001)=0',
            '≈ −1.41421356237; −√(2) ≈ −1.41421356237; √(2) ≈ 1.41421356237; ≈ 1.41421356237',
        ],
    ])('%s hat alle Lösungen: %s', (source, expected) => {
        const solution = solutionOf(source);
        expect(write(solution)).toBe(expected);
        expect(solution.isComplete).toBe(true);
    });

    it.each(['(x-1)·(x^5+x-2-10^(-15))=0', '(x-1)·(x^5+x-2-10^(-30))=0', '(x-1)·(x-1-10^(-40))=0'])(
        '%s hat zwei Lösungen, die als Gleitkommazahl zusammenfallen',
        (source) => {
            const { values, isComplete } = solutionOf(source);
            expect(values.map(({ value }) => value.toFixed(12))).toEqual(
                Array(2).fill('1.000000000000'),
            );
            expect(isComplete).toBe(true);
        },
    );

    it('findet neben einer glatten Lösung jede andere', async () => {
        const place = fc.integer({ min: -9, max: 9 }).filter((n) => n !== 0);
        const distance = fc.integer({ min: 4, max: 14 });
        await fc.assert(
            fc.property(place, distance, fc.boolean(), (p, digits, isPlain) => {
                const other = `(${p}+10^(-${digits}))`;
                // e^x ist monoton; die zweite Lösung ist genau die andere Stelle.
                const factor = isPlain ? `x³-${other}³` : `e^x-e^${other}`;
                const { values, isComplete } = solutionOf(`(x-(${p}))·(${factor})=0`);
                expect(values, `${p} ${digits} ${isPlain}`).toHaveLength(2);
                expect(values[0]?.value).toBe(p);
                const gap = (values[1]?.value ?? NaN) - p;
                const expected = 10 ** -digits;
                expect(Math.abs(gap - expected)).toBeLessThan(0.05 * expected + 2e-15);
                expect(isComplete).toBe(true);
            }),
            { numRuns: 60 },
        );
    });

    it('kürzt eine doppelte Lösung trotzdem auf ihren exakten Wert', () => {
        expect(written('(x-3/4)²·(x+1)=0')).toBe('−1; 0.75');
        expect(written('e^x=e·x')).toBe('1');
        expect(written('|x|-x²=arctan(x²)').split('; ')[1]).toBe('0');
        expect(solutionOf('|x|-x²=arctan(x²)').isComplete).toBe(true);
    });

    it('verspricht keine Vollständigkeit, wo zwei nicht zu unterscheiden sind', () => {
        const { values, isComplete } = solutionOf('(e^x+x)²=10^(-32)');
        expect(values[0]?.value).toBeCloseTo(-0.567143290409784, 12);
        expect(isComplete && values.length < 2).toBe(false);
    });

    it('zählt eine gemeinsame Nullstelle zweier Faktoren einmal', () => {
        const { values, isComplete } = solutionOf('(x^5-x-1)·(x^6-x²-x)=0');
        expect(values).toHaveLength(2);
        expect(isComplete).toBe(true);
    });
});

describe('Vollständigkeit', () => {
    it.each<[string, number]>([
        ['tan(x)=x', 9],
        ['x·sin(x)=1', 12],
        ['sin(x)=x/1000', 11],
    ])('%s nennt die innersten Lösungen und verspricht nicht mehr', (source, count) => {
        const { values, isComplete, period } = solutionOf(source);
        expect(values).toHaveLength(count);
        expect(isComplete).toBe(false);
        expect(period).toBeNull();
        const farthest = Math.max(...values.map(({ value }) => Math.abs(value)));
        expect(values[0]?.value).toBeCloseTo(-farthest, 9);
    });

    it('unterscheidet bewiesen leer und nur nicht gefunden', () => {
        expect(outcome('x²=-1')).toBe('keine reelle Lösung');
        expect(outcome('e^x=x')).toBe('keine reelle Lösung');
        const open: Solution = {
            unknown: 'x',
            values: [],
            period: null,
            isIdentity: false,
            isComplete: false,
            hasMore: false,
            conditions: [],
        };
        expect(toText(describeOutcome(open, 'RAD', 'jede Zahl'))).toBe(
            'keine Lösung gefunden (numerisch gesucht)',
        );
    });

    it.each([
        ['|x|=x', 'ganzen Abschnitt'],
        ['√(x²)=x', 'ganzen Abschnitt'],
        ['asin(sin(x))=x', 'ganzen Abschnitt'],
        ['|sin(x)|=sin(x)', 'ganzen Abschnitt'],
        ['atan(x)+atan(1/x)=π/2', 'ganzen Abschnitt'],
        ['sin(1/x)=0', 'Zu viele Lösungen'],
        ['x·sin(1/x)=0', 'Zu viele Lösungen'],
        ['sin(1/x)=1/2', 'Zu viele Lösungen'],
        ['tan(1/x)=1', 'Zu viele Lösungen'],
        ['ln(ln(x))=100', 'zu groß'],
    ])('%s meldet „%s“', (source, expected) => {
        let message = '';
        try {
            solutionOf(source);
        } catch (error) {
            if (error instanceof CalculatorError) message = error.message;
        }
        expect(message).toContain(expected);
    });
});

describe('Identitäten', () => {
    const DEFINED = 'gilt für alle x, für die beide Seiten definiert sind';

    it.each<[string, string]>([
        ['x+0=x', 'gilt für jede Zahl'],
        ['sin(2x)=2sin(x)cos(x)', 'gilt für jede Zahl'],
        ['cos(2x)=1-2sin(x)²', 'gilt für jede Zahl'],
        ['sin(3x)=3sin(x)-4sin(x)³', 'gilt für jede Zahl'],
        ['sin(x)²=(1-cos(2x))/2', 'gilt für jede Zahl'],
        ['sin(x+30)=sin(x)cos(30)+cos(x)sin(30)', 'gilt für jede Zahl'],
        ['sin(x+47)=sin(x)cos(47)+cos(x)sin(47)', 'gilt für jede Zahl'],
        ['cos(x)+cos(x+120)+cos(x+240)=0', 'gilt für jede Zahl'],
        [
            '1/(tan(x)·tan(10)-1)=1/(tan(10)·tan(x)-1)',
            `${DEFINED}: tan(x)·tan(10) − 1 ≠ 0, cos(x) ≠ 0`,
        ],
        ['2^x*3^x=6^x', 'gilt für jede Zahl'],
        ['cosh(x)^2-sinh(x)^2=1', 'gilt für jede Zahl'],
        ['sinh(x)=(e^x-e^(-x))/2', 'gilt für jede Zahl'],
        ['x/x=1', `${DEFINED}: x ≠ 0`],
        ['(√x)²=x', `${DEFINED}: x ≥ 0`],
        ['(x^2-1)/(x-1)=x+1', `${DEFINED}: x ≠ 1`],
        ['0*ln(x)=0', `${DEFINED}: x > 0`],
        ['1/x=1/x', `${DEFINED}: x ≠ 0`],
        ['ln(2x)=ln(2)+ln(x)', `${DEFINED}: x > 0`],
        ['log(x; 3)=ln(x)/ln(3)', `${DEFINED}: x > 0`],
        ['asin(x)=asin(x)', `${DEFINED}: −1 ≤ x ≤ 1`],
        ['x^(-1/2)·√x=1', `${DEFINED}: x > 0`],
        ['1+tan(x)²=1/cos(x)²', `${DEFINED}: cos(x) ≠ 0`],
        ['sin(x)·csc(x)=1', `${DEFINED}: sin(x) ≠ 0`],
        ['cot(x)=cos(x)/sin(x)', `${DEFINED}: sin(x) ≠ 0`],
        ['cot(x)=1/tan(x)', `${DEFINED}: sin(x) ≠ 0, cos(x) ≠ 0`],
        ['x/(x³-x)=1/(x²-1)', `${DEFINED}: x ≠ −1, x ≠ 0, x ≠ 1`],
        ['log(3; x)=ln(3)/ln(x)', `${DEFINED}: x > 0, x ≠ 1`],
    ])('%s %s', (source, expected) => {
        expect(outcome(source, 'DEG')).toBe(expected);
    });

    // Im Bogenmaß wäre tan(x + π) = tan(x), cos(10) negativ und sin(π) null.
    it.each<[AngleUnit, string, string]>([
        ['DEG', 'tan(x+π)=tan(x+π)', 'cos(x + π) ≠ 0'],
        ['RAD', 'tan(x+π)=tan(x+π)', 'cos(x) ≠ 0'],
        ['GON', '1/cos(3x-π)=1/cos(3x-π)', 'cos(3·x − π) ≠ 0'],
        ['DEG', '1/(sin(x)-sin(π))=1/(sin(x)-sin(π))', 'sin(x) − sin(π) ≠ 0'],
        ['DEG', '1/(x-√(cos(10)))=1/(x-√(cos(10)))', 'x ≠ √(sin(80))'],
        ['DEG', '√(x²-cos(10))=√(x²-cos(10))', '|x| ≥ √(sin(80))'],
        ['DEG', '1/(x-ln(cos(10)))=1/(x-ln(cos(10)))', 'x ≠ ln(sin(80))'],
        ['DEG', '1/(x-asin(0.3))=1/(x-asin(0.3))', 'x ≠ arcsin(3/10)'],
    ])('%s: %s nennt den Bereich im eingestellten Winkelmaß: %s', (unit, source, expected) => {
        expect(outcome(source, unit)).toBe(`${DEFINED}: ${expected}`);
    });

    it('nennt die Unbekannte beim eingegebenen Namen', () => {
        expect(outcome('(t²-1)/(t-1)=t+1')).toBe(
            'gilt für alle t, für die beide Seiten definiert sind: t ≠ 1',
        );
        expect(outcome('1/(√t·|t-2|)=1/(√t·|t-2|)')).toContain('t > 0');
    });

    it('hält verwandte Gleichungen nicht für Identitäten', () => {
        expect(solutionOf('ln(x²)=2ln(x)+1').isIdentity).toBe(false);
        expect(solutionOf('sin(2x)=2sin(x)').isIdentity).toBe(false);
        expect(solutionOf('x=x+1')).toMatchObject({ isIdentity: false, isComplete: true });
    });
});

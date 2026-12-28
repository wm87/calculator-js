import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps } from '../../../src/core/budget.ts';
import { toText } from '../../../src/core/calculus/notation.ts';
import { CalculatorError } from '../../../src/core/errors.ts';
import { parseExpression } from '../../../src/core/expression/parser.ts';
import type { AngleUnit } from '../../../src/core/expression/evaluator.ts';
import { describeOutcome, remarksOn } from '../../../src/core/standard/domain.ts';
import { toRational, type Value } from '../../../src/core/calculus/value.ts';
import { integer } from '../../../src/core/calculus/term.ts';
import { zeroAt } from '../../../src/core/calculus/zero.ts';
import { confirm, translateBoth } from '../../../src/core/standard/equation.ts';
import { evaluateExactly } from '../../../src/core/standard/exact.ts';
import { present, presentationText } from '../../../src/core/standard/result.ts';
import { parseStatement, solve, type Solution } from '../../../src/core/standard/solve.ts';

/**
 * Was der Löser behauptet, muss bewiesen sein: Jede genannte Stelle ist eine Lösung, eine
 * vollständige Liste lässt keine aus, und wo der Beweis fehlt, sagt es das Ergebnis.
 */

const solutionOf = (
    source: string,
    angleUnit: AngleUnit = 'RAD',
    ans: Value | null = null,
): Solution => {
    const statement = parseStatement(source, new Set());
    if (statement.type !== 'equation') throw new Error(statement.type);
    return solve(statement, { angleUnit, ans, variables: new Map() });
};

/** Lösungen, Periode und Hinweise in einer Zeile, bei leerer Liste der Satz dazu */
function written(source: string, angleUnit: AngleUnit = 'RAD'): string {
    const solution = solutionOf(source, angleUnit);
    const { values, period } = solution;
    const list =
        values.length === 0
            ? toText(describeOutcome(solution, angleUnit, 'jede Zahl'))
            : values.map((value) => presentationText(present(value))).join('; ');
    const steps = period === null ? '' : ` + k·${presentationText(present(period))}`;
    const remarks = remarksOn(solution, angleUnit).map(toText).join(', ');
    return `${list}${steps}${remarks === '' ? '' : ` (${remarks})`}`;
}
const message = (source: string): string => {
    try {
        return written(source);
    } catch (error) {
        if (error instanceof CalculatorError) return error.message;
        throw error;
    }
};

const NOTHING = 'keine reelle Lösung';
const NOT_FOUND = 'keine Lösung gefunden (numerisch gesucht)';
const SEARCHED = ' (numerisch gesucht, weitere Lösungen sind möglich)';
const TURN = ' + k·2·π ≈ 6.28318530718';
const HALF_TURN = ' + k·π ≈ 3.14159265359';

describe('Unbekannte im Exponenten', () => {
    // Auch eine negative Basis hat Potenzen, wenn der Exponent eine ganze Zahl ist.
    it.each([
        ['x^x=1/4', '−2'],
        ['x^x=-1', '−1'],
        ['x^x=x', '−1; 1'],
        ['x^x=-1/27', '−3'],
        ['x^x=4', '2'],
        ['x^(x+1)=0', '0'],
        ['(x-2)^x=0', '2'],
        ['(x+2)^(2x)=1', '−3; −1; 0'],
        ['(-6x-4)^x=1', '−5/6 ≈ −0.833333333333; 0'],
        ['(x²-5x+5)^(x²-11x+30)=1', '1; 2; 3; 4; 5; 6'],
        ['(x-3)^(x²-4)=1', '−2; 2; 4'],
        ['(-2)^x=-8', '3'],
        ['(-1)^x=1', '0 + k·2'],
        ['x^(-x)=-3125', '−5'],
        ['x^x=-5', NOTHING],
        [
            'x^x=x^x',
            'gilt für alle x, für die beide Seiten definiert sind, darunter alle mit x > 0',
        ],
    ])('%s hat %s', (source, expected) => {
        expect(written(source)).toBe(expected);
    });

    it('findet jede eingebaute Lösung mit negativer Basis', () => {
        for (let base = -6; base <= -1; base += 1) {
            for (let exponent = -4; exponent <= 4; exponent += 1) {
                const source = `(x+${10 + base})^(x+${10 + exponent})=(${base})^(${exponent})`;
                const { values } = solutionOf(source);
                expect(
                    values.map(({ value }) => value),
                    source,
                ).toContain(-10);
            }
        }
    });
});

describe('Lösungen dicht neben einer Periode', () => {
    it.each<[AngleUnit, string, string]>([
        ['RAD', 'tan(x)=-10^-13', `≈ −1·10^(−13)${HALF_TURN}`],
        ['RAD', 'cot(x)=-10^20', `≈ −1·10^(−20)${HALF_TURN}`],
        ['RAD', 'tan(x+10^-13)=0', `−1·10^(−13)${HALF_TURN}`],
        ['RAD', 'sin(x)=-10^-12', `≈ −1·10^(−12); ≈ 3.14159265359${TURN}`],
        ['RAD', 'cos(x)=1-10^-24', `≈ −1.41421356237·10^(−12); ≈ 1.41421356237·10^(−12)${TURN}`],
        ['RAD', 'sin(x)=0', `0; π ≈ 3.14159265359${TURN}`],
        ['DEG', 'tan(x)=-1E-14', '≈ −5.72957795131·10^(−13) + k·180'],
        ['DEG', 'sin(2x)=sin(x)', '0; 60; 180; 300 + k·360'],
        // Der Arkustangens einer riesigen Zahl ist nie genau π/2.
        ['RAD', 'tan(x)^3=1E400', `≈ 1.57079632679${HALF_TURN}`],
        ['DEG', 'tan(x)^3=2E300', '≈ 90 + k·180'],
    ])('%s: %s hat %s', (unit, source, expected) => {
        expect(written(source, unit)).toBe(expected);
    });
});

describe('Stellen, an denen beide Seiten nur fast gleich sind', () => {
    it.each([
        'tanh(2^x)/2^x=1',
        'sinh(e^x)/e^x=1',
        'sin(x)=1+e^x',
        'tanh(x)·sin(x)=1',
        'sin(x)-e^(-x²)=1',
        'x^2·ln(cosh(1)+sinh(1))=x^2+x-1',
        '|x|+ln(cosh(1)+sinh(1))=1',
    ])('nennt bei %s keine', (source) => {
        expect(written(source)).toBe(NOT_FOUND);
    });

    it.each([
        ['tanh(2^x)=2^x', NOTHING],
        ['√(x³+x-1)+10^(-30)=0', NOTHING],
        // Mit x = 1 − cos t bleibt (1 − cos t)/t = 7E-8: Das steigt bis t ≈ 2.3 und ist danach über 0.6.
        ['x^2/acos(1-x)=7E-8·x', '≈ 9.8·10^(−15)'],
        // Eine Berührung ist nur mit ihrem Faktor zu beweisen.
        ['(e^x-x-2)²=0', '≈ −1.84140566044; ≈ 1.14619322062'],
        ['|e^x-x-2|=0', '≈ −1.84140566044; ≈ 1.14619322062'],
        ['√(x³+x-1)+(x³+x-1)²=0', '≈ 0.682327803828'],
        ['√(cos(x)-x)+√(x-cos(x))=0', '≈ 0.739085133215'],
        // Je zwei Lösungen liegen näher beieinander, als sich mit zwölf Stellen zeigen lässt.
        [
            '(e^x-3x)²=10^(-40)',
            '≈ 0.619061286736; ≈ 0.619061286736; ≈ 1.51213455166; ≈ 1.51213455166',
        ],
    ])('%s hat %s', (source, expected) => {
        expect(written(source)).toBe(expected);
    });
});

describe('Konstanten, deren Wert verborgen null ist', () => {
    it.each([
        ['x·(arctan(1/2)+arctan(1/3))=π/4·x', 'gilt für jede Zahl'],
        ['e^x·(arctan(1)+arctan(2)+arctan(3)-π)=0', 'gilt für jede Zahl'],
        ['x^2·(arctan(1/2)+arctan(1/3))=π/4·x^2+x-1', '1'],
        ['x+cos(π/7)-cos(2π/7)+cos(3π/7)=x+1/2', 'gilt für jede Zahl'],
        ['x·(cos(π/7)-cos(2π/7)+cos(3π/7))=x/2', 'gilt für jede Zahl'],
        ['x+tan(3π/11)+4·sin(2π/11)=x+√11', 'gilt für jede Zahl'],
        [
            '√x+cos(π/7)-cos(2π/7)+cos(3π/7)=√x+1/2',
            'gilt für alle x, für die beide Seiten definiert sind: x ≥ 0',
        ],
        // Dass ln(cosh 1 + sinh 1) genau 1 ist, steht nicht fest: Dann bleibt auch die Antwort offen.
        ['x·ln(cosh(1)+sinh(1))=x', `0${SEARCHED}`],
        ['x³-x+ln(cosh(1)+sinh(1))=1', '≈ −1; ≈ 0; ≈ 1'],
    ])('%s: %s', (source, expected) => {
        expect(written(source)).toBe(expected);
    });

    // Ob eine Stelle eine Lücke ist, hängt hier an einer Zahl, die vielleicht null ist.
    it.each([
        ['x·(x-1)/(x-2+ln(cosh(1)+sinh(1)))=0', `0${SEARCHED}`],
        ['(x-1)/ln(x-1+ln(cosh(1)+sinh(1)))=0', NOT_FOUND],
        ['(ln(cosh(1)+sinh(1))-1)^x=1', NOT_FOUND],
        ['log(x; ln(cosh(1)+sinh(1)))=1', NOT_FOUND],
        ['x/(ln(cosh(1)+sinh(1))-1)=0', 'Der Wert lässt sich nicht genau genug bestimmen'],
        // Mit 0 statt x^x ist der Nenner vielleicht null; das ist aber nur einer der Fälle.
        ['(x^x-1+ln(cosh(1)+sinh(1)))^(-1)=1/4', '≈ 2'],
        // Ist der Exponent ganz, gibt es auch Lösungen mit negativer Basis.
        ['x^ln(cosh(1)+sinh(1))=-2', NOT_FOUND],
        ['tan(x)^(ln(cosh(1)+sinh(1))-1)=1', NOT_FOUND],
        ['x^(ln(cosh(1)+sinh(1))-1)=2', NOT_FOUND],
        ['ln(cosh(1)+sinh(1))^x=2', NOT_FOUND],
        ['x·(cosh(1412)-sinh(1412))·e^1412=3', NOT_FOUND],
        ['x^(ln(cosh(1)+sinh(1))+1)=4', `≈ 2${SEARCHED}`],
        [
            'x^ln(cosh(1)+sinh(1))=x^ln(cosh(1)+sinh(1))',
            'gilt für alle x mit x ≥ 0, weitere Lösungen sind möglich',
        ],
        [
            'x^x·x^ln(cosh(1)+sinh(1))=x^(x+ln(cosh(1)+sinh(1)))',
            'gilt für alle x mit x > 0, weitere Lösungen sind möglich',
        ],
    ])('%s bleibt offen: %s', (source, expected) => {
        expect(message(source)).toBe(expected);
    });

    // lg 2 + lg 5 ist 1. Danach richtet sich auch, wo die Potenz einen Wert hat.
    it.each([
        ['x^(lg(2)+lg(5)+4)+x+1=0', '≈ −0.754877666247'],
        ['1/x^(lg(2)+lg(5)+4)=x-1', '≈ −0.881271461634; ≈ 1.28519903325'],
        ['(x-5)^(lg(2)+lg(5)-1)=1', 'gilt für alle x, für die beide Seiten definiert sind: x ≠ 5'],
        ['x^π=-2', NOTHING],
    ])('%s mit verborgen ganzem Exponenten: %s', (source, expected) => {
        expect(written(source)).toBe(expected);
    });

    it('löst mit lg 2 + lg 5 im Exponenten dieselbe Gleichung wie mit 1', async () => {
        const degree = fc.integer({ min: -6, max: 6 }).filter((k) => k !== -1);
        const constant = fc.integer({ min: -9, max: 9 });
        await fc.assert(
            fc.property(degree, constant, constant, (k, b, c) => {
                const [plain, hidden] = ['1', 'lg(2)+lg(5)'].map((one) =>
                    written(`(x-(${b}))^(${one}+(${k}))+x=${c}`),
                );
                expect(hidden).toBe(plain);
            }),
            { numRuns: 60 },
        );
    });
});

describe('Lösungen, an denen sich die Seiten nicht ausrechnen lassen', () => {
    it.each([
        // Mit u = x + 1 ist u = 10^(−100), und beide Seiten sind dort rund 10^9900.
        ['(10x+10)^(-60)=(x+1)^(-59)', '≈ −1'],
        ['(10x+10)^(-100)=(x+1)^(-99)', '≈ −1'],
        ['(10x+10)^(-150)=(x+1)^(-149)', '≈ −1'],
        ['(9x+27)^(-201)=(-x-3)^(-200)', '≈ −3'],
        ['(10x+10)^(-301/2)=(x+1)^(-299/2)', '≈ −1'],
        ['(10x+10)^(-100)·(x-2)=(x+1)^(-99)·(x-2)', '≈ −1; 2'],
        ['(10·ln(x))^(-100)=ln(x)^(-99)', '≈ 1'],
        ['(x+1)^(-101)=10^(-200)·(x+1)^(-103)', '≈ −1; ≈ −1'],
        ['(x+1)^(-100)+2·10^(-200)/(x+1)^102=3·10^(-100)/(x+1)^101', '≈ −1; ≈ −1'],
        // Hier sind sie zu klein. Mit (x + 1)^0 gehört −1 selbst nicht dazu.
        ['(10x+10)^100=(x+1)^99', '−1; ≈ −1'],
        ['(x+1)^99=(10x+10)^100·(x+1)^0', '≈ −1'],
        // Diese Stellen sind nur gerundet bekannt, und daneben wächst die Differenz zuerst.
        ['1/(x+1)^7-3·10^(-120)/(x+1)^8=-10^5', '≈ −1.19306977289; ≈ −1'],
        ['(10x+10)^(-100)=(x+1)^(-99)+1', '≈ −2; ≈ −1'],
        // Zwischen 2 und der nächsten Gleitkommazahl
        ['10^(-20)·(x-2)^(-3/2)-3/√(x-2)=ln(x-2)', '≈ 2'],
        ['10^(-20)·(5-x)^(-3/2)-3/√(5-x)=ln(5-x)', '≈ 5'],
        ['1+√(x-1)=3·e^(-(ln(x-1)+50)^2)', NOT_FOUND],
        // Neben −3 ist die Differenz riesig und bis zum Rand nirgends null.
        ['10^(-300)/√(x+3)+5·√(x+3)=e^x·√(x+3)', '≈ 1.60943791243'],
    ])('%s hat %s', (source, expected) => {
        expect(written(source)).toBe(expected);
    });

    it('hält sechs sichere Ziffern nicht für einen Unterschied', () => {
        // Neben e^1411 löscht sich in cosh 1411 − sinh 1411 fast jede Ziffer aus.
        const environment = { angleUnit: 'RAD', ans: null, variables: new Map() } as const;
        const source = '(cosh(1411)-sinh(1411))·e^1411·x+√3=3+√3';
        const equation = parseStatement(source, new Set());
        if (equation.type !== 'equation') throw new Error(equation.type);
        const term = translateBoth(equation, environment)?.term ?? integer(1);
        const problem = { equation, environment, term, conditions: [], gaps: [] };
        expect(confirm(problem, zeroAt(integer(3)))).not.toBe(false);
        expect(confirm(problem, zeroAt(integer(4)))).toBe(false);
    });

    it('findet k^(−n) neben jeder Lücke', async () => {
        const nonzero = fc.integer({ min: -9, max: 9 }).filter((a) => a !== 0);
        const factor = fc.integer({ min: 2, max: 12 });
        const degree = fc.integer({ min: 60, max: 200 });
        await fc.assert(
            fc.property(nonzero, factor, degree, (a, k, n) => {
                const [inner, outer] = [`x+(${a})`, `${k}x+(${k * a})`];
                const { values, isComplete } = solutionOf(
                    `(${outer})^(-${n})=(${inner})^(${1 - n})`,
                );
                const size = BigInt(k) ** BigInt(n);
                const expected = { n: 1n - BigInt(a) * size, d: size };
                expect(values.map(toRational)).toEqual([expected]);
                expect(isComplete).toBe(true);
            }),
            { numRuns: 25 },
        );
    });

    it.each([
        // √(x²·(x − 1)) ist bei 0 erklärt, ringsum nicht; die Potenz hat dort zu viele Ziffern.
        ['x·ln((3+√(x²·(x-1)))^100001-2)=0', 0],
        ['x/((3+√(x²·(x-1)))^100001-2)=0', 0],
        ['(3+√(x²·(x-1)))^38000=3^19000·3^19000·(1-x)', 0],
    ])('hält %s nie für widerlegt', (source, root) => {
        const { values, isComplete } = solutionOf(source);
        expect(!isComplete || values.some(({ value }) => value === root)).toBe(true);
    });
});

describe('Lösungen, die beim Umformen verloren gingen', () => {
    it.each([
        ['√(x)+√(x+2)+√(x+3)=√2+√3', '0'],
        ['√(x+2)·arcsin(x)=x^2/(x-1/2)', '0; ≈ 0.923725642612'],
        ['tanh(arcsin(x^2))=tanh(π/2)', '−1; 1'],
        ['tanh(√(x-1)+1)=tanh(1)', '1'],
        ['√(x)+√(x+2)+√(x+3)=√2+√3+1/10^10', '≈ 9.99999999872·10^(−21)'],
        ['∛(x+5·10^6)=-8/x', '≈ −5000000; ≈ −0.0467842839573'],
        ['tanh((x²+x)/(x+2))=tanh(700)', '≈ −1.99715503827; ≈ 700.997155038'],
        ['log(x)=-1E8', '≈ 0'],
        ['x^(1E-20)=0.5', '≈ 0'],
        ['ln(x)+x=-1E9', '≈ 0'],
        // Neben einem Rand liegt die Lösung oft zwischen zwei Gleitkommazahlen.
        ['ln(x-1)+√(1000000-x)=0', '≈ 1'],
        ['√(1E10-x)+ln(x)=0', '≈ 0'],
        ['√(1E8-x)+ln(x+1)=ln(1E8+1)', '≈ −1; 100000000'],
        ['ln(5x+1)-x^6=ln(16)-729', '≈ −0.2; 3'],
        ['arccos(x³+x)=0', '≈ 0.682327803828'],
        // Zwei Extrema, eines 3·10⁻¹⁸ vor dem Rand 6 des Definitionsbereichs
        ['acos(5-x)-e^(x²/2)=-e^8', '4; ≈ 4.00000001407'],
        // Bei 0 hat die Wurzel einen Wert, ringsum nicht.
        ['(x²·(x-1))^(1/4)=x', '0'],
        ['(x²·(x-1))^0.75=x', '0; ≈ 1.70160688718'],
        ['√(x²·(x-1))=x', '0; 2'],
        ['√(-x²)+x=0', '0'],
        ['√(-2(x-1)²)=x-1', '1'],
        // 3^(4·10⁹) passt in keine Zahl, und das Produkt ist bei 2·10⁹ trotzdem null.
        ['√(2E9-x)·3^(2x-4)=0', '2000000000'],
        // Mit dem Faktor x davor ist beweisbar, dass es nur drei sind.
        ['x²·e^x=(x²-x)·3^x', '≈ −2.95544871141; 0; ≈ 3.45957763631'],
    ])('%s hat %s', (source, expected) => {
        expect(written(source)).toBe(expected);
    });

    // Die Lösung r ist selbst der Rand, und nur ein exakter Rand zeigt, dass sie dazugehört.
    describe.each([
        ['0.01', '0.01'],
        ['1/7', '1/7 ≈ 0.142857142857'],
        ['0.37', '0.37'],
        ['ln(2)', 'ln(2) ≈ 0.69314718056'],
    ])('am Rand %s', (r, expected) => {
        it.each([
            [`√(x²-(${r})²)+√(x+1)=√(${r}+1)`],
            [`√((x-${r})·(x+3))+√(x+1)=√(${r}+1)`],
            [`√(x³-(${r})³)+√(x+1)=√(${r}+1)`],
            [`√((x-${r})·(x+3))+x³-2x=(${r})³-2·(${r})`],
            [`((x-${r})·(x+1))^(1/4)+√(x+1)=√(${r}+1)`],
        ])('nennt %s sie', (source) => {
            const { values } = solutionOf(source);
            expect(values.map((value) => presentationText(present(value)))).toContain(expected);
        });
    });

    it('nennt an einem Rand auch die übrigen Lösungen', () => {
        expect(written('√(x²-1/49)+√(x+1)=√(8/7)')).toBe(
            '≈ −0.99244161617; ≈ −0.246681194847; 1/7 ≈ 0.142857142857',
        );
    });

    it.each([
        // Bei 1 + 5·10⁻²⁰¹ und 10⁻³⁷⁵ ist die Lösung vom Rand gerundet nicht zu unterscheiden.
        ['acosh(x)=1E-100', '≈ 1'],
        ['acosh(x)=1E-200', '≈ 1'],
        ['200!·x+∛x=1', '≈ 0'],
        ['∛x+1E400·x=1', '≈ 0'],
        ['arccos(x-12345.678+1)·(x+2)·3=1E-20', '≈ 12345.678'],
        // Bei 1 + e^(−7008) ist auch die Ableitung nur über Schranken für (x − 1)·ln(3x − 3) zu fassen.
        ['e^(2x+5)+1/x²=e^9+1/4+ln(3x-3)-ln(3)', '≈ 1; 2'],
    ])('findet dicht am Rand die Lösung von %s', (source, expected) => {
        expect(written(source)).toBe(expected);
    });

    it('behält, was die Suche mit ihren letzten Schritten fand', () => {
        const { values, isComplete } = solutionOf('∛(2x)·sin(x³-x)=∛6·sin(24)');
        expect(values.map(({ value }) => value)).toContain(3);
        expect(isComplete).toBe(false);
    });

    it.each([
        ['acosh(e^x)/x²=0.5', '≈ 2.54376181674'],
        ['acosh(e^x)=x²/2', '0; ≈ 2.54376181674'],
    ])('löst %s vollständig', (source, expected) => {
        expect(written(source)).toBe(expected);
    });

    it('verspricht neben einem steilen Rand keine Vollständigkeit', () => {
        // Bei 10⁸ + 5·10⁻¹⁷ liegt eine zweite, die von 10⁸ nicht zu trennen ist.
        expect(written('acos(1-(x-1E8))-x²=-1E16')).toBe(`100000000${SEARCHED}`);
    });
});

describe('Umkehrfunktionen der Hyperbelfunktionen von Zahlen', () => {
    it.each([
        ['asinh(x)=asinh(2)', '2'],
        ['acosh(x)=acosh(3)', '3'],
        ['atanh(x)=atanh(1/2)', '0.5'],
        ['x+acosh(1)=1', '1'],
        ['x²=acosh(3)', '≈ −1.3276848926; ≈ 1.3276848926'],
        ['asinh(-1E200)=x+0', '≈ −461.210165779'],
        ['x+acosh(1/2)=1', 'Diese Gleichung lässt sich hier nicht auflösen'],
        ['x+atanh(1)=1', 'Diese Gleichung lässt sich hier nicht auflösen'],
    ])('%s: %s', (source, expected) => {
        expect(message(source)).toBe(expected);
    });
});

describe('Aussagen über ganze Abschnitte', () => {
    const FLAT = 'Unendlich viele Lösungen: gilt auf einem ganzen Abschnitt';

    it.each([
        '|x|=x',
        'asin(sin(x))=x',
        '|x-1|+|x+1|=2',
        '|x-10^9|=x-10^9',
        '√(x+2√(x-1))+√(x-2√(x-1))=2',
        '2·arctan(x)+arcsin(2x/(1+x²))=π',
        'arctan(x)+arctan(1/x)=π/2',
    ])('%s gilt auf einem', (source) => {
        expect(message(source)).toBe(FLAT);
    });

    it.each([
        ['cosh(e^x)-tanh(x)=2', `≈ 0.418862341602${SEARCHED}`],
        ['2·cosh(e^x)-tanh(x)=3', `≈ −0.0740891594437${SEARCHED}`],
        ['tanh(x)·cosh(e^(-x))=1', NOT_FOUND],
    ])('%s gilt auf keinem', (source, expected) => {
        expect(message(source)).toBe(expected);
    });
});

describe('dieselbe Lösung auf zwei Wegen', () => {
    it.each([
        ['2·asinh(1/x)+acosh(x)=40', 1],
        ['asinh(x/2)·asinh(x)=13', 2],
        ['asinh(x)+x=-10^6', 1],
        ['|√(x²+5x+2)|+(x²+3x)^4=√(1005002)+1003000^4', 2],
    ])('%s hat %i', (source, count) => {
        expect(solutionOf(source).values).toHaveLength(count);
    });

    it('trennt zwei Lösungen beiderseits einer Polstelle', () => {
        const { values } = solutionOf('1/cos(3x)²-sinh(1-x)-x³=7/4', 'DEG');
        const near = values.filter(({ value }) => Math.abs(value + 210) < 1e-9);
        expect(near).toHaveLength(2);
    });
});

describe('riesige Zahlen', () => {
    const factorial = (n: number): string => `${n}!`;

    it.each([
        [`${factorial(300)}·x^3-x-1=0`, 1],
        [`${factorial(1000)}·x^3-x-1=0`, 1],
        [`x^3-x-1/${factorial(1000)}=0`, 3],
    ])('%s bleibt schnell', (source, count) => {
        const start = spentSteps();
        const { values, isComplete } = solutionOf(source);
        expect(values).toHaveLength(count);
        expect(isComplete).toBe(true);
        // Eine halbe Million Schritte sind höchstens rund eine Sekunde.
        expect(spentSteps() - start).toBeLessThan(200_000);
    });

    it.each([
        ['atanh(1E400-x)=1', NOT_FOUND],
        ['x-e^(10^400)+e^(10^400-1)=0', NOT_FOUND],
        ['ln(x+e^(10^400))=10^400+1', NOT_FOUND],
        ['(x-1)·(x-e^(10^400)+e^(10^400-1))=0', `1${SEARCHED}`],
        ['acos(1E309-x)=erf(x)', NOT_FOUND],
        ['arcsin(x-1E309)=0.1·x', NOT_FOUND],
        ['arcsin(x-1E309)=0.5', '≈ 1·10^309'],
    ])('%s bricht am Rand jenseits der Gleitkommazahlen nicht ab', (source, expected) => {
        expect(written(source)).toBe(expected);
    });

    it.each([
        ['asinh(x)=1000', '(e^2000 − 1)/(2·e^1000) ≈ 9.85035557009·10^433'],
        ['acosh(x)=5000', '(e^10000 + 1)/(2·e^5000) ≈ 1.48381419201·10^2171'],
        ['ln(x)+ln(x+1)=2000', '≈ 1.97007111402·10^434'],
        ['atan(x)=π/2-1E-400', '≈ 1·10^400'],
        // Auch die Probe ist hier nicht mehr zu rechnen.
        ['asinh(x)=1E5', 'Lösung zu groß'],
        ['acosh(x)=1E10', 'Lösung zu groß'],
        ['ln(x)+ln(x+1)=1E6', 'Lösung zu groß'],
        ['(asinh(x)-1E5)·(x-2)=0', `2${SEARCHED}`],
    ])('%s: %s', (source, expected) => {
        expect(message(source)).toBe(expected);
    });

    it('löst eine Gleichung mit einem winzigen Speicherwert', () => {
        const environment = { angleUnit: 'DEG', ans: null, variables: new Map() } as const;
        const ans = evaluateExactly(parseExpression('10^-400'), environment);
        const start = spentSteps();
        const { values, isComplete } = solutionOf('r=Ans+|200!|÷r^3', 'DEG', ans);
        const root = Math.exp(
            Array.from({ length: 200 }, (_, k) => Math.log(k + 1)).reduce((a, b) => a + b) / 4,
        );
        expect(values.map(({ value }) => Number((value / root).toFixed(9)))).toEqual([-1, 1]);
        expect(isComplete).toBe(true);
        expect(spentSteps() - start).toBeLessThan(200_000);
    });
});

describe('Zufallsgleichungen mit eingebauter Lösung', () => {
    type Build = (x: string) => string;
    const { build } = fc.letrec<{ build: Build }>((tie) => ({
        build: fc.oneof(
            { maxDepth: 2 },
            fc.integer({ min: 1, max: 5 }).map(
                (n): Build =>
                    (x) =>
                        `(${n}·${x}-${n + 1})`,
            ),
            fc.constantFrom<Build>(
                (x) => x,
                (x) => `(${x}²+${x})`,
                (x) => `${x}³`,
            ),
            fc
                .tuple(
                    tie('build'),
                    fc.constantFrom<(inner: string) => string>(
                        (u) => `√(${u}+3)`,
                        (u) => `∛(${u})`,
                        (u) => `|${u}|`,
                        (u) => `e^(${u}/3)`,
                        (u) => `ln(${u}+4)`,
                        (u) => `arctan(${u})`,
                        (u) => `tanh(${u})`,
                        (u) => `(${u})²`,
                    ),
                )
                .map(
                    ([inner, outer]): Build =>
                        (x) =>
                            outer(inner(x)),
                ),
            fc.tuple(tie('build'), tie('build'), fc.constantFrom('+', '-', '·')).map(
                ([a, b, operator]): Build =>
                    (x) =>
                        `(${a(x)}${operator}${b(x)})`,
            ),
        ),
    }));
    const root = fc.constantFrom(
        '(-2)',
        '0',
        '1',
        '3',
        '(1/3)',
        '√2',
        'π',
        'ln(2)',
        '(2E-9)',
        '(4E7)',
    );
    const valueOf = (source: string): Value | null => {
        try {
            const environment = { angleUnit: 'RAD', ans: null, variables: new Map() } as const;
            return evaluateExactly(parseExpression(source), environment);
        } catch (error) {
            if (error instanceof CalculatorError) return null;
            throw error;
        }
    };

    /** Ob die Liste die Zahl enthält; gerundete Werte sind auf elf Ziffern genau. */
    const contains = ({ values }: Solution, x: number): boolean =>
        values.some(({ value }) => Math.abs(value - x) <= 1e-11 * Math.abs(x));

    it.each<[string, (f: Build, g: Build, x: string) => string]>([
        ['f(x) = f(r)', (f, _, x) => `${f('x')}=${f(x)}`],
        ['(f(x) − f(r))² = 0', (f, _, x) => `(${f('x')}-${f(x)})²=0`],
        ['(f(x) − f(r))·g(x) = 0', (f, g, x) => `(${f('x')}-${f(x)})·${g('x')}=0`],
        ['√(x − r) + f(x) = f(r)', (f, _, x) => `√(x-${x})+${f('x')}=${f(x)}`],
    ])('%s: keine vollständige Liste lässt r aus', async (_, equation) => {
        await fc.assert(
            fc.property(build, build, root, (f, g, x) => {
                const source = equation(f, g, x);
                const target = valueOf(x);
                // Ein bloßes x = r wäre eine Zuweisung, und r muss beide Seiten definiert lassen.
                fc.pre(f('x') !== 'x');
                fc.pre(target !== null && valueOf(f(x)) !== null && valueOf(g(x)) !== null);
                let solution: Solution;
                try {
                    solution = solutionOf(source);
                } catch (error) {
                    if (error instanceof CalculatorError && error.code !== 'domain') return;
                    throw error;
                }
                if (solution.isIdentity || !solution.isComplete) return;
                expect(contains(solution, target.value), `${source} bei ${x}`).toBe(true);
            }),
            { numRuns: 40 },
        );
    });
});

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toText } from '../../../src/core/calculus/notation.ts';
import { CalculatorError } from '../../../src/core/errors.ts';
import { describeOutcome, remarksOn } from '../../../src/core/standard/domain.ts';
import { present, presentationText } from '../../../src/core/standard/result.ts';
import { parseStatement, solve, type Solution } from '../../../src/core/standard/solve.ts';

/**
 * Potenzen mit der Unbekannten in Basis und Exponent. Ist die Basis negativ, haben sie nur bei
 * ganzen Exponenten einen Wert, und gerade dort liegen Lösungen wie −2 bei x^x = ¼.
 */

function solutionOf(source: string): Solution {
    const statement = parseStatement(source, new Set());
    if (statement.type !== 'equation') throw new Error(statement.type);
    return solve(statement, { angleUnit: 'RAD', ans: null, variables: new Map() });
}

function written(source: string): string {
    const solution = solutionOf(source);
    const { values } = solution;
    if (values.length === 0) return toText(describeOutcome(solution, 'RAD', 'jede Zahl'));
    const remarks = remarksOn(solution, 'RAD').map(toText).join(', ');
    const list = values.map((value) => presentationText(present(value))).join('; ');
    return `${list}${remarks === '' ? '' : ` (${remarks})`}`;
}

const NOTHING = 'keine reelle Lösung';

describe('Potenzen in der Basis einer Potenz', () => {
    it.each([
        ['(x^x)^x=-1', '−1'],
        ['(x^x)^x=-19683', '−3'],
        ['((x^x)^x)^x=-1', '−1'],
        ['x^(x^(x^x))=-1', '−1'],
        ['(x^x+1/2)^x=-2', '−1'],
        ['(e^x·x^x)^x=-e', '−1'],
        ['((-2)^x)^x=16', '−2; 2'],
        ['((x-1)^x)^x=-2', '−1'],
        ['(2^x·x^x)^x=-2', '−1'],
        ['((x-3)^(x-3))^(x-3)=-1', '2'],
        ['((x-2)^x)^x=0', '2'],
        ['(x^x-1/4)^(x+3)=0', '−2'],
        // Die mittlere Lösung liegt rund 10^(−17) über 1, wo die Potenz keinen Wert hat.
        ['((x-1)^(x-2))^x=5^24', '−4; ≈ 1; 6'],
        // Bei −1 stünde rechts −2.
        ['((x-1)^x)^x=-1/2', NOTHING],
        ['(2^x·x^x)^x=-1/2', NOTHING],
    ])('%s hat %s', (source, expected) => {
        expect(written(source)).toBe(expected);
    });
});

describe('mehrere Basen', () => {
    it.each([
        // (−3)⁰ und (−1)² sind wie 1⁴ gleich 1; nur PLOT und ANA setzen eine positive Basis voraus.
        ['(x-3)^x=1', '0; 2; 4'],
        ['(x-1)^x·(x-2)^x=2^x', '0; 3'],
        ['(x-1)^x·(x-2)^x=(x-3)^x', '0'],
        ['(x-1)^x·(x-2)^x·(x-3)^x=6^x', '0; 4'],
        ['(x-1)^x+(x-2)^x+(x-3)^x+(x-4)^x=4', '0'],
        ['(x-1)^x·(x-2)^(x+1)·(x-3)^(x+2)=0', '1; 2; 3'],
    ])('%s hat %s', (source, expected) => {
        expect(written(source)).toBe(expected);
    });

    it.each([
        ['(-4x+7)^(x/2)=x', '≈ 1.35773327398'],
        ['(x²-1)^(1/x)=x', NOTHING],
    ])('%s bleibt trotz der Fälle vollständig gelöst: %s', (source, expected) => {
        expect(written(source)).toBe(expected);
    });
});

describe('Potenzgesetze', () => {
    const DEFINED = 'gilt für alle x, für die beide Seiten definiert sind';

    it.each([
        ['x^x·x=x^(x+1)', `${DEFINED}, darunter alle mit x > 0`],
        ['x^(x²)=(x^x)^x', `${DEFINED}, darunter alle mit x > 0`],
        ['x^(2x)=(x^x)^2', `${DEFINED}, darunter alle mit x > 0`],
        ['1/x^x=x^(-x)', `${DEFINED}, darunter alle mit x > 0`],
        ['(1-x)^x·(1-x)=(1-x)^(x+1)', `${DEFINED}, darunter alle mit x < 1`],
        ['(x²-1)^x·(x²-1)=(x²-1)^(x+1)', `${DEFINED}, darunter alle mit |x| > 1`],
        ['x^x·√x=x^(x+1/2)', `${DEFINED}: x > 0`],
        ['ln(x^x)=x·ln(x)', `${DEFINED}: x > 0`],
        ['√(x-1)·x^x=x^x·√(x-1)', `${DEFINED}: x ≥ 1`],
        // Bei −1 stünde links 1 und rechts −1; bei −2 gilt es.
        ['√(x^(2x))=x^x', 'gilt für alle x mit x > 0, weitere Lösungen sind möglich'],
        ['(x^2)^x=x^(2x)', 'gilt für alle x mit x > 0, weitere Lösungen sind möglich'],
    ])('%s: %s', (source, expected) => {
        expect(written(source)).toBe(expected);
    });

    it('nennt keinen Bereich, in dem die Gleichung keinen Sinn hat', () => {
        // Hier ist x höchstens −1; „darunter alle mit x > 0“ wäre falsch.
        expect(written('√(-1-x)·√(x+2)·x^x=x^x·√(-1-x)·√(x+2)')).toMatch(/^−2; −1/);
        expect(() => written('√(-1-x)·x^x=x^x·√(-1-x)')).toThrow('Zu viele Lösungen');
    });
});

// --- Gegen das Einsetzen -------------------------------------------------------------------------

type Fraction = readonly [n: bigint, d: bigint];
/** Wert an einer ganzen Stelle; `null`, wo er nicht definiert ist */
type Evaluate = (x: bigint) => Fraction | null;
interface Side {
    readonly text: string;
    readonly at: Evaluate;
}

function raised(base: Fraction | null, exponent: Fraction | null): Fraction | null {
    if (base === null || exponent === null) return null;
    const [n, d] = base;
    if (exponent[0] % exponent[1] !== 0n) throw new Error('nur ganze Exponenten');
    const times = exponent[0] / exponent[1];
    if (n === 0n) return times > 0n ? [0n, 1n] : null;
    return times < 0n ? [d ** -times, n ** -times] : [n ** times, d ** times];
}
const isSame = (a: Fraction, b: Fraction): boolean => a[0] * b[1] === b[0] * a[1];
const toNumber = ([n, d]: Fraction): number => Number(n) / Number(d);
/**
 * Kann eine Lösung so dicht neben der Stelle liegen, dass beide dieselbe Gleitkommazahl sind? Auf
 * diesem Stück ändern sich die Potenzen dieser Tests um weit weniger als ein Tausendstel, außer wo
 * sie an der Stelle keinen Wert haben.
 */
const isAlmost = (value: Fraction | null, target: Fraction): boolean =>
    value === null ||
    Math.abs(toNumber(value) - toNumber(target)) <= 1e-3 * Math.max(1, Math.abs(toNumber(target)));

const linear = (slopes: readonly number[], offset: number): fc.Arbitrary<Side> =>
    fc
        .tuple(fc.constantFrom(...slopes), fc.integer({ min: -offset, max: offset }))
        .map(([slope, shift]) => ({
            text: `(${slope}·x+${shift})`.replace('+-', '-'),
            at: (x) => [BigInt(slope) * x + BigInt(shift), 1n],
        }));
const powerOf = (base: Side, exponent: Side): Side => ({
    text: `(${base.text})^(${exponent.text})`,
    at: (x) => raised(base.at(x), exponent.at(x)),
});
const simplePower = fc
    .tuple(linear([1, -1, 2], 4), linear([1, 2], 2))
    .map(([u, v]) => powerOf(u, v));
const nestedPower = fc.tuple(simplePower, linear([1], 1)).map(([u, v]) => powerOf(u, v));
const pair = fc.tuple(simplePower, simplePower, fc.boolean()).map(([a, b, isProduct]): Side => ({
    text: isProduct ? `${a.text}·${b.text}` : `${a.text}+${b.text}`,
    at: (x) => {
        const [u, v] = [a.at(x), b.at(x)];
        if (u === null || v === null) return null;
        return isProduct ? [u[0] * v[0], u[1] * v[1]] : [u[0] * v[1] + v[0] * u[1], u[1] * v[1]];
    },
}));

describe('Vergleich mit dem Einsetzen ganzer Zahlen', () => {
    const PLACES = Array.from({ length: 13 }, (_, index) => BigInt(index - 6));

    it.each<[string, fc.Arbitrary<Side>, number]>([
        ['uᵛ', simplePower, 60],
        ['(uᵛ)ʷ', nestedPower, 40],
        ['zwei Potenzen', pair, 25],
    ])(
        '%s: genannte Stellen stimmen, und vollständige Listen lassen keine aus',
        async (_, side, numRuns) => {
            await fc.assert(
                fc.property(side, fc.integer({ min: -4, max: 4 }), ({ text, at }, root) => {
                    const target = at(BigInt(root));
                    fc.pre(target !== null);
                    const source = `${text}=(${target[0]})/(${target[1]})`;
                    let solution: Solution;
                    try {
                        solution = solutionOf(source);
                    } catch (error) {
                        if (error instanceof CalculatorError && error.code !== 'domain') return;
                        throw error;
                    }
                    const { values, isComplete, isIdentity, period } = solution;
                    for (const x of PLACES) {
                        const value = at(x);
                        const isSolution = value !== null && isSame(value, target);
                        const label = `${source} bei ${x}`;
                        const listed = values.filter(({ value }) => value === Number(x));
                        if (listed.some(({ exact }) => exact !== null)) {
                            expect(isSolution, label).toBe(true);
                        } else if (listed.length > 0) {
                            // „≈ 1“ steht auch für 1 + 10^(−17).
                            expect(isAlmost(value, target), label).toBe(true);
                        } else if (isComplete && period === null && !isIdentity) {
                            expect(isSolution, label).toBe(false);
                        }
                    }
                }),
                { numRuns },
            );
        },
    );
});

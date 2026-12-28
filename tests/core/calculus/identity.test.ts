import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compareTerms, isProvablyZero } from '../../../src/core/calculus/identity.ts';
import { toFunction } from '../../../src/core/calculus/numeric.ts';
import { simplify } from '../../../src/core/calculus/simplify.ts';
import { expand, product, subtract, type Term } from '../../../src/core/calculus/term.ts';
import { smoothSource, term } from './arbitrary.ts';

type Oracle = (x: number) => number;

/** Bausteine mit unabhängig berechnetem Wert; viele stimmen nur für einen Teil aller x überein. */
const ATOMS: readonly (readonly [source: string, value: Oracle])[] = [
    ['x', (x) => x],
    ['|x|', Math.abs],
    ['√(x²)', Math.abs],
    ['√x', Math.sqrt],
    ['√(-x)', (x) => Math.sqrt(-x)],
    ['sin(x)', Math.sin],
    ['cos(x)', Math.cos],
    ['tan(x)', Math.tan],
    ['|sin(x)|', (x) => Math.abs(Math.sin(x))],
    ['|cos(x)|', (x) => Math.abs(Math.cos(x))],
    ['√(1+tan(x)²)', (x) => Math.hypot(1, Math.tan(x))],
    ['√(1-sin(x)²)', (x) => Math.sqrt(1 - Math.sin(x) ** 2)],
    ['√(tan(x)²)', (x) => Math.abs(Math.tan(x))],
    ['sin|x|', (x) => Math.sin(Math.abs(x))],
    ['sin(2x)/2', (x) => Math.sin(2 * x) / 2],
    ['sin(x+π)', (x) => -Math.sin(x)],
    ['e^x', Math.exp],
    ['e^(x+1/2)', (x) => Math.exp(x + 0.5)],
    ['e^(x+1/3)', (x) => Math.exp(x + 1 / 3)],
    ['2^x', (x) => 2 ** x],
    ['2^(x+1/2)', (x) => 2 ** (x + 0.5)],
    ['2^(x+1/3)', (x) => 2 ** (x + 1 / 3)],
    ['2^(x+π)', (x) => 2 ** (x + Math.PI)],
    ['√2', () => Math.SQRT2],
    ['2^π', () => 2 ** Math.PI],
    ['1', () => 1],
];

const POINTS: readonly number[] = Array.from({ length: 41 }, (_, index) => 0.371 * (index - 20));

function agrees(f: Oracle, g: Oracle): boolean {
    return POINTS.every((x) => {
        const [a, b] = [f(x), g(x)];
        if (!Number.isFinite(a) || !Number.isFinite(b)) return true;
        return Math.abs(a - b) <= 1e-9 * Math.max(1e-3, Math.abs(a), Math.abs(b));
    });
}

interface Candidate {
    readonly source: string;
    readonly term: Term;
    readonly value: Oracle;
}

/** Produkte und Quotienten von je zwei Bausteinen */
const CANDIDATES: readonly Candidate[] = ATOMS.flatMap(([a, f], index) =>
    ATOMS.flatMap(([b, g], other): Candidate[] => [
        ...(other < index
            ? []
            : [
                  {
                      source: `(${a})·(${b})`,
                      term: term(`(${a})·(${b})`),
                      value: (x: number) => f(x) * g(x),
                  },
              ]),
        ...(other === index
            ? []
            : [
                  {
                      source: `(${a})/(${b})`,
                      term: term(`(${a})/(${b})`),
                      value: (x: number) => f(x) / g(x),
                  },
              ]),
    ]),
);

/** Verschiedene Terme mit demselben Wert an einer Stelle: Hier wäre ein falscher Beweis denkbar. */
function pairsAgreeingAt(x: number): (readonly [Candidate, Candidate])[] {
    const groups = new Map<string, Candidate[]>();
    for (const candidate of CANDIDATES) {
        const key = Math.abs(candidate.value(x)).toPrecision(9);
        groups.set(key, [...(groups.get(key) ?? []), candidate]);
    }
    return [...groups.values()].flatMap((group) =>
        group.slice(1).flatMap((candidate, index): (readonly [Candidate, Candidate])[] => [
            [group[0] ?? candidate, candidate],
            [group[index] ?? candidate, candidate],
        ]),
    );
}

describe('isProvablyZero', () => {
    it.each([0.5, 2, -2.3])(
        'beweist nur, was überall gilt, auch bei gleichem Wert in x = %s',
        (x) => {
            let proven = 0;
            let different = 0;
            for (const [a, b] of pairsAgreeingAt(x)) {
                const isEqual = agrees(a.value, b.value);
                if (!isEqual) different += 1;
                if (!isProvablyZero(subtract(a.term, b.term))) continue;
                proven += 1;
                expect(isEqual, `${a.source} = ${b.source}`).toBe(true);
            }
            // Beide Arten müssen vorkommen, sonst prüft der Vergleich nichts.
            expect(proven).toBeGreaterThan(50);
            expect(different).toBeGreaterThan(50);
        },
        60_000,
    );

    it('beweist zu zufälligen Termen keine abweichende Schreibweise', async () => {
        const mutations: readonly ((source: string) => string)[] = [
            (source) => source.replaceAll('|', ''),
            (source) => source.replaceAll('sin', 'cos'),
            (source) => source.replaceAll('√(1+', '(1+'),
            (source) => source.replaceAll('²', '^4'),
        ];
        await fc.assert(
            fc.property(smoothSource, (source) => {
                const original = term(source);
                const variants = [
                    simplify(original),
                    expand(original),
                    ...mutations.map((mutate) => term(mutate(source))),
                ];
                for (const variant of variants) {
                    if (!isProvablyZero(subtract(original, variant))) continue;
                    expect(agrees(toFunction(original), toFunction(variant))).toBe(true);
                }
                expect(
                    isProvablyZero(subtract(original, product(original, term('1+x/10^9')))),
                ).toBe(isProvablyZero(original));
            }),
            { numRuns: 100 },
        );
    });

    it.each([
        // Mit falschem Vorzeichen des Kosinus
        'cos(x)·√(1+tan(x)²)-1',
        'sin(x)·√(1+tan(x)²)-tan(x)',
        '√(1+tan(x)²)-1/cos(x)',
        // Verschiedene Wurzeln derselben Zahl
        '2^(x+1/2)-2^(x+1/3)',
        '√(x²)-x',
        'ln(x²)-2ln(x)+1',
        'ln|Ei(1/10)·x|-ln|Ei(1/5)|-ln|x|',
        'ln|tan(x)|-ln|sin(x)|-ln|cos(x)|',
    ])('hält %s nicht für null', (source) => {
        expect(isProvablyZero(term(source))).toBe(false);
    });

    it.each([
        '|cos(x)|·√(1+tan(x)²)-1',
        'cos(x)²·(1+tan(x)²)-1',
        'tan(x)²·cos(x)²-sin(x)²',
        '2^(x+π)-2^π·2^x',
        '2^(x+1/2)-√2·2^x',
        '(2·√3)^(x+√2)-12^(x/2+√2/2)',
        'π^(x+π)-π^x·π^π',
        'ln(-2x)-ln(2)-ln(-x)',
        'ln(2x+2)-ln(x+1)-ln(2)',
        'ln|6x·sin(x)|-ln|x|-ln|3sin(x)|-ln(2)',
        'ln(100160063x)-ln(10007)-ln(10009x)',
        // Negative Konstanten, deren Vorzeichen keine Gleitkommarechnung kennt
        'ln(Ei(1/10)·x)-ln(-Ei(1/10))-ln(-x)',
        'ln|Ci(4)·x|-ln(-Ci(4))-ln|x|',
        'ln(-e^(-1000)·√2·x)+1000-ln(2)/2-ln(-x)',
        'ln|tan(x)|-ln|sin(x)|+ln|cos(x)|',
        'sin(20x)-sin(x)·cos(19x)-cos(x)·sin(19x)',
        '(x+√x+1)^6-(x+√x+1)^3·(x+√x+1)^3',
        // Machin: π/4 = 4·arctan(1/5) − arctan(1/239)
        'sin(16·arctan(1/5)-4·arctan(1/239))',
        'tan(4·arctan(1/5)-arctan(1/239))-1',
        'cos(3·(arctan(2)+arctan(1/2)))',
        'sin(2·arcsin(√2/3)+x)-sin(2·arcsin(√2/3))·cos(x)-5/9·sin(x)',
    ])('beweist %s = 0', (source) => {
        expect(isProvablyZero(term(source))).toBe(true);
    });

    it('beweist Vielfache von Arkustangens und nur die richtigen', async () => {
        await fc.assert(
            fc.property(
                fc.integer({ min: 1, max: 9 }),
                fc.integer({ min: 1, max: 9 }),
                fc.integer({ min: 1, max: 9 }),
                (count, numerator, denominator) => {
                    // Das Argument von (d + n·i)ᵏ ist k·arctan(n/d).
                    const [n, d] = [BigInt(numerator), BigInt(denominator)];
                    let [re, im] = [1n, 0n];
                    for (let step = 0; step < count; step += 1) {
                        [re, im] = [re * d - im * n, re * n + im * d];
                    }
                    fc.pre(re !== 0n);
                    const sine = (tangent: bigint): string =>
                        `sin(${count}·arctan(${n}/${d})-arctan((${tangent})/(${re})))`;
                    expect(isProvablyZero(term(sine(im)))).toBe(true);
                    expect(isProvablyZero(term(sine(im + 1n)))).toBe(false);
                },
            ),
            { numRuns: 60 },
        );
    });

    it('gibt bei undefinierten Zwischenwerten und zu großen Termen auf, statt abzubrechen', () => {
        expect(isProvablyZero(term('ln(-x)·ln(sin(-x))-x'))).toBe(false);
        expect(isProvablyZero(term('3^(x+99999)-3^x'))).toBe(false);
        const huge = '(1+e^x+sin(x)+√x+ln(x)+cosh(√x))^30';
        expect(isProvablyZero(term(`${huge}-x·${huge}`))).toBe(false);
    });
});

describe('compareTerms', () => {
    it.each([
        ['(x+1)²', 'x²+2x+1', 'proven'],
        ['sin(x)', 'sin(x)+1/1000000', 'refuted'],
        ['cos(x)·√(1+tan(x)²)', '1', 'refuted'],
        ['√(x²-1)', '√(x-1)·√(x+1)', 'numeric'],
        ['√(-1-x²)+x', '√(-1-x²)-x', 'refuted'],
    ] as const)('%s und %s: %s', (a, b, expected) => {
        expect(compareTerms(term(a), term(b))).toBe(expected);
    });

    it('beweist Polynomdivisionen, bei denen sich große Summanden aufheben', async () => {
        await fc.assert(
            fc.property(
                fc.integer({ min: 1, max: 9 }),
                fc.bigInt({ min: 1n, max: 1_000_000n }),
                (degree, shift) => {
                    // xⁿ : (x + a) = Σ (−a)ᵏ·xⁿ⁻¹⁻ᵏ, Rest (−a)ⁿ
                    const parts = Array.from(
                        { length: degree },
                        (_, k) => `(${(-shift) ** BigInt(k)})·x^${degree - 1 - k}`,
                    );
                    const rest = `(${(-shift) ** BigInt(degree)})/(x+${shift})`;
                    const divided = term([...parts, rest].join('+'));
                    const fraction = term(`x^${degree}/(x+${shift})`);
                    expect(compareTerms(divided, fraction)).toBe('proven');
                    const altered = product(fraction, term('1+x/10^9'));
                    expect(compareTerms(divided, altered)).not.toBe('proven');
                },
            ),
            { numRuns: 60 },
        );
    });
});

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { withBudget } from '../../../src/core/budget.ts';
import {
    factorRoots,
    findRoots,
    groupRoots,
    scaleBy,
    type Polynomial,
    type PolynomialRoot,
    type RootGroup,
} from '../../../src/core/exact/polynomial.ts';
import {
    add,
    fromNumber,
    multiply as multiplyRationals,
    rational,
    toNumber,
    type Rational,
} from '../../../src/core/exact/rational.ts';
import {
    addPolynomials,
    derivativeOf,
    dividePolynomials,
    scalePolynomial,
    type RationalPolynomial,
} from '../../../src/core/exact/rational-polynomial.ts';

/** Horner-Schema */
const evaluateAt = (polynomial: RationalPolynomial, x: Rational): Rational =>
    polynomial.reduceRight(
        (value, coefficient) => add(multiplyRationals(value, x), coefficient),
        rational(0n),
    );

const multiply = (a: Polynomial, b: Polynomial): bigint[] => {
    const product = Array.from({ length: a.length + b.length - 1 }, () => 0n);
    a.forEach((left, i) => {
        b.forEach((right, j) => {
            product[i + j] = (product[i + j] ?? 0n) + left * right;
        });
    });
    return product;
};
const product = (...factors: readonly Polynomial[]): bigint[] =>
    factors.reduce<bigint[]>((result, factor) => multiply(result, factor), [1n]);
const withRoots = (...roots: readonly bigint[]): bigint[] =>
    product(...roots.map((root) => [-root, 1n]));

const describeRoots = (roots: readonly PolynomialRoot[]) =>
    roots
        .map(({ re, im, multiplicity }) => {
            const real = typeof re === 'number' ? `≈${re}` : `${re.n}/${re.d}`;
            return `${real}${im === 0 ? '' : ` ${im}i`} ×${multiplicity}`;
        })
        .sort();

/** Anzahl reeller Nullstellen in (from; to] nach Sturm, unabhängig von der Suche selbst */
function countRealRoots(polynomial: Polynomial, from: Rational, to: Rational): number {
    const first = polynomial.map((value) => rational(value));
    const chain: RationalPolynomial[] = [first, derivativeOf(first)];
    for (;;) {
        const [a = [], b = []] = chain.slice(-2);
        const { rest } = dividePolynomials(a, b);
        if (rest.length === 0) break;
        chain.push(scalePolynomial(rest, rational(-1n)));
    }
    const changesAt = (x: Rational): number => {
        const signs = chain.map((part) => evaluateAt(part, x).n).filter((value) => value !== 0n);
        return signs.filter(
            (value, index) => index > 0 && value < 0n !== (signs[index - 1] ?? 0n) < 0n,
        ).length;
    };
    return changesAt(from) - changesAt(to);
}

/** Bruch knapp neben einer Gleitkommazahl */
const near = (value: number, relative: number): Rational =>
    fromNumber(value + Math.abs(value) * relative);

describe('findRoots', () => {
    it.each([
        ['eng beieinander', [1001n, 1002n, 1003n, 1004n, 1005n]],
        ['acht Nachbarn', [201n, 202n, 203n, 204n, 205n, 206n, 207n, 208n]],
        ['sehr verschieden groß', [1n, 10n ** 40n, -(10n ** 200n), 10n ** 200n + 1n]],
    ])('findet ganze Nullstellen genau: %s', (_name, roots) => {
        expect(describeRoots(findRoots(withRoots(...roots)))).toEqual(
            roots.map((root) => `${root}/1 ×1`).sort(),
        );
    });

    it('trennt irrationale Nachbarn weit weg von null', () => {
        const golden = findRoots([100000000n * 100000001n - 1n, -200000001n, 1n]);
        expect(golden).toEqual([
            {
                re: 100000001.61803399,
                im: 0,
                multiplicity: 1,
                radical: '(200000001 + √5)/2',
            },
            { re: 99999999.38196601, im: 0, multiplicity: 1, radical: '(200000001 - √5)/2' },
        ]);
    });

    it('hält eine irrationale Nullstelle nicht für die rationale nebenan', () => {
        // x = 2 und x = ±√(4 + 10⁻³⁰) unterscheiden sich als Gleitkommazahlen nicht.
        const scale = 10n ** 30n;
        const roots = findRoots(product([-2n, 1n], [-4n * scale - 1n, 0n, scale]));
        expect(describeRoots(roots)).toEqual(['2/1 ×1', '≈-2 ×1', '≈2 ×1']);
    });

    it('zerlegt nach Vielfachheiten, auch bei der Nullstelle 0', () => {
        const polynomial = product([0n, 0n, 1n], withRoots(3n, 3n, 3n), [1n, 0n, 1n], [1n, 0n, 1n]);
        expect(describeRoots(findRoots(polynomial))).toEqual(
            ['0/1 ×2', '3/1 ×3', '≈0 1i ×2', '≈0 -1i ×2'].sort(),
        );
    });

    it('liefert rein imaginäre Paare ohne Realteil und konjugierte gemeinsam', () => {
        const roots = findRoots(product([2n, 0n, 1n], [3n, 0n, 1n], [5n, 1n, 1n]));
        expect(roots).toHaveLength(6);
        for (const { re, im } of roots) {
            if (Math.abs(im) < 2) expect(re).toBe(0);
            else expect(re).toBe(-0.5);
        }
    });

    it('hält reelle Nachbarn auch bei spiegelbildlichen Näherungen für reell', () => {
        // Charakteristisches Polynom einer gerundeten 2×2-Matrix mit fast doppeltem Eigenwert
        const roots = findRoots([
            4856672230564324286597483845630832923072391315195533638876289383n,
            -97133444611286469638961386126896378687783338855235489310794746937135333376n,
            485667223056432267729865476705879726660601709763034880312953102434726071301302124544n,
        ]);
        expect(roots).toHaveLength(2);
        for (const { im } of roots) expect(im).toBe(0);
    });

    it.each([
        [8, 20n],
        [14, 40n],
        [8, 200n],
    ])(
        'trennt fast doppelte Nullstellen mit wenig Aufwand: Grad %i, Abstand unter 10^-%s',
        (degree, k) => {
            // xⁿ − 2(10ᵏ·x − 1)² nach Mignotte: zwei Nullstellen fast genau bei 10⁻ᵏ
            const a = 10n ** k;
            const polynomial = Array.from({ length: degree + 1 }, () => 0n);
            polynomial.splice(0, 3, -2n, 4n * a, -2n * a * a);
            polynomial[degree] = 1n;
            const roots = withBudget(
                200_000,
                () => findRoots(polynomial),
                () => [],
            );
            expect(roots).toHaveLength(degree);
            const real = roots.filter(({ im }) => im === 0).map(({ re }) => Number(re));
            expect(real).toHaveLength(4);
            const close = real.filter((value) => Math.abs(value * Number(a) - 1) < 1e-9);
            expect(close).toHaveLength(2);
        },
    );

    const coefficients = fc
        .tuple(
            fc.array(fc.bigInt({ min: -50n, max: 50n }), { minLength: 2, maxLength: 7 }),
            fc.bigInt({ min: 1n, max: 9n }),
            fc.constantFrom(0n, 1000n, 10n ** 6n),
        )
        .map(([lower, lead, offset]) => {
            // p(x − offset) nach Horner: Die Nullstellen liegen eng beieinander, weit weg von null.
            const shift = [-offset, 1n];
            return [...lower, lead].reduceRight<bigint[]>(
                (sum, value) => {
                    const next = multiply(sum, shift);
                    next[0] = (next[0] ?? 0n) + value;
                    return next;
                },
                [0n],
            );
        })
        .map((values) => values.slice(0, values.findLastIndex((value) => value !== 0n) + 1));

    it('stimmt in Zahl und Lage der reellen Nullstellen mit Sturmschen Ketten überein', async () => {
        await fc.assert(
            fc.property(coefficients, (polynomial) => {
                const roots = findRoots(polynomial);
                const real = roots.filter(({ im }) => im === 0);
                const bound = rational(10n ** 12n);
                const all = countRealRoots(polynomial, rational(-(10n ** 12n)), bound);
                expect(real).toHaveLength(all);
                expect(roots.reduce((count, { multiplicity }) => count + multiplicity, 0)).toBe(
                    polynomial.length - 1,
                );
                for (const { re } of real) {
                    if (typeof re !== 'number') {
                        const value = evaluateAt(
                            polynomial.map((n) => rational(n)),
                            re,
                        );
                        expect(value.n).toBe(0n);
                        continue;
                    }
                    const [low, high] = [near(re, -4e-16), near(re, 4e-16)];
                    expect(countRealRoots(polynomial, low, high)).toBeGreaterThan(0);
                }
            }),
        );
    });
});

/** Prüft, dass die Nullstellen einer Gruppe die ihres eigenen Teilers sind, alle und jede einmal. */
function expectOwnRoots({ polynomial, roots }: RootGroup): void {
    if (polynomial.length === 2) return;
    expect(roots.reduce((count, { im }) => count + (im === 0n ? 1 : 2), 0)).toBe(
        polynomial.length - 1,
    );
    expect(new Set(roots.map(({ re, im }) => `${re} ${im}`)).size).toBe(roots.length);
    for (const { re, im, radius, exponent } of roots) {
        if (im === 0n) {
            const [low, high] = [re - radius - 1n, re + radius].map((n) => scaleBy(n, exponent));
            if (low === undefined || high === undefined) throw new Error('Unerreichbar');
            expect(countRealRoots(polynomial, low, high)).toBe(1);
            continue;
        }
        const [x, y] = [re, im].map((part) => toNumber(scaleBy(part, exponent)));
        if (x === undefined || y === undefined) throw new Error('Unerreichbar');
        let [p, q, size] = [0, 0, 0];
        for (const value of polynomial.toReversed()) {
            [p, q] = [p * x - q * y + Number(value), p * y + q * x];
            size = size * Math.hypot(x, y) + Math.abs(Number(value));
        }
        expect(Math.hypot(p, q) / size).toBeLessThan(1e-12);
    }
}

describe('groupRoots', () => {
    // Neben einer ganzen Nullstelle liegt eine irrationale so nahe, dass auch das falsche Produkt
    // aus Linearfaktoren fast ganze Koeffizienten hat.
    it.each([
        ['(x − 10)(x² − 10x + 1)', [-10n, 1n], [1n, -10n, 1n]],
        ['(x + 20)(x² + 20x + 1)', [20n, 1n], [1n, 20n, 1n]],
        ['(x² − 8x − 5)(x² − 3x − 2)', [-5n, -8n, 1n], [-2n, -3n, 1n]],
        ['(x + 7)(x² + x − 41)', [7n, 1n], [-41n, 1n, 1n]],
    ])('ordnet jede Nullstelle ihrem Faktor zu: %s', (_name, ...factors) => {
        const polynomial = product(...factors);
        const groups = factorRoots(polynomial);
        expect(groups.map((group) => group.polynomial.join()).sort()).toEqual(
            factors.map((factor) => factor.join()).sort(),
        );
        for (const group of [...groups, ...groupRoots(polynomial, 1)]) expectOwnRoots(group);
    });

    it('verwechselt eine ganze Nullstelle nie mit der irrationalen daneben', () => {
        for (let m = 2n; m <= 40n; m += 1n) {
            for (const c of [-3n, -2n, -1n, 1n, 2n, 3n]) {
                const polynomial = product([-m, 1n], [c, -m, 1n]);
                for (const group of groupRoots(polynomial, 1)) expectOwnRoots(group);
                const expected = [...findRoots([-m, 1n]), ...findRoots([c, -m, 1n])];
                expect(describeRoots(findRoots(polynomial))).toEqual(describeRoots(expected));
            }
        }
    });

    it('findet zu jedem Teiler genau seine Nullstellen', async () => {
        const factor = fc
            .array(fc.bigInt({ min: -30n, max: 30n }), { minLength: 1, maxLength: 3 })
            .chain((lower) =>
                fc.bigInt({ min: 1n, max: 3n }).map((lead): Polynomial => [...lower, lead]),
            );
        await fc.assert(
            fc.property(
                fc.array(factor, { minLength: 2, maxLength: 3 }),
                fc.constantFrom(1, Infinity),
                (factors, limit) => {
                    const polynomial = product(...factors);
                    const highest = Math.min(limit, polynomial.length - 1);
                    for (const group of groupRoots(polynomial, highest)) expectOwnRoots(group);
                },
            ),
            { numRuns: 200 },
        );
    });
});

describe('factorRoots', () => {
    it('zerlegt vollständig und behält die Wurzelschreibweise', () => {
        const quadratics = [
            [-2n, 0n, 1n],
            [-3n, 0n, 1n],
            [-1n, -1n, 1n],
        ];
        const groups = factorRoots(product(...quadratics, [-2n, 0n, 0n, 1n], [-7n, 3n]));
        const factors = groups.map(({ polynomial }) => polynomial.join()).sort();
        expect(factors).toEqual(['-1,-1,1', '-2,0,0,1', '-2,0,1', '-3,0,1', '-7,3'].sort());
    });

    it('ergibt multipliziert wieder das Polynom', async () => {
        const factor = fc
            .array(fc.bigInt({ min: -9n, max: 9n }), { minLength: 1, maxLength: 3 })
            .map((lower) => [...lower, 1n]);
        await fc.assert(
            fc.property(fc.array(factor, { minLength: 1, maxLength: 3 }), (factors) => {
                const polynomial = product(...factors);
                const groups = factorRoots(polynomial);
                const parts = groups.flatMap((group) =>
                    Array.from({ length: group.multiplicity }, () => group.polynomial),
                );
                const difference = addPolynomials(
                    product(...parts).map((value) => rational(value)),
                    polynomial.map((value) => rational(-value)),
                );
                expect(difference).toEqual([]);
                expect(parts.length).toBeGreaterThanOrEqual(factors.length);
            }),
        );
    });
});

describe('Wurzelschreibweise', () => {
    it.each([
        ['x² = 100140049', [-100140049n, 0n, 1n], [10007, -10007]],
        ['x² = −100140049', [100140049n, 0n, 1n], ['10007i', '-10007i']],
        ['x² = 200280098', [-200280098n, 0n, 1n], ['10007√2', '-10007√2']],
        ['x² = 72', [-72n, 0n, 1n], ['6√2', '-6√2']],
    ] as const)('zieht große Quadrate ganz heraus: %s', (_name, polynomial, expected) => {
        const roots = findRoots(polynomial).map(({ re, radical }) =>
            typeof re === 'number' ? radical : Number(re.n),
        );
        expect(new Set(roots)).toEqual(new Set<number | string>(expected));
    });
});

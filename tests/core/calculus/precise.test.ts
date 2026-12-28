import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { spentSteps, withBudget } from '../../../src/core/budget.ts';
import {
    areDistinct,
    certainFloor,
    certainSign,
    certainSignAt,
    enclosureOf,
    isUndefined,
    isUndefinedAt,
    isUnreachable,
    preciseDecimal,
    preciseValue,
    sampleAt,
    valueAt,
    type Formula,
} from '../../../src/core/calculus/precise.ts';
import { withoutGapAt } from '../../../src/core/calculus/probe.ts';
import {
    call,
    E,
    fraction,
    GAMMA,
    integer,
    negate as negated,
    number,
    ONE,
    PI,
    power,
    product,
    squareRoot,
    subtract,
    sum,
    TWO,
    X,
    type FunctionName,
    type Term,
} from '../../../src/core/calculus/term.ts';
import { fromTerm, substitute } from '../../../src/core/calculus/value.ts';
import { BallArithmetic } from '../../../src/core/exact/ball.ts';
import { formatRational } from '../../../src/core/exact/decimal.ts';
import { fromNumber, parseRational } from '../../../src/core/exact/rational.ts';
import { constant } from './arbitrary.ts';
import { encloses, evaluate, knownTerm, place, readFunction, signIn, tryOracle } from './known.ts';
import { exact, fractionOf, fromDouble, minus, topOf } from './oracle.ts';

const ten = (exponent: number): Term => power(integer(10), integer(exponent));
const factorial = (n: number): Term =>
    integer(Array.from({ length: n }, (_, index) => BigInt(index + 1)).reduce((a, b) => a * b, 1n));
const degrees = (n: bigint, d: bigint): Term => product(fraction(n, d * 180n), PI);

function digitsOf(term: Formula, digits: number): string {
    const decimal = preciseDecimal(term, digits);
    return decimal === null ? 'unbekannt' : formatRational(decimal, digits);
}
const rounded = (source: string, digits: number): string =>
    formatRational(parseRational(source) ?? { n: 0n, d: 1n }, digits);

/**
 * Mit 900 Stellen in Python berechnet (decimal, eigene Reihen für sin, atan und die
 * Integralfunktionen, π nach Gauß-Legendre), also unabhängig vom Programm hier.
 */
const REFERENCES: readonly (readonly [name: string, term: Formula, digits: string])[] = [
    ['sin 10³⁰', call('sin', ten(30)), '-9.011690191213805803038642895298733027440E-2'],
    ['cos 10³⁰', call('cos', ten(30)), '-9.959311944053957023942485879970486411302E-1'],
    ['sin 10²²', call('sin', ten(22)), '-8.522008497671888017727058937530293682618E-1'],
    ['tan 10¹⁶', call('tan', ten(16)), '-1.245173435718406421680091294516097637813E+0'],
    ['ln 200!', call('ln', factorial(200)), '8.632319871924054734957066166881351851459E+2'],
    ['√(200!)', squareRoot(factorial(200)), '2.808305302784564596265554202484021545978E+187'],
    [
        '(1 + 10⁻⁹)^(10⁹)',
        { type: 'power', base: sum(integer(1), ten(-9)), exponent: ten(9) },
        '2.718281827099904322376644023860332862825E+0',
    ],
    [
        '2·10¹²·cos(1/10000) − 2·10¹²',
        product(integer(2), ten(12), subtract(call('cos', ten(-4)), integer(1))),
        '-9.999999991666666669444444443948412698468E+3',
    ],
    [
        '√1000001 − 1000',
        subtract(squareRoot(integer(1000001)), integer(1000)),
        '4.999998750000624999609375273437294922036E-4',
    ],
    [
        '10¹⁵·π − 3141592653589793',
        subtract(product(ten(15), PI), integer(3141592653589793n)),
        '2.384626433832795028841971693993751058210E-1',
    ],
    [
        'tan 89.9999999°',
        call('tan', degrees(899999999n, 10n ** 7n)),
        '5.729577951308232081862051308096085108980E+8',
    ],
    [
        'ln(1 + 10⁻¹⁰)',
        call('ln', sum(integer(1), ten(-10))),
        '9.9999999995000000000333333333308333333E-11',
    ],
    ['sinh 10⁻⁹', call('sinh', ten(-9)), '1.000000000000000000166666666666666666675E-9'],
    ['arctan 1/7', call('atan', fraction(1, 7)), '1.418970546041639228128516171025530830078E-1'],
    ['arcsin 0.3', call('asin', fraction(3, 10)), '3.046926540153975079720029612275291669546E-1'],
    ['tanh ½', call('tanh', fraction(1, 2)), '4.621171572600097585023184836436725487303E-1'],
    ['∛2', power(TWO, fraction(1, 3)), '1.259921049894873164767210607278228350570E+0'],
    ['2^√2', power(TWO, squareRoot(TWO)), '2.665144142690225188650297249873139848274E+0'],
    ['e^1000', power(E, integer(1000)), '1.970071114017046993888879352243323125317E+434'],
    ['erf 1', call('erf', integer(1)), '8.427007929497148693412206350826092592961E-1'],
    ['erfi 2', call('erfi', TWO), '1.856480241457555259870429191324101719886E+1'],
    ['Si 10', call('Si', integer(10)), '1.658347594218874049330971879389672480630E+0'],
    ['Ci 10', call('Ci', integer(10)), '-4.545643300445537263453282995262785288765E-2'],
    ['Ei 1', call('Ei', integer(1)), '1.895117816355936755466520934331634269017E+0'],
    ['Ei −3', call('Ei', integer(-3)), '-1.304838109419703741250074582864502294848E-2'],
    ['Ei −50', call('Ei', integer(-50)), '-3.783264029550459018698967854021285780303E-24'],
    ['Ei −200', call('Ei', integer(-200)), '-6.885226106307635597710817482455792973837E-90'],
    ['C 1', call('C', integer(1)), '7.798934003768228294742064136526901366306E-1'],
    ['S 1', call('S', integer(1)), '4.382591473903547660767566966251526374938E-1'],
    ['γ', GAMMA, '5.772156649015328606065120900824024310422E-1'],
];

describe('genaue Werte konstanter Terme', () => {
    it.each(REFERENCES)('%s hat 35 richtige Ziffern', (_, term, digits) => {
        expect(digitsOf(term, 35)).toBe(rounded(digits, 35));
        const { value, isCertain } = preciseValue(term);
        expect(isCertain).toBe(true);
        expect(value).toBe(Number(digits));
        expect(certainSign(term)).toBe(digits.startsWith('-') ? -1 : 1);
    });

    it('nennt Überlauf, Unterlauf und fehlende Werte beim Namen', () => {
        expect(preciseValue(product(PI, ten(400)))).toEqual({ value: Infinity, isCertain: true });
        expect(preciseValue(product(PI, ten(-400)))).toEqual({ value: 0, isCertain: true });
        expect(preciseValue(product(integer(-1), PI, ten(-400))).value).toBe(0);
        expect(preciseValue(X)).toEqual({ value: NaN, isCertain: false });
        // e^(e^100) hat 10^43 Stellen vor dem Komma.
        const tower = power(E, power(E, integer(100)));
        expect(preciseValue(tower)).toEqual({ value: NaN, isCertain: false });
        expect(preciseDecimal(tower, 5)).toBeNull();
        expect(isUndefined(tower)).toBe(false);
        expect(isUnreachable(tower)).toBe(true);
        expect(fromTerm(tower).value).toBe(Infinity);
        expect(fromTerm(call('tanh', tower)).value).toBe(1);
    });

    it.each([
        [-900, '-1.514404982747859725260668663270224589758E-394'],
        [-2000, '-1.287624445682029411951459429266642718802E-872'],
    ])('bestimmt Ei(%s) unter dem Bereich der Gleitkommazahlen', (x, digits) => {
        expect(digitsOf(call('Ei', integer(x)), 30)).toBe(rounded(digits, 30));
    });

    it('rechnet mit Ei auch links von allem, was eine Gleitkommazahl fasst', () => {
        for (const far of [product(integer(-1), ten(309)), negated(power(E, integer(800)))]) {
            expect(certainSign(sum(call('Ei', far), integer(-1)))).toBe(-1);
            expect(preciseValue(sum(call('Ei', far), ONE))).toEqual({ value: 1, isCertain: true });
        }
    });

    it('gibt bei unbeweisbarer Null auf, statt Rundungsreste zu zeigen', () => {
        const zero = subtract(
            call('ln', integer(6)),
            sum(call('ln', integer(2)), call('ln', integer(3))),
        );
        expect(certainSign(zero)).toBeNull();
        expect(preciseValue(zero)).toEqual({ value: 0, isCertain: false });
        expect(certainFloor(zero)).toBeNull();
        expect(preciseDecimal(zero, 12)).toBeNull();
        expect(certainSign(integer(0))).toBe(0);
    });

    it('kennzeichnet Integralfunktionen für sehr große Argumente als weniger genau', () => {
        const wave = preciseValue(call('Si', integer(100_000)));
        expect(wave.isCertain).toBe(false);
        // π/2 − cos(x)/x − sin(x)/x²
        expect(Math.abs(wave.value - 1.570806320399394)).toBeLessThan(1e-14);
        // Hier stehen nur acht Ziffern fest, und mehr behauptet der Wert auch nicht.
        const spiral = preciseValue(call('C', integer(1_000_000)));
        expect(String(spiral.value).length).toBeLessThan(12);
        expect(spiral.value).toBeCloseTo(0.5, 6);
        expect(certainSign(call('C', integer(1000)))).toBe(1);
        expect(preciseValue(call('erf', integer(50)))).toEqual({ value: 1, isCertain: true });
        expect(preciseValue(call('Ei', integer(-2000))).value).toBe(0);
    });

    it('nennt keine Zahl, wenn Auslöschung alle Ziffern verdeckt', () => {
        // cosh² − sinh² = 1, aber beide Quadrate haben mehr als 4096 Bits.
        const square = (name: FunctionName): Term => power(call(name, integer(3000)), TWO);
        const one: Formula = {
            type: 'sum',
            terms: [square('cosh'), product(integer(-1), square('sinh'))],
        };
        expect(preciseValue(one)).toEqual({ value: NaN, isCertain: false });
        expect(certainFloor(one)).toBeNull();
        expect(isUndefined(one)).toBe(false);
        expect(isUnreachable(one)).toBe(false);
        const reciprocal: Formula = { type: 'power', base: one, exponent: integer(-1) };
        expect(preciseValue(reciprocal).value).toBeNaN();
        expect(isUndefined(reciprocal)).toBe(false);
    });

    it.each([
        ['ln(1−√2)', 'ln', subtract(integer(1), squareRoot(TWO))],
        ['arcsin(√2)', 'asin', squareRoot(TWO)],
        ['arccos(−√2)', 'acos', product(integer(-1), squareRoot(TWO))],
        ['Ci(−1)', 'Ci', integer(-1)],
    ] satisfies [string, FunctionName, Term][])(
        'beweist, dass %s nicht definiert ist',
        (_, name, argument) => {
            const formula: Formula = { type: 'function', name, argument };
            expect(isUndefined(formula)).toBe(true);
            expect(preciseValue(formula).value).toBeNaN();
        },
    );

    it('rechnet Potenzen mit jeder Art von Exponent', () => {
        const raw = (base: Formula, exponent: Formula): Formula => ({
            type: 'power',
            base,
            exponent,
        });
        const zero = integer(0);
        expect(preciseValue(raw(zero, squareRoot(TWO))).value).toBe(0);
        expect(isUndefined(raw(zero, zero))).toBe(true);
        expect(isUndefined(raw(zero, integer(-2)))).toBe(true);
        expect(isUndefined(raw(integer(-8), fraction(1, 3)))).toBe(true);
        expect(preciseValue(raw(integer(-2), integer(-3))).value).toBe(-0.125);
        // Auch ein ausgerechneter ganzzahliger Exponent darf zu einer negativen Basis gehören.
        const three: Formula = { type: 'sum', terms: [integer(1), integer(2)] };
        expect(preciseValue(raw(integer(-2), three)).value).toBe(-8);
        expect(preciseValue(raw(integer(9), integer(9 ** 9))).value).toBe(Infinity);
    });

    it('rundet nur ab, wo die ganze Zahl feststeht', () => {
        expect(certainFloor(product(PI, ten(30)))).toBe(3141592653589793238462643383279n);
        expect(certainFloor(product(integer(-1), PI))).toBe(-4n);
        expect(certainFloor(fraction(-7, 2))).toBe(-4n);
        expect(certainFloor(fraction(7, 2))).toBe(3n);
        expect(certainFloor(integer(-3))).toBe(-3n);
        expect(certainFloor(X)).toBeNull();
    });

    it('erkennt verschiedene Werte, aber nie gleiche als verschieden', () => {
        const nested = squareRoot(sum(integer(3), product(TWO, squareRoot(TWO))));
        expect(areDistinct(nested, sum(squareRoot(TWO), integer(1)))).toBe(false);
        expect(areDistinct(PI, fraction(355, 113))).toBe(true);
        expect(areDistinct(X, PI)).toBe(false);
    });

    it('stimmt bei gutmütigen Termen mit der Gleitkommarechnung überein', async () => {
        const part = fc
            .tuple(
                fc.integer({ min: 1, max: 60 }),
                fc.constantFrom<FunctionName>('atan', 'ln', 'sin', 'tanh', 'cosh', 'erf'),
            )
            .map(([n, name]) => ({ n, name }));
        const plain: Partial<Record<FunctionName, (x: number) => number>> = {
            atan: Math.atan,
            cosh: Math.cosh,
            ln: Math.log,
            sin: Math.sin,
            tanh: Math.tanh,
        };
        await fc.assert(
            fc.property(part, part, (a, b) => {
                const [f, g] = [plain[a.name], plain[b.name]];
                fc.pre(f !== undefined && g !== undefined && a.n > 1 && b.n > 1);
                const term = product(call(a.name, integer(a.n)), call(b.name, integer(b.n)));
                const expected = f(a.n) * g(b.n);
                expect(Math.abs(preciseValue(term).value / expected - 1)).toBeLessThan(1e-14);
            }),
        );
    });
});

describe('Beweise gegen das Orakel', () => {
    const names = [
        ...['sin', 'cos', 'tan', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'ln', 'exp'],
        ...['erf', 'erfi', 'Si', 'Ci', 'Ei', 'C', 'S', 'abs', '√', '√'],
    ];

    it('nennt nur Schranken, Vorzeichen und ganze Teile, die stimmen', async () => {
        await fc.assert(
            fc.property(knownTerm(names, 3), place, ({ source, at }, x) => {
                const f = readFunction(source);
                const label = `${source} bei ${x}`;
                const exactPlace = number(fromNumber(x));
                // Aus √(x²·v) wird |x|·√v, und das hat bei 0 keinen Wert, wo v negativ ist.
                const inserted =
                    f &&
                    (substitute(f.term, exactPlace) ??
                        substitute(withoutGapAt(f.term, f.conditions, exactPlace), exactPlace));
                if (inserted === null) {
                    expect(tryOracle(() => at(fromDouble(x))) ?? null, label).toBeNull();
                    return;
                }
                const estimate = inserted === 'open' ? null : evaluate(inserted);
                if (inserted === 'open' || estimate == null) return;
                expect(isUndefined(inserted), label).toBe(false);
                const [sign, bounds] = [certainSign(inserted), enclosureOf(inserted)];
                expect([null, signIn(estimate) ?? sign], label).toContain(sign);
                if (bounds !== null) expect(encloses(bounds, estimate), label).toBe(true);
                const { value: rounded, isCertain } = preciseValue(inserted);
                const top = topOf(estimate.value);
                if (isCertain && Number.isFinite(rounded) && estimate.errorTop < top - 60) {
                    const error = minus(exact(fromDouble(rounded)), estimate);
                    expect(topOf(error.value), label).toBeLessThan(Math.max(top - 48, -1070));
                }
                const floor = certainFloor(inserted);
                if (floor === null) return;
                // Dicht an einer ganzen Zahl sieht das Orakel nicht mehr, auf welcher Seite der Wert liegt.
                const rest = minus(estimate, fractionOf(floor));
                expect([0, 1, undefined], label).toContain(signIn(rest));
                expect([-1, undefined], label).toContain(signIn(minus(rest, fractionOf(1))));
            }),
            { numRuns: 300 },
        );
    });

    it.each([
        [integer(3), 3, 3],
        [fraction(1, 2), 0.5, 0.5],
        [ten(400), Number.MAX_VALUE, Infinity],
        [negated(ten(-400)), -Number.MIN_VALUE, 0],
        [power(E, integer(-1000)), 0, Number.MIN_VALUE],
        [PI, Math.PI, Math.PI + 2 ** -51],
    ])('schließt $key eng ein', (term, low, high) => {
        expect(enclosureOf(term)).toEqual({ low, high });
    });

    it('nennt ohne Wert keine Schranken', () => {
        expect(enclosureOf(X)).toBeNull();
        expect(enclosureOf(power(E, power(E, integer(100))))).toBeNull();
    });
});

describe('Rechenaufwand', () => {
    /** Zahl der Exponentialreihen, unabhängig von der Geschwindigkeit des Rechners */
    function countSeries(compute: () => unknown): number {
        const spy = vi.spyOn(BallArithmetic.prototype, 'exp');
        try {
            compute();
            return spy.mock.calls.length;
        } finally {
            spy.mockRestore();
        }
    }

    it('berechnet mehrfach vorkommende Teile nur einmal', () => {
        const quotientOf = (argument: Formula): Formula => ({
            type: 'product',
            factors: [
                { type: 'function', name: 'cosh', argument },
                {
                    type: 'power',
                    base: { type: 'function', name: 'sinh', argument },
                    exponent: integer(-1),
                },
            ],
        });
        const nested = Array.from({ length: 30 }).reduce<Formula>(quotientOf, integer(1));
        expect(countSeries(() => preciseValue(nested))).toBeLessThanOrEqual(6 * 60);
    });

    it('hebt Potenzen fester Zahlen mit langer Mantisse auch für andere Terme auf', () => {
        const large = power(integer(10n ** 300n), PI);
        const sines = Array.from({ length: 20 }, (_, k) => call('sin', sum(large, integer(k))));
        const values: number[] = [];
        // Drei kurze Mantissen je Term und drei lange für alle zusammen
        const series = countSeries(() =>
            values.push(...sines.map((term) => preciseValue(term).value)),
        );
        expect(series).toBeLessThanOrEqual(3 * sines.length + 3);
        expect(values[0]).toBeCloseTo(-0.659538325, 9);
    });

    it('verfolgt Auslöschung in Kurven nicht bis zur Höchstpräzision', () => {
        const ratio = product(power(call('sinh', X), TWO), power(call('cosh', X), integer(-2)));
        const slope = subtract(integer(1), ratio);
        expect(countSeries(() => valueAt(slope, 900, 'quick'))).toBeLessThanOrEqual(2);
        expect(valueAt(slope, 900, 'quick')).toBe(0);
        // Ein einzelner Wert darf mehr kosten: 1 − tanh² 700 = 4·e^(−1400) + …
        expect(valueAt(slope, 350)).toBeCloseTo(0, 300);
        expect((valueAt(slope, 350) ?? 0) / (4 * Math.exp(-700))).toBeCloseTo(1, 12);
    });
});

describe('Beweisbare Nullen', () => {
    it.each([
        ['√2·√3 − √6', '√2*√3-√6'],
        ['√(5+2√6) − √2 − √3', '√(5+2√6)-√2-√3'],
        ['cos 20° − cos 40° − cos 80°', 'cos(π/9)-cos(2π/9)-cos(4π/9)'],
        ['sin 18° − (√5 − 1)/4', 'sin(π/10)-(√5-1)/4'],
        ['tan 20°·tan 40°·tan 80° − √3', 'tan(π/9)*tan(2π/9)*tan(4π/9)-√3'],
    ])('%s ist null', (_, source) => {
        expect(certainSign(constant(source))).toBe(0);
        expect(certainSign(sum(constant(source), ten(-60)))).toBe(1);
        expect(certainSign(subtract(constant(source), ten(-60)))).toBe(-1);
    });
});

describe('Werte an einer Stelle', () => {
    it('trennt Überlauf von „nicht definiert“', () => {
        const growth = power(E, X);
        const logistic = product(growth, power(sum(integer(1), growth), integer(-1)));
        expect(valueAt(logistic, 1000)).toBe(1);
        expect(valueAt(growth, 1000)).toBe(Infinity);
        expect(valueAt(call('ln', X), -1)).toBeNaN();
        expect(isUndefinedAt(call('ln', X), -1)).toBe(true);
        expect(isUndefinedAt(growth, 1000)).toBe(false);
        expect(valueAt(power(E, growth), 100)).toBeNull();
    });

    it('rechnet x^π bei 0 wie 0^π, x^x dagegen nur für positive x', () => {
        for (const exponent of [PI, squareRoot(TWO), fraction(1, 3)]) {
            expect(valueAt(power(X, exponent), 0)).toBe(0);
            expect(isUndefinedAt(power(X, exponent), -1)).toBe(true);
        }
        expect(isUndefinedAt(power(X, X), 0)).toBe(true);
        expect(isUndefinedAt(power(X, X), -1)).toBe(true);
        expect(isUndefinedAt(power(X, product(integer(-1), PI)), 0)).toBe(true);
    });

    it('beweist das Vorzeichen auch winziger Werte', () => {
        const decay = power(E, product(integer(-1), power(X, TWO)));
        expect(valueAt(decay, 1000)).toBe(0);
        expect(certainSignAt(decay, 1000)).toBe(1);
        expect(certainSignAt(sum(call('sin', X), integer(-1)), 3)).toBe(-1);
        const nothing = sum(call('abs', X), product(integer(-1), X));
        expect(certainSignAt(nothing, 3)).toBe(0);
        expect(certainSignAt(call('ln', X), -1)).toBeNull();
    });

    it('kennt an ±∞ keinen Funktionswert', () => {
        for (const x of [-Infinity, Infinity]) {
            expect(valueAt(X, x)).toBeNaN();
            expect(certainSignAt(X, x)).toBeNull();
            expect(isUndefinedAt(call('ln', X), x)).toBe(false);
        }
    });

    const stepsOf = (compute: () => unknown): number => {
        const start = spentSteps();
        compute();
        return spentSteps() - start;
    };

    it('zählt den Aufwand langer Reihen mit', () => {
        const stepsAt = (name: FunctionName, x: number): number =>
            stepsOf(() => valueAt(call(name, X), x));
        expect(stepsAt('Si', 700)).toBeGreaterThan(20 * stepsAt('Si', 1));
        // Weit links genügen wenige Glieder der asymptotischen Reihe.
        expect(stepsAt('Ei', -700)).toBeLessThan(5 * stepsAt('Ei', -1));
    });

    it('rechnet Integralfunktionen fester Argumente nur einmal, auch an anderen Stellen', () => {
        const term = sum(call('Ei', integer(1003)), X);
        const stepsAt = (x: number): number => {
            const before = spentSteps();
            expect(sampleAt(term, x, 'quick')).toBeGreaterThan(1e300);
            return spentSteps() - before;
        };
        const first = stepsAt(1);
        for (const x of [2, 3, 4]) expect(stepsAt(x)).toBeLessThan(0.05 * first);
        // In einem eigenen Budget zählt der volle Aufwand noch einmal, aber auch nur einmal.
        const [again, other] = withBudget(
            1e9,
            () => [stepsAt(5), stepsAt(6)],
            () => [NaN, NaN],
        );
        expect(again).toBe(first);
        expect(other).toBeLessThan(0.05 * first);
    });

    it('zählt den Aufwand von Konstanten in jedem Budget, auch wenn ihr Wert schon bekannt ist', () => {
        // Ein Rest von π, der sich erst nach Tausenden von Stellen als null erweist
        const hidden = subtract(
            call('ln', integer(35)),
            sum(call('ln', integer(5)), call('ln', integer(7))),
        );
        const count = (): number =>
            stepsOf(() =>
                withBudget(
                    1_000_000,
                    () => certainSign(hidden),
                    () => null,
                ),
            );
        const first = count();
        expect(first).toBeGreaterThan(5000);
        expect(count()).toBe(first);
        const quick = stepsOf(() =>
            withBudget(
                1_000_000,
                () => certainSign(hidden, 'quick'),
                () => null,
            ),
        );
        expect(quick).toBeLessThan(first / 10);
    });

    it('unterscheidet bei Stichproben fehlende und nicht erklärte Werte', () => {
        const growth = power(E, X);
        expect(sampleAt(call('ln', X), -1, 'quick')).toBeNaN();
        expect(sampleAt(growth, 1000, 'quick')).toBe(Infinity);
        expect(sampleAt(power(E, growth), 1000, 'quick')).toBe(Infinity);
        // Der Winkel hat mehr Stellen vor dem Komma, als hier gerechnet werden.
        expect(sampleAt(call('sin', growth), 1000, 'quick')).toBe(Infinity);
        expect(sampleAt(call('sin', growth), 1, 'quick')).toBeCloseTo(Math.sin(Math.E), 14);
        // Auch wo erst der Zweierexponent von e^(−x) zu groß wird, nicht schon x selbst
        for (const x of [7e14, 7.9e14, 1e15, 1.12e15, 1.2e15]) {
            expect(sampleAt(power(E, product(integer(-1), X)), x, 'quick')).toBe(0);
        }
    });

    it('setzt auch exakte Stellen ein', () => {
        const growth = power(sum(integer(1), power(X, integer(-1))), X);
        const decimal = preciseDecimal(growth, 12, ten(5));
        expect(decimal === null ? '' : formatRational(decimal, 12)).toBe('2.71826823717');
        // Mit wenigen Stellen reicht der Fehler von x·ln(1 + 1/x) hier selbst über jede Grenze.
        const far = preciseDecimal(growth, 12, ten(60));
        expect(far === null ? '' : formatRational(far, 12)).toBe('2.71828182846');
    });
});

describe('Vorzeichen im exakten Kern', () => {
    it.each([
        ['|10^10−√(10^20+1)|', '√(100000000000000000001) − 10000000000'],
        ['0^√2', '0'],
    ])('%s = %s', (source, expected) => {
        const value = constant(source);
        expect(certainSign(value)).not.toBe(-1);
        expect(digitsOf(value, 12)).toBe(digitsOf(constant(expected), 12));
    });

    it('verlangt für 0 hoch negative Exponenten eine Division durch null', () => {
        expect(() => constant('0^(-√2)')).toThrow('Division durch null');
        expect(() => constant('√(10^10−√(10^20+1))')).toThrow('Wurzel aus einer negativen Zahl');
        expect(() => constant('ln(10^10−√(10^20+1))')).toThrow('Logarithmus nur für Werte > 0');
        expect(() => constant('asin(√(1+10^(-30)))')).toThrow('Arkussinus');
    });
});

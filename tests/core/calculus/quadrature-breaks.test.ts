import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { integrateAdaptively } from '../../../src/core/calculus/quadrature.ts';
import { integrateWaves } from '../../../src/core/calculus/waves/integrate-waves.ts';

const { PI } = Math;
const EVALUATIONS = 1_000_000;

/** ∫₀^∞ cos t/(1 + t) dt = (π/2 − Si 1)·sin 1 − Ci 1·cos 1 */
const SLOW_LIMIT =
    (PI / 2 - 0.946_083_070_367_183) * Math.sin(1) - 0.337_403_922_900_968_1 * Math.cos(1);
const slow = (t: number): number => Math.cos(t) / (1 + t);

/** Stufe, an der eine Schwingung mit der Höhe `height` abreißt */
interface Step {
    readonly at: number;
    readonly steepness: number;
    readonly height: number;
}

const stepAt = ({ at, steepness, height }: Step, t: number): number =>
    height / (1 + Math.exp(steepness * (t - at)));

/** ∫₀^∞ cos t/(1 + e^(k(t − a))) dt = π/k·sin a/sinh(π/k), genau bis auf einen Rest von e^(−k·a) */
const limitOf = ({ at, steepness, height }: Step): number =>
    (height * (PI / steepness) * Math.sin(at)) / Math.sinh(PI / steepness);

/** cos t/(1 + t) und dazu cos t mal einer Summe von Stufen, mit dem Grenzwert aus der Formel */
function withSteps(
    share: number,
    steps: readonly Step[],
): { readonly wave: (t: number) => number; readonly expected: number } {
    return {
        wave: (t) =>
            share * slow(t) + Math.cos(t) * steps.reduce((sum, step) => sum + stepAt(step, t), 0),
        expected: share * SLOW_LIMIT + steps.reduce((sum, step) => sum + limitOf(step), 0),
    };
}

/** Der Wert ist auf `precision` genau und weicht nicht weiter ab, als er selbst angibt. */
function expectValue(
    wave: (t: number) => number,
    expected: number,
    {
        period = PI,
        places = [],
        precision = 1e-8,
    }: { period?: number; places?: readonly number[]; precision?: number } = {},
): void {
    const { value, error } = integrateWaves(wave, period, EVALUATIONS, places);
    expect(Math.abs(value - expected)).toBeLessThanOrEqual(error + 1e-11);
    expect(error).toBeLessThan(precision);
}

describe('Bekannte Stellen', () => {
    it('dürfen beim Verschieben des Anfangs zusammenfallen', () => {
        // Zwei benachbarte Gleitkommazahlen; nach Abzug von 0,01·p sind sie gleich.
        const places = [0.055_000_135_802_369_995, 0.055_000_135_802_37];
        const period = 1.000_002_469_134;
        const wave = (t: number): number => Math.cos((PI * t) / period) / (1 + t);
        expect(new Set(places).size).toBe(2);
        // Summe über 200 Perioden und asymptotischer Rest
        expectValue(wave, 0.073_668_200_368_219_8, { period, places });
    });
});

describe('Abriss gleich hinter der Summation', () => {
    // Ihren Wert findet die Transformation schon nach etwa zwölf Abschnitten, summiert wird bis 60.
    it.each([40, 80, 130, 170, 188, 195, 250, 300, 420])(
        'verfälscht den Wert nicht: ab %d',
        (at) => {
            const { wave, expected } = withSteps(1, [{ at, steepness: 1, height: 1 }]);
            expectValue(wave, expected);
        },
    );

    it('verfälscht den Wert nirgends, wie steil er auch ist', async () => {
        const step = fc.record({
            at: fc.double({ min: 20, max: 900, noNaN: true }),
            steepness: fc.double({ min: 0.5, max: 30, noNaN: true }),
            height: fc.constantFrom(1, 0.1, -0.01),
        });
        await fc.assert(
            fc.property(step, (own) => {
                // Bei kleinem k·a stimmt die Formel nur bis auf e^(−k·a).
                fc.pre(own.steepness * own.at > 30);
                const { wave, expected } = withSteps(1, [own]);
                const { value, error } = integrateWaves(wave, PI, EVALUATIONS);
                expect(Math.abs(value - expected)).toBeLessThanOrEqual(error + 1e-11);
            }),
            { numRuns: 60 },
        );
    });
});

describe('Kleine und mehrere Stufen', () => {
    it('findet eine Stufe von einem Tausendstel der Höhe', () => {
        // An der Stufe ist die Schwingung noch 1000/862 hoch, sie selbst nur 0,02.
        const { wave, expected } = withSteps(1000, [{ at: 861, steepness: 2, height: 0.02 }]);
        expectValue(wave, expected, { precision: 1e-6 });
    });

    it('zählt den Rest jeder Stufe', () => {
        const { wave, expected } = withSteps(0, [
            { at: 1420, steepness: 1, height: 1 },
            { at: 1601, steepness: 1, height: 1 },
        ]);
        expectValue(wave, expected);
    });

    it('bemerkt eine Schwingung, die nach dem Abriss wiederkehrt', () => {
        const { wave, expected } = withSteps(0, [
            { at: 400, steepness: 2, height: 1 },
            { at: 650, steepness: 2, height: -0.01 },
            { at: 2000, steepness: 1, height: 0.01 },
        ]);
        expectValue(wave, expected);
    });

    it.each([
        [1500, 0.06, 1300, 8],
        [2000, 0.03, 1840, 6],
        [1000, 0.05, 1150, 4],
        [3000, 0.04, 3500, 10],
    ])(
        'übersieht neben einer breiten Stufe keine steile: %d mit %d, %d mit %d',
        (broad, gentle, narrow, steep) => {
            const { wave, expected } = withSteps(0, [
                { at: broad, steepness: gentle, height: 0.7 },
                { at: narrow, steepness: steep, height: 0.3 },
            ]);
            expectValue(wave, expected);
        },
    );

    it('verdeckt keine Stufe durch eine andere, wie nah und verschieden steil sie auch sind', async () => {
        const [at, distance, gentle, steep, share] = [
            fc.double({ min: 2.6, max: 3.6, noNaN: true }).map((n) => 10 ** n),
            fc.double({ min: -0.3, max: 0.3, noNaN: true }),
            fc.double({ min: -1.3, max: 0, noNaN: true }).map((n) => 10 ** n),
            fc.double({ min: 1, max: 20, noNaN: true }),
            fc.constantFrom(0.5, 0.1, 0.01),
        ];
        await fc.assert(
            fc.property(at, distance, gentle, steep, share, (broad, offset, k, own, height) => {
                fc.pre(k * broad > 30);
                const { wave, expected } = withSteps(0, [
                    { at: broad, steepness: k, height: 1 - height },
                    { at: broad * (1 + offset), steepness: own, height },
                ]);
                const { value, error } = integrateWaves(wave, PI, EVALUATIONS);
                expect(Math.abs(value - expected)).toBeLessThanOrEqual(error + 1e-11);
            }),
            { numRuns: 60 },
        );
    });

    it.each([
        [1000, 3000, 2],
        [700, 5000, 5],
    ])('bemerkt, dass sich die Schwingung nur umkehrt: ab %d, bis %d', (at, end, steepness) => {
        // Bis `at` ist die Höhe −1 und danach 1, wie bei tanh(t − a).
        const { wave, expected } = withSteps(0, [
            { at: end, steepness, height: 1 },
            { at, steepness, height: -2 },
        ]);
        expectValue(wave, expected);
    });

    it('misst eine Wiederkehr nicht am Abriss davor', () => {
        const { wave, expected } = withSteps(0, [
            { at: 363, steepness: 1.1, height: 1 },
            { at: 457, steepness: 1.1, height: -0.001 },
            { at: 2000, steepness: 1, height: 0.001 },
        ]);
        expectValue(wave, expected);
    });

    it.each([
        [1, 909],
        [1, 3003],
        [1.36, 802],
    ])(
        'übersieht keinen Übergang, der sich lange ankündigt: arctan %d·(t − %d)',
        (steepness, at) => {
            const wave = (t: number): number =>
                Math.cos(t) * (0.5 * PI - Math.atan(steepness * (t - at)));
            // Partiell bleibt ∫₀^∞ sin t·f(t) dt mit f = k/(1 + k²(t − a)²). Über alle t wäre das
            // π·e^(−1/k)·sin a; der Teil vor null hat die asymptotische Reihe −f(0) + f″(0) − …
            const density = steepness / (1 + (steepness * at) ** 2);
            const curvature = 6 * density ** 3 * at ** 2 * steepness - 2 * density ** 2 * steepness;
            const expected = PI * Math.exp(-1 / steepness) * Math.sin(at) + density - curvature;
            expectValue(wave, expected, { precision: 1e-6 });
        },
    );

    // Jedes Ende gilt nur für den Lauf der Summe, der es gesehen hat.
    it.each([
        [197, 385, 571.3, 0.8, 0.4, EVALUATIONS],
        [63.7, 160.2, 369.7, 1.45, 0.0016, 60_000],
        [77.4, 136.5, 431.6, 1.55, 0.0003, 60_000],
        [211.813, 248.542, 379.364, 2.7913, 0.000336, EVALUATIONS],
        [210.357, 329.849, 497.824, 2.2534, 0.437, EVALUATIONS],
        [218.6, 554.07, 629.03, 1.2293, 0.0013, EVALUATIONS],
        [212.02, 281.188, 578.85, 1.083, 0.059, 60_000],
        [78.971, 135.553, 494.563, 0.7646, 0.0416, EVALUATIONS],
        [221, 428.7, 581.5, 10.87, 0.0015, 60_000],
        [200, 250, 353, 2.7, 0.1, EVALUATIONS],
        [463, 510, 617, 1.3, 0.5, 60_000],
    ])(
        'bemerkt eine Wiederkehr nach einem Ende: %d, dann %d bis %d',
        (end, from, to, steepness, height, evaluations) => {
            const { wave, expected } = withSteps(0, [
                { at: end, steepness, height: 1 },
                { at: from, steepness, height: -height },
                { at: to, steepness, height },
            ]);
            const { value, error } = integrateWaves(wave, PI, evaluations);
            expect(Math.abs(value - expected)).toBeLessThanOrEqual(error + 1e-11);
            expect(error).toBeLessThan(1e-9);
        },
    );

    it('bemerkt auch eine Wiederkehr wenige Schwingungen nach dem Abriss', () => {
        const { wave, expected } = withSteps(0, [
            { at: 201.5, steepness: 2.3, height: 1 },
            { at: 256.7, steepness: 5.9, height: -0.01 },
            { at: 408.7, steepness: 1, height: 0.01 },
        ]);
        expectValue(wave, expected);
    });

    it('findet von zwei Stufen zwischen denselben Stützstellen die zweite nicht im Leeren', () => {
        const { wave, expected } = withSteps(0, [
            { at: 7042.5, steepness: 2.35, height: 0.75 },
            { at: 7415, steepness: 1.36, height: 0.25 },
        ]);
        expectValue(wave, expected, { precision: 1e-7 });
    });

    it('nennt keinen Wert, wenn dort Werte fehlen, wo die Schwingung abreißt', () => {
        const { wave, expected } = withSteps(0, [
            { at: 223, steepness: 5, height: 0.5 },
            { at: 3834, steepness: 2, height: 0.5 },
        ]);
        const incomplete = (t: number): number => {
            if (t < 3848) return wave(t);
            return t < 3863 ? NaN : 0;
        };
        const { value, error } = integrateWaves(incomplete, PI, EVALUATIONS);
        expect(Math.abs(value - expected)).toBeLessThanOrEqual(error);
    });

    it('nennt einen großen Fehler, wenn der Aufwand nur bis kurz vor den Abriss reicht', () => {
        const [steepness, at] = [40, 2041];
        // ½·cos(4t + 3) + ½·cos(6t + 3)
        const parts = [4, 6].map((omega) => ({ omega, phase: 3 }));
        const wave = (t: number): number =>
            parts.reduce((sum, { omega, phase }) => sum + 0.5 * Math.cos(omega * t + phase), 0) /
            (1 + Math.exp(steepness * (t - at)));
        const expected = parts.reduce((sum, { omega, phase }) => {
            const width = (PI * omega) / steepness;
            const step = (width / Math.sinh(width)) * Math.sin(omega * at + phase);
            return sum + (0.5 * (step - Math.sin(phase))) / omega;
        }, 0);
        const { value, error } = integrateWaves(wave, 2 * PI, 150_000);
        expect(Math.abs(value - expected)).toBeLessThanOrEqual(error + 1e-11);
    });

    it('nennt einen großen Fehler, wenn der Aufwand nicht bis zu allen Stufen reicht', () => {
        const steps = [2e6, 5e6].map((at) => ({ at, steepness: 2, height: 1 }));
        const { wave, expected } = withSteps(0, steps);
        const { value, error } = integrateWaves(wave, PI, EVALUATIONS);
        expect(Math.abs(value - expected)).toBeLessThanOrEqual(error);
    });
});

describe('Bekannte Stellen', () => {
    /** Kurzer Bereich, in dem die Schwingung aussetzt oder stärker wird */
    const gap = (from: number, length: number, height: number): readonly Step[] => [
        { at: from, steepness: 2, height: -height },
        { at: from + length, steepness: 2, height },
    ];

    it.each([
        ['kurz', 1773.1, 27.7, 0.02],
        ['sehr kurz', 5200.4, 4.1, 0.5],
        ['noch innerhalb der Summation', 101.3, 5, 1],
        ['gleich hinter ihr', 192.5, 9, 1],
    ])(
        'decken eine Lücke auf, die zwischen die Stützstellen fällt: %s',
        (_, from, length, height) => {
            const { wave, expected } = withSteps(1, gap(from, length, height));
            expectValue(wave, expected, { places: [from, from + length] });
        },
    );

    it('genügen für jede Lücke', async () => {
        const [from, length] = [
            fc.double({ min: 1, max: 4, noNaN: true }).map((n) => 10 ** n),
            fc.double({ min: 0.5, max: 2.5, noNaN: true }).map((n) => 10 ** n),
        ];
        await fc.assert(
            fc.property(from, length, fc.constantFrom(1, 0.1, -0.01), (start, own, height) => {
                fc.pre(start > 20);
                const { wave, expected } = withSteps(1, gap(start, own, height));
                const places = [start + own, start];
                const { value, error } = integrateWaves(wave, PI, EVALUATIONS, places);
                expect(Math.abs(value - expected)).toBeLessThanOrEqual(error + 1e-11);
                expect(error).toBeLessThan(1e-7);
            }),
            { numRuns: 60 },
        );
    });

    // Zwischen den Stützstellen eines Abschnitts ginge ein Stoß von 0,002 Länge verloren.
    it.each([40.841, 4084.1])('trennen auch dicht benachbarte Stufen: ab %d', (from) => {
        const at = [from, from + 0.002];
        const { wave, expected } = withSteps(1, [
            { at: from, steepness: 5e4, height: -50 },
            { at: from + 0.002, steepness: 5e4, height: 50 },
        ]);
        expect(Math.abs(expected - SLOW_LIMIT)).toBeGreaterThan(0.01);
        expectValue(wave, expected, { places: at });
    });

    it.each([0.02, 1e-4, 0, -0.02])(
        'dürfen neben dem Rand eines Abschnitts liegen: %d',
        (offset) => {
            for (const sections of [0, 13, 61, 130]) {
                const at = sections * PI + offset;
                if (at <= 0) continue;
                const { wave } = withSteps(0, [{ at, steepness: 5e5, height: 1 }]);
                // Die Stufe ist so steil, dass nur sin a übrig bleibt.
                const { value, error } = integrateWaves(wave, PI, EVALUATIONS, [at]);
                expect(Math.abs(value - Math.sin(at))).toBeLessThanOrEqual(error + 1e-11);
                expect(error).toBeLessThan(1e-9);
            }
        },
    );

    it('dürfen beliebig liegen, und die Stufe darf beliebig steil sein', async () => {
        const [position, steepness] = [
            fc.double({ min: 0.7, max: 3.3, noNaN: true }).map((n) => 10 ** n),
            fc.double({ min: 1, max: 6, noNaN: true }).map((n) => 10 ** n),
        ];
        await fc.assert(
            fc.property(position, steepness, (at, own) => {
                fc.pre(own * at > 40);
                const step = { at, steepness: own, height: 1 };
                const { wave, expected } = withSteps(0, [step]);
                const { value, error } = integrateWaves(wave, PI, EVALUATIONS, [at]);
                expect(Math.abs(value - expected)).toBeLessThanOrEqual(error + 1e-14);
                expect(error).toBeLessThan(1e-8);
            }),
            { numRuns: 300 },
        );
    });

    it('lassen die Knicke einer gleichgerichteten Schwingung an den Rändern', () => {
        const [omega, steepness, at] = [
            1.805_558_694_857_326_6, 2.983_588_622_447_771_2, 345.930_27,
        ];
        const wave = (t: number): number =>
            (Math.abs(Math.sin(omega * t)) * (1 + t) ** -1.2) /
            (1 + Math.exp(steepness * (t - at)));
        const stops = Array.from({ length: 250 }, (_, index) => (index * PI) / omega);
        const exact = integrateAdaptively(wave, stops, Infinity);
        const estimate = integrateWaves(wave, PI / omega, EVALUATIONS, [at]);
        expect(Math.abs(estimate.value - exact.value)).toBeLessThan(1e-12);
        expect(estimate.error).toBeLessThan(1e-12);
    });

    it.each([
        [1000, 180],
        [5000, 180],
        [100, 1e6],
        [3000, 1e6],
    ])('kosten zu Tausenden nur wenig mehr als den Aufwand: %d bis %d', (count, last) => {
        const places = Array.from({ length: count }, (_, n) => (last * (n + 1)) / count);
        let calls = 0;
        const { value, error } = integrateWaves(
            (t) => {
                calls += 1;
                return slow(t);
            },
            PI,
            100_000,
            places,
        );
        expect(Math.abs(value - SLOW_LIMIT)).toBeLessThanOrEqual(error);
        // So viel für die Summe und noch einmal so viel, um sie zu bestätigen. Dazu kommen 240 Stellen
        // der Vorschau und zwei Höhen neben jeder bekannten Stelle, jede aus 30 Werten.
        expect(calls).toBeLessThan(2 * 100_000 + 30 * (240 + 2 * count));
    });

    it('zählen nur, wenn sie endlich sind und im Bereich liegen', () => {
        expectValue(slow, SLOW_LIMIT, { places: [Infinity, NaN, -3, 0], precision: 1e-12 });
    });

    it('zählen auch zum Fehler, wenn sie die Stufe nur ungefähr treffen', () => {
        const { wave, expected } = withSteps(0, [{ at: 3e6, steepness: 2, height: 1 }]);
        // Hinter der Stufe allein gemessen bliebe nichts.
        const { value, error } = integrateWaves(wave, PI, EVALUATIONS, [3e6 + 5]);
        expect(Math.abs(value - expected)).toBeLessThanOrEqual(error);
    });

    it('lassen den Wert offen, wenn um sie herum Werte fehlen', () => {
        const wave = (t: number): number => (t > 4990 && t < 4993 ? NaN : slow(t));
        expect(integrateWaves(wave, PI, EVALUATIONS, [5000]).error).toBeGreaterThan(1e-4);
    });

    it('zählen zum Fehler, wenn der Aufwand nicht bis hinter sie reicht', () => {
        const { wave, expected } = withSteps(1, gap(4e6 + 1, 3, 1));
        const { value, error } = integrateWaves(wave, PI, EVALUATIONS, [4e6 + 1, 4e6 + 4]);
        expect(Math.abs(value - expected)).toBeLessThanOrEqual(error);
        // Die Lücke ist eine Periode lang; mehr als deren Betrag 2 kann nicht fehlen, genannt wird das
        // Doppelte.
        expect(error).toBeLessThan(5);
    });

    it('ändern nichts, wo die Schwingung glatt ist', () => {
        expectValue(slow, SLOW_LIMIT, { places: [-5, 3, 70, 1234, 5e5], precision: 1e-10 });
    });
});

describe('Schwingungen aus schnellen und langsamen', () => {
    /** ∫₀^∞ sin(ωt)/(1 + (t/c)²) dt nach wiederholter partieller Integration */
    const lorentz = (omega: number, width: number): number =>
        1 / omega + 2 / (width ** 2 * omega ** 3) + 24 / (width ** 4 * omega ** 5);

    it.each([
        [30, 100, 1],
        [40, 300, 1],
        [3, 1000, 1],
        // Über eine ganze Periode hebt sich fast alles auf, und jeder Abschnitt für sich ist winzig.
        [3, 1000, 2],
    ])('behalten ihren Wert: sin(%d·t)·cos t/(1 + (t/%d)²) über je %d·π', (fast, width, length) => {
        const wave = (t: number): number =>
            (Math.sin(fast * t) * Math.cos(t)) / (1 + (t / width) ** 2);
        const expected = 0.5 * (lorentz(fast + 1, width) + lorentz(fast - 1, width));
        expectValue(wave, expected, { period: length * PI, precision: 1e-6 });
    });

    it.each<[string, (t: number) => number, number, number]>([
        [
            'sin 3t·cos t·e^(−(t/4164)⁸)',
            (t) => Math.sin(3 * t) * Math.cos(t) * Math.exp(-((t / 4164) ** 8)),
            2 * PI,
            3 / 8,
        ],
        [
            'cos(t + 1)·e^(−(t/1500)¹⁰)',
            (t) => Math.cos(t + 1) * Math.exp(-((t / 1500) ** 10)),
            2 * PI,
            -Math.sin(1),
        ],
    ])('täuschen über ganze Perioden keine 0 vor: %s', (_, wave, period, expected) => {
        const { value, error } = integrateWaves(wave, period, EVALUATIONS);
        // Partiell integriert bleibt nur die Stelle 0; die Ableitungen der Hüllkurve sind dort 0.
        expect(Math.abs(value - expected)).toBeLessThanOrEqual(error + 1e-11);
        expect(error).toBeLessThan(1e-6);
    });
});

describe('Schwingungen neben einem glatten Teil', () => {
    it.each([
        [1, 3, 1e-9],
        [0.1, 2, 1e-6],
        [10, 2, 1e-7],
        [1, 1.5, 1e-1],
    ])('cos t/(1 + t) + %d/(1 + t)^%d', (share, power, precision) => {
        // Neben der Schwingung verschwindet der glatte Teil allmählich; das ist kein Abriss.
        const wave = (t: number): number => slow(t) + share * (1 + t) ** -power;
        const expected = SLOW_LIMIT + share / (power - 1);
        expectValue(wave, expected, { period: 2 * PI, precision });
    });

    /** sin²t bis zu Stufen, dazu ∫₀^∞: (1 − cos 2t)/2 ergibt den glatten Teil und eine Schwingung. */
    const squareWithSteps = (
        steps: readonly Step[],
    ): { wave: (t: number) => number; expected: number } => ({
        wave: (t) => Math.sin(t) ** 2 * steps.reduce((sum, step) => sum + stepAt(step, t), 0),
        expected: steps.reduce((sum, { at, steepness, height }) => {
            const width = (2 * PI) / steepness;
            const oscillation = (0.25 * width * Math.sin(2 * at)) / Math.sinh(width);
            return sum + height * (0.5 * at - oscillation);
        }, 0),
    });

    it.each([100, 300, 2000])(
        'behalten ihren Wert, wenn beide zugleich enden: sin²t bis %d',
        (at) => {
            const { wave, expected } = squareWithSteps([{ at, steepness: 4, height: 1 }]);
            expectValue(wave, expected);
        },
    );

    it.each([
        ['früh', 66.5, 176.7, 304.7],
        ['später', 176.1, 353, 496.3],
        ['noch später', 309, 506, 964.8],
    ])('verlieren keinen Mittelwert, der nach einem Ende wiederkehrt: %s', (_, end, from, to) => {
        for (const height of [0.01, 0.6]) {
            const { wave, expected } = squareWithSteps([
                { at: end, steepness: 2, height: 1 },
                { at: from, steepness: 2, height: -height },
                { at: to, steepness: 2, height },
            ]);
            expectValue(wave, expected);
        }
    });

    it.each([
        [1.5, 3, 1, 200, 400, 5],
        [2, 2, 0.5, 150, 1000, 2],
        [3, 1, 2, 600, 2500, 2],
        [1.2, 1, 1, 390, 3200, 1],
    ])(
        'verschweigen keinen, der bei langsamem Abfall aussetzt: (1 + t)^(−%d)·(1 + cos(%dt + %d)), %d bis %d',
        (power, omega, phase, from, to, steepness) => {
            const wave = (t: number): number =>
                (1 + Math.cos(omega * t + phase)) *
                (1 + t) ** -power *
                (1 +
                    stepAt({ at: from, steepness, height: 1 }, t) -
                    stepAt({ at: to, steepness, height: 1 }, t));
            // Über alle Abschnitte summiert; danach bleiben der Mittelwert und das erste Glied der
            // asymptotischen Reihe für die Schwingung.
            const count = Math.ceil((20_000 * omega) / PI);
            const stops = Array.from({ length: count + 1 }, (_, index) => (index * PI) / omega);
            const end = 1 + (count * PI) / omega;
            const rest =
                end ** (1 - power) / (power - 1) -
                (Math.sin(omega * (end - 1) + phase) / omega) * end ** -power;
            const expected = integrateAdaptively(wave, stops, Infinity).value + rest;
            const { value, error } = integrateWaves(wave, PI / omega, 100_000);
            expect(Math.abs(value - expected)).toBeLessThanOrEqual(error + 1e-8);
        },
    );

    it.each([
        [2.7815, 2.6, 1, 10, 309.569],
        [0.66984, 4.26918, 0.1, 10, 855.23],
        [2.50837, 3.78701, 1, 4, 774.485],
    ])(
        'nennen einen ausreichenden Fehler, wenn er später um ein Hundertstel sinkt: %d, %d, %d, %d',
        (omega, phase, mean, power, at) => {
            const wave = (t: number): number =>
                ((mean + Math.cos(2 * omega * t + phase)) *
                    (0.99 + 0.01 / (1 + (t / at) ** power))) /
                (1 + t) ** 3;
            const stops = Array.from({ length: 20_001 }, (_, index) => (index * PI) / omega);
            const end = 1 + (20_000 * PI) / omega;
            const expected =
                integrateAdaptively(wave, stops, Infinity).value + (0.99 * mean) / (2 * end ** 2);
            const { value, error } = integrateWaves(wave, PI / omega, EVALUATIONS);
            expect(Math.abs(value - expected)).toBeLessThanOrEqual(error + 1e-12);
            expect(error).toBeLessThan(1e-6);
        },
    );

    it.each([
        [436, 1269, 2438, 0.25, 30_000],
        [600, 1320, 2996, 0.9, 30_000],
        [1034, 2275, 5164, 0.9, 60_000],
    ])(
        'zählen ihn ganz zum Fehler, wenn der Aufwand nicht bis hinter ihn reicht: %d, %d bis %d',
        (end, from, to, height, evaluations) => {
            const { wave, expected } = squareWithSteps([
                { at: end, steepness: 5.7, height: 1 },
                { at: from, steepness: 5.7, height: -height },
                { at: to, steepness: 5.7, height },
            ]);
            const { value, error } = integrateWaves(wave, PI, evaluations);
            expect(Math.abs(value - expected)).toBeLessThanOrEqual(error);
        },
    );

    it('nennen einen ausreichenden Fehler, wenn die Schwingung viel größer ist', () => {
        const wave = (t: number): number => Math.cos(t) / Math.sqrt(1 + t) + 1 / (1 + t) ** 2;
        // ∫₀^∞ cos t/√(1 + t) dt ist ein Fresnel-Integral.
        const expected = 0.232_199_390_055_26 + 1;
        const { value, error } = integrateWaves(wave, 2 * PI, EVALUATIONS);
        expect(Math.abs(value - expected)).toBeLessThanOrEqual(error);
    });
});

describe('Schwingungen, die nicht abklingen', () => {
    it.each([1e10, 5e10, 1e12])('behalten ihre Höhe als Fehler: Abriss erst bei %d', (at) => {
        const { wave, expected } = withSteps(0, [{ at, steepness: 1, height: 1 }]);
        const { value, error } = integrateWaves(wave, PI, EVALUATIONS);
        expect(Math.abs(value - expected)).toBeLessThanOrEqual(error);
    });

    /**
     * ∫₀^∞ cos t·(1 + t)^(−p) dt. Auf der imaginären Achse wird daraus ∫₀^∞ e^(−y)·sin(p·arctan y)/
     * (1 + y²)^(p/2) dy, und dort schwingt nichts mehr.
     */
    const slowLimit = (power: number): number =>
        integrateAdaptively(
            (y) => (Math.exp(-y) * Math.sin(power * Math.atan(y))) / (1 + y * y) ** (power / 2),
            [0, 1, 4, 12, 40],
            EVALUATIONS,
        ).value;

    it.each([0.5, 0.1, 0.01, 0.001])(
        'verwechselt sie nicht mit einem sehr langsamen Abfall: (1 + t)^(−%d)',
        (power) => {
            const wave = (t: number): number => Math.cos(t) * (1 + t) ** -power;
            expectValue(wave, slowLimit(power), { precision: 1e-11 });
        },
    );

    it('bemerkt auch bei ihm einen Abriss weit draußen', () => {
        const [at, power] = [1e10, 0.01];
        const step = { at, steepness: 1, height: 1 };
        const wave = (t: number): number => Math.cos(t) * (1 + t) ** -power * stepAt(step, t);
        const expected = slowLimit(power) + at ** -power * limitOf(step);
        const { value, error } = integrateWaves(wave, PI, EVALUATIONS);
        expect(Math.abs(value - expected)).toBeLessThanOrEqual(error);
    });
});

describe('Aufwand für Schwingungen', () => {
    function callsFor(
        wave: (t: number) => number,
        { period = PI, evaluations = EVALUATIONS } = {},
    ): number {
        let calls = 0;
        integrateWaves(
            (t) => {
                calls += 1;
                return wave(t);
            },
            period,
            evaluations,
        );
        return calls;
    }

    it.each([
        [50, 1, 200_000],
        [60, 1, 200_000],
        [80, 3, 200_000],
        [100, 7, 200_000],
        // Hier ist alles verbraucht, bevor die Vorschau beginnt; sie darf trotzdem nicht ausfallen.
        [100, 7, 75_000],
    ])(
        'bleibt für eine schnelle mal einer langsamen erträglich: sin %dt·cos %dt mit %d',
        (fast, slow, evaluations) => {
            // ∫₀^∞ sin(ωt)/(1 + t²) dt = 1/ω + 2!/ω³ + 4!/ω⁵ + …
            const partOf = (omega: number): number =>
                1 / omega +
                2 / omega ** 3 +
                24 / omega ** 5 +
                720 / omega ** 7 +
                40_320 / omega ** 9;
            const wave = (t: number): number =>
                (Math.sin(fast * t) * Math.cos(slow * t)) / (1 + t * t);
            const expected = 0.5 * (partOf(fast + slow) + partOf(fast - slow));
            const { value, error } = integrateWaves(wave, PI, evaluations);
            expect(Math.abs(value - expected)).toBeLessThanOrEqual(error + 1e-12);
            expect(error).toBeLessThan(1e-12);
            // Dazu kommen 240 Stellen der Vorschau aus je 30 Werten und ein angefangener Abschnitt.
            expect(callsFor(wave, { evaluations })).toBeLessThan(2 * evaluations + 10_000);
        },
    );

    it('wartet nicht auf ein Ende, das er nicht erreicht', () => {
        const wave = (t: number): number => Math.cos(3 * t) * Math.exp(-t / 500);
        const own = { period: (2 * PI) / 3, evaluations: 150_000 };
        const { value, error } = integrateWaves(wave, own.period, own.evaluations);
        const rate = 1 / 500;
        expect(Math.abs(value - rate / (rate ** 2 + 9))).toBeLessThanOrEqual(error);
        expect(error).toBeLessThan(1e-10);
        expect(callsFor(wave, own)).toBeLessThan(40_000);
    });

    it('verschwendet keine Stützstellen an Nullstellen', () => {
        // Dort bliebe nur Rundung, und der Wert müsste mit vielen Stellen nachgerechnet werden.
        let zeros = 0;
        integrateWaves(
            (t) => {
                if (Math.abs(Math.cos(3 * t)) < 1e-9) zeros += 1;
                return Math.cos(3 * t) / (1 + t);
            },
            PI / 3,
            EVALUATIONS,
        );
        expect(zeros).toBeLessThan(5);
    });

    it.each<[string, (t: number) => number]>([
        ['cos t/(1 + t²)', (t) => Math.cos(t) / (1 + t * t)],
        ['cos t/(1 + t)', slow],
        ['cos t/√(1 + t)', (t) => Math.cos(t) / Math.sqrt(1 + t)],
        ['sin t·e^(−t/50)', (t) => Math.sin(t) * Math.exp(-t / 50)],
    ])('bleibt gewöhnlich klein: %s', (_, wave) => {
        expect(callsFor(wave)).toBeLessThan(12_000);
    });

    it('verdoppelt sich durch einen frühen Abriss höchstens', () => {
        const { wave } = withSteps(1, [{ at: 170, steepness: 1, height: 1 }]);
        expect(callsFor(wave)).toBeLessThan(2 * callsFor(slow));
    });

    it('wächst nicht durch das Rauschen in einer Lücke', () => {
        const [first, second] = [
            { at: 947, steepness: 3.6, height: 1 },
            { at: 2341, steepness: 3.6, height: 1 },
        ];
        // Zwischen den Stufen bleibt von 1 − 1 nur der Rundungsfehler.
        const wave = (t: number): number =>
            slow(t) * (1 - (1 - stepAt(first, t)) + (1 - stepAt(second, t)));
        expect(callsFor(wave)).toBeLessThan(200_000);
    });
});

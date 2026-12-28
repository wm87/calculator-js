import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    integrateAdaptively,
    integrateFromZero,
    integrateToInfinity,
    integrateToInfinityAdaptively,
    type Estimate,
} from '../../../src/core/calculus/quadrature.ts';
import { integrateWaves } from '../../../src/core/calculus/waves/integrate-waves.ts';

const { PI } = Math;
const EVALUATIONS = 1_000_000;
/** Si 1 = ∫₀¹ sin t/t dt */
const SINE_INTEGRAL_1 = 0.946_083_070_367_183;

/** Die Schätzung darf danebenliegen, aber nicht mehr, als sie selbst angibt. */
function expectHonest({ value, error }: Estimate, expected: number, relative: number): void {
    expect(Math.abs(value - expected)).toBeLessThanOrEqual(error + 1e-15 * Math.abs(expected));
    expect(error).toBeLessThanOrEqual(relative * Math.abs(expected));
}

describe('adaptive Quadratur', () => {
    it.each<[string, (x: number) => number, readonly number[], number, number]>([
        ['eˣ', Math.exp, [0, 1], Math.E - 1, 1e-13],
        ['√x', Math.sqrt, [0, 1], 2 / 3, 1e-12],
        ['sin x mit 1592 Perioden', Math.sin, [0, 10_000], 1 - Math.cos(10_000), 1e-8],
        ['|x − 1/3| ohne Hinweis auf den Knick', (x) => Math.abs(x - 1 / 3), [0, 1], 5 / 18, 1e-10],
        [
            '|sin x| mit bekannten Knicken',
            (x) => Math.abs(Math.sin(x)),
            [...Array.from({ length: 319 }, (_, k) => k * PI), 1000],
            637 - Math.cos(1000),
            1e-12,
        ],
        [
            'schmale Spitze',
            (x) => 1 / (1e-8 + (x - 0.3) ** 2),
            [0, 1],
            1e4 * (Math.atan(7000) + Math.atan(3000)),
            1e-10,
        ],
    ])('%s', (_, f, stops, expected, relative) => {
        expectHonest(integrateAdaptively(f, stops, EVALUATIONS), expected, relative);
    });

    it('übersieht keine Stufe genau in der Mitte', () => {
        const step = (x: number): number => 1 / (1 + (x / 365) ** 200);
        // Sollwert mit Gauß-Legendre auf einem zur Stufe hin verfeinerten Gitter
        expectHonest(integrateAdaptively(step, [0, 730], EVALUATIONS), 365.015_010_455_455, 1e-13);
    });

    it('verfeinert zuerst, wo der Fehler sitzt, wenn der Aufwand nicht für alles reicht', () => {
        // Nahe 0 schwingt der Integrand beliebig oft, trägt aber fast nichts bei.
        const wave = (x: number): number => Math.sin(1 / x) * Math.sqrt(x);
        const stops = [0, 64 ** -3, 64 ** -2, 1 / 64, 1];
        // ∫ sin(u)·u^(−5/2) du ab 1, über halbe Perioden summiert und nach Euler beschleunigt
        expectHonest(integrateAdaptively(wave, stops, 60_000), 0.437_680_352_537_8, 1e-5);
    });

    it('nennt einen großen Fehler, wenn der Aufwand nicht reicht', () => {
        const { error } = integrateAdaptively((x) => Math.sin(1e6 * x * x), [0, 10], 10_000);
        expect(error).toBeGreaterThan(0.1);
    });

    it('meldet Werte, die keine Zahlen sind', () => {
        expect(integrateAdaptively(() => NaN, [0, 1], EVALUATIONS).error).toBe(Infinity);
    });

    it('findet eine Spitze weit draußen', () => {
        const peak = (t: number): number => 1 / (1 + (t - 1000) ** 4);
        // Links von null fehlen vom ganzen Integral π/√2 noch 1/(3·1000³).
        const expected = PI / Math.SQRT2 - 1 / 3e9;
        expectHonest(integrateToInfinityAdaptively(peak, EVALUATIONS), expected, 1e-12);
    });
});

describe('Stufen fernab von null', () => {
    it.each([1000.3, 10_000.2, 100_000.1])('kurz nach einer runden Zahl: %d', (a) => {
        const step = (t: number): number => 1 / (1 + Math.exp(40 * (t - a)));
        const { value, error } = integrateToInfinityAdaptively(step, EVALUATIONS);
        expect(Math.abs(value - a)).toBeLessThanOrEqual(error + 1e-12 * a);
        expect(error).toBeLessThan(1e-6);
    });
});

describe('Stützstellen ohne Wert', () => {
    const decay = (t: number): number => 1 / (1 + t * t);

    it.each([Infinity, NaN])('zählen weit draußen zum Fehler: %d', (missing) => {
        const estimate = integrateToInfinity((t) => (t < 1e6 ? decay(t) : missing));
        // Von ∫ 1/(1 + t²) dt = π/2 fehlt ab 10⁶ ein Millionstel.
        expectHonest(estimate, PI / 2, 1e-4);
        expect(estimate.error).toBeGreaterThan(1e-6);
    });

    it('lassen den Wert offen, wenn sie mitten im Bereich liegen', () => {
        const gap = (t: number): number => (Math.abs(t - 1) < 0.05 ? Infinity : decay(t));
        expect(integrateToInfinity(gap).error).toBe(Infinity);
    });

    it('ändern nichts, wo der Integrand schon abgeklungen ist', () => {
        const estimate = integrateToInfinity((t) => (t < 800 ? Math.exp(-t) : Infinity));
        expectHonest(estimate, 1, 1e-14);
    });
});

describe('Doppelt exponentielle Quadratur', () => {
    it.each<[number, number]>([
        [0, 1e-13],
        [0.5, 1e-13],
        [0.8, 1e-13],
        [0.9, 1e-13],
        [0.96, 1e-13],
        [0.99, 1e-13],
        [0.9999, 1e-8],
    ])('erfasst die Singularität t^(−%d) ganz', (power, relative) => {
        const estimate = integrateFromZero((t) => t ** -power, 1, 0);
        expectHonest(estimate, 1 / (1 - power), relative);
    });

    it.each<[number, number]>([
        [2, 1e-13],
        [1.2, 1e-13],
        [1.05, 1e-13],
        [1.01, 1e-11],
    ])('und den Abfall (1 + t)^(−%d) im Unendlichen', (power, relative) => {
        const estimate = integrateToInfinity((t) => (1 + t) ** -power);
        expectHonest(estimate, 1 / (power - 1), relative);
    });

    it('auch mit einem Logarithmus', () => {
        const estimate = integrateFromZero((t) => Math.log(t) * t ** -0.99, 1, 0);
        // Partiell integriert: −1/(1 − 0,99)²
        expectHonest(estimate, -1e4, 1e-13);
    });

    it('trifft beides zugleich', () => {
        const estimate = integrateToInfinity((t) => Math.exp(-t) * t ** -0.9);
        // Γ(1/10)
        expectHonest(estimate, 9.513_507_698_668_732, 1e-12);
    });

    it('braucht dafür keine Werte, die noch näher am Rand liegen', () => {
        let nearest = 1;
        const steep = (t: number): number => {
            nearest = Math.min(nearest, t);
            return t ** -0.99;
        };
        // Dort müsste jeder mit vielen Stellen nachgerechnet werden.
        expectHonest(integrateFromZero(steep, 1, 0), 100, 1e-13);
        expect(nearest).toBeGreaterThan(1e-70);
    });

    it.each<[string, (t: number) => number]>([
        ['cos t/√(1 + t)', (t) => Math.cos(t) / Math.sqrt(1 + t)],
        ['1/(1 + t)', (t) => 1 / (1 + t)],
    ])('setzt nichts fort, was dort nicht abklingt: %s', (_, g) => {
        expect(integrateToInfinity(g).error).toBeGreaterThan(1);
    });

    it.each([
        [80, 3],
        [60, 1],
        [100, 7],
    ])('erkennt, wann die Stellen für cos %dt·cos %dt dicht genug liegen', (fast, slow) => {
        const wave = (t: number): number => Math.cos(fast * t) * Math.cos(slow * t);
        const partOf = (omega: number): number => (0.5 * Math.sin((omega * PI) / 2)) / omega;
        const { value, error } = integrateFromZero(wave, PI / 2, 0);
        expect(Math.abs(value - partOf(fast + slow) - partOf(fast - slow))).toBeLessThan(error);
        expect(error).toBeLessThan(1e-14);
    });

    it.each<[string, (t: number) => number, number]>([
        // Partiell integriert bleiben Integralsinus Si 1 und Si 3.
        ['(1 − cos t)/t²', (t) => (1 - Math.cos(t)) / t ** 2, SINE_INTEGRAL_1 - 1 + Math.cos(1)],
        [
            '(cos t − cos 3t)/t²',
            (t) => (Math.cos(t) - Math.cos(3 * t)) / t ** 2,
            3 * 1.848_652_527_999_468 - SINE_INTEGRAL_1 - Math.cos(1) + Math.cos(3),
        ],
    ])('nennt, was nahe null durch Auslöschung verloren geht: %s', (_, g, expected) => {
        expectHonest(integrateFromZero(g, 1, 0), expected, 1e-6);
    });

    it('hält die zufällige Übereinstimmung zweier Stufen nicht für einen genauen Wert', () => {
        for (let start = 40; start < 1000; start += 7.3) {
            const wave = (t: number): number => Math.sin(start + t) / (1 + start + t) ** 3;
            // Partiell integriert: cos a/A³ + 3·sin a/A⁴ − 12·cos a/A⁵ − 60·sin a/A⁶ mit A = 1 + a
            const reach = 1 + start;
            const [sine, cosine] = [Math.sin(start), Math.cos(start)];
            const expected =
                (cosine + (3 * sine - (12 * cosine + (60 * sine) / reach) / reach) / reach) /
                reach ** 3;
            const { value, error } = integrateToInfinity(wave);
            expect(Math.abs(value - expected)).toBeLessThanOrEqual(error + 400 / reach ** 7);
        }
    });
});

/** So viele Abschnitte der Länge π/40 reichen bis t ≈ 6000, wo jede Schwingung abgeklungen ist. */
const SECTIONS = 76_400;

/** Gauß-Legendre mit fünf Punkten; an Vielfachen von π/40 liegen auch die Knicke. */
function reference(g: (t: number) => number): number {
    const count = 4 * SECTIONS;
    const end = (SECTIONS * PI) / 40;
    const nodes = [0, 0.538_469_310_105_683, 0.906_179_845_938_664];
    const weights = [0.568_888_888_888_889, 0.478_628_670_499_366, 0.236_926_885_056_189];
    const half = (0.5 * end) / count;
    let total = 0;
    for (let index = 0; index < count; index += 1) {
        const middle = (2 * index + 1) * half;
        for (const [k, node] of nodes.entries()) {
            const pair = k === 0 ? g(middle) : g(middle - half * node) + g(middle + half * node);
            total += (weights[k] ?? 0) * half * pair;
        }
    }
    return total;
}

describe('Schwingungen, die erst später groß werden', () => {
    it.each<[string, (t: number) => number, number]>([
        ['cos t/(1 + (t − 300)²)', (t) => Math.cos(t) / (1 + (t - 300) ** 2), PI],
        ['sin t/(1 + (t − 1000)²)', (t) => Math.sin(t) / (1 + (t - 1000) ** 2), PI],
        ['sin 10t/(1 + (t − 30)²)', (t) => Math.sin(10 * t) / (1 + (t - 30) ** 2), PI / 10],
        ['cos 3t/(1 + (t − 100)²)', (t) => Math.cos(3 * t) / (1 + (t - 100) ** 2), PI / 3],
        [
            '|sin 40t|/cosh(t/2 − 12,5)',
            (t) => Math.abs(Math.sin(40 * t)) / Math.cosh(t / 2 - 12.5),
            PI / 40,
        ],
        ['t⁸·sin t·e^(−t/10)', (t) => t ** 8 * Math.sin(t) * Math.exp(-t / 10), PI],
    ])('%s', (_, g, period) => {
        const { value, error, size } = integrateWaves(g, period, EVALUATIONS);
        expect(error).toBeLessThan(1e-9 * size);
        // Hinter dem Ende der Vergleichsrechnung bleibt höchstens eine halbe Schwingung übrig.
        expect(Math.abs(value - reference(g))).toBeLessThan(error + 1e-7 + 1e-9 * size);
    });

    it('nennt keinen Wert, solange die Beiträge noch wachsen', () => {
        const late = (t: number): number => Math.cos(t) / (1 + (t - 3000) ** 2);
        expect(integrateWaves(late, PI, 10_000).error).toBe(Infinity);
        expect(integrateWaves(() => 0, PI, 10_000).error).toBe(Infinity);
    });
});

describe('Schwingungen, die spät abreißen', () => {
    it('nennen einen ausreichenden Fehler, wo und wie schnell es auch geschieht', async () => {
        const steepness = fc.double({ min: -1.3, max: 1.7, noNaN: true }).map((n) => 10 ** n);
        const position = fc.double({ min: 3, max: 5, noNaN: true }).map((n) => 10 ** n);
        await fc.assert(
            fc.property(steepness, position, (k, a) => {
                const wave = (t: number): number => Math.cos(t) / (1 + Math.exp(k * (t - a)));
                // Genau bis auf einen Rest von e^(−k·a)
                const expected = ((PI / k) * Math.sin(a)) / Math.sinh(PI / k);
                const { value, error } = integrateWaves(wave, PI, EVALUATIONS);
                expect(Math.abs(value - expected)).toBeLessThanOrEqual(error + 1e-12);
            }),
            { numRuns: 400 },
        );
    });

    it.each([
        // Der Abriss liegt am Ende des Bereichs, in dem er zuerst auffällt.
        [31, 3968.95],
        [18, 5889.55],
        [26, 32_602.1],
        // Die Stufe ist so steil, dass schon ihr Abschnitt ungenau berechnet wird.
        [11.9419, 4354.1022],
        // Von dieser Stufe bleibt fast nichts übrig; ungenau ist vor allem ihr eigener Abschnitt.
        [343.5802, 53_177.7335],
    ])('übersehen keine steile Stufe: %d ab %d', (k, a) => {
        const wave = (t: number): number => Math.cos(t) / (1 + Math.exp(k * (t - a)));
        const expected = ((PI / k) * Math.sin(a)) / Math.sinh(PI / k);
        const { value, error } = integrateWaves(wave, PI, EVALUATIONS);
        expect(Math.abs(value - expected)).toBeLessThanOrEqual(error);
        // Es bleibt höchstens 1 übrig, und der Abschnitt mit der Stufe ist höchstens um seinen Betrag
        // 2 ungenau; genannt wird das Doppelte.
        expect(error).toBeLessThan(6);
    });

    it.each([
        [0.05, 2000],
        [0.124, 36_511.9],
        [0.132, 14_710.1],
    ])('nennen einen kleinen Fehler, wenn der Abfall sanft ist: %d ab %d', (k, a) => {
        const wave = (t: number): number => Math.cos(t) / (1 + Math.exp(k * (t - a)));
        expect(integrateWaves(wave, PI, EVALUATIONS).error).toBeLessThan(1e-6);
    });

    it('nennen auch dann einen ausreichenden Fehler, wenn ein Mittelwert bleibt', async () => {
        const [steepness, position] = [
            fc.constantFrom(4, 8, 12, 20),
            fc.double({ min: 2.5, max: 4.5, noNaN: true }).map((n) => 10 ** n),
        ];
        await fc.assert(
            fc.property(steepness, position, fc.constantFrom(1.5, 2, 3), (n, a, p) => {
                const decay = (t: number): number => (1 + t) ** -p * Math.exp(-((t / a) ** n));
                const wave = (t: number): number => (1 + Math.cos(2 * t)) * decay(t);
                // Von Hand über alle Perioden summiert; jede ist für sich glatt.
                const stops = Array.from({ length: Math.ceil(a / 2) + 1 }, (_, k) => k * PI);
                const exact = integrateAdaptively(wave, stops, Infinity);
                const { value, error } = integrateWaves(wave, PI, EVALUATIONS);
                const tolerance = error + exact.error + 1e-12;
                expect(Math.abs(value - exact.value)).toBeLessThanOrEqual(tolerance);
            }),
            { numRuns: 12 },
        );
    });

    it.each([
        [1000, 1, 0],
        [5000, 3, PI / 2],
        [1000, 8, 1],
    ])('bemerken eine Stufe, nach der sie langsam weiter fallen: ab %d', (a, k, phase) => {
        const wave = (t: number): number => Math.cos(t + phase) * (PI / 2 - Math.atan(k * (t - a)));
        // Partiell integriert, bis auf 1/a² genau: Aus der Stufe wird eine Glocke, deren Fouriertransformierte bekannt ist.
        const start = -Math.sin(phase) * (PI / 2 + Math.atan(k * a));
        const expected = start + PI * Math.exp(-1 / k) * Math.sin(a + phase);
        const { value, error } = integrateWaves(wave, PI, EVALUATIONS);
        expect(Math.abs(value - expected)).toBeLessThanOrEqual(error + 2 / a ** 2);
    });

    it('bemerken eine Stufe auch, wenn dahinter alle Werte fehlen', () => {
        const wave = (t: number): number =>
            t < 216 ? -Math.cos(t) * (1 - Math.tanh(t + PI - 200)) : NaN;
        const expected = (PI * Math.sin(200)) / Math.sinh(PI / 2);
        const { value, error } = integrateWaves(wave, PI, EVALUATIONS);
        expect(Math.abs(value - expected)).toBeLessThanOrEqual(error);
    });

    it('zählen Werte, die weit draußen fehlen, zum Fehler', () => {
        const wave = (t: number): number => (t < 1e4 ? Math.cos(t) / (1 + t * t) : Infinity);
        const estimate = integrateWaves(wave, PI, EVALUATIONS);
        expectHonest(estimate, PI / (2 * Math.E), 1e-6);
        expect(estimate.error).toBeGreaterThan(1e-8);
    });
});

describe('Schwingungen bis ins Unendliche', () => {
    it.each<[string, (t: number) => number, number, number]>([
        ['cos t/(t² + 1)', (t) => Math.cos(t) / (t * t + 1), PI / (2 * Math.E), 1e-12],
        ['sin t/t', (t) => (t === 0 ? 1 : Math.sin(t) / t), PI / 2, 1e-12],
        [
            'e^(−t)·|sin t|',
            (t) => Math.exp(-t) * Math.abs(Math.sin(t)),
            0.5 / Math.tanh(PI / 2),
            1e-13,
        ],
        ['sin²t/t²', (t) => (t === 0 ? 1 : (Math.sin(t) / t) ** 2), PI / 2, 1e-7],
    ])('%s', (_, g, expected, relative) => {
        expectHonest(integrateWaves(g, PI, EVALUATIONS), expected, relative);
    });

    it.each<[string, (t: number) => number, number]>([
        ['sin t²', (t) => Math.sin(t * t), 0.6266570686577501],
        [
            'cos t·cos(√2·t)/(t² + 1)',
            (t) => (Math.cos(t) * Math.cos(Math.SQRT2 * t)) / (t * t + 1),
            (PI / 4) * (Math.exp(1 - Math.SQRT2) + Math.exp(-1 - Math.SQRT2)),
        ],
    ])('gibt bei %s ohne passende Periode keinen genauen Wert vor', (_, g, expected) => {
        const { value, error } = integrateWaves(g, PI, EVALUATIONS);
        expect(error).toBeGreaterThan(1e-9);
        expect(Math.abs(value - expected)).toBeLessThan(2 * error);
    });
});

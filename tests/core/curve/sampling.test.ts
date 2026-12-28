import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spend } from '../../../src/core/budget.ts';
import type { RealFunction } from '../../../src/core/curve/compile.ts';
import {
    chooseHeight,
    extentOf,
    sampleCurve,
    surveyCurve,
    type Curve,
    type Extent,
    type SamplePoint,
    type Viewport,
} from '../../../src/core/curve/sampling.ts';
import { scanBreaks } from '../../../src/core/curve/scan.ts';
import { heightsOf, largestRiseAt, runsForward, shareBeside } from './polyline.ts';

const view = { from: -5, to: 5, low: -5, high: 5 };

/** Kurve, von der nur Stichproben bekannt sind, wie bei `floor` */
const sampled = (value: RealFunction, blur = 0): Curve => ({
    value,
    enclose: null,
    precise: null,
    blur,
});

/** Verschiedene Höhen je zusammenhängendem Stück; ein einzelner Punkt ist nicht zu sehen. */
function piecesOf(points: readonly SamplePoint[]): number[][] {
    const pieces: number[][] = [[]];
    for (const { y } of points) {
        if (y === null) pieces.push([]);
        else pieces.at(-1)?.push(y);
    }
    return pieces.filter(({ length }) => length > 1).map((piece) => [...new Set(piece)]);
}

const heightOf = (curve: Curve, from: number, to: number, marked: number[] = []): Extent => {
    const extent = extentOf(surveyCurve(curve, from, to), marked);
    return chooseHeight(extent === null ? [] : [extent]);
};

describe('Abtastung', () => {
    it('setzt an Krümmungen mehr Punkte als auf Geraden', () => {
        const line = sampleCurve(
            sampled((x) => x),
            view,
        );
        const wave = sampleCurve(
            sampled((x) => 5 * Math.sin(20 * x)),
            view,
        );
        expect(wave.length).toBeGreaterThan(2 * line.length);
        expect(line.map(({ x }) => x)).toEqual(line.map(({ x }) => x).toSorted((a, b) => a - b));
    });

    it('unterbricht an Polen und kürzt weit entfernte Werte', () => {
        const points = sampleCurve(
            sampled((x) => 1 / x),
            view,
            { breaks: [0] },
        );
        expect(points.find(({ x }) => x === 0)?.y).toBeNull();
        expect(Math.max(...heightsOf(points))).toBe(15);
        expect(Math.min(...heightsOf(points))).toBe(-15);
    });

    it('zeichnet bis dicht an den Rand des Definitionsbereichs', () => {
        const points = sampleCurve(sampled(Math.sqrt), view);
        expect(points.find(({ y }) => y !== null)?.x).toBeLessThan(0.001);
    });

    const halfPi = (k: number): number => (k + 0.5) * Math.PI;
    const turns = Array.from({ length: 21 }, (_, index) => index - 10);
    it.each<[string, RealFunction, number, number, number[]]>([
        ['tan(x)', Math.tan, -30, 30, turns.map(halfPi)],
        ['1/sin(x)', (x) => 1 / Math.sin(x), -15, 15, turns.map((k) => k * Math.PI)],
        ['x/(x²−120)', (x) => x / (x * x - 120), -15, 15, [-Math.sqrt(120), Math.sqrt(120)]],
        ['floor(x)', Math.floor, -5, 5, turns],
        ['x mod 2', (x) => x - 2 * Math.floor(x / 2), 0, 4, [2, 4]],
        ['sgn(sin x)', (x) => Math.sign(Math.sin(x)), -15, 15, turns.map((k) => k * Math.PI)],
        ['|x−12.3|/(x−12.3)', (x) => Math.sign(x - 12.3), -15, 15, [12.3]],
    ])('verbindet %s an keiner Stelle, die niemand genannt hat', (_, f, from, to, breaks) => {
        const curve = sampled(f);
        const visible = { from, to, ...heightOf(curve, from, to) };
        const points = sampleCurve(curve, visible);
        const inside = breaks.filter((x) => x > from && x <= to);
        expect(largestRiseAt(points, inside)).toBeLessThan(0.05 * (visible.high - visible.low));
        expect(shareBeside(points, f, visible)).toBeLessThan(0.002);
        expect(runsForward(points)).toBe(true);
    });

    it.each<[string, RealFunction]>([
        ['arctan(10⁶x)', (x) => Math.atan(1e6 * x)],
        ['tanh(10⁵(x−0.3))', (x) => Math.tanh(1e5 * (x - 0.3))],
        ['√|x|', (x) => Math.sqrt(Math.abs(x))],
        ['∛x', Math.cbrt],
        ['e^(50x)', (x) => Math.exp(50 * x)],
    ])('zerreißt das steile, aber stetige %s nicht', (_, f) => {
        const curve = sampled(f);
        const points = sampleCurve(curve, { from: -1, to: 1, ...heightOf(curve, -1, 1) });
        expect(points.every(({ y }) => y !== null)).toBe(true);
    });

    it('hält Rundungsreste nicht für Sprünge', () => {
        const expanded = (x: number): number =>
            x ** 6 - 6 * x ** 5 + 15 * x ** 4 - 20 * x ** 3 + 15 * x ** 2 - 6 * x + 1;
        const visible = { from: 0.99, to: 1.01, low: 0, high: 1e-12 };
        const points = sampleCurve(sampled(expanded), visible);
        const share = points.filter(({ y }) => y === null).length / points.length;
        expect(share).toBeLessThan(0.02);
    });

    it('führt an Rändern mit unendlichem Grenzwert aus dem Bild hinaus', () => {
        for (const [f, low, isAbove] of [
            [Math.log, -30, false],
            [Math.log, -3000, false],
            [(x: number) => Math.log(x - 1), -50, false],
            [(x: number) => 1 / Math.sqrt(x), -10, true],
        ] as const) {
            const visible = { from: 0, to: 10, low, high: isAbove ? 1e6 : 3 };
            const heights = heightsOf(sampleCurve(sampled(f), visible));
            if (isAbove) expect(Math.max(...heights)).toBeGreaterThan(visible.high);
            else expect(Math.min(...heights)).toBeLessThan(visible.low);
        }
        // Ein endlicher Rand bekommt keinen Strich nach unten.
        const root = sampleCurve(sampled(Math.sqrt), { from: -1, to: 1, low: -5, high: 5 });
        expect(Math.min(...heightsOf(root))).toBeGreaterThanOrEqual(0);
    });

    it.each([3, 8, 20, 1000])('führt %d Bildhöhen unter dem ersten Bild noch hinaus', (count) => {
        // Hier liegt die Kurve überall über dem Bild, bis sie dicht am Rand hindurchläuft.
        for (const [f, sign] of [
            [Math.log, -1],
            [(x: number) => Math.log(Math.log(x)), -1],
            [(x: number) => x ** -0.1, 1],
            [(x: number) => 1 / Math.sqrt(x), 1],
        ] as const) {
            const { low, high } = heightOf(sampled(f), 0, 10);
            const shift = sign * count * (high - low);
            const visible = { from: 0, to: 10, low: low + shift, high: high + shift };
            const heights = heightsOf(sampleCurve(sampled(f), visible));
            expect(Math.max(...heights)).toBeGreaterThan(visible.high);
            expect(Math.min(...heights)).toBeLessThan(visible.low);
        }
    });

    describe('Differenzenquotient', () => {
        const kink = 0.31;
        /** Ableitung von max(x − 0.31; 0), wie sie der Quotient mit Schrittweite 10⁻⁵ liefert */
        const ramp = (x: number): number => Math.min(1, Math.max(0, (x - kink) / 2e-5 + 0.5));

        it.each([20, 6, 1, 0.1, 0.01])('zeigt den Knick auf der Breite %d als Lücke', (width) => {
            // Je nach Lage trifft eine Stützstelle die verschmierte Zone oder nicht.
            for (const share of [0.5, 0.29, 0.6137, 1 / 3]) {
                const from = kink - share * width;
                const visible = { from, to: from + width, low: -1, high: 2 };
                // Die Diskussion kennt den Knick gar nicht, genau oder nur gerundet.
                for (const breaks of [[], [kink], [kink + 3e-5], [kink - 3e-5]]) {
                    const points = sampleCurve(sampled(ramp, 4e-5), visible, { breaks });
                    expect(runsForward(points)).toBe(true);
                    // Links ist die Steigung 0, rechts 1, und dazwischen reißt die Linie ab.
                    expect(piecesOf(points)).toEqual([[0], [1]]);
                }
            }
        });

        it('hält denselben Verlauf ohne Schrittweite für ein steiles Stück', () => {
            const wide = { from: -3, to: 3, low: -1, high: 2 };
            expect(sampleCurve(sampled(ramp), wide).every(({ y }) => y !== null)).toBe(true);
        });

        it('erfindet in winzigen Ausschnitten keinen Sprung', () => {
            const from = 1 + 1e-9;
            const visible = { from, to: from + 1e-6, low: 2, high: 2 + 1e-6 };
            const points = sampleCurve(
                sampled((x) => 2 * x, 4e-5),
                visible,
            );
            expect(points.every(({ y }) => y !== null)).toBe(true);
        });

        it('zieht keinen Strich zu einer Spitze, die nur der Quotient hat', () => {
            const spike = (x: number): number => (Math.abs(x - kink) < 1e-5 ? 50_000 : 0);
            const curve = sampled(spike, 4e-5);
            const points = sampleCurve(curve, { from: kink - 1, to: kink + 1, low: -1, high: 1 });
            expect(Math.max(...heightsOf(points))).toBe(0);
            expect(heightOf(curve, kink - 1, kink + 1).high).toBeLessThan(2);
        });
    });

    it('findet ohne Einschließungen Spitzen, die viel schmaler als eine Stützstelle sind', () => {
        const f = (x: number): number => Math.max(Math.sqrt(7 * x + 1), Math.tan(100 * x + 1));
        const visible = { from: -3, to: 3, low: -1.2, high: 18.8 };
        expect(shareBeside(sampleCurve(sampled(f), visible), f, visible)).toBeLessThan(0.005);
    });

    it('bleibt bei schnellen Schwingungen im Rahmen und füllt das Band', () => {
        const visible = { from: -10, to: 10, low: -1.1, high: 1.1 };
        const f = (x: number): number => Math.sin(1e6 * x);
        const points = sampleCurve(sampled(f), visible);
        expect(points.length).toBeLessThan(10_000);
        for (let column = -10; column < 10; column += 1) {
            const inside = points.filter(({ x }) => x >= column && x < column + 1);
            expect(Math.max(...heightsOf(inside))).toBeGreaterThan(0.99);
            expect(Math.min(...heightsOf(inside))).toBeLessThan(-0.99);
        }
    });

    it('zeichnet jede Schwingung mit ihrer wahren Frequenz', async () => {
        const frequency = fc.oneof(
            fc.integer({ min: 1, max: 200 }),
            fc.integer({ min: 1, max: 100 }).map((k) => k * Math.PI),
            fc.double({ min: 0.1, max: 400, noNaN: true }),
        );
        await fc.assert(
            fc.property(frequency, fc.boolean(), (k, isSine) => {
                const f = (x: number): number => (isSine ? Math.sin(k * x) : Math.cos(k * x));
                const visible = { from: -10, to: 10, low: -1.14, high: 1.14 };
                const points = sampleCurve(sampled(f), visible);
                expect(shareBeside(points, f, visible, 1500)).toBeLessThan(0.03);
            }),
            { numRuns: 60, seed: 7 },
        );
    });
});

describe('Aufwand', () => {
    /** Zählt die schnellen und die genauen Auswertungen. */
    const counting = (
        curve: Curve,
    ): { curve: Curve; counts: { rough: number; precise: number } } => {
        const counts = { rough: 0, precise: 0 };
        const { value, precise } = curve;
        const counted: Curve = {
            ...curve,
            value: (x) => {
                counts.rough += 1;
                return value(x);
            },
            precise: precise && {
                ...precise,
                value: (x) => {
                    counts.precise += 1;
                    return precise.value(x);
                },
            },
        };
        return { curve: counted, counts };
    };
    const wave = { from: -10, to: 10, low: -1.1, high: 1.1 };
    const UNKNOWN = { low: -Infinity, high: Infinity };

    it('bleibt auch bei Schwingungen begrenzt, die kein Bild auflöst', () => {
        for (const f of [
            (x: number) => Math.sin(1e6 * x),
            (x: number) => Math.sin(Math.exp(3 * x)),
            (x: number) => Math.tan(1e5 * x),
        ]) {
            const { curve, counts } = counting(sampled(f));
            sampleCurve(curve, wave);
            expect(counts.rough).toBeLessThan(250_000);
        }
    });

    it('rechnet nur dort genau, wo es das Bild verbessert', () => {
        // Rechts der Null sind die Werte auf ±noise unsicher; die Schwingung füllt dort ein Band.
        const unsure = (f: RealFunction, noise: number): Curve => ({
            value: (x) => f(x) + (x > 0 ? noise * Math.sin(1e9 * x) : 0),
            enclose: () => ({ low: -1, high: 1 }),
            precise: {
                value: f,
                cost: 50,
                boundsAt: (x) => {
                    const reach = x > 0 ? noise : 0;
                    return { low: f(x) - reach, high: f(x) + reach };
                },
            },
            blur: 0,
        });
        const dense = counting(unsure((x) => Math.sin(1e6 * x), 0.5));
        sampleCurve(dense.curve, wave);
        expect(dense.counts.precise).toBeLessThan(200);
        const smooth = counting(unsure(Math.sin, 0.5));
        const points = sampleCurve(smooth.curve, wave);
        expect(smooth.counts.precise).toBeGreaterThan(400);
        expect(smooth.counts.precise).toBeLessThan(5000);
        expect(shareBeside(points, Math.sin, wave)).toBe(0);
    });

    it('zeichnet ohne genaue Werte gröber, aber ohne erfundene Lücken', () => {
        const logistic = (x: number): number => 1 / (1 + Math.exp(-x));
        const overflowing = (cost: number): Curve => ({
            // Die Gleitkommarechnung scheitert rechts der Null an ihren Zwischenwerten.
            value: (x) => (x > 0 ? Infinity : logistic(x)),
            enclose: () => null,
            precise: {
                value: logistic,
                cost,
                boundsAt: (x) => (x > 0 ? UNKNOWN : { low: logistic(x), high: logistic(x) }),
            },
            blur: 0,
        });
        const visible = { from: -10, to: 10, low: 0, high: 1.1 };
        for (const cost of [50, 2000]) {
            const { curve, counts } = counting(overflowing(cost));
            const points = sampleCurve(curve, visible);
            expect(counts.precise * cost).toBeLessThan(300_000);
            expect(points.every(({ y }) => y !== null)).toBe(true);
            expect(shareBeside(points, logistic, visible)).toBeLessThan(0.01);
        }
    });

    it('rechnet den wirklichen Aufwand ab, auch wenn er weit unterschätzt ist', () => {
        const { curve, counts } = counting({
            value: () => Infinity,
            enclose: () => null,
            precise: {
                value: (x) => {
                    spend(10_000);
                    return Math.sin(x);
                },
                cost: 50,
                boundsAt: () => UNKNOWN,
            },
            blur: 0,
        });
        sampleCurve(curve, wave);
        expect(counts.precise).toBeLessThan(30);
    });

    it('kommt während einer Bewegung mit einem Bruchteil aus', () => {
        const { curve, counts } = counting({
            value: () => Infinity,
            enclose: () => null,
            precise: { value: (x) => Math.sin(20 * x), cost: 100, boundsAt: () => UNKNOWN },
            blur: 0,
        });
        sampleCurve(curve, wave, { effort: 0.2 });
        expect(counts.precise).toBeLessThan(600);
    });
});

describe('Suche mit Einschließungen', () => {
    /** Glocke um 0.3 mit wählbarer Schärfe und ihrer genauen Einschließung */
    const bell = (sharpness: number): Curve => {
        const value = (x: number): number => Math.exp(-sharpness * (x - 0.3) ** 2);
        return {
            value,
            enclose: (from, to) => {
                const nearest = Math.min(Math.max(0.3, from), to);
                return { low: Math.min(value(from), value(to)), high: value(nearest) };
            },
            precise: null,
            blur: 0,
        };
    };

    it.each([1e4, 1e6, 1e10, 1e14])('übersieht keine Spitze der Schärfe %d', (sharpness) => {
        const curve = bell(sharpness);
        expect(heightOf(curve, -10, 10).high).toBeCloseTo(1, 1);
        const visible = { from: -10, to: 10, low: 0, high: 1 };
        const points = sampleCurve(curve, visible);
        expect(Math.max(...heightsOf(points))).toBeGreaterThan(0.95);
        // Ohne Einschließung wäre sie nicht zu sehen.
        const blind = sampleCurve({ ...curve, enclose: null }, visible);
        if (sharpness >= 1e10) expect(Math.max(...heightsOf(blind))).toBeLessThan(0.01);
    });

    it('findet auch winzige Stücke des Definitionsbereichs', () => {
        for (const radius of [1e-3, 1e-5, 1e-8]) {
            for (const middle of [-7.123, 0.0131, 4.6789]) {
                const curve: Curve = {
                    value: (x) => (Math.abs(x - middle) <= radius ? 1 : NaN),
                    enclose: (from, to) =>
                        to < middle - radius || from > middle + radius ? 'undefined' : null,
                    precise: null,
                    blur: 0,
                };
                const isFound = surveyCurve(curve, -10, 10).samples.some(({ y }) => y === 1);
                expect(isFound, `${radius} um ${middle}`).toBe(true);
            }
        }
    });

    it('sagt, wo die Funktion beweisbar nirgends reell ist', () => {
        const nowhere: Curve = {
            value: () => NaN,
            enclose: () => 'undefined',
            precise: null,
            blur: 0,
        };
        expect(surveyCurve(nowhere, 0, 1).isNowhereReal).toBe(true);
        expect(surveyCurve({ ...nowhere, enclose: () => null }, 0, 1).isNowhereReal).toBe(false);
        expect(surveyCurve({ ...nowhere, enclose: null }, 0, 1).isNowhereReal).toBe(false);
        expect(sampleCurve(nowhere, view).every(({ y }) => y === null)).toBe(true);
    });

    it('schließt nichts aus Stellen, an denen der Wert offen blieb', () => {
        const isKnown = (x: number): boolean => x > 0.4 && x < 0.6;
        const curve = (known: (x: number) => boolean): Curve => ({
            value: () => Infinity,
            enclose: (from, to) => (known(from) && known(to) ? 'undefined' : { low: -1, high: 1 }),
            precise: {
                value: (x) => (known(x) ? NaN : null),
                cost: 1,
                boundsAt: () => ({ low: -Infinity, high: Infinity }),
            },
            blur: 0,
        });
        const open = surveyCurve(
            curve(() => false),
            0,
            1,
        );
        expect(open.samples).toEqual([]);
        expect(open.isNowhereReal).toBe(false);
        const partly = surveyCurve(curve(isKnown), 0, 1);
        expect(partly.samples.length).toBeGreaterThan(0);
        expect(partly.isNowhereReal).toBe(false);
        expect(
            surveyCurve(
                curve(() => true),
                0,
                1,
            ).isNowhereReal,
        ).toBe(true);
    });
});

describe('sichtbarer Wertebereich', () => {
    it('lässt sich von Polen nicht verzerren', () => {
        for (const f of [(x: number) => 1 / x, Math.tan, (x: number) => 1 / (x * x)]) {
            const { low, high } = heightOf(sampled(f), -5, 5);
            expect(high).toBeLessThan(25);
            expect(low).toBeGreaterThan(-25);
        }
    });

    it('enthält die x-Achse und besondere Punkte', () => {
        expect(chooseHeight([{ low: 3, high: 5 }])).toEqual({ low: 0, high: 5 });
        expect(
            heightOf(
                sampled(() => 1),
                0,
                1,
                [1.5],
            ).high,
        ).toBe(1.5);
        expect(chooseHeight([])).toEqual({ low: -1, high: 1 });
        expect(
            heightOf(
                sampled(() => 0),
                0,
                1,
            ),
        ).toEqual({ low: -1, high: 1 });
        // Neben einem Pol zählen besondere Punkte nur in der Nähe der übrigen Werte.
        const pole = sampled((x) => 1 / x);
        expect(heightOf(pole, 0, 10, [30]).high).toBeGreaterThanOrEqual(30);
        expect(heightOf(pole, 0, 10, [1e6]).high).toBeLessThan(100);
    });

    it.each<[string, RealFunction, number, number, number, number]>([
        ['1/(1+100x²)', (x) => 1 / (1 + 100 * x * x), -10, 10, 0, 1],
        ['1/(x²+0.01)', (x) => 1 / (x * x + 0.01), -10, 10, 0, 100],
        ['e^(−x²)', (x) => Math.exp(-x * x), -50, 50, 0, 1],
        ['x·e^(−x)', (x) => x * Math.exp(-x), 0, 100, 0, Math.exp(-1)],
        ['e^(−x)', (x) => Math.exp(-x), 0, 100, 0, 1],
        ['sin(x)/x', (x) => Math.sin(x) / x, -50, 50, -0.21723, 1],
        ['floor(x)', Math.floor, -5, 5, -5, 5],
        ['sin(30πx)', (x) => Math.sin(30 * Math.PI * x), -10, 10, -1, 1],
        ['cos(100πx)', (x) => Math.cos(100 * Math.PI * x), -6, 6, -1, 1],
    ])('zeigt das beschränkte %s ganz', (_, f, from, to, lowest, highest) => {
        const { low, high } = heightOf(sampled(f), from, to);
        const size = highest - lowest;
        expect(Math.abs(low - lowest)).toBeLessThan(0.01 * size);
        expect(Math.abs(high - highest)).toBeLessThan(0.01 * size);
    });

    it('erkennt Pole auch weit draußen, wo nur wenige Zahlen dazwischen liegen', () => {
        const { low, high } = heightOf(sampled(Math.tan), 1e9, 1e9 + 10);
        expect(high - low).toBeLessThan(100);
    });

    it('kommt mit Werten über dem Zahlenbereich zurecht', () => {
        const huge = surveyCurve(
            sampled(() => Infinity),
            0,
            1,
        );
        expect(huge.highest).toBeNull();
        expect(extentOf(huge)).toBeNull();
        const { high } = heightOf(
            sampled((x) => Math.exp(x * x)),
            -40,
            40,
        );
        expect(Number.isFinite(high)).toBe(true);
        // Knapp unter der Grenze des Zahlenbereichs endet nur die Rechnung.
        const edge = heightOf(
            sampled((x) => (x < 0 && -1 / x < 709.7 ? Math.exp(-1 / x) : NaN)),
            -4,
            4,
        );
        expect(edge.high).toBeLessThan(1e300);
    });
});

describe('numerische Suche', () => {
    const interval = { from: -5, to: 5 };

    it('findet Sprünge und Ränder, aber keine in glatten Kurven', () => {
        expect(scanBreaks(Math.floor, interval).breaks).toEqual([-4, -3, -2, -1, 0, 1, 2, 3, 4, 5]);
        expect(scanBreaks((x) => Math.log(x), interval).breaks).toEqual([0]);
        for (const f of [Math.sin, Math.exp, (x: number) => x ** 4, (x: number) => Math.abs(x)]) {
            expect(scanBreaks(f, interval).breaks).toEqual([]);
        }
    });
});

/** Ausschnitte wie nach langem Zoomen und Verschieben */
describe('ungewöhnliche Ausschnitte', () => {
    it.each<[string, Viewport]>([
        ['weit draußen', { from: 1e13, to: 1e13 + 10, low: -1.1, high: 1.1 }],
        ['winzig', { from: 1, to: 1 + 1e-9, low: Math.sin(1), high: Math.sin(1 + 1e-9) }],
        ['riesig', { from: -1e300, to: 1e300, low: -1.1, high: 1.1 }],
        ['flach', { from: -1, to: 1, low: -1e-30, high: 1e-30 }],
    ])('liefert %s geordnete Stellen und endliche Werte', (_, visible) => {
        const points = sampleCurve(sampled(Math.sin), visible);
        const places = points.map(({ x }) => x);
        expect(places).toEqual(places.toSorted((a, b) => a - b));
        expect(places.at(0)).toBe(visible.from);
        expect(places.at(-1)).toBe(visible.to);
        expect(heightsOf(points).every(Number.isFinite)).toBe(true);
    });
});

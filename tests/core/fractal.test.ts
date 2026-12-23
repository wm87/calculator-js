import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    computeRows,
    escapeTime,
    FRACTAL_NAMES,
    FRACTALS,
    INSIDE,
    isFractalName,
    iterationsFor,
    magnification,
    MIN_SPAN,
    pan,
    PLACES,
    pointAt,
    zoomAt,
    type FractalName,
    type Scene,
} from '../../src/core/fractal.ts';

const SIZE = { width: 40, height: 30 };

function scene(fractal: FractalName, overrides: Partial<Scene> = {}): Scene {
    return {
        fractal,
        region: FRACTALS[fractal].home,
        seed: { re: 0, im: 0 },
        iterations: 500,
        ...overrides,
    };
}

describe('escapeTime', () => {
    it.each([
        [0, 0],
        [-1, 0],
        [0.25, 0],
        [-2, 0],
        [0, 1],
        [-1.755, 0],
        [-0.12, 0.75],
    ])('zählt %d + %di zur Mandelbrot-Menge', (re, im) => {
        expect(escapeTime(scene('mandelbrot'), re, im)).toBe(INSIDE);
    });

    it.each([
        [0.3, 0],
        [-2.01, 0],
        [0.5, 0.5],
        [1, 1],
    ])('lässt %d + %di entkommen', (re, im) => {
        expect(escapeTime(scene('mandelbrot'), re, im)).toBeGreaterThanOrEqual(0);
    });

    it('steigt zum Rand hin stufenlos an', () => {
        const times = [0.4, 0.35, 0.3, 0.27].map((re) => escapeTime(scene('mandelbrot'), re, 0));
        expect(times).toEqual([...times].sort((a, b) => a - b));
        const near = escapeTime(scene('mandelbrot'), 0.4, 0);
        expect(Math.abs(escapeTime(scene('mandelbrot'), 0.4001, 0) - near)).toBeLessThan(0.01);
    });

    it('ergibt für c = 0 als Julia-Menge die Einheitskreisscheibe', async () => {
        await fc.assert(
            fc.property(
                fc.double({ min: 0, max: 2, noNaN: true }),
                fc.double({ min: 0, max: 2 * Math.PI, noNaN: true }),
                (radius, angle) => {
                    fc.pre(Math.abs(radius - 1) > 0.05);
                    const time = escapeTime(
                        scene('julia'),
                        radius * Math.cos(angle),
                        radius * Math.sin(angle),
                    );
                    expect(time === INSIDE).toBe(radius < 1);
                },
            ),
        );
    });

    it('stimmt auf der reellen Achse für alle Varianten überein', () => {
        for (const re of [-1.9, -1.3, -0.5, 0.2, 0.4, 1]) {
            const expected = escapeTime(scene('mandelbrot'), re, 0);
            expect(escapeTime(scene('burningShip'), re, 0)).toBe(expected);
            expect(escapeTime(scene('tricorn'), re, 0)).toBe(expected);
        }
    });

    it('zeigt die dreizählige Symmetrie des Tricorns', () => {
        const [re, im] = [-1.1, 0.35];
        const [cos, sin] = [Math.cos((2 * Math.PI) / 3), Math.sin((2 * Math.PI) / 3)];
        expect(escapeTime(scene('tricorn'), re * cos - im * sin, re * sin + im * cos)).toBeCloseTo(
            escapeTime(scene('tricorn'), re, im),
            6,
        );
    });
});

describe('computeRows', () => {
    it.each(FRACTAL_NAMES)('berechnet %s in beliebigen Zeilenblöcken gleich', (fractal) => {
        const whole = computeRows(scene(fractal), SIZE, 0, SIZE.height);
        const parts = [
            ...computeRows(scene(fractal), SIZE, 0, 7),
            ...computeRows(scene(fractal), SIZE, 7, SIZE.height),
        ];
        expect([...whole]).toEqual(parts);
        expect(whole).toContain(INSIDE);
        expect(whole.some((value) => value > 0)).toBe(true);
    });

    it('ist für die Mandelbrot-Menge spiegelsymmetrisch', () => {
        const values = computeRows(scene('mandelbrot'), SIZE, 0, SIZE.height);
        const row = (index: number) => [
            ...values.subarray(index * SIZE.width, (index + 1) * SIZE.width),
        ];
        expect(row(4)).toEqual(row(SIZE.height - 5));
    });
});

describe('Ausschnitt', () => {
    const region = fc.record({
        re: fc.double({ min: -2, max: 2, noNaN: true }),
        im: fc.double({ min: -2, max: 2, noNaN: true }),
        // Klein genug, dass die Begrenzung des Mittelpunkts nicht eingreift.
        span: fc.double({ min: 1e-6, max: 1, noNaN: true }),
    });

    it('hält beim Zoomen den Punkt unter dem Zeiger fest', async () => {
        await fc.assert(
            fc.property(
                region,
                fc.integer({ min: 0, max: 40 }),
                fc.integer({ min: 0, max: 30 }),
                fc.double({ min: 0.5, max: 4, noNaN: true }),
                (start, x, y, factor) => {
                    const before = pointAt(start, SIZE, x, y);
                    const after = pointAt(zoomAt(start, SIZE, x, y, factor), SIZE, x, y);
                    expect(after.re).toBeCloseTo(before.re, 12);
                    expect(after.im).toBeCloseTo(before.im, 12);
                },
            ),
        );
    });

    it('folgt beim Verschieben dem Zeiger', () => {
        const start = FRACTALS.mandelbrot.home;
        const grabbed = pointAt(start, SIZE, 10, 10);
        const moved = pointAt(pan(start, SIZE, 5, -3), SIZE, 15, 7);
        expect(moved.re).toBeCloseTo(grabbed.re, 12);
        expect(moved.im).toBeCloseTo(grabbed.im, 12);
    });

    it('bleibt in den darstellbaren Grenzen', () => {
        const start = FRACTALS.mandelbrot.home;
        expect(zoomAt(start, SIZE, 0, 0, 1e30).span).toBe(MIN_SPAN);
        expect(zoomAt(start, SIZE, 0, 0, 1e-30).span).toBe(16);
        expect(pan(start, SIZE, 1e9, 1e9)).toMatchObject({ re: -4, im: 4 });
    });

    it('erhöht die Iterationen mit Tiefe und Detailgrad', () => {
        const home = FRACTALS.mandelbrot.home;
        const deep = { ...home, span: home.span / 1024 };
        expect(magnification('mandelbrot', deep)).toBe(1024);
        expect(iterationsFor('mandelbrot', home, 1)).toBe(200);
        expect(iterationsFor('mandelbrot', deep, 1)).toBe(1200);
        expect(iterationsFor('mandelbrot', deep, 2)).toBe(2400);
        expect(iterationsFor('mandelbrot', { ...home, span: MIN_SPAN }, 100)).toBe(20_000);
    });
});

describe('PLACES', () => {
    it.each(PLACES)('$label zeigt Struktur statt einer Fläche', ({ fractal, region, seed }) => {
        const values = computeRows(
            scene(fractal, {
                region,
                iterations: iterationsFor(fractal, region, 1),
                ...(seed && { seed }),
            }),
            SIZE,
            0,
            SIZE.height,
        );
        expect(new Set(values).size).toBeGreaterThan(200);
    });

    it('kennt nur definierte Fraktale', () => {
        expect(isFractalName('julia')).toBe(true);
        expect(isFractalName('toString')).toBe(false);
    });
});

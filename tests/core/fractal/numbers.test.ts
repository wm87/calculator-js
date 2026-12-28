import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    bitLength,
    exactDecimals,
    formatFixed,
    parseDecimal,
    parseFixed,
    toDouble,
    toFixed,
} from '../../../src/core/fractal/fixed.ts';
import { FRACTAL_NAMES, type FractalName } from '../../../src/core/fractal/kinds.ts';
import {
    createRegion,
    decimalsFor,
    homeOf,
    interpolate,
    magnification,
    MIN_SPAN,
    pan,
    pixelSize,
    pointAt,
    positionOf,
    spanOf,
    writePoint,
    writeZoom,
    zoomAt,
} from '../../../src/core/fractal/region.ts';

const SIZE = { width: 40, height: 30 };
const DEEP = parseFixed('-0.743643887037158704752191506114774') ?? 0n;

describe('Festkommazahlen', () => {
    it('geben jede Gleitkommazahl unverändert zurück', async () => {
        await fc.assert(
            fc.property(fc.double({ min: -4, max: 4, noNaN: true }), (value) => {
                fc.pre(value === 0 || Math.abs(value) > 1e-300);
                expect(toDouble(toFixed(value))).toBe(value === 0 ? 0 : value);
            }),
        );
        expect(toDouble(toFixed(1e-290))).toBe(1e-290);
        expect(toFixed(Infinity)).toBe(0n);
    });

    it.each([
        ['0', '0'],
        ['-0.5', '-0.5'],
        ['−0,75', '-0.75'],
        ['1.25e-3', '0.00125'],
        ['2e1', '20'],
        ['.5', '0.5'],
        ['-0.743643887037158704752191506114774', '-0.743643887037158704752191506114774'],
        ['-1e-60', '0'],
        ['1e-400', '0'],
        // Niemand rechnet hier 10^999999999 aus.
        ['1e-999999999', '0'],
        ['0e999999999', '0'],
        ['−1e60', `-1${'0'.repeat(60)}`],
    ])('liest %s als %s', (source, expected) => {
        const value = parseFixed(source);
        expect(value === null ? null : formatFixed(value, 40)).toBe(expected);
    });

    it.each([
        ...['', '.', 'x', '1.2.3', '1e', '--1', '1e99999'],
        // Mit solchen Zahlen liefe eine Bahn aus dem Bereich der Gleitkommazahlen.
        ...['1e61', '-1.01e60', '1e400', '1e999999999'],
    ])('lehnt „%s“ ab', (source) => {
        expect(parseFixed(source)).toBeNull();
    });

    it.each([
        ['1 000', 1000],
        ['1.234E30', 1.234e30],
        ['−2,5', -2.5],
        [' 50 ', 50],
        ['1e999', Infinity],
        ['0x10', null],
        ['0b11', null],
        ['Infinity', null],
        ['', null],
    ])('lesen „%s“ als Gleitkommazahl %s', (source, expected) => {
        expect(parseDecimal(source)).toBe(expected);
    });

    it('kennen ihre kürzeste genaue Schreibweise', async () => {
        await fc.assert(
            fc.property(fc.integer(), fc.integer({ min: 0, max: 60 }), (digits, decimals) => {
                const value = parseFixed(`${digits}e-${decimals}`) ?? 0n;
                const shortest = exactDecimals(value);
                expect(shortest).toBeLessThanOrEqual(decimals);
                expect(parseFixed(formatFixed(value, shortest))).toBe(value);
                if (shortest > 0) {
                    expect(parseFixed(formatFixed(value, shortest - 1))).not.toBe(value);
                }
            }),
        );
        // −0.8 als Gleitkommazahl ist nicht −0.8.
        expect(exactDecimals(toFixed(-0.8))).toBeGreaterThan(40);
        expect(exactDecimals(1n)).toBeLessThanOrEqual(328);
        expect(parseFixed(formatFixed(12_345_678_901n, exactDecimals(12_345_678_901n)))).toBe(
            12_345_678_901n,
        );
    });

    it('rundet beim Schreiben und zählt Bits', () => {
        expect(formatFixed(toFixed(0.999), 2)).toBe('1');
        expect(formatFixed(toFixed(-0.125), 2)).toBe('-0.13');
        expect(formatFixed(toFixed(12.5), 0)).toBe('13');
        expect([1n, 2n, 255n, 256n, 1n << 100n].map(bitLength)).toEqual([1, 2, 8, 9, 101]);
    });
});

describe('Ausschnitt', () => {
    it('hält beim Zoomen den Punkt unter dem Zeiger fest, auch in großer Tiefe', async () => {
        await fc.assert(
            fc.property(
                fc.integer({ min: 0, max: 200 }),
                fc.integer({ min: 0, max: 40 }),
                fc.integer({ min: 0, max: 30 }),
                fc.double({ min: 0.5, max: 4, noNaN: true }),
                (depth, x, y, factor) => {
                    const start = { re: DEEP, im: toFixed(0.1), span: 10 ** -depth };
                    const after = zoomAt(start, SIZE, x, y, factor);
                    const position = positionOf(after, SIZE, pointAt(start, SIZE, x, y));
                    expect(position.x).toBeCloseTo(x, 6);
                    expect(position.y).toBeCloseTo(y, 6);
                },
            ),
        );
    });

    it('folgt beim Verschieben dem Zeiger', () => {
        const start = homeOf('mandelbrot');
        const moved = positionOf(pan(start, SIZE, 5, -3), SIZE, pointAt(start, SIZE, 10, 10));
        expect(moved.x).toBeCloseTo(15, 9);
        expect(moved.y).toBeCloseTo(7, 9);
    });

    it('bleibt in den darstellbaren Grenzen', () => {
        const start = homeOf('mandelbrot');
        expect(zoomAt(start, SIZE, 0, 0, 1e300).span).toBe(MIN_SPAN);
        expect(zoomAt(start, SIZE, 0, 0, 1e-30).span).toBe(16);
        const far = pan(start, SIZE, 1e9, 1e9);
        expect([toDouble(far.re), toDouble(far.im)]).toEqual([-4, 4]);
        expect(magnification('mandelbrot', { ...start, span: start.span / 1024 })).toBe(1024);
        expect(spanOf('mandelbrot', 1024)).toBe(start.span / 1024);
        expect(pixelSize(start, SIZE)).toBeCloseTo(2.8 / 30, 12);
    });

    it('schreibt Punkte mit so vielen Stellen wie nötig', () => {
        const point = { re: DEEP, im: -toFixed(0.25) };
        expect(writePoint(point, decimalsFor(1))).toBe('−0.7436 − 0.25i');
        expect(writePoint(point, decimalsFor(1e-20))).toBe('−0.743643887037158704752192 − 0.25i');
        expect(writePoint({ re: 0n, im: 0n }, 4)).toBe('0 + 0i');
        expect([1, 2.718, 650e6, 1.3e28].map(writeZoom)).toEqual([
            '1×',
            '2.72×',
            '650\u00a0Mio.×',
            '1.3·10²⁸×',
        ]);
    });

    it.each([
        // Der Punkt ist überall das Dezimalzeichen und trennt deshalb keine Tausender.
        [9999, '10000×'],
        [12_345, '12300×'],
        [123_456, '123000×'],
        [999_499, '999000×'],
        [999_500, '1\u00a0Mio.×'],
    ])('schreibt die Vergrößerung %d als %s', (zoom, expected) => {
        expect(writeZoom(zoom)).toBe(expected);
    });

    it.each([
        ['-1e-9', '−1.0315 + 0i'],
        ['1e-9', '−1.0315 + 0i'],
        ['-2e-5', '−1.0315 − 0.00002i'],
        ['-4e-6', '−1.0315 + 0i'],
    ])('schreibt den Imaginärteil %s mit dem Vorzeichen, das er gerundet hat', (im, expected) => {
        const point = { re: toFixed(-1.0315), im: parseFixed(im) ?? 0n };
        expect(writePoint(point, 5)).toBe(expected);
    });

    it('fährt ohne Sprung vom einen zum anderen Ausschnitt und zurück', () => {
        const from = homeOf('mandelbrot');
        const to = createRegion({ re: DEEP, im: toFixed(0.1318) }, 1e-30);
        for (const [start, end] of [
            [from, to],
            [to, from],
        ] as const) {
            expect(interpolate(start, end, 1)).toBe(end);
            const first = interpolate(start, end, 0);
            expect(first.span / start.span).toBeCloseTo(1, 12);
            expect(Math.abs(toDouble(first.re - start.re)) / start.span).toBeLessThan(1e-6);
            let previous = first;
            for (let step = 1; step <= 100; step += 1) {
                const next = interpolate(start, end, step / 100);
                const larger = Math.max(previous.span, next.span);
                const jump = Math.abs(toDouble(next.re - previous.re)) / larger;
                expect(jump).toBeLessThan(0.6);
                previous = next;
            }
        }
    });

    it.each([1e-30, 1e-120, 1e-240])('führt das Ziel ohne Sprung in die Mitte, bis %d', (span) => {
        const [from, frames] = [homeOf('mandelbrot'), 300];
        const to = createRegion({ re: DEEP, im: toFixed(0.1318) }, span);
        for (const [start, end] of [
            [from, to],
            [to, from],
        ] as const) {
            let previous: number | null = null;
            for (let frame = 0; frame < frames; frame += 1) {
                const view = interpolate(start, end, frame / frames);
                const { x } = positionOf(view, SIZE, to);
                // Der Abstand zur Mitte ändert sich gleichmäßig, je Bild um 1/300 des Anfangs.
                if (previous !== null) expect(Math.abs(x - previous)).toBeLessThan(0.02);
                previous = x;
            }
        }
    });

    it.each(FRACTAL_NAMES)('zeigt %s in der Übersicht', (name) => {
        expect(homeOf(name).span).toBeGreaterThan(2);
    });

    it.each<[FractalName, number, number]>([
        // 0 → −2 → 2 → 2 und im Tricorn 0 → c → −c → −c für c = 1 ± √3·i
        ['mandelbrot', -2, 0],
        ['burningShip', -2, 0],
        ['tricorn', -2, 0],
        ['tricorn', 1, Math.sqrt(3)],
        ['tricorn', 1, -Math.sqrt(3)],
        // Äußerste Punkte aus der Fluchtzeit, auf drei Stellen
        ['mandelbrot', 0.47, 0.35],
        ['burningShip', 1.109, 0.5],
        ['burningShip', -0.45, 1.691],
        ['multibrot3', 0, 1.323],
        ['multibrot4', -1.257, 0],
        // Abstoßender Fixpunkt (1 + √5)/2 für c = −1, die Spitze der Julia-Menge
        ['julia', (1 + Math.sqrt(5)) / 2, 0],
        ['tricornJulia', (1 + Math.sqrt(5)) / 2, 0],
        ['burningShipJulia', (1 + Math.sqrt(5)) / 2, 0],
    ])('zeigt %s auch im quadratischen Bild bis %d + %di', (name, x, y) => {
        const { re, im, span } = homeOf(name);
        expect(Math.abs(x - toDouble(re))).toBeLessThan(span / 2);
        expect(Math.abs(y - toDouble(im))).toBeLessThan(span / 2);
    });
});

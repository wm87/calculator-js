import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    bitLength,
    formatFixed,
    parseFixed,
    toDouble,
    toFixed,
} from '../../../src/core/fractal/fixed.ts';
import { FRACTAL_NAMES } from '../../../src/core/fractal/kinds.ts';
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
    ])('liest %s als %s', (source, expected) => {
        const value = parseFixed(source);
        expect(value === null ? null : formatFixed(value, 40)).toBe(expected);
    });

    it.each(['', '.', 'x', '1.2.3', '1e', '--1', '1e99999'])('lehnt „%s“ ab', (source) => {
        expect(parseFixed(source)).toBeNull();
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
        expect(pixelSize(start, SIZE)).toBeCloseTo(2.6 / 30, 12);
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

    it.each(FRACTAL_NAMES)('zeigt %s in der Übersicht', (name) => {
        expect(homeOf(name).span).toBeGreaterThan(2);
    });
});

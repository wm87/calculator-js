import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { advance } from '../../../src/core/fractal/escape.ts';
import { toDouble, toFixed } from '../../../src/core/fractal/fixed.ts';
import { Gauge, type Halts } from '../../../src/core/fractal/gauge.ts';
import {
    degreeOf,
    FRACTALS,
    type Family,
    type FractalName,
} from '../../../src/core/fractal/kinds.ts';
import { componentAt, magnitude, type Component } from '../../../src/core/fractal/nucleus.ts';
import { PLACES } from '../../../src/core/fractal/places.ts';
import { regionAround } from '../../../src/core/fractal/point.ts';
import { computeOrbit } from '../../../src/core/fractal/reference.ts';
import { homeOf, positionOf, type Region, type Size } from '../../../src/core/fractal/region.ts';
import { findComponent } from '../../../src/core/fractal/search.ts';
import { at, ORIGIN } from './oracle.ts';

const SIZE = { width: 600, height: 400 };
const LIMIT = 100_000;
/** Hunderte Bahnen mit je über 8000 Schritten; mit Coverage auf einem vollen Rechner dauert das. */
const SLOW = 180_000;

function placeOf(name: string): Region {
    const place = PLACES.find(({ label }) => label === name);
    if (place === undefined) throw new Error('Ort fehlt');
    return place.region;
}

function search(fractal: FractalName, region: Region, size = SIZE): Component {
    const found = findComponent(fractal, region, size, LIMIT);
    if (found === null) throw new Error('nichts gefunden');
    const { x, y } = positionOf(region, size, found.nucleus);
    expect(x >= 0 && x <= size.width && y >= 0 && y <= size.height).toBe(true);
    expect(regionAround(fractal, found).span).toBeLessThan(region.span);
    return found;
}

/** Zählt die Schritte aller Bahnen, denen die Suche mit einem Messgerät folgt. */
function searchCounting(region: Region, size = SIZE): { found: Component; steps: number } {
    const original = Object.getOwnPropertyDescriptor(Gauge.prototype, 'advance');
    if (original === undefined) throw new Error('Methode fehlt');
    const advance = original.value as (this: Gauge, end: number, halts?: Halts) => boolean;
    let steps = 0;
    Gauge.prototype.advance = function (end: number, halts?: Halts): boolean {
        const from = this.step;
        const isKnown = advance.call(this, end, halts);
        steps += this.step - from;
        return isKnown;
    };
    try {
        const found = search('mandelbrot', region, size);
        return { found, steps };
    } finally {
        Object.defineProperty(Gauge.prototype, 'advance', original);
    }
}

/** Zentrum der Periode `period` nahe (x, y), mit eigenem Newton-Verfahren und Differenzenquotient */
function nucleusNear(
    family: Family,
    x: number,
    y: number,
    period: number,
): [number, number] | null {
    const end = (cx: number, cy: number): readonly [number, number] => {
        let z: readonly [number, number] = [0, 0];
        for (let step = 0; step < period; step += 1) z = advance(family, z[0], z[1], cx, cy);
        return z;
    };
    let [cx, cy] = [x, y];
    for (let attempt = 0; attempt < 40; attempt += 1) {
        const [zx, zy] = end(cx, cy);
        const [ax, ay] = end(cx + 1e-7, cy);
        const [bx, by] = end(cx - 1e-7, cy);
        const [dx, dy] = [(ax - bx) / 2e-7, (ay - by) / 2e-7];
        const size = dx * dx + dy * dy;
        const [moveX, moveY] = [(zx * dx + zy * dy) / size, (zy * dx - zx * dy) / size];
        [cx, cy] = [cx - moveX, cy - moveY];
        const move = Math.hypot(moveX, moveY);
        if (!(move < 1)) return null;
        if (move < 1e-13) return [cx, cy];
    }
    return null;
}

/** Größe der größten freien Kopie bis zur Periode `longest`, durch Absuchen eines dichten Rasters */
function largestBySweep(fractal: FractalName, region: Region, longest: number): number {
    const { family } = FRACTALS[fractal];
    const [re, im] = [toDouble(region.re), toDouble(region.im)];
    const [halfWidth, halfHeight] = [0.75 * region.span, 0.5 * region.span];
    let best = 0;
    for (let period = 2; period <= longest; period += 1) {
        for (let row = 0; row < 24; row += 1) {
            for (let column = 0; column < 36; column += 1) {
                const x = re + ((column + 0.5) / 18 - 1) * halfWidth;
                const y = im + ((row + 0.5) / 12 - 1) * halfHeight;
                const nucleus = nucleusNear(family, x, y, period);
                if (nucleus === null) continue;
                const [cx, cy] = nucleus;
                if (Math.abs(cx - re) > halfWidth || Math.abs(cy - im) > halfHeight) continue;
                const point = { re: toFixed(cx), im: toFixed(cy) };
                const found = componentAt(family, point, period, 1e-6);
                if (found?.isPrimitive !== true) continue;
                const isSmaller = 1.5 * regionAround(fractal, found).span <= region.span;
                if (isSmaller) best = Math.max(best, magnitude(found));
            }
        }
    }
    return best;
}

/** Freie Kopien der Perioden 2 bis `longest`, die größte zuerst; Newton-Verfahren ab Kreisen um 0 */
function listFreeCopies(fractal: FractalName, longest: number): readonly Component[] {
    const { family } = FRACTALS[fractal];
    const copies = new Map<string, Component>();
    for (let period = 2; period <= longest; period += 1) {
        const starts = 14 * degreeOf(family) ** (period - 1) + 60;
        for (const radius of [2.1, 1.5, 1.1, 0.8, 0.5]) {
            for (let index = 0; index < starts; index += 1) {
                const angle = (2 * Math.PI * (index + 0.5)) / starts;
                const start = [radius * Math.cos(angle), radius * Math.sin(angle)] as const;
                const nucleus = nucleusNear(family, ...start, period);
                const key = nucleus?.map((part) => Math.round(part * 1e8) + 0).join();
                if (nucleus === null || key === undefined || copies.has(key)) continue;
                const point = { re: toFixed(nucleus[0]), im: toFixed(nucleus[1]) };
                const found = componentAt(family, point, period, 1e-6);
                if (found?.isPrimitive === true) copies.set(key, found);
            }
        }
    }
    return [...copies.values()].sort((a, b) => magnitude(b) - magnitude(a));
}

describe('Minibrot-Suche', () => {
    it.each<[FractalName, number, number, number, Size, number, number]>([
        // Ausschnitte, die mit wenigen Tastendrücken aus der Übersicht entstehen
        ['multibrot4', -0.15, 0, 1.015625, { width: 432, height: 333 }, 4, 0.00694],
        ['multibrot4', -1.71, 0, 2.6, { width: 432, height: 333 }, 3, 0.0157],
        ['mandelbrot', -0.0406, 0, 1.015625, { width: 432, height: 333 }, 6, 0.003],
        ['multibrot3', 0, 0, 2.8, { width: 432, height: 333 }, 3, 0.0175],
        ['multibrot3', 0, 0, 2.8, { width: 648, height: 500 }, 3, 0.0175],
        // Hier liegt eine kleine Kopie im Umkreis der großen und wird zuerst gefunden.
        ['multibrot3', -0.2051, 0.4102, 0.68359, { width: 432, height: 333 }, 4, 0.00782],
        ['multibrot4', 0.3375, 0.325, 1.625, { width: 600, height: 400 }, 3, 0.0157],
    ])('findet in %s um %d + %di bei Höhe %d die größte Kopie', (...entry) => {
        const [fractal, re, im, span, size, period, extent] = entry;
        const found = search(fractal, { re: toFixed(re), im: toFixed(im), span }, size);
        expect(found).toMatchObject({ period, isPrimitive: true });
        expect(magnitude(found) / extent).toBeCloseTo(1, 1);
    });

    it.each<[FractalName, number]>([
        ['mandelbrot', 6],
        ['multibrot3', 4],
        ['multibrot4', 4],
    ])(
        'übersieht in einfachen Ansichten von %s keine Kopie bis zur Periode %d',
        (fractal, longest) => {
            const copies = listFreeCopies(fractal, longest);
            const home = homeOf(fractal);
            let views = 0;
            for (const size of [
                { width: 432, height: 333 },
                { width: 648, height: 500 },
                { width: 356, height: 397 },
            ]) {
                for (const zoom of [1, 1.6, 2.56, 4.096]) {
                    for (const [right, up] of [
                        ...([
                            [0, 0],
                            [3, 0],
                            [-3, 0],
                            [6, 0],
                            [-6, 0],
                        ] as const),
                        ...([
                            [0, 3],
                            [3, 3],
                            [-3, 6],
                            [2, -5],
                        ] as const),
                    ]) {
                        const span = home.span / zoom;
                        const region = {
                            re: home.re + toFixed(0.1 * right * span),
                            im: home.im + toFixed(0.1 * up * span),
                            span,
                        };
                        const largest = copies.find((copy) => {
                            const { x, y } = positionOf(region, size, copy.nucleus);
                            const isShown =
                                x > 1 && y > 1 && x < size.width - 1 && y < size.height - 1;
                            return isShown && 1.5 * regionAround(fractal, copy).span <= span;
                        });
                        if (largest === undefined) continue;
                        views += 1;
                        const found = search(fractal, region, size);
                        const context = `${size.width}, ${zoom}×, ${right}, ${up}`;
                        expect(found.isPrimitive, context).toBe(true);
                        expect(magnitude(found) / magnitude(largest), context).toBeGreaterThan(
                            0.999,
                        );
                    }
                }
            }
            expect(views).toBeGreaterThan(60);
        },
        SLOW,
    );

    it.each<[FractalName, string | null, number, number]>([
        ['mandelbrot', null, 5, 3],
        ['multibrot3', null, 4, 3],
        ['multibrot4', null, 4, 3],
        // Das Minibrot der Periode 3 füllt dieses Bild schon aus.
        ['mandelbrot', 'Mini-Mandelbrot', 12, 9],
        ['multibrot3', 'Dreizack', 8, 7],
    ])('findet in %s (%s) die größte freie Kopie', (fractal, place, longest, period) => {
        const region = place === null ? homeOf(fractal) : placeOf(place);
        const found = search(fractal, region);
        expect(found.isPrimitive).toBe(true);
        expect(found.period).toBe(period);
        expect(magnitude(found) / largestBySweep(fractal, region, longest)).toBeCloseTo(1, 6);
    });

    it.each([
        { width: 600, height: 400 },
        { width: 356, height: 397 },
    ])(
        'findet die Kopie mitten in der versteckten Spirale bei $width × $height',
        (size) => {
            const found = search('mandelbrot', placeOf('Versteckte Spirale'), size);
            expect(found).toMatchObject({ period: 8007, isPrimitive: true });
            expect(magnitude(found) / 8.946e-33).toBeCloseTo(1, 3);
        },
        SLOW,
    );

    it.each([
        // Vergleichswerte aus einer unabhängigen Suche: Newton-Verfahren ab tausenden Zufallspunkten
        ['-1.1075816', '-0.2275592', 1.29e-4, 244, 2.197e-6],
        ['-0.9651177963155092', '0.24798416102785387', 1.62e-6, 256, 1.114e-8],
        ['-1.2196812991183863', '-0.12770618663885516', 2.06e-4, 216, 1.708e-6],
        ['0.19665042836901916', '-0.5470709192574446', 4.72e-6, 433, 4.923e-9],
        ['0.347093580917473', '0.38296160224792614', 1.29e-5, 378, 4.635e-7],
        // Lange Perioden: Hier ist der Rundungsfehler der Bahn am größten.
        ['-1.401155189', '0', 1e-6, 1536, 2.159e-8],
        ['-1.4011551890920506', '0', 1e-8, 12_288, 2.12e-10],
    ])(
        'übersieht um %s + %si bei %d keine größere Kopie',
        (re, im, span, period, extent) => {
            const size = { width: 900, height: 560 };
            const found = search('mandelbrot', { ...at(re, im), span }, size);
            expect(found).toMatchObject({ period, isPrimitive: true });
            expect(magnitude(found) / extent).toBeCloseTo(1, 2);
        },
        SLOW,
    );

    it.each([
        // Rand der Hauptkardioide; Vergleichswerte aus Newton-Verfahren für jede Periode bis 300
        ['-0.29368968', '-0.6246599', 1.138e-3, 217, 2.628e-6],
        ['-0.74934127', '-0.03559673', 4.75e-3, 87, 2.084e-5],
        ['-0.46512651', '0.54317049', 9.853e-4, 184, 7.447e-6],
        ['-0.390541', '-0.586788', 3e-3, 76, 3.366e-5],
    ])(
        'lässt sich um %s + %si bei %d nicht von fast neutralen Bahnen ablenken',
        (re, im, span, period, extent) => {
            const region = { ...at(re, im), span };
            const { found, steps } = searchCounting(region, { width: 648, height: 500 });
            expect(found).toMatchObject({ period, isPrimitive: true });
            expect(magnitude(found) / extent).toBeCloseTo(1, 2);
            expect(steps).toBeLessThan(25_000_000);
        },
        SLOW,
    );

    it.each([
        // Am Rand einer Siegel-Scheibe wächst die Streckung nur so langsam wie die Schrittzahl. Bis zur
        // Grenze verfolgt wären es allein für die 864 Felder über 60 Millionen Schritte.
        ['-0.390540870218', '-0.586787907347', 1e-6, SIZE, 6388, 50_000_000],
        // An der Spitze der Kardioide ist das Nachrechnen erschöpft, bevor alle Zweifel geklärt sind.
        ['0.251649775', '0.000134954', 2.788e-6, { width: 648, height: 500 }, 540, 45_000_000],
    ])(
        'kommt auch um %s + %si bei %d zum Ende',
        (re, im, span, size, period, most) => {
            const { found, steps } = searchCounting({ ...at(re, im), span }, size);
            expect(found).toMatchObject({ period, isPrimitive: true });
            expect(steps).toBeLessThan(most);
        },
        SLOW,
    );

    it.each(['Seepferdchental', 'Elefantental', 'Dreifachspirale'])(
        'fährt in „%s“ zu einer freien Kopie statt zu einer Knospe',
        (name) => {
            expect(search('mandelbrot', placeOf(name)).isPrimitive).toBe(true);
        },
    );

    it('findet nichts, wo nichts ist oder das Ziel zu tief läge', () => {
        const at20 = { ...at('0', '1'), span: 1e-20 };
        expect(search('mandelbrot', at20).isPrimitive).toBe(true);
        const find = (fractal: FractalName, region: Region): Component | null =>
            findComponent(fractal, region, SIZE, LIMIT);
        expect(find('mandelbrot', { ...at('0', '1'), span: 1e-200 })).toBeNull();
        expect(find('mandelbrot', { ...at('1', '1'), span: 0.1 })).toBeNull();
        expect(find('mandelbrot', { ...at('-0.1', '0.1'), span: 0.05 })).toBeNull();
        expect(find('burningShip', homeOf('burningShip'))).toBeNull();
    });
});

describe('Messgerät', () => {
    it('folgt der Bahn einer benachbarten Konstante mitsamt ihren Ableitungen', async () => {
        const near = fc.double({ min: -0.02, max: 0.02, noNaN: true });
        const family = fc.constantFrom<Family>('quadratic', 'cubic', 'quartic');
        await fc.assert(
            fc.property(family, near, near, fc.integer({ min: 2, max: 12 }), (name, x, y, end) => {
                const [re, im] = [-0.4, 0.3];
                const orbit = computeOrbit(name, ORIGIN, at('-0.4', '0.3'), 40, 200);
                const gauge = new Gauge(orbit, degreeOf(name), 1, x, y);
                expect(gauge.goTo(end)).toBe(true);
                const valueAt = (cx: number, cy: number): readonly [number, number] => {
                    let z: readonly [number, number] = [0, 0];
                    for (let step = 0; step < end; step += 1) z = advance(name, ...z, cx, cy);
                    return z;
                };
                const [cx, cy] = [re + x, im + y];
                const h = 1e-4;
                const [here, east, west] = [0, h, -h].map((shift) => valueAt(cx + shift, cy));
                if (!here || !east || !west) throw new Error('Punkt fehlt');
                expect([gauge.step, gauge.x, gauge.y]).toEqual([
                    end,
                    expect.closeTo(here[0], 10),
                    expect.closeTo(here[1], 10),
                ]);
                expect(gauge.slopeX).toBeCloseTo((east[0] - west[0]) / (2 * h), 4);
                expect(gauge.slopeY).toBeCloseTo((east[1] - west[1]) / (2 * h), 4);
                const bend = [0, 1].map((k) => {
                    const [a = 0, b = 0, c = 0] = [east[k], here[k], west[k]];
                    return (a - 2 * b + c) / h ** 2;
                });
                expect(gauge.curvature).toBeCloseTo(Math.hypot(...bend), 2);
            }),
        );
    });

    it('hält an, wo die Suche hinsehen muss', () => {
        const gaugeAt = (re: string): Gauge =>
            new Gauge(computeOrbit('quadratic', ORIGIN, at(re), 100, 200), 2, 1e-6);
        // Nach drei Schritten ist diese Bahn fast wieder bei 0.
        const returning = gaugeAt('-1.7549');
        expect(returning.advance(100, { below: 0.1, above: Infinity })).toBe(true);
        expect(returning.step).toBe(3);
        const stretching = gaugeAt('-1.9');
        expect(stretching.advance(100, { below: 0, above: 1e-3 })).toBe(true);
        expect(stretching.slopeX ** 2 + stretching.slopeY ** 2).toBeGreaterThan(1e-6);
        expect(stretching.step).toBeLessThan(20);
        const escaping = computeOrbit('quadratic', ORIGIN, at('1'), 100, 200);
        expect(new Gauge(escaping, 2).goTo(50)).toBe(false);
        const cutOff = computeOrbit('quadratic', ORIGIN, at('-0.39', '-0.587'), 20, 200);
        expect(new Gauge(cutOff, 2).goTo(21)).toBe(false);
    });
});

describe('Form einer Komponente', () => {
    it.each<[Family, number, string, string, boolean]>([
        ['quadratic', 2, '-1', '0', false],
        ['quadratic', 3, '-0.1226', '0.7449', false],
        ['quadratic', 3, '-1.7549', '0', true],
        ['quadratic', 4, '-1.3107', '0', false],
        ['quadratic', 4, '-1.9408', '0', true],
        ['quadratic', 4, '-0.1565', '1.0323', true],
        ['cubic', 2, '0', '1', false],
        ['quartic', 2, '-1', '0', false],
    ])('%s, Periode %d bei %s + %si', (family, period, re, im, isPrimitive) => {
        const found = componentAt(family, at(re, im), period, 0.01);
        expect(found?.period).toBe(period);
        expect(found?.isPrimitive).toBe(isPrimitive);
    });

    it('ordnet die Hauptkörper aller Grade als frei ein', () => {
        for (const family of ['quadratic', 'cubic', 'quartic'] as const) {
            const found = componentAt(family, at('0.01', '0.01'), 1, 1);
            expect(found).toMatchObject({ period: 1, isPrimitive: true });
            expect(magnitude(found ?? { size: { re: 0, im: 0 } })).toBeCloseTo(1, 12);
            expect(degreeOf(family)).toBeGreaterThan(1);
        }
    });
});

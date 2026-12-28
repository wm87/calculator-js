import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isEscaped, isInside, OPEN, smoothEscape } from '../../../src/core/fractal/codes.ts';
import { advance, escapeTime } from '../../../src/core/fractal/escape.ts';
import { parseFixed, toDouble, toFixed } from '../../../src/core/fractal/fixed.ts';
import {
    degreeOf,
    FRACTAL_NAMES,
    FRACTALS,
    isFractalName,
    type Family,
    type FractalName,
} from '../../../src/core/fractal/kinds.ts';
import { initialLimit, judge } from '../../../src/core/fractal/limit.ts';
import { componentAt, magnitude } from '../../../src/core/fractal/nucleus.ts';
import { PLACES, placesOf } from '../../../src/core/fractal/places.ts';
import { analysePoint } from '../../../src/core/fractal/point.ts';
import {
    bitsFor,
    computeOrbit,
    computeReference,
    findNucleus,
    type FixedPoint,
    type Reference,
} from '../../../src/core/fractal/reference.ts';
import { homeOf, pixelSize, pointAt, type Region } from '../../../src/core/fractal/region.ts';
import {
    computeTile,
    createSampler,
    hasNoHoles,
    MAX_REFERENCE_LENGTH,
    needsReference,
    planFor,
    reachOf,
    type Scene,
} from '../../../src/core/fractal/scene.ts';
import { findComponent } from '../../../src/core/fractal/search.ts';

const SIZE = { width: 40, height: 30 };
const CENTER = { x: 0, y: 0 };
const ORIGIN = { re: 0n, im: 0n };
const SEED = { re: toFixed(-0.8), im: toFixed(0.156) };

const mandelbrot = (re: number, im: number, limit = 2000): number =>
    escapeTime('quadratic', 0, 0, re, im, limit);
const point = (re: string, im: string): FixedPoint => ({
    re: parseFixed(re) ?? 0n,
    im: parseFixed(im) ?? 0n,
});
const sceneOf = (fractal: FractalName, region: Region = homeOf(fractal), seed = SEED): Scene => ({
    fractal,
    region,
    seed,
});
const referenceFor = ({ fractal, region, seed }: Scene, size = SIZE): Reference => {
    const { family, plane } = FRACTALS[fractal];
    return computeReference({
        family,
        plane,
        center: region,
        seed,
        span: region.span,
        pixel: pixelSize(region, size),
        limit: MAX_REFERENCE_LENGTH,
    });
};
const render = (scene: Scene, size = SIZE): Float64Array => {
    const reference = needsReference(scene) ? referenceFor(scene, size) : null;
    const plan =
        reference === null ? null : planFor(reference, reachOf(scene.region, size, reference));
    const sampler = createSampler(scene, size, initialLimit(scene, reference), plan);
    return computeTile(sampler, { x: 0, y: 0, ...size }, CENTER, hasNoHoles(scene.fractal));
};

describe('Fluchtzeit', () => {
    it.each([
        [0, 0, 1],
        [-1, 0, 2],
        [-0.12, 0.75, 3],
        [-1.7549, 0, 3],
        [0.28, 0.53, 4],
        [-1.3107, 0, 4],
    ])('erkennt %d + %di mit Periode %d', (re, im, period) => {
        expect(mandelbrot(re, im)).toBe(-period);
    });

    it.each([
        [0.3, 0],
        [-2.01, 0],
        [0.5, 0.5],
    ])('lässt %d + %di entkommen', (re, im) => {
        expect(isEscaped(mandelbrot(re, im))).toBe(true);
    });

    it.each([
        // Minibrots der Periode 32: Ihre Zykluspunkte liegen beieinander, kaum weiter als ihre Größe.
        ['-1.1132528737093318', '0.2794015839757571'],
        ['-1.2152212810489772', '0.2452334468200158'],
        ['-0.4150349228312668', '0.6090756960102437'],
    ])('unterscheidet im winzigen Minibrot bei %s + %si die Perioden der Knospen', (re, im) => {
        const component = componentAt('quadratic', point(re, im), 32, 1e-9);
        if (component === null) throw new Error('kein Zentrum');
        const { nucleus, size } = component;
        const [cx, cy] = [toDouble(nucleus.re), toDouble(nucleus.im)];
        for (const [x, y, period] of [
            [0, 0, 32],
            [0.2, 0.1, 32],
            // Mitte des großen Kreises und der Knospe 1/3 der Kopie
            [-1, 0, 64],
            [-0.1226, 0.7449, 96],
        ] as const) {
            const c = [cx + x * size.re - y * size.im, cy + x * size.im + y * size.re] as const;
            expect(mandelbrot(...c, 50_000)).toBe(-period);
            const { fate } = analysePoint(
                'mandelbrot',
                { re: toFixed(c[0]), im: toFixed(c[1]) },
                ORIGIN,
                1e-12,
                50_000,
            );
            expect(fate).toMatchObject({ type: 'periodic', period });
        }
    });

    it.each<[FractalName, string, string, number]>([
        // Je höher der Grad, desto mehr Stellen verliert ein Umlauf in einer Kopie dieser Größe.
        ['multibrot3', '-0.2647409082319', '1.0898325326827', 2.742e-9],
        ['multibrot4', '-0.7413456830168', '0.3881289645105', 1.18853e-9],
        ['multibrot4', '0.0346636098521', '-0.8949178839822', 1.389e-9],
    ])('nennt in der winzigen Kopie von %s bei %s + %si kein Vielfaches', (...entry) => {
        const [fractal, re, im, span] = entry;
        const size = { width: 15, height: 15 };
        let inner = 0;
        for (let index = 0; index < size.width * size.height; index += 1) {
            const [x, y] = [index % size.width, Math.floor(index / size.width)];
            const c = pointAt({ ...point(re, im), span }, size, x + 0.5, y + 0.5);
            const { family } = FRACTALS[fractal];
            const found = escapeTime(family, 0, 0, toDouble(c.re), toDouble(c.im), 20_000);
            if (!isInside(found)) continue;
            const { fate } = analysePoint(fractal, c, ORIGIN, 1e-13, 20_000);
            if (fate.type !== 'periodic') continue;
            inner += 1;
            expect(-found, `Bildpunkt ${x}, ${y}`).toBe(fate.period);
        }
        expect(inner).toBeGreaterThan(30);
    });

    it('entscheidet Randpunkte ohne Zyklus nicht', () => {
        // Bei −2 bleibt die Bahn stehen, bei der goldenen Siegel-Scheibe kreist sie für immer.
        expect(isInside(mandelbrot(-2, 0))).toBe(true);
        const siegel = escapeTime('quadratic', 0.01, 0, -0.390540870218, -0.586787907347, 2000);
        expect(siegel).toBe(OPEN);
    });

    it('steigt zum Rand hin stufenlos an', () => {
        const times = [0.4, 0.35, 0.3, 0.27].map((re) => mandelbrot(re, 0));
        expect(times).toEqual([...times].sort((a, b) => a - b));
        expect(Math.abs(mandelbrot(0.4001, 0) - mandelbrot(0.4, 0))).toBeLessThan(0.01);
        // Der Übergang zur nächsten Iteration ist nahtlos: |z| wird dabei zu |z|^d.
        for (const degree of [2, 3, 4]) {
            const radius = 300;
            expect(smoothEscape(7, radius ** 2, degree)).toBeCloseTo(
                smoothEscape(8, radius ** (2 * degree), degree),
                9,
            );
        }
    });

    it('ergibt für c = 0 die Einheitskreisscheibe', async () => {
        await fc.assert(
            fc.property(
                fc.constantFrom<Family>('quadratic', 'cubic', 'quartic', 'tricorn'),
                fc.double({ min: 0, max: 2, noNaN: true }),
                fc.double({ min: 0, max: 2 * Math.PI, noNaN: true }),
                (family, radius, angle) => {
                    fc.pre(Math.abs(radius - 1) > 0.05);
                    const [x, y] = [radius * Math.cos(angle), radius * Math.sin(angle)];
                    expect(isInside(escapeTime(family, x, y, 0, 0, 500))).toBe(radius < 1);
                },
            ),
        );
    });

    it('zeigt die Symmetrien der Familien', () => {
        const turn = (re: number, im: number, angle: number): readonly [number, number] => [
            re * Math.cos(angle) - im * Math.sin(angle),
            re * Math.sin(angle) + im * Math.cos(angle),
        ];
        // Tricorn und z⁴ + c sind dreizählig, z³ + c ist punktsymmetrisch.
        for (const [family, parts, re, im] of [
            ['tricorn', 3, -1.1, 0.35],
            ['quartic', 3, 0.7, 0.6],
            ['cubic', 2, 0.5, 0.75],
        ] as const) {
            const [x, y] = turn(re, im, (2 * Math.PI) / parts);
            const expected = escapeTime(family, 0, 0, re, im, 500);
            expect(expected).toBeGreaterThan(0);
            expect(escapeTime(family, 0, 0, x, y, 500)).toBeCloseTo(expected, 6);
        }
        for (const re of [-2.1, 0.4, 1]) {
            for (const family of ['burningShip', 'tricorn'] as const) {
                expect(escapeTime(family, 0, 0, re, 0, 500)).toBeCloseTo(mandelbrot(re, 0), 9);
            }
        }
    });
});

describe('Störungsrechnung', () => {
    const shallow: readonly (readonly [FractalName, number, number, number])[] = [
        ['mandelbrot', -0.7463, 0.1102, 0.005],
        ['mandelbrot', -1.7605, 0, 0.05],
        ['multibrot3', 0.5, 0.6, 0.4],
        ['multibrot4', 0.45, 0.6, 0.4],
        ['burningShip', -1.762, 0.028, 0.07],
        ['tricorn', -1.1, 0.35, 0.5],
        ['julia', 0.1, 0.2, 0.5],
        ['multibrot3Julia', 0.1, 0.1, 1.5],
        ['multibrot4Julia', 0.1, 0.1, 1.5],
        ['burningShipJulia', 0.1, 0.1, 1],
        ['tricornJulia', 0.1, 0.1, 1],
    ];

    it.each(shallow)('stimmt bei %s (%d, %d) mit der direkten Rechnung überein', (...entry) => {
        const [fractal, re, im, span] = entry;
        const scene = sceneOf(fractal, { re: toFixed(re), im: toFixed(im), span });
        const reference = referenceFor(scene);
        const plan = planFor(reference, reachOf(scene.region, SIZE, reference));
        const near = createSampler(scene, SIZE, 1000, plan);
        const direct = createSampler(scene, SIZE, 1000, null);
        const differences: number[] = [];
        let deviations = 0;
        for (let y = 0; y < SIZE.height; y += 1) {
            for (let x = 0; x < SIZE.width; x += 1) {
                const [a, b] = [near(x, y), direct(x, y)];
                if (isEscaped(a) && isEscaped(b)) differences.push(Math.abs(a - b));
                else if (isEscaped(a) !== isEscaped(b)) deviations += 1;
                else if (isInside(a) && isInside(b)) expect(a).toBe(b);
            }
        }
        // Dicht am Rand entscheidet die letzte Stelle; dort dürfen einzelne Punkte abweichen.
        expect(deviations).toBeLessThan(0.02 * SIZE.width * SIZE.height);
        const sorted = differences.toSorted((a, b) => a - b);
        expect(sorted[Math.floor(0.9 * sorted.length)] ?? 0).toBeLessThan(1e-3);
    });

    it('stimmt in 10⁻²⁴ Tiefe mit der exakten Iteration überein', () => {
        const place = PLACES.find(({ label }) => label === 'Versteckte Spirale');
        if (place === undefined) throw new Error('Ort fehlt');
        const scene = sceneOf('mandelbrot', place.region);
        const reference = referenceFor(scene);
        const plan = planFor(reference, reachOf(scene.region, SIZE, reference));
        const near = createSampler(scene, SIZE, 50_000, plan);
        const bits = bitsFor(pixelSize(scene.region, SIZE)) + 64;
        const errors = [3, 9, 15, 21, 27, 33].map((x) => {
            const c = pointAt(scene.region, SIZE, x, x / 2);
            const orbit = computeOrbit('quadratic', ORIGIN, c, 50_000, bits);
            expect(orbit.isEscaped).toBe(true);
            const [re = 0, im = 0] = orbit.points.subarray(2 * orbit.last);
            return Math.abs(near(x, x / 2) - smoothEscape(orbit.last, re * re + im * im, 2));
        });
        expect(errors.toSorted((a, b) => a - b)[4]).toBeLessThan(1e-2);
    });

    it.each([1e-60, 1e-120, 1e-249])(
        'zeigt am Misiurewicz-Punkt i auch bei %d Struktur',
        (span) => {
            const i = { re: 0n, im: toFixed(1) };
            const deep = render(sceneOf('mandelbrot', { ...i, span }));
            const escaped = [...deep].filter(isEscaped);
            expect(new Set(escaped).size).toBeGreaterThan(800);
            // Um i ist die Menge selbstähnlich mit λ, |λ| = 4√2: Je Umlauf kommen zwei Schritte dazu.
            const turn = 4 * Math.SQRT2;
            const deeper = render(sceneOf('mandelbrot', { ...i, span: span / turn ** 2 }));
            const mean = (values: readonly number[]): number =>
                values.reduce((sum, value) => sum + value, 0) / values.length;
            if (span > 1e-200) {
                expect(mean([...deeper].filter(isEscaped)) - mean(escaped)).toBeCloseTo(4, 0);
            }
            const bits = bitsFor(pixelSize({ ...i, span }, SIZE)) + 32;
            for (const x of [4, 14, 33]) {
                const c = pointAt({ ...i, span }, SIZE, x + 0.5, 7.5);
                const orbit = computeOrbit('quadratic', ORIGIN, c, 5000, bits);
                const [re = 0, im = 0] = orbit.points.subarray(2 * orbit.last);
                const exact = smoothEscape(orbit.last, re * re + im * im, 2);
                expect(deep[7 * SIZE.width + x]).toBeCloseTo(exact, 3);
            }
        },
    );

    it('erkennt in der Tiefe das Innere eines Minibrots', () => {
        const start = point(
            '-0.743643887037158704752191506114774',
            '0.131825904205311970493132056385139',
        );
        const found = findComponent('mandelbrot', { ...start, span: 2e-12 }, SIZE, 20_000);
        if (found === null) throw new Error('kein Minibrot');
        expect(found.period).toBe(998);
        const region = { ...found.nucleus, span: 3 * magnitude(found) };
        expect(needsReference(sceneOf('mandelbrot', region))).toBe(true);
        const values = render(sceneOf('mandelbrot', region));
        const periods = new Set([...values].filter(isInside));
        expect(periods).toContain(-998);
        expect([...periods].every((period) => period % 998 === 0)).toBe(true);
        expect(values.some(isEscaped)).toBe(true);
    });

    it('fängt in der Tiefe auch das Innere von Julia-Mengen ein', () => {
        const seed = { re: toFixed(-0.12), im: toFixed(0.75) };
        const region = { re: toFixed(0.01), im: toFixed(0.02), span: 1e-14 };
        const values = render(sceneOf('julia', region, seed));
        expect([...values].every((value) => value === -3)).toBe(true);
    });
});

describe('Zentren', () => {
    it.each([
        // Kreise berühren ihren Nachbarn im Abstand der halben Größe, Kardioiden im Viertel.
        [2, '-0.9', '0.1', -1, 0, -0.75, 0, 1 / 2],
        [3, '-1.76', '0', -1.7548776662466927, 0, -1.75, 0, 1 / 4],
        [3, '-0.1', '0.7', -0.12256116687665361, 0.7448617666197442, -0.125, 0.6495190528, 1 / 2],
    ])('findet Periode %d bei %s + %si', (period, re, im, x, y, rootX, rootY, share) => {
        const component = componentAt('quadratic', point(re, im), period, 1);
        expect(component?.period).toBe(period);
        expect(toDouble(component?.nucleus.re ?? 0n)).toBeCloseTo(x, 14);
        expect(toDouble(component?.nucleus.im ?? 0n)).toBeCloseTo(y, 14);
        const reach = component === null ? 0 : share * magnitude(component);
        expect(reach / Math.hypot(x - rootX, y - rootY)).toBeCloseTo(1, 1);
    });

    it('rechnet auf Wunsch mit allen Stellen, die ein Punkt haben kann', () => {
        const found = componentAt('cubic', point('0.0001', '1.0001'), 2, 0.1, 1088);
        expect(found?.period).toBe(2);
        // z³ + c kehrt bei c = i nach zwei Schritten zurück: i³ + i = 0
        expect(Math.abs(toDouble((found?.nucleus.im ?? 0n) - toFixed(1)))).toBeLessThan(1e-250);
        expect(Math.abs(toDouble(found?.nucleus.re ?? 1n))).toBeLessThan(1e-250);
    });

    it('kürzt Vielfache der Periode und bleibt in der Nähe', () => {
        expect(componentAt('quadratic', point('-1.001', '0'), 6, 0.1)?.period).toBe(2);
        expect(findNucleus('quadratic', point('0.4', '0.4'), 5, 1e-3, 128)).toBeNull();
        expect(findNucleus('tricorn', point('-1', '0'), 2, 1, 128)).toBeNull();
        expect(findNucleus('quadratic', point('3', '0'), 40, 1, 128)).toBeNull();
        expect(componentAt('cubic', point('0', '1.05'), 2, 0.5)?.period).toBe(2);
        expect(componentAt('quartic', point('-1', '0'), 2, 0.5)?.period).toBe(2);
    });

    it('findet das größte Minibrot im Umkreis', () => {
        const search = (fractal: FractalName, re: string, im: string, span: number) =>
            findComponent(fractal, { ...point(re, im), span }, SIZE, 200);
        expect(search('mandelbrot', '-1.76', '0.001', 0.1)?.period).toBe(3);
        expect(search('mandelbrot', '3', '0', 0.2)).toBeNull();
        // Die Komponente der Periode 6 ist hier größer, hängt aber als Knospe an einer anderen.
        expect(search('multibrot3', '0.55', '0.62', 0.06)?.period).toBe(9);
    });
});

describe('Bild', () => {
    it.each(FRACTAL_NAMES)('füllt %s ohne sichtbaren Unterschied', (fractal) => {
        const sampler = createSampler(sceneOf(fractal), SIZE, 500, null);
        const tile = { x: 0, y: 0, ...SIZE };
        const filled = computeTile(sampler, tile, CENTER, hasNoHoles(fractal));
        const single = computeTile(sampler, tile, CENTER, false);
        const different = filled.filter((value, index) => value !== single[index]);
        expect(different.length).toBeLessThan(6);
        expect(filled.some(Number.isNaN)).toBe(false);
        expect(filled.some(isEscaped)).toBe(true);
    });

    it('spart das Innere der Menge aus', () => {
        let calls = 0;
        const size = { width: 200, height: 150 };
        const sampler = createSampler(sceneOf('mandelbrot'), size, 500, null);
        const counted = (x: number, y: number): number => {
            calls += 1;
            return sampler(x, y);
        };
        computeTile(counted, { x: 105, y: 55, width: 40, height: 40 }, CENTER, true);
        expect(calls).toBe(4 * 39);
    });

    it('setzt sich aus Kacheln nahtlos zusammen', () => {
        const sampler = createSampler(sceneOf('mandelbrot'), SIZE, 500, null);
        const whole = computeTile(sampler, { x: 0, y: 0, ...SIZE }, CENTER, false);
        const part = computeTile(sampler, { x: 8, y: 4, width: 10, height: 6 }, CENTER, false);
        for (let y = 0; y < 6; y += 1) {
            for (let x = 0; x < 10; x += 1) {
                expect(part[y * 10 + x]).toBe(whole[(y + 4) * SIZE.width + x + 8]);
            }
        }
    });

    it('trifft die bekannte Fläche der Mandelbrot-Menge', () => {
        const size = { width: 300, height: 300 };
        const values = render(sceneOf('mandelbrot', { ...homeOf('mandelbrot'), span: 2.7 }), size);
        const inside = values.filter((value) => !isEscaped(value)).length;
        expect(Math.abs(inside * (2.7 / 300) ** 2 - 1.5066)).toBeLessThan(0.02);
    });

    it('erhöht die Grenze, solange Struktur fehlt', () => {
        const home = sceneOf('mandelbrot');
        const deep = { ...home, region: { ...home.region, span: home.region.span / 1024 } };
        expect(initialLimit(home, null)).toBe(500);
        expect(initialLimit(deep, null)).toBe(2500);
        const decide = (values: number[], limit: number): number | null => {
            const draft = { limit, values: new Float64Array(values) };
            const next = judge([], draft);
            if (typeof next === 'number') return next;
            expect(next).toEqual({ draft, triedLimit: limit, gain: 0 });
            return null;
        };
        expect(decide([OPEN, 90, 60, 3], 100)).toBe(400);
        expect(decide([OPEN, OPEN], 100)).toBe(400);
        expect(decide([-1, 90, 60, 3], 100)).toBeNull();
        expect(decide([OPEN, 9, 6, 3], 100)).toBeNull();
        expect(decide([OPEN], 20_000_000)).toBeNull();
    });
});

describe('Orte', () => {
    it.each(PLACES)('$label zeigt Struktur statt einer Fläche', ({ fractal, region, seed }) => {
        const values = render(sceneOf(fractal, region, seed ?? ORIGIN));
        expect(new Set(values).size).toBeGreaterThan(200);
    });

    it('sind nach Fraktalen sortiert', () => {
        expect(placesOf('burningShip').map(({ label }) => label)).toEqual(['Armada']);
        expect(placesOf('multibrot4')).toEqual([]);
        expect(isFractalName('julia')).toBe(true);
        expect(isFractalName('toString')).toBe(false);
    });

    it.each(FRACTAL_NAMES)('%s hat ein Gegenstück in der anderen Ebene', (name) => {
        const { partner, plane, family } = FRACTALS[name];
        expect(FRACTALS[partner].partner).toBe(name);
        expect(FRACTALS[partner].plane).not.toBe(plane);
        expect(FRACTALS[partner].family).toBe(family);
        expect(advance(family, 1, 0, 0.5, 0)[0]).toBe(1.5);
        expect(degreeOf(family)).toBeGreaterThan(1);
    });
});

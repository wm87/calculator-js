import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseAddress, toAddress, type Picture } from '../../../src/core/fractal/address.ts';
import { OPEN } from '../../../src/core/fractal/codes.ts';
import { formatFixed, parseFixed, toDouble, toFixed } from '../../../src/core/fractal/fixed.ts';
import {
    createColorTable,
    isPaletteName,
    PALETTE_NAMES,
    TABLE_SIZE,
    writePixels,
} from '../../../src/core/fractal/palette.ts';
import { analysePoint, regionAround } from '../../../src/core/fractal/point.ts';
import type { FixedPoint } from '../../../src/core/fractal/reference.ts';
import { roundRegion } from '../../../src/core/fractal/region.ts';
import {
    createPosition,
    isShading,
    measureScale,
    periodColor,
    shade,
    SHADING_NAMES,
    type Shading,
} from '../../../src/core/fractal/shading.ts';
import {
    boundaryOf,
    boxDimension,
    estimateArea,
    measureImage,
} from '../../../src/core/fractal/statistics.ts';

describe('Farben', () => {
    it.each(PALETTE_NAMES)('%s ist auch am Übergang stufenlos', (name) => {
        const pixels = new Uint32Array(TABLE_SIZE);
        writePixels(createColorTable(name), 1, pixels);
        const channels = new Uint8Array(pixels.buffer);
        let largest = 0;
        for (let index = 0; index < channels.length; index += 1) {
            const [a = 0, b = 0] = [channels[index], channels[(index + 4) % channels.length]];
            largest = Math.max(largest, Math.abs(a - b));
        }
        expect(largest).toBeLessThanOrEqual(6);
        expect(channels.every((value, index) => index % 4 !== 3 || value === 255)).toBe(true);
    });

    it('mittelt mehrere Messungen in linearem Licht', () => {
        const pixels = new Uint32Array(1);
        writePixels(new Float32Array([1, 1, 0]), 2, pixels);
        // Die Mitte zwischen Schwarz und Weiß ist in sRGB 188, nicht 128.
        expect([...new Uint8Array(pixels.buffer)]).toEqual([188, 188, 0, 255]);
    });

    it('kennt nur definierte Paletten und Färbungen', () => {
        expect(isPaletteName('ocean')).toBe(true);
        expect(isPaletteName('constructor')).toBe(false);
        expect(isShading('relief')).toBe(true);
        expect(isShading('valueOf')).toBe(false);
    });
});

describe('Färbung', () => {
    const SIZE = { width: 4, height: 3 };
    const table = createColorTable('ocean');
    const shadeWith = (values: Float64Array, shading: Shading): Float32Array => {
        const light = new Float32Array(3 * values.length);
        const scale = measureScale(values);
        shade(values, SIZE, { shading, scale, table, degree: 2, picture: SIZE }, light);
        return light;
    };

    it('nutzt den Bereich der Werte statt ihrer Größe', () => {
        const near = Float64Array.from({ length: 1000 }, (_, index) => 5 + index / 10);
        const far = near.map((value) => value + 50_000);
        const [a, b] = [measureScale(near), measureScale(far)];
        expect(b.spread).toBeCloseTo(a.spread, 6);
        expect(createPosition(b)(50_050)).toBeCloseTo(createPosition(a)(50), 6);
        expect(createPosition(a)(0)).toBe(createPosition(a)(5));
        expect(measureScale(new Float64Array([-1, OPEN]))).toEqual({ from: 0, spread: 1 });
    });

    it.each(SHADING_NAMES)('%s bleibt im darstellbaren Bereich', (shading) => {
        const values = new Float64Array([1, 2, 3, 4, 2, -1, -3, 9, OPEN, 400, 5, 5]);
        const light = shadeWith(values, shading);
        expect(light.every((value) => value >= 0 && value <= 1)).toBe(true);
        // Unentschiedene Punkte sind immer fast schwarz.
        expect(Math.max(...light.subarray(24, 27))).toBeLessThan(0.01);
        expect(Math.max(...light.subarray(15, 18)) > 0.1).toBe(shading === 'periods');
    });

    it('beleuchtet das Relief von einer Seite', () => {
        const rising = Float64Array.from({ length: 12 }, (_, index) => 10 + (index % 4));
        const falling = Float64Array.from({ length: 12 }, (_, index) => 13 - (index % 4));
        const sum = (values: Float64Array): number =>
            shadeWith(values, 'relief').reduce((total, value) => total + value, 0);
        expect(sum(rising) / sum(falling)).toBeGreaterThan(1.5);
        expect(shadeWith(new Float64Array(12).fill(5), 'relief').every(Number.isFinite)).toBe(true);
    });

    it.each(SHADING_NAMES)('%s sieht in vierfacher Auflösung genauso aus', (shading) => {
        // Fluchtzeiten neben einem Rand, −log₂ des Abstands, wie außerhalb einer Julia-Menge
        const brightness = (factor: number): number => {
            const picture = { width: 60 * factor, height: 40 * factor };
            const values = Float64Array.from({ length: 2400 * factor ** 2 }, (_, index) => {
                const distance = 2 + ((index % picture.width) + 0.5) / factor;
                return 20 - Math.log2(distance);
            });
            const light = new Float32Array(3 * values.length);
            const scale = { from: 15, spread: 10 };
            shade(values, picture, { shading, scale, table, degree: 2, picture }, light);
            return light.reduce((sum, value) => sum + value, 0) / values.length;
        };
        expect(Math.abs(brightness(4) / brightness(1) - 1)).toBeLessThan(0.02);
    });

    it('unterscheidet benachbarte Perioden', () => {
        for (let period = 1; period < 12; period += 1) {
            const [a, b] = [periodColor(period), periodColor(period + 1)];
            const distance = Math.hypot(...a.map((value, index) => value - (b[index] ?? 0)));
            expect(distance).toBeGreaterThan(0.15);
        }
    });
});

describe('Bildstatistik', () => {
    const SIZE = { width: 128, height: 128 };
    const draw = (isSet: (x: number, y: number) => boolean): Uint8Array =>
        Uint8Array.from({ length: SIZE.width * SIZE.height }, (_, index) =>
            Number(isSet(index % SIZE.width, Math.floor(index / SIZE.width))),
        );

    it('misst bekannte Dimensionen', () => {
        expect(
            boxDimension(
                draw((x, y) => x === y),
                SIZE,
            ),
        ).toBeNull();
        expect(
            boxDimension(
                draw((x, y) => x === y || x === 127 - y),
                SIZE,
            ),
        ).toBeCloseTo(1, 1);
        expect(
            boxDimension(
                draw(() => true),
                SIZE,
            ),
        ).toBeCloseTo(2, 6);
        // Sierpinski-Dreieck: log 3 / log 2
        expect(
            boxDimension(
                draw((x, y) => (x & y) === 0),
                SIZE,
            ),
        ).toBeCloseTo(1.585, 2);
        expect(
            boxDimension(
                draw(() => true),
                { width: 16, height: 16 },
            ),
        ).toBeNull();
    });

    it('hält eine zwei Bildpunkte dicke Linie in jeder Lage für eindimensional', () => {
        // Auf jeder Seite eines dünnen Strichs wechselt das Vorzeichen, der Rand ist also doppelt.
        for (let top = 40; top < 56; top += 1) {
            const line = draw((x, y) => (y === top || y === top + 1) && x > 3 && x < 125);
            expect(Math.abs((boxDimension(line, SIZE) ?? 0) - 1)).toBeLessThan(0.05);
        }
    });

    it('misst ein fertiges Bild nur einmal', () => {
        const values = Float64Array.from({ length: 128 * 128 }, (_, index) => index % 128);
        expect(measureImage(values, SIZE, 2)).toBe(measureImage(values, SIZE, 2));
    });

    it.each([
        // Burning Ship: weit auseinander, also nur eine Obergrenze, aufgerundet
        [0.12, 0.16, 6.2, { value: 1.8, digits: 2, isUpperBound: true }],
        [0.2, 0.063, 6.2, { value: 1.7, digits: 2, isUpperBound: true }],
        // Mandelbrot-Menge: Die ersten beiden Ziffern stehen fest.
        [0.1896, 0.0051, 7.76, { value: 1.5, digits: 2, isUpperBound: false }],
        [0.5, 0, 2.4691, { value: 1.23, digits: 3, isUpperBound: false }],
        [0, 1, 1e-4, { value: 1e-4, digits: 2, isUpperBound: true }],
    ])('schätzt die Fläche aus %d innen und %d offen', (inside, open, picture, expected) => {
        const { value, ...rest } = estimateArea({ inside, open }, picture);
        expect(value).toBeCloseTo(expected.value, 9);
        expect({ value: expected.value, ...rest }).toEqual(expected);
    });

    it('rundet eine Schranke für die Fläche nur auf, wenn Ziffern fehlen', () => {
        for (let place = -8; place <= 1; place += 1) {
            for (let digits = 10; digits < 100; digits += 1) {
                const most = Number(`${digits}e${place}`);
                const bound = (share: number) => estimateArea({ inside: 0, open: share }, 1).value;
                expect(bound(most)).toBe(most);
                expect(bound(most * 1.0001)).toBe(Number(`${digits + 1}e${place}`));
            }
        }
    });

    it('zählt Anteile, Perioden und den Rand', () => {
        const values = new Float64Array([-1, -1, -3, OPEN, 5, 7, 7, 500]);
        const result = measureImage(values, { width: 4, height: 2 }, 2);
        expect(result).toMatchObject({
            inside: 3 / 8,
            open: 1 / 8,
            escaped: 0.5,
            minimum: 5,
            maximum: 500,
            dimension: null,
        });
        expect(result.periods).toEqual([
            [1, 2],
            [3, 1],
        ]);
        const boundary = boundaryOf(values, { width: 4, height: 2 }, 2);
        expect([...boundary]).toEqual([1, 1, 1, 0, 0, 0, 0, 0]);
        const empty = measureImage(new Float64Array([-1]), { width: 1, height: 1 }, 2);
        expect([empty.minimum, empty.maximum]).toEqual([null, null]);
    });
});

describe('Punktanalyse', () => {
    const ORIGIN = { re: 0n, im: 0n };
    const at = (re: number, im = 0): FixedPoint => ({ re: toFixed(re), im: toFixed(im) });

    it('beweist das Entkommen und schließt den Abstand zum Rand ein', () => {
        // Bei c = 0 ist der Rand der Einheitskreis, der Abstand von 2 also genau 1.
        const { fate, critical } = analysePoint('julia', at(2), ORIGIN, 1e-3, 1000);
        if (fate.type !== 'escapes') throw new Error('entkommt nicht');
        expect(fate.distance?.from).toBeLessThanOrEqual(1);
        expect(fate.distance?.to).toBeGreaterThanOrEqual(1);
        expect(fate.potential).toBeCloseTo(Math.log(2), 9);
        expect(critical).toMatchObject({ type: 'periodic', period: 1 });

        const outside = analysePoint('mandelbrot', at(0.26), ORIGIN, 1e-3, 1000).fate;
        if (outside.type !== 'escapes') throw new Error('entkommt nicht');
        expect(outside.distance?.from).toBeLessThanOrEqual(0.01);
        expect(outside.distance?.to).toBeGreaterThan(0.001);
        expect(outside.modulus).toBeGreaterThan(2);
        expect(outside.provenAt).toBeGreaterThan(5);
    });

    it('nennt Periode, Multiplikator und Zentrum', () => {
        const { fate, component } = analysePoint('mandelbrot', at(0.2), ORIGIN, 1e-3, 5000);
        if (fate.type !== 'periodic') throw new Error('kein Zyklus');
        expect(fate.period).toBe(1);
        expect(fate.multiplier?.re).toBeCloseTo(1 - Math.sqrt(0.2), 12);
        expect(component?.period).toBe(1);
        expect(toDouble(component?.nucleus.re ?? 1n)).toBeCloseTo(0, 14);

        const rabbit = analysePoint('mandelbrot', at(-0.12, 0.75), ORIGIN, 1e-3, 5000);
        expect(rabbit.fate).toMatchObject({ type: 'periodic', period: 3 });
        expect(rabbit.component?.period).toBe(3);
    });

    it('erkennt Misiurewicz-Punkte an ihrem abstoßenden Zyklus', () => {
        const { fate, component } = analysePoint('mandelbrot', at(0, 1), ORIGIN, 1e-3, 5000);
        expect(fate).toMatchObject({ type: 'periodic', period: 2, preperiod: 2 });
        if (fate.type !== 'periodic') throw new Error('kein Zyklus');
        // λ = 4·i·(i − 1)… für c = i ist |λ| = 4√2.
        expect(Math.hypot(fate.multiplier?.re ?? 0, fate.multiplier?.im ?? 0)).toBeCloseTo(
            4 * Math.SQRT2,
            12,
        );
        expect(component).toBeNull();
        const tip = analysePoint('mandelbrot', at(-2), ORIGIN, 1e-3, 5000);
        expect(tip.fate).toMatchObject({ type: 'periodic', period: 1, preperiod: 2 });
    });

    it('kommt ohne Ableitung aus, wo es keine gibt, und gibt Unentschiedenes zu', () => {
        const ship = analysePoint('burningShip', at(-1), ORIGIN, 1e-3, 1000);
        expect(ship.fate).toMatchObject({ type: 'periodic', period: 2, multiplier: null });
        expect(ship.component).toBeNull();
        const away = analysePoint('tricorn', at(2), ORIGIN, 1e-3, 1000);
        expect(away.fate).toMatchObject({ type: 'escapes', distance: null });
        const golden = at(-0.390540870218, -0.586787907347);
        const siegel = analysePoint('mandelbrot', golden, ORIGIN, 1e-3, 1000);
        expect(siegel.fate).toEqual({ type: 'open', steps: 1000 });
    });

    it('rahmt ein Minibrot so ein wie die ganze Menge', () => {
        const { component } = analysePoint('mandelbrot', at(-1.7549), ORIGIN, 1e-4, 5000);
        if (component === null) throw new Error('keine Komponente');
        const region = regionAround('mandelbrot', component);
        expect(toDouble(region.re)).toBeCloseTo(-1.7549 - 0.65 * 0.019, 3);
        expect(region.span).toBeCloseTo(1.25 * 2.8 * 0.01904, 3);
    });
});

describe('Link', () => {
    const picture: Picture = {
        fractal: 'julia',
        region: {
            re: parseFixed('-0.743643887037158704752191506114774') ?? 0n,
            im: toFixed(0.125),
            span: 2.5e-30,
        },
        seed: { re: toFixed(-0.75), im: toFixed(0.125) },
        palette: 'fire',
        shading: 'relief',
    };

    it('stellt das Bild mit allen Stellen wieder her', () => {
        const restored = parseAddress(toAddress(picture));
        expect(restored).toMatchObject({ fractal: 'julia', palette: 'fire', shading: 'relief' });
        expect(formatFixed(restored?.region.re ?? 0n, 33)).toBe(
            '-0.743643887037158704752191506114774',
        );
        expect(restored?.region.span).toBe(2.5e-30);
        expect(restored?.seed).toEqual(picture.seed);
        const plain = parseAddress(toAddress({ ...picture, fractal: 'mandelbrot' }));
        expect(plain).toMatchObject({ fractal: 'mandelbrot', seed: { re: 0n, im: 0n } });
    });

    it('nennt genau den Ausschnitt, aus dem das Bild entsteht', async () => {
        const coordinate = fc.double({ min: -4, max: 4, noNaN: true });
        await fc.assert(
            fc.property(
                coordinate,
                coordinate,
                fc.double({ min: 1, max: 10, noNaN: true, maxExcluded: true }),
                fc.integer({ min: -249, max: 0 }),
                (re, im, mantissa, exponent) => {
                    const span = mantissa * 10 ** exponent;
                    const region = { re: toFixed(re), im: toFixed(im), span };
                    const linked = parseAddress(toAddress({ ...picture, region }))?.region;
                    expect(linked).toEqual(roundRegion(region));
                },
            ),
        );
    });

    it.each([
        ['-0.743643887037158704752191506114779778', '0.131825904205311970493132056385140679'],
        ['-0.8', '0.156'],
        ['0', '1'],
    ])('gibt die Konstante %s + %si mit allen Stellen weiter', (re, im) => {
        const seed = { re: parseFixed(re) ?? 0n, im: parseFixed(im) ?? 0n };
        const address = toAddress({ ...picture, seed });
        expect(parseAddress(address)?.seed).toEqual(seed);
        // Kein Zeichen mehr als nötig
        expect(new URLSearchParams(address).get('cre')).toBe(re);
        expect(new URLSearchParams(address).get('cim')).toBe(im);
    });

    it.each([
        '',
        'f=unbekannt&re=0&im=0&d=1',
        'f=mandelbrot&re=x&im=0&d=1',
        'f=mandelbrot&re=0&im=0&d=0',
        'f=julia&re=0&im=0&d=1',
    ])('lehnt „%s“ ab', (address) => {
        expect(parseAddress(address)).toBeNull();
    });

    it('ersetzt unbekannte Farben durch die üblichen', () => {
        expect(parseAddress('f=mandelbrot&re=0&im=0&d=99&p=x&s=y')).toMatchObject({
            palette: 'ocean',
            shading: 'smooth',
            region: { span: 16 },
        });
    });
});

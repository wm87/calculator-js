import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toFixed } from '../../../src/core/fractal/fixed.ts';
import { degreeOf, FRACTALS, type FractalName } from '../../../src/core/fractal/kinds.ts';
import { magnitude } from '../../../src/core/fractal/nucleus.ts';
import { analysePoint, type Fate, type PointReport } from '../../../src/core/fractal/point.ts';
import type { FixedPoint } from '../../../src/core/fractal/reference.ts';
import { at, exactEscape, ORIGIN } from './oracle.ts';

const LIMIT = 50_000;
/** Bildpunkt der Übersicht */
const PIXEL = 2.6 / 500;

const analyse = (
    fractal: FractalName,
    point: FixedPoint,
    seed = ORIGIN,
    pixel = PIXEL,
): PointReport => analysePoint(fractal, point, seed, pixel, LIMIT);

function modulusOf(fate: Fate): number {
    if (fate.type !== 'periodic' || fate.multiplier === null) throw new Error('kein Multiplikator');
    return Math.hypot(fate.multiplier.re, fate.multiplier.im);
}

function escapeOf(fate: Fate): Extract<Fate, { type: 'escapes' }> {
    if (fate.type !== 'escapes') throw new Error('entkommt nicht');
    return fate;
}

describe('Beweise mit Fehlerschranke', () => {
    it.each<[FractalName, string, string, string, string, number, number]>([
        // z₀ = z₀^d + c genau, |λ| = d·|z₀|^(d−1)
        ['julia', '1.2', '0', '-0.24', '0', 0, 2.4],
        ['julia', '1.1', '0.3', '-0.02', '-0.36', 0, 2 * Math.hypot(1.1, 0.3)],
        ['multibrot3Julia', '1.2', '0', '-0.528', '0', 0, 4.32],
        ['julia', '-1.2', '0', '-0.24', '0', 1, 2.4],
        ['julia', '0.5', '0', '0.25', '0', 0, 1],
        ['multibrot4Julia', '1', '0', '0', '0', 0, 4],
    ])('%s: %s + %si liegt für c = %s + %si genau auf einem Zyklus', (...entry) => {
        const [fractal, re, im, cre, cim, preperiod, size] = entry;
        const { fate } = analyse(fractal, at(re, im), at(cre, cim));
        expect(fate).toMatchObject({ type: 'periodic', period: 1, preperiod });
        expect(modulusOf(fate)).toBeCloseTo(size, 12);
    });

    it.each<[FractalName, string, string, number, number | null]>([
        // x ↦ x² + 0.2 wächst ab 0 streng gegen den Fixpunkt und wiederholt sich nie.
        ['tricorn', '0.2', '0', 1, null],
        ['burningShip', '-0.5', '0', 1, null],
        ['mandelbrot', '0.2', '0', 1, null],
        // Auf der reellen Achse sind alle drei gleich: 0, −2, 2, 2, …
        ['tricorn', '-2', '0', 1, 2],
        ['burningShip', '-2', '0', 1, 2],
        ['mandelbrot', '-2', '0', 1, 2],
        // 0, −1, 0, … und 1, 0, −1, 0, … auf einem anziehenden Zyklus
        ['mandelbrot', '-1', '0', 2, 0],
        ['tricorn', '-1', '0', 2, 0],
        ['julia', '1', '-1', 2, 1],
        ['tricornJulia', '1', '-1', 2, 1],
    ])('%s: %s (c = %s) nähert sich einem Zyklus oder trifft ihn genau', (...entry) => {
        const [fractal, start, seed, period, preperiod] = entry;
        const { fate } = analyse(fractal, at(start), at(seed));
        expect(fate).toMatchObject({ type: 'periodic', period, preperiod });
    });

    it.each([
        ['0.28', '0.96'],
        ['0.6', '0.8'],
    ])('behauptet über %s + %si auf dem Einheitskreis nichts', (re, im) => {
        // |z₀| = 1 genau: Die Bahn bleibt bei c = 0 für immer auf dem Kreis und schließt sich nie.
        const { fate, critical } = analyse('julia', at(re, im));
        expect(fate.type).toBe('open');
        expect(critical).toMatchObject({ type: 'periodic', period: 1 });
    });

    it('rechnet genauer, als der Ausschnitt verlangt, wenn die Bahn es braucht', () => {
        const c = at('-1.999999999999999794547586561915107856');
        for (const fate of [analyse('mandelbrot', c).fate, analyse('julia', ORIGIN, c).fate]) {
            expect(fate).toMatchObject({ type: 'periodic', period: 28, preperiod: null });
            expect(modulusOf(fate)).toBeLessThan(1e-3);
        }
    });

    it('beurteilt dieselbe Konstante in beiden Ebenen gleich', () => {
        const c = { re: toFixed(1e-201), im: toFixed(1) };
        const { fate } = analyse('mandelbrot', c, ORIGIN, 1e-203);
        const { critical } = analyse('julia', ORIGIN, c);
        expect(escapeOf(fate).provenAt).toBe(536);
        expect(critical).toMatchObject({ type: 'escapes', provenAt: 536 });
        expect(analyse('julia', ORIGIN, at('0', '1')).critical?.type).toBe('periodic');
    });

    it('lässt offen, was auch mit allen Stellen nicht zu entscheiden ist', () => {
        // Reelle c dicht vor −2 führen zu chaotischen Bahnen: Jeder Schritt kostet rund ein Bit.
        const { fate, component } = analyse('mandelbrot', at('-1.9'));
        if (fate.type !== 'open') throw new Error('entschieden');
        expect(fate.steps).toBeGreaterThan(500);
        expect(fate.steps).toBeLessThan(LIMIT);
        expect(component).toBeNull();
        // z₀ läuft langsam auf den Zyklus zu, ist aber noch nicht in seiner Fangscheibe.
        const slow = analyse('julia', at('0.3', '0.2'), at('-0.7499999')).fate;
        expect(slow.type).toBe('open');
    });

    it('widerspricht nie der exakten Iteration', async () => {
        const decimal = fc.integer({ min: -200, max: 200 }).map((digits) => String(digits / 100));
        await fc.assert(
            fc.property(
                fc.constantFrom<FractalName>('julia', 'burningShipJulia', 'multibrot3Julia'),
                fc.tuple(decimal, decimal),
                fc.tuple(decimal, decimal),
                (fractal, [re, im], [cre, cim]) => {
                    const [start, c] = [at(re, im), at(cre, cim)];
                    const { fate } = analysePoint(fractal, start, c, PIXEL, 2000);
                    const truth = exactEscape(FRACTALS[fractal].family, start, c, 500, 1088);
                    if (fate.type === 'periodic') expect(truth).toBeNull();
                    if (truth !== null) expect(fate.type).toBe('escapes');
                },
            ),
            { numRuns: 60 },
        );
    });
});

describe('Große Konstanten', () => {
    it.each<[FractalName, string, string]>([
        ['mandelbrot', '255', '0'],
        ['mandelbrot', '256', '0'],
        ['mandelbrot', '257', '0'],
        ['mandelbrot', '-300', '400'],
        ['mandelbrot', '1e16', '0'],
        ['mandelbrot', '1e60', '-1e60'],
        ['multibrot3', '1000', '0'],
        ['multibrot3', '-1e60', '0'],
        ['multibrot4', '0', '1000'],
        ['multibrot4', '1e60', '1e60'],
        ['burningShip', '1000', '-1000'],
        ['tricorn', '-1e20', '3'],
    ])('%s: %s + %si liegt nachweislich nicht in der Menge', (fractal, re, im) => {
        const point = at(re, im);
        const size = Math.hypot(Number(re), Number(im));
        const { orbit, fate } = analyse(fractal, point);
        const { provenAt, distance, potential } = escapeOf(fate);
        // z₁ = c ist nie größer als |c|, z₂ schon.
        expect(provenAt).toBe(2);
        expect(orbit.points.every(Number.isFinite)).toBe(true);
        // So weit draußen ist die Greensche Funktion fast ln|c|.
        expect(potential / Math.log(size)).toBeCloseTo(1, 2);
        // Die Menge liegt im Kreis mit dem Radius 2 um 0 und enthält 0.
        if (distance !== null) {
            expect(distance.from).toBeLessThanOrEqual(size);
            expect(distance.to).toBeGreaterThanOrEqual(size - 2);
            expect(distance.to).toBeLessThan(Infinity);
        }
        const { partner } = FRACTALS[fractal];
        expect(analyse(partner, ORIGIN, point).critical?.type).toBe('escapes');
    });

    it('entscheidet auch Startwerte, die sicher entkommen', async () => {
        const size = fc.double({ min: Math.log(8.1), max: Math.log(1e9), noNaN: true });
        const angle = fc.double({ min: -Math.PI, max: Math.PI, noNaN: true });
        // Mit |z|^d < |c|/2 ist |z₁| > |c|/2, also |z₁|^d > 2·|c| für |c| > 8. Und mit |z|^d > 2·|c| ist
        // der nächste Betrag größer als |c|, von da an wächst er für immer.
        const share = fc.oneof(
            fc.double({ min: 0, max: 0.49, noNaN: true }),
            fc.double({ min: 2.01, max: 1e4, noNaN: true }),
        );
        const polar = (radius: number, phi: number): FixedPoint => ({
            re: toFixed(radius * Math.cos(phi)),
            im: toFixed(radius * Math.sin(phi)),
        });
        await fc.assert(
            fc.property(
                fc.constantFrom<FractalName>(
                    ...(['julia', 'multibrot3Julia', 'multibrot4Julia'] as const),
                    ...(['burningShipJulia', 'tricornJulia'] as const),
                ),
                ...([size, angle, share, angle] as const),
                (fractal, logarithm, phi, factor, psi) => {
                    const degree = degreeOf(FRACTALS[fractal].family);
                    const radius = Math.exp(logarithm);
                    const start = polar((factor * radius) ** (1 / degree), psi);
                    const { fate, critical } = analyse(fractal, start, polar(radius, phi));
                    expect([fate.type, critical?.type]).toEqual(['escapes', 'escapes']);
                },
            ),
        );
    });

    it('findet Zyklen auch weit außerhalb des Bildes', () => {
        // 300² − 89 700 = 300
        const { fate, critical } = analyse('julia', at('300'), at('-89700'));
        expect(fate).toMatchObject({ type: 'periodic', period: 1 });
        expect(modulusOf(fate)).toBe(600);
        expect(critical?.type).toBe('escapes');
    });
});

describe('Langsame und neutrale Zyklen', () => {
    it.each([
        ['-0.7499', '0'],
        ['0.3699', '0.16'],
        ['-0.3904', '-0.5867'],
        ['0.2789', '0.0108'],
    ])('erkennt %s + %si dicht am Rand der Kardioide', (re, im) => {
        const { fate, component } = analyse('mandelbrot', at(re, im));
        expect(fate).toMatchObject({ type: 'periodic', period: 1, preperiod: null });
        // |1 − √(1 − 4c)| < 1 in der ganzen Kardioide
        expect(modulusOf(fate)).toBeLessThan(1);
        expect(modulusOf(fate)).toBeGreaterThan(0.999);
        expect(component?.period).toBe(1);
    });

    it('findet auch langsame Zyklen höherer Periode', () => {
        // Kreis der Periode 2 um −1: λ = 4(c + 1)
        const { fate } = analyse('mandelbrot', at('-1.24995'));
        expect(fate).toMatchObject({ type: 'periodic', period: 2 });
        expect(modulusOf(fate)).toBeCloseTo(0.9998, 9);
    });

    it.each([
        ['0.25', '0'],
        ['-0.75', '0'],
        ['0.37', '0.16'],
        ['-1.25', '0'],
    ])('%s + %si liegt genau auf dem Rand und damit in der Menge', (re, im) => {
        const bounded = { type: 'open', isBounded: true };
        expect(analyse('mandelbrot', at(re, im)).fate).toMatchObject(bounded);
        expect(analyse('julia', at('0.1'), at(re, im)).critical).toMatchObject(bounded);
    });
});

describe('Komponente eines Punkts', () => {
    it.each([
        [
            '-0.101096363845622161025785446317253749725408455167887180833',
            '0.9562865108091415007710960945847154640501005853300760294',
            1.2e-55,
            207,
            3.32e-53,
        ],
        ['-0.101096363588064547659051', '0.956286511110582440929178', 7e-23, 154, 9.6e-21],
        ['-1.7549', '0', PIXEL, 3, 0.01904],
    ])('nennt für %s + %si das eigene Minibrot', (re, im, pixel, period, size) => {
        for (const resolution of [pixel, PIXEL]) {
            const { fate, component } = analyse('mandelbrot', at(re, im), ORIGIN, resolution);
            expect(fate).toMatchObject({ type: 'periodic', period });
            if (component === null) throw new Error('keine Komponente');
            expect(component.period).toBe(period);
            expect(magnitude(component) / size).toBeCloseTo(1, 1);
        }
    });
});

/** Punkte der Julia-Menge zu z² + c: Urbilder des abstoßenden Fixpunkts */
function juliaPoints(cx: number, cy: number): (readonly [number, number])[] {
    const root = (x: number, y: number): readonly [number, number] => {
        const size = Math.hypot(x, y);
        const im = Math.sqrt(Math.max(0, size - x) / 2);
        return [Math.sqrt(Math.max(0, size + x) / 2), y < 0 ? -im : im];
    };
    const [rx, ry] = root(1 - 4 * cx, -4 * cy);
    let points: (readonly [number, number])[] = [[(1 + rx) / 2, ry / 2]];
    for (let depth = 0; depth < 12; depth += 1) {
        points = points.flatMap(([x, y]) => {
            const [u, v] = root(x - cx, y - cy);
            return [
                [u, v],
                [-u, -v],
            ] as const;
        });
    }
    return points;
}

describe('Abstand und Potential', () => {
    it.each([
        ['1', '0', false],
        ['0.355', '0.355', false],
        ['-1', '1', false],
        ['-0.123', '0.745', true],
        ['-1', '0', true],
    ])('schließt den Abstand zur Julia-Menge zu c = %s + %si ein', (re, im, isConnected) => {
        const set = juliaPoints(Number(re), Number(im));
        let checked = 0;
        for (const [x, y] of [
            [0.01, 0],
            [0.0001, 0.0001],
            [0, 0.003],
            [1.3, 0.4],
            [-0.6, 1.1],
        ] as const) {
            const { fate, critical } = analyse('julia', at(String(x), String(y)), at(re, im));
            if (fate.type !== 'escapes' || fate.distance === null) continue;
            checked += 1;
            const { from, to } = fate.distance;
            const measured = Math.min(...set.map(([u, v]) => Math.hypot(u - x, v - y)));
            // Der Koebe-Viertelsatz gilt nur für zusammenhängende Mengen; sonst fehlt die Schranke.
            expect(critical?.type).toBe(isConnected ? 'periodic' : 'escapes');
            expect(from === null).toBe(!isConnected);
            expect(from ?? 0).toBeLessThanOrEqual(measured);
            expect(to).toBeGreaterThan(0.95 * measured);
            // Alle Punkte der Menge liegen im Kreis mit dem Radius max(2, |c|).
            expect(to).toBeLessThanOrEqual(Math.hypot(x, y) + 2);
        }
        expect(checked).toBeGreaterThan(1);
    });

    it('nennt ein Potential, das außen nie 0 ist', () => {
        const late = escapeOf(analyse('mandelbrot', at('-0.75', '0.002')).fate);
        expect(late.provenAt).toBe(1571);
        expect(late.potential).toBe(0);
        // ln|z|/2^(n−1) mit n kurz nach 1571
        expect(late.logPotential).toBeGreaterThan(-475);
        expect(late.logPotential).toBeLessThan(-471);
        // G(c) = lim ln|z_n|/2^(n−1) mit z₁ = c
        const far = escapeOf(analyse('mandelbrot', at('4')).fate);
        expect(far.potential).toBeCloseTo(Math.log(404) / 4, 4);
        expect(10 ** far.logPotential).toBeCloseTo(far.potential, 12);
        // Weit draußen wird G zu ln|c|, bei jedem Grad.
        const cubic = escapeOf(analyse('multibrot3', at('3.9')).fate);
        expect(cubic.potential / Math.log(3.9)).toBeCloseTo(1, 1);
    });

    it('bleibt bei c = 0 auf der sicheren Seite', () => {
        for (const radius of [1.001, 1.5, 3]) {
            const { distance } = escapeOf(analyse('julia', at(String(radius))).fate);
            expect(distance?.from ?? Infinity).toBeLessThanOrEqual(radius - 1);
            expect(distance?.to).toBeGreaterThanOrEqual(radius - 1);
        }
    });
});

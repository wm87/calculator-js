import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isEscaped, isInside, OPEN } from '../../../src/core/fractal/codes.ts';
import { toFixed } from '../../../src/core/fractal/fixed.ts';
import type { FractalName } from '../../../src/core/fractal/kinds.ts';
import { nearMainBody, periodInMainBody, periodNear } from '../../../src/core/fractal/main-body.ts';
import { componentAt } from '../../../src/core/fractal/nucleus.ts';
import { escapeNear } from '../../../src/core/fractal/perturbation.ts';
import {
    computeOrbit,
    findNucleus,
    referenceBits,
    truePeriod,
} from '../../../src/core/fractal/reference.ts';
import { needsReference } from '../../../src/core/fractal/scene.ts';
import { createPlan } from '../../../src/core/fractal/track.ts';
import { findTrap } from '../../../src/core/fractal/trap.ts';
import { at, exactEscape, openView, ORIGIN, PROBES, type View } from './oracle.ts';

const LIMIT = 4000;

/** Vergleicht verstreute Bildpunkte mit der exakten Iteration. */
function expectTruth(view: View): void {
    const { sampler, exact } = openView(view);
    const sample = sampler(LIMIT);
    for (const [x, y] of PROBES) {
        const [value, truth] = [sample(x, y), exact(x, y, LIMIT)];
        if (truth === null) expect(value).toBeLessThan(0);
        else expect(value).toBeCloseTo(truth, 2);
    }
}

/** Konstanten in winzigen Minibrots, mit allen Stellen */
const DEEP_SEED = at(
    '-0.1010963638456221610257854457398480918555522281191566207312831692',
    '0.9562865108091415007710960577286841595608287386075109063351332057',
);
const DEEP_CUBIC_SEED = at(
    '0.597808981679618694652506434257654837012042851884065260109333005901',
    '0.713788684732216028008497404249394853164078030036993781178114334022',
);

describe('Julia-Mengen in der Tiefe', () => {
    it.each<[FractalName, string, string, string, string, number]>([
        // Um 0 wird die Abweichung im ersten Schritt quadriert, obwohl der Zyklus abstößt.
        ['julia', '0', '1', '0', '0', 1e-28],
        ['julia', '0', '1', '0', '0', 1e-60],
        ['julia', '-2', '0', '0', '0', 1e-100],
        ['burningShipJulia', '-2', '0', '0', '0', 1e-100],
        // Hier sind δ² oder schon δ für Gleitkommazahlen zu klein.
        ['julia', '0', '1', '0', '0', 1e-165],
        ['julia', '0', '1', '0', '0', 1e-240],
        ['julia', '0', '1', '0', '1', 1e-240],
        ['julia', '-2', '0', '2', '0', 1e-240],
        ['julia', '0', '0', '1', '0', 1e-240],
        ['tricornJulia', '-2', '0', '2', '0', 1e-240],
        ['burningShipJulia', '-2', '0', '0', '0', 1e-200],
        ['multibrot3Julia', '0', '1.25', '0', '0', 1e-150],
        ['multibrot4Julia', '-1.2', '0', '0', '0', 1e-120],
        // Bis δ groß genug ist, vergehen hier mehrere Umläufe um einen kaum abstoßenden Fixpunkt.
        ['julia', '0.24', '0', '0.6', '0', 1e-240],
        // Die Mitte liegt neben 0, manche Bildpunkte sind näher daran.
        ['julia', '0', '1', '1e-241', '1e-241', 1e-240],
        // Schon die Referenz entscheidet das ganze Bild: entkommen oder angezogen.
        ['julia', '1', '0', '0.5', '0', 1e-240],
        ['julia', '0', '0', '0.5', '0', 1e-240],
    ])('%s mit c = %s + %si um %s + %si bei %d', (fractal, cre, cim, re, im, span) => {
        expectTruth({ fractal, center: at(re, im), span, seed: at(cre, cim) });
    });

    it.each<[string, string, string, string, string, number, number, number]>([
        // Auf der abstoßenden Richtung: Jeder Umlauf entfernt den Punkt um δ², später entkommt er.
        ['1/4 rechts von 1/2', '0.25', '0', '0.5', '0', 1e-17, 10, 0],
        ['1/4 links von −1/2', '0.25', '0', '-0.5', '0', 1e-17, -10, 0],
        // Hier wächst der Abstand nur um 2δ³.
        ['−3/4 über −1/2', '-0.75', '0', '-0.5', '0', 1e-9, 0, 10],
        // Die Mitte selbst liegt neben dem neutralen Punkt, ihre Bahn sieht aber geschlossen aus.
        ['−3/4 in der Mitte', '-0.75', '0', '-0.5', '1e-42', 1e-40, 0, 0],
        ['1/4 + i/2 neben i/2', '0.25', '0.5', '0', '0.5', 1e-12, 10, 10],
    ])(
        'hält Stillstand neben einem neutralen Zyklus nicht für einen Beweis: %s',
        (_, cre, cim, re, im, span, right, up) => {
            const size = { width: 61, height: 41 };
            const view = {
                fractal: 'julia',
                center: at(re, im),
                span,
                seed: at(cre, cim),
            } as const;
            const { sampler } = openView({ ...view, size });
            expect(sampler(100_000)(30.5 + right, 20.5 - up)).toBe(OPEN);
        },
    );

    it('nimmt nicht die Periode eines abstoßenden Zyklus nebenan', () => {
        // −0.5 ± 0.1i ist bei c = −0.74 ein abstoßender 2-Zyklus, angezogen wird alles vom Fixpunkt.
        const { reference, sampler, exact } = openView({
            fractal: 'julia',
            center: at('-0.5', '0.1'),
            span: 1e-9,
            seed: at('-0.74'),
        });
        expect(reference.main.cycle?.period).toBeGreaterThan(1);
        const inside = PROBES.filter(([x, y]) => exact(x, y, LIMIT) === null);
        expect(inside.length).toBeGreaterThan(5);
        for (const [x, y] of inside) expect(sampler(100_000)(x, y)).toBe(-1);
    });

    it.each([
        ['0', '1', '0', -2],
        ['-2', '0', '2', -1],
    ])('erkennt die Mitte genau auf einem abstoßenden Zyklus: c = %s + %si', (re, im, z, value) => {
        const size = { width: 61, height: 41 };
        const view = { fractal: 'julia', center: at(z), span: 1e-30, seed: at(re, im) } as const;
        expect(openView({ ...view, size }).sampler(LIMIT)(30.5, 20.5)).toBe(value);
    });

    it('hält sich auch bei winzigem δ an die Iterationsgrenze', () => {
        const view: View = {
            fractal: 'julia',
            center: at('0', '1'),
            span: 1e-240,
            seed: at('0', '1'),
        };
        const { sampler, exact } = openView(view);
        expect(exact(3, 4, 100)).toBeNull();
        expect(sampler(100)(3, 4)).toBe(OPEN);
    });

    it.each<[FractalName, typeof DEEP_SEED, number]>([
        ['julia', DEEP_SEED, 1e-27],
        ['julia', DEEP_SEED, 1e-30],
        ['multibrot3Julia', DEEP_CUBIC_SEED, 3.5e-21],
    ])('%s: um 0 zählen alle Stellen einer tiefen Konstante bei %#', (fractal, seed, span) => {
        expectTruth({ fractal, center: ORIGIN, span, seed });
    });

    it('fängt nur in der Nähe eines anziehenden Zyklus ein', () => {
        const seed = componentAt(
            'quadratic',
            { re: toFixed(-2) + toFixed(5.259581784015999e-14), im: 0n },
            24,
            1e-25,
        )?.nucleus;
        if (seed === undefined) throw new Error('Zentrum fehlt');
        const { sampler, exact } = openView({
            fractal: 'julia',
            center: ORIGIN,
            span: 8.2e-14,
            seed,
        });
        const values = PROBES.map(([x, y]) => [sampler(LIMIT)(x, y), exact(x, y, LIMIT)] as const);
        for (const [value, truth] of values) {
            expect(isInside(value)).toBe(truth === null);
        }
        expect(values.some(([value]) => isInside(value))).toBe(true);
        expect(values.some(([value]) => isEscaped(value))).toBe(true);
    });

    it.each<[FractalName, string, string, number]>([
        ['julia', '-0.12', '0.75', -3],
        ['julia', '-1', '0', -2],
        ['multibrot3Julia', '0.1', '0.1', -1],
        ['multibrot4Julia', '0.1', '0.1', -1],
        ['burningShipJulia', '-1', '0.01', -2],
        ['tricornJulia', '-0.1', '0.1', -1],
    ])('%s mit c = %s + %si ist innen Periode %d', (fractal, re, im, value) => {
        for (const span of [1e-14, 1e-200]) {
            const view = { fractal, center: at('0.01', '0.02'), span, seed: at(re, im) };
            const sample = openView(view).sampler(LIMIT);
            for (const [x, y] of PROBES) expect(sample(x, y)).toBe(value);
        }
    });

    it('weiß, ab wann Gleitkommazahlen am kritischen Punkt nicht mehr genügen', () => {
        const view: View = { fractal: 'julia', center: ORIGIN, span: 1e-7, seed: DEEP_SEED };
        const { sampler, direct, exact } = openView(view);
        const error = (sample: (x: number, y: number) => number): number =>
            Math.max(...PROBES.map(([x, y]) => Math.abs(sample(x, y) - (exact(x, y, LIMIT) ?? 0))));
        expect(error(sampler(LIMIT))).toBeLessThan(1e-3);
        expect(error(direct(LIMIT))).toBeGreaterThan(1);
        const isDeep = (fractal: FractalName, span: number): boolean =>
            needsReference({ fractal, region: { ...ORIGIN, span } });
        expect(isDeep('julia', 1e-5)).toBe(true);
        expect(isDeep('multibrot4Julia', 1e-3)).toBe(true);
        expect(isDeep('julia', 1e-4)).toBe(false);
        expect(isDeep('mandelbrot', 1e-8)).toBe(false);
        expect(isDeep('mandelbrot', 1e-10)).toBe(true);
    });
});

describe('Parameterebene in der Tiefe', () => {
    it.each<[FractalName, string, string, number, number]>([
        ['mandelbrot', '-0.1', '0.1', 0.9e-9, -1],
        ['mandelbrot', '-1.7545', '0.001', 0.9e-9, -3],
        ['mandelbrot', '-1.1', '0.05', 1e-120, -2],
        ['multibrot3', '0.1', '0.1', 0.9e-9, -1],
        ['multibrot4', '0.1', '0.1', 0.9e-9, -1],
        ['tricorn', '-0.1', '0.1', 0.9e-9, -1],
        ['burningShip', '-0.1', '0.1', 0.9e-9, -1],
        ['burningShip', '-1.01', '0.001', 1e-30, -2],
    ])('%s um %s + %si zeigt bei %d das Innere', (fractal, re, im, span, value) => {
        const sample = openView({ fractal, center: at(re, im), span }).sampler(LIMIT);
        for (const [x, y] of PROBES) expect(sample(x, y)).toBe(value);
    });

    it.each<[FractalName, string, string, number]>([
        // Reelle Mitten bleiben oft beschränkt, ohne in einem Zyklus zu enden.
        ['mandelbrot', '-1.8', '0', 1e-15],
        ['mandelbrot', '-1.8', '0', 2.6e-20],
        ['mandelbrot', '-1.8', '0', 1e-100],
        ['mandelbrot', '-1.9', '0', 1e-15],
        ['mandelbrot', '-1.9', '0', 1e-20],
        ['mandelbrot', '-1.9', '0', 1e-100],
        ['multibrot4', '-1.25', '0', 1e-30],
        ['burningShip', '-1.762', '0.028', 1e-20],
        ['tricorn', '-1.1', '0.35', 1e-20],
        ['multibrot3', '0.42', '0.62', 1e-20],
    ])('%s um %s + %si stimmt bei %d mit der exakten Iteration überein', (...entry) => {
        const [fractal, re, im, span] = entry;
        expectTruth({ fractal, center: at(re, im), span });
    });

    /**
     * So viele Bildpunkte weit verschiebt die Störungsrechnung einen Punkt höchstens: In 1500
     * Schritten vernachlässigt sie jeweils 2⁻³² eines Abstands von höchstens 40.
     */
    const DOUBT = 1e-4;

    /** Burning Ship an Stellen, an denen schon die Umgebung jedes Bildpunkts chaotisch ist */
    const CHAOTIC: readonly (readonly [string, string, number, number])[] = [
        ['-1.6165', '0', 33, 0],
        ['-1.6335', '0', 10, 1],
        ['-1.7364', '0', 17, 0],
        ['-0.9898', '0.4970', 10, 0],
    ];

    it.each(CHAOTIC)(
        'erkennt, wo das Bild feiner ist als jede Gleitkommazahl: %s + %si bei 10^-%i',
        (re, im, depth, probe) => {
            const [x, y] = PROBES[probe] ?? [0, 0];
            const { judge } = openView({
                fractal: 'burningShip',
                center: at(re, im),
                span: 10 ** -depth,
            });
            const [truth, beside] = [0, 1e-13].map((shift) => judge(x + shift, y, 1500, DOUBT));
            expect(truth?.isSettled).toBe(false);
            expect(Math.abs((truth?.truth ?? 0) - (beside?.truth ?? 0))).toBeGreaterThan(0.5);
        },
    );

    it('stimmt auch an zufälligen Stellen überein', async () => {
        const decimal = fc
            .integer({ min: -20000, max: 5000 })
            .map((digits) => (digits / 10_000).toFixed(4));
        await fc.assert(
            fc.property(
                fc.constantFrom<FractalName>('mandelbrot', 'multibrot3', 'burningShip', 'julia'),
                decimal,
                fc.oneof(fc.constant('0'), decimal),
                fc.integer({ min: 10, max: 60 }),
                (fractal, re, im, depth) => {
                    const seed = at('-0.7018', '-0.3842');
                    const view = { fractal, center: at(re, im), span: 10 ** -depth, seed };
                    const { sampler, judge } = openView(view);
                    const settled = PROBES.slice(0, 2)
                        .map(([x, y]) => ({ x, y, ...judge(x, y, 1500, DOUBT) }))
                        .filter(({ isSettled }) => isSettled);
                    // Über Stellen im Chaos lässt sich nichts sagen; dafür kommt ein anderer Fall dran.
                    fc.pre(settled.length > 0);
                    for (const { x, y, truth } of settled) {
                        const value = sampler(1500)(x, y);
                        if (truth === null) expect(value).toBeLessThan(0);
                        else expect(Math.abs(value - truth)).toBeLessThan(0.05);
                    }
                },
            ),
            {
                numRuns: 60,
                examples: CHAOTIC.map(([re, im, depth]) => ['burningShip', re, im, depth]),
            },
        );
    }, 120_000);

    it('endet auch genau im Zentrum einer fremden Komponente', () => {
        // Periode 40 am Minibrot der Periode 20; bei ungeraden Bildmaßen liegt die Mitte genau auf c.
        const center = at('-1.999999999986535470632416347963269');
        const size = { width: 151, height: 101 };
        const view = openView({ fractal: 'mandelbrot', center, span: 7.96e-23, size });
        expect(view.reference.period).toBe(20);
        const sample = view.sampler(15_458);
        expect(sample(75.5, 50.5)).toBe(-40);
        expect(sample(76.5, 50.5)).toBe(-40);
    });

    it('findet zum Inneren eines Minibrots dessen Zentrum, auch wenn es weit neben dem Bild liegt', () => {
        const center = at(
            '-0.743643887037158704752191506114778291438196625',
            '0.131825904205311970493132056385139683587672497',
        );
        const { reference, sampler } = openView({ fractal: 'mandelbrot', center, span: 1.789e-34 });
        expect(reference.period).toBe(8007);
        for (const [x, y] of PROBES) expect(sampler(1_500_000)(x, y)).toBe(-8007);
    });

    it('rechnet nach einer abgeschnittenen Referenz nicht ohne deren Stellen weiter', () => {
        const center = at('-0.7436438870371587', '0.1318259042053119');
        const { reference, sampler } = openView({ fractal: 'mandelbrot', center, span: 1e-20 });
        expect(isEscaped(sampler(200_000)(3, 4))).toBe(true);
        // Nach 300 Schritten ist δ noch winzig neben z; ein Neubeginn verlöre die Lage des Punkts.
        const orbit = computeOrbit('quadratic', ORIGIN, center, 300, 200);
        expect([orbit.isEscaped, orbit.isStopped, orbit.cycle]).toEqual([false, false, null]);
        const cut = { ...reference, main: orbit, critical: orbit, point: center, period: null };
        expect(escapeNear(createPlan(cut, 1e-20), 1e-22, 0, 10_000)).toBe(OPEN);
    });
});

describe('Hauptkörper und Fangradius', () => {
    it('entscheidet Kardioide und Kreis auch um einen fernen Punkt', async () => {
        const unit = fc.double({ min: -1, max: 1, noNaN: true });
        await fc.assert(
            fc.property(unit, unit, unit, unit, (x, y, dx, dy) => {
                const point = { re: toFixed(2 * x - 0.5), im: toFixed(y) };
                const body = nearMainBody(point, 0.5);
                if (body === null) throw new Error('zu weit weg');
                const [cx, cy] = [2 * x - 0.5 + dx / 4, y + dy / 4];
                const margin = [-1e-9, 1e-9].map((shift) => periodInMainBody(cx + shift, cy));
                fc.pre(margin[0] === margin[1]);
                expect(periodNear(body, dx / 4, dy / 4)).toBe(margin[0]);
            }),
        );
    });

    it.each([1e-12, 1e-100, 1e-240])('trennt am Rand der Kardioide in der Tiefe %d', (span) => {
        // c = λ/2 − λ²/4 mit λ = (3 + 4i)/5 liegt genau auf dem Rand; nach außen zeigt 1 − λ mal λ.
        const body = nearMainBody(at('0.37', '0.16'), span);
        if (body === null) throw new Error('zu weit weg');
        const outward = [0.6 * 0.4 + 0.8 * 0.8, 0.8 * 0.4 - 0.6 * 0.8] as const;
        expect(periodNear(body, outward[0] * span, outward[1] * span)).toBe(0);
        expect(periodNear(body, -outward[0] * span, -outward[1] * span)).toBe(1);
        const cusp = nearMainBody(at('0.25'), span);
        if (cusp === null) throw new Error('zu weit weg');
        expect(periodNear(cusp, span / 2, 0)).toBe(0);
        expect(periodNear(cusp, -span / 2, 0)).toBe(1);
        expect(periodNear(cusp, 0, span / 2)).toBe(1);
        expect(nearMainBody(at('0.5', '0.5'), span)).toBeNull();
    });

    it('fängt genau das ein, was bleibt', () => {
        // f(z) = z² + 0.24 zieht um 0.4 alles an, was näher liegt als der abstoßende Punkt 0.6.
        const fixed = (x: number) => ({ points: Float64Array.from([x, 0]), start: 0, period: 1 });
        const radius = findTrap('quadratic', fixed(0.4), 0)?.radius ?? 0;
        expect(radius).toBeGreaterThan(0.05);
        expect(radius).toBeLessThan(0.2);
        expect(findTrap('quadratic', fixed(0.6), 0)).toBeNull();
        // Schwankt die Konstante zu stark oder klafft der Umlauf, gibt es keine Scheibe.
        expect(findTrap('quadratic', fixed(0.4), 0.1)).toBeNull();
        expect(findTrap('quadratic', fixed(0.4), 0, 0.1)).toBeNull();
        expect(findTrap('cubic', fixed(0), 0)?.radius).toBeGreaterThan(0.4);
        expect(findTrap('quartic', fixed(0), 0)?.radius).toBeGreaterThan(0.4);
    });

    it('nennt die wahre Periode eines Umlaufs und seinen Punkt nächst 0', () => {
        // z² − 1 hat den Zyklus 0, −1. Drei Umläufe davon sind immer noch Periode 2.
        const points = Float64Array.from({ length: 12 }, (_, index) => (index % 4 === 0 ? -1 : 0));
        expect(findTrap('quadratic', { points, start: 0, period: 6 }, 0)).toMatchObject({
            at: 1,
            period: 2,
        });
    });
});

describe('Referenzen', () => {
    it('hält Rauschen nicht für ein Zentrum', () => {
        const center = at('-1.8');
        expect(findNucleus('quadratic', center, 509, 5.2e-20, 163)).toBeNull();
        expect(truePeriod('quadratic', center, 6, 163)).toBe(6);
    });

    it('endet, sobald sie allen Bildpunkten gedient hat', () => {
        const { reference } = openView({ fractal: 'mandelbrot', center: at('-1.9'), span: 1e-20 });
        expect(reference.main.isStopped).toBe(true);
        expect(reference.main.last).toBeLessThan(500);
    });

    it('rechnet Julia-Mengen so genau, wie die Potenz am kritischen Punkt verlangt', () => {
        const pixel = 2 ** -100;
        expect(referenceBits('quadratic', 'parameter', pixel)).toBe(164);
        expect(referenceBits('quadratic', 'dynamic', pixel)).toBe(264);
        expect(referenceBits('quartic', 'dynamic', pixel)).toBe(464);
    });

    it.each([
        // Knospen in Minibrots: Die Teilzyklen liegen näher beieinander als 10⁻⁹.
        ['-0.101096363588064547659051', '0.956286511110582440929178', 7e-23, 154],
        [
            '-0.10109636384562200827928753046313122',
            '0.9562865108091413316337519504777052',
            1e-33,
            369,
        ],
    ])('kürzt den Zyklus von %s + %si nicht zu weit', (re, im, pixel, period) => {
        const bits = referenceBits('quadratic', 'parameter', pixel * 2 ** -32);
        const orbit = computeOrbit('quadratic', ORIGIN, at(re, im), 50_000, bits);
        expect(orbit.cycle?.period).toBe(period);
        // Unabhängig davon: Nach einem Teil der Periode ist die wahre Bahn nicht zurück.
        expect(exactEscape('quadratic', ORIGIN, at(re, im), 3000, 400)).toBeNull();
    });
});

import { describe, expect, it, vi } from 'vitest';
import type { Config } from './chart-double.ts';
import { sceneOf, type CalculusScene } from '../../src/calculus/scene.ts';
import {
    reportAntiderivative,
    reportDerivative,
    reportIntegral,
    reportTangent,
    type CalculusReport,
} from '../../src/core/calculus/reports.ts';
import type { SamplePoint } from '../../src/core/curve/sampling.ts';
import { largestRiseAt, runsForward, shareBeside } from '../core/curve/polyline.ts';

vi.mock('chart.js', () => import('./chart-double.ts'));

function sceneFor({ graph }: CalculusReport): CalculusScene {
    const scene = sceneOf(graph);
    if (scene === null) throw new Error('kein Bild');
    return scene;
}
const integral = (source: string, from: string, to: string): CalculusScene =>
    sceneFor(reportIntegral(source, from, to, null));
const tangent = (source: string, position: string): CalculusScene =>
    sceneFor(reportTangent(source, position, null));

const pointsOf = ({ lines }: CalculusScene, label: string): readonly SamplePoint[] =>
    lines.find((line) => line.label === label)?.points ?? [];
const isDrawn = ({ y }: SamplePoint): boolean => y !== null;

describe('gezeichnete Kurven', () => {
    const [cos, ln, sqrt] = [Math.cos, Math.log, Math.sqrt];
    // Die Vergleichsfunktionen sind von Hand geschrieben und gehen nicht durch den Term.
    it.each<[string, (x: number) => number, (x: number) => number]>([
        ['ln(x)', ln, (x) => (x > 0 ? 1 / x : NaN)],
        ['ln(cos(x))', (x) => ln(cos(x)), (x) => (cos(x) > 0 ? -Math.tan(x) : NaN)],
        ['ln(x²-1)', (x) => ln(x * x - 1), (x) => (x * x > 1 ? (2 * x) / (x * x - 1) : NaN)],
        [
            'ln((1+x)/(1-x))',
            (x) => ln((1 + x) / (1 - x)),
            (x) => (x * x < 1 ? 2 / (1 - x * x) : NaN),
        ],
        ['ln(ln(x))', (x) => ln(ln(x)), (x) => (x > 1 ? 1 / (x * ln(x)) : NaN)],
        ['√x·√x', (x) => sqrt(x) ** 2, (x) => (x >= 0 ? 1 : NaN)],
        ['√(x-9)', (x) => sqrt(x - 9), (x) => 0.5 / sqrt(x - 9)],
        ['|x-1/3|', (x) => Math.abs(x - 1 / 3), (x) => Math.sign(x - 1 / 3)],
        ['tan(x)', Math.tan, (x) => cos(x) ** -2],
        [
            'sin(60π·x)',
            (x) => Math.sin(60 * Math.PI * x),
            (x) => 60 * Math.PI * cos(60 * Math.PI * x),
        ],
        [
            'e^(-(x-100)²)',
            (x) => Math.exp(-((x - 100) ** 2)),
            (x) => -2 * (x - 100) * Math.exp(-((x - 100) ** 2)),
        ],
    ])('zeigt %s und die Ableitung genau dort, wo es sie gibt', (source, f, slope) => {
        const scene = sceneFor(reportDerivative(source, 1, null));
        for (const [label, expected] of [
            ['f', f],
            ['f′', slope],
        ] as const) {
            const points = pointsOf(scene, label);
            expect(shareBeside(points, expected, scene.view), label).toBeLessThan(0.005);
            // Am Rand gilt ein Rundungsrest von 10⁻¹² noch als Rand.
            const isOutside = ({ x }: SamplePoint): boolean =>
                [x - 1e-9, x, x + 1e-9].every((place) => Number.isNaN(expected(place)));
            const strays = points.filter((point) => isDrawn(point) && isOutside(point));
            expect(strays, label).toEqual([]);
            expect(runsForward(points)).toBe(true);
        }
    });

    it('zeigt auch die Stammfunktion nur im Definitionsbereich von f', () => {
        const scene = sceneFor(reportAntiderivative('√x·√x', null));
        for (const label of ['f', 'F']) {
            const drawn = pointsOf(scene, label).filter(isDrawn);
            expect(Math.min(...drawn.map(({ x }) => x))).toBeCloseTo(0, 9);
        }
    });

    const turns = (offset: number): number[] => [-2, -1, 0, 1].map((k) => (k + offset) * Math.PI);
    it.each<[string, CalculusReport, string, readonly number[]]>([
        ['f′ von |x-1/3|', reportDerivative('|x-1/3|', 1, null), 'f′', [1 / 3]],
        ['f′ von |sin(x)|', reportDerivative('|sin(x)|', 1, null), 'f′', turns(0)],
        ['arctan(1/(x-1/3))', reportDerivative('arctan(1/(x-1/3))', 1, null), 'f', [1 / 3]],
        ['f″ von tan(x)', reportDerivative('tan(x)', 2, null), 'f″', turns(0.5)],
        ['tan(x) neben f″', reportDerivative('tan(x)', 2, null), 'f', turns(0.5)],
        ['1/sin(x) neben f″', reportDerivative('1/sin(x)', 2, null), 'f', turns(0)],
        ['|x|/x', reportIntegral('|x|/x', '-1', '2', null), 'f', [0]],
        ['1/x neben der Tangente', reportTangent('1/x', '0.1', null), 'f', [0]],
        ['tan(x) neben der Tangente', reportTangent('tan(x)', '1.5', null), 'f', [Math.PI / 2]],
    ])('zieht bei %s keine Linie über Sprünge und Pole', (_, report, label, places) => {
        const scene = sceneFor(report);
        const inside = places.filter((x) => x > scene.view.from && x < scene.view.to);
        expect(inside.length).toBeGreaterThan(0);
        const height = scene.view.high - scene.view.low;
        expect(largestRiseAt(pointsOf(scene, label), inside)).toBeLessThan(0.01 * height);
    });

    it('unterbricht auch einen Pol, an dem beide Seiten nach oben laufen', () => {
        const points = pointsOf(sceneFor(reportAntiderivative('tan(x)', null)), 'F');
        for (const pole of turns(0.5)) {
            const gap = points.find(({ x, y }) => y === null && Math.abs(x - pole) < 1e-6);
            expect(gap, String(pole)).toBeDefined();
        }
    });
});

/** Anteil der Bildhöhe, über den sich die sichtbaren Punkte einer Kurve erstrecken */
function shownRise(scene: CalculusScene, label: string): number {
    const { low, high } = scene.view;
    const visible = pointsOf(scene, label).flatMap(({ y }) =>
        y !== null && y >= low && y <= high ? [y] : [],
    );
    return (Math.max(...visible) - Math.min(...visible)) / (high - low);
}

describe('Höhe des Bilds', () => {
    it.each<[string, 1 | 2, number, number]>([
        // Größte Höhe des Bilds und der Anteil, den f davon mindestens füllen soll
        ['sin(1/x)', 1, 15, 0.2],
        ['cos(1/x)', 1, 15, 0.2],
        ['x·sin(1/x)', 1, 10, 0.2],
        ['sin(π/x)', 1, 15, 0.2],
        ['tanh(1000x)', 1, 3, 0.8],
        ['tan(x)', 1, 300, 0.9],
        ['tan(x)', 2, 400, 0.9],
        ['1/sin(x)', 2, 300, 0.9],
        // Breite Gipfel gehören dagegen ganz ins Bild.
        ['x^10', 1, 1e9, 0.2],
    ])('lässt bei %s neben der %d. Ableitung f erkennen', (source, order, height, share) => {
        const scene = sceneFor(reportDerivative(source, order, null));
        expect(scene.view.high - scene.view.low).toBeLessThan(height);
        expect(shownRise(scene, 'f')).toBeGreaterThan(share);
    });

    it('zeigt breite Gipfel ganz', () => {
        const { view } = sceneFor(reportDerivative('x^10', 1, null));
        expect(view.high).toBeGreaterThan(10 * 5 ** 9);
    });
});

describe('Ausschnitt ohne vorgegebene Stelle', () => {
    it.each([
        'x²',
        'sin(x)',
        '1/x',
        'e^x',
        'e^(-x)',
        'ln(x)',
        'tan(x)',
        'x²·sin(3x)',
        '1/(1+x²)',
        'x^x',
        '5',
        '|x|',
        // Der größte Wert ist zu sehen, auch wenn f erst weit draußen ausläuft.
        'x/(x²+1)',
        '4x/(x²+4)',
        'x/(x²+9)',
        'x³/(x^4+16)',
        'ln(1+x²)/x',
        'x·e^(-|x|/5)',
        'e^(-x²/100)',
        'sin(π/x)',
        // Je näher bei null, desto höher die Gipfel: Das ist kein Bereich, sondern ein Pol.
        'cos(1/x)/x²',
    ])('bleibt für %s der übliche', (source) => {
        const { view } = sceneFor(reportDerivative(source, 1, null));
        expect([view.from, view.to]).toEqual([-5, 5]);
    });

    it.each<[string, readonly [number, number], number]>([
        // Der Abschnitt, der zu sehen sein soll, und die größte sinnvolle Breite
        ['√(x-9)', [9, 15], 15],
        ['ln(x-6)', [6, 12], 15],
        ['√(-x-9)', [-15, -9], 15],
        ['√(x²-36)', [-8, 8], 25],
        ['1/√(x²-100)', [-12, 12], 40],
        ['√(1-(x-100)²)', [99, 101], 4],
        ['e^(-(x-100)²)', [98.5, 101.5], 8],
        ['e^(-(x-100)²/450)/(15·√(2π))', [75, 125], 150],
        ['e^(-1000x²)', [-0.05, 0.05], 0.3],
        ['e^(-x²/10^6)', [-1000, 1000], 8000],
        ['x/(x²+10^4)', [-100, 100], 4000],
    ])('zeigt %s dort, wo etwas zu sehen ist', (source, [from, to], width) => {
        const { view } = sceneFor(reportDerivative(source, 1, null));
        expect(view.from).toBeLessThanOrEqual(from);
        expect(view.to).toBeGreaterThanOrEqual(to);
        expect(view.to - view.from).toBeLessThan(width);
    });

    it('hat auch für die Nullfunktion eine Höhe', () => {
        const { view } = integral('0', '0', '1');
        expect(view.low).toBeLessThan(0);
        expect(view.high).toBeGreaterThan(0);
    });

    it('lässt ein leeres Bild weg', () => {
        // Die Gipfel beider Wellen fallen nie zusammen; bewiesen wird das hier nicht.
        const { graph } = reportDerivative('ln(sin(x)+sin(√2·x)-2)', 1, null);
        expect(sceneOf(graph)).toBeNull();
        expect(sceneOf(reportDerivative('e^(e^(x²+10))', 1, null).graph)).toBeNull();
    });
});

/** Inhalt der eingefärbten Fläche, soweit sie im Bild liegt */
function colouredArea({ area, view }: CalculusScene): number {
    const clamp = (y: number): number => Math.min(Math.max(y, view.low), view.high);
    return area.slice(1).reduce((total, b, index) => {
        const a = area[index] ?? b;
        if (a.y === null || b.y === null) return total;
        return total + ((Math.abs(clamp(a.y)) + Math.abs(clamp(b.y))) / 2) * (b.x - a.x);
    }, 0);
}

describe('Fläche unter dem Graphen', () => {
    it.each<[string, string, string, number, number]>([
        // Inhalt der Fläche und der Anteil, der mindestens zu sehen sein muss
        ['e^(-x²)', '-∞', '∞', Math.sqrt(Math.PI), 0.97],
        ['e^(-10x²)', '-∞', '∞', Math.sqrt(Math.PI / 10), 0.97],
        ['e^(-100x²)', '-∞', '∞', Math.sqrt(Math.PI) / 10, 0.97],
        ['e^(-(x-100)²)', '-∞', '∞', Math.sqrt(Math.PI), 0.97],
        ['e^(-(x-100)²/450)/(15·√(2π))', '-∞', '∞', 1, 0.97],
        ['e^(-x²)+e^(-(x-100)²)', '-∞', '∞', 2 * Math.sqrt(Math.PI), 0.97],
        ['1/(1+100x²)', '-∞', '∞', Math.PI / 10, 0.9],
        ['1/x²', '1', '∞', 1, 0.9],
        ['1/(1+x²)', '-1000', '1000', 2 * Math.atan(1000), 0.9],
        ['e^(-5x)', '0', '∞', 0.2, 0.9],
        ['e^x', '-∞', '0', 1, 0.9],
        ['x^10', '0', '1', 1 / 11, 0.99],
        ['x^20', '0', '1', 1 / 21, 0.99],
        ['x^4·(1-x)^4', '0', '1', 1 / 630, 0.99],
        ['1/√|x|', '-1', '1', 4, 0.9],
        ['1/√x', '1', '0', 2, 0.9],
        ['|x|/x', '-1', '2', 3, 0.99],
        ['sin(x)²', '0', '1000π', 500 * Math.PI, 0.9],
        ['sin(60π·x)', '0', '10', 20 / Math.PI, 0.9],
        ['x', '0', '1/1000', 5e-7, 0.99],
        ['x³', '20', '0', 40000, 0.99],
        // In der ganzen Breite wäre die Glocke nur ein Strich.
        ['e^(-(x-100)²)', '0', '10000', Math.sqrt(Math.PI), 0.97],
        // Hier liegt der größte Teil der Fläche dagegen dort, wo f klein ist.
        ['1/x', '1', '1000', Math.log(1000), 0.9],
        ['1/x', '1/1000', '1', Math.log(1000), 0.9],
        ['1/√x', '0', '10000', 200, 0.9],
        ['1/√x', '1', '10000', 198, 0.9],
        ['1/√x', '1/100000', '1', 2 - 2 * Math.sqrt(1e-5), 0.9],
        ['1/(100+x)', '0', '10^5', Math.log(1001), 0.9],
    ])('zeigt bei ∫ %s von %s bis %s, was berechnet wird', (source, from, to, expected, share) => {
        const scene = integral(source, from, to);
        const shown = colouredArea(scene) / expected;
        expect(shown).toBeGreaterThan(share);
        expect(shown).toBeLessThan(1.1);
        const heights = pointsOf(scene, 'f').flatMap(({ y }) => (y === null ? [] : [Math.abs(y)]));
        const { view } = scene;
        expect(Math.max(...heights)).toBeGreaterThan(0.4 * (view.high - view.low));
    });

    it('beginnt und endet genau an den Grenzen und folgt der Kurve', () => {
        const scene = integral('x²', '1', '2');
        const { area } = scene;
        expect([area[0]?.x, area.at(-1)?.x]).toEqual([1, 2]);
        expect(area[0]?.y).toBeCloseTo(1, 2);
        const curve = new Set(pointsOf(scene, 'f'));
        expect(area.slice(1, -1).every((point) => curve.has(point))).toBe(true);
    });

    it.each([
        // An senkrechten Tangenten und Polen häufen sich die Punkte der Linie.
        ['arcsin(x)', '0', '1'],
        ['tan(x)', '0', 'π'],
        ['1/tan(x)', '0', 'π'],
        ['√x', '0', '1'],
        ['1/√x', '0', '1'],
        ['x²', '1', '2'],
    ])('färbt bei ∫ %s von %s bis %s keine Pixelspalte vielfach ein', (source, from, to) => {
        const scene = integral(source, from, to);
        const { area, view } = scene;
        const steps = area.slice(1).flatMap(({ x, y }, index) => {
            const before = area[index];
            return before === undefined || before.y === null || y === null ? [] : [x - before.x];
        });
        expect(steps.length).toBeGreaterThan(50);
        expect(Math.min(...steps)).toBeGreaterThan(1e-6 * (view.to - view.from));
        // Die Lücken der Linie an Polen bleiben auch in der Fläche.
        const [first = 0, last = 0] = [area[0]?.x, area.at(-1)?.x];
        const gaps = pointsOf(scene, 'f').filter(
            ({ x, y }) => y === null && x >= first && x <= last,
        );
        expect(area.filter(({ y }) => y === null)).toEqual(gaps);
        if (source === 'tan(x)') expect(gaps.length).toBeGreaterThan(0);
    });

    it('sagt, ob eine Grenze außerhalb des Bilds liegt', () => {
        expect(integral('1/x', '1', '1000').isAreaCut).toBe(false);
        expect(integral('e^(-x)', '0', '1000').isAreaCut).toBe(true);
        expect(integral('e^(-(x-100)²)', '0', '10000').isAreaCut).toBe(true);
        expect(integral('e^(-x)', '0', '∞').isAreaCut).toBe(false);
        expect(tangent('x²', '1').isAreaCut).toBe(false);
    });

    it('fehlt zwischen gleichen Grenzen', () => {
        expect(integral('x²', '3', '3').area).toEqual([]);
    });
});

describe('Tangente im Bild', () => {
    it.each([
        ['x^10', '1'],
        ['1/x', '0.1'],
        ['tan(x)', '1.5'],
        ['x²', '3'],
        ['√x', '10000'],
        ['cos(100x)', '1/100'],
        ['e^(-x²)', '5'],
        ['e^(-(x-100)²/450)/(15·√(2π))', '115'],
        ['x+100', '0'],
        ['x²', '10^50'],
        // Dicht am Rand ist die Tangente viel steiler, als f insgesamt steigt.
        ['√x', '0,0001'],
        ['√x', '0,01'],
        ['x^(1/3)', '0,001'],
        ['√(1-x²)', '0,9999'],
        ['asin(x)', '0,99999'],
    ])('ist bei %s an der Stelle %s neben f zu erkennen', (source, position) => {
        const scene = tangent(source, position);
        const { view, point } = scene;
        const height = view.high - view.low;
        expect(shownRise(scene, 'Tangente')).toBeGreaterThan(0.2);
        expect(shownRise(scene, 'f')).toBeGreaterThan(0.2);
        const { x = NaN, y = NaN } = point ?? {};
        expect((x - view.from) / (view.to - view.from)).toBeCloseTo(0.5, 9);
        expect((y - view.low) / height).toBeGreaterThan(0.05);
        expect((y - view.low) / height).toBeLessThan(0.95);
    });

    it('löst sich im Bild von einer gekrümmten Kurve', () => {
        for (const [source, position] of [
            ['√x', '10000'],
            ['ln(x)', '1000'],
            ['sin(x)', '0'],
        ] as const) {
            const scene = tangent(source, position);
            const [f, line] = [pointsOf(scene, 'f'), pointsOf(scene, 'Tangente')];
            const { low, high } = scene.view;
            const gaps = [0, -1].map((end) =>
                Math.abs((f.at(end)?.y ?? NaN) - (line.at(end)?.y ?? NaN)),
            );
            expect(Math.max(...gaps) / (high - low), source).toBeGreaterThan(0.05);
        }
    });

    it('steht senkrecht, wo f′ über alle Grenzen wächst, und fehlt an einem Knick', () => {
        const scene = tangent('√x', '0');
        const points = pointsOf(scene, 'Tangente');
        expect(points.map(({ x }) => x)).toEqual([0, 0]);
        expect(points[0]?.y).toBeLessThan(scene.view.low);
        expect(points[1]?.y).toBeGreaterThan(scene.view.high);
        expect(tangent('|x|', '0').lines.map(({ label }) => label)).toEqual(['f']);
    });
});

describe('Diagramm', () => {
    async function chartOf(scene: CalculusScene): Promise<Config> {
        const { createCalculusChart } = await import('../../src/calculus/graph.ts');
        const { configs } = await import('./chart-double.ts');
        createCalculusChart(document.createElement('canvas'), scene);
        const config = configs.at(-1);
        if (config === undefined) throw new Error('kein Diagramm');
        return config;
    }

    it('schreibt Zahlen wie der übrige Rechner', async () => {
        const { options } = await chartOf(integral('x³', '0', '20'));
        const label = (values: readonly number[]): string[] =>
            values.map((value, index) =>
                options.scales.y.ticks.callback(
                    value,
                    index,
                    values.map((tick) => ({ value: tick })),
                ),
            );
        expect(label([0, 2000, 14000])).toEqual(['0', '2000', '14000']);
        expect(label([-2e-7, 0, 2e-7])).toEqual(['−2E−7', '0', '2E−7']);
        expect(label([1000000000, 1000000000.2])).toEqual(['1000000000', '1000000000.2']);
    });

    it('legt den Punkt und die gestrichelte Linie über f und die Fläche nach unten', async () => {
        const labelsOf = async (scene: CalculusScene): Promise<string[]> =>
            (await chartOf(scene)).data.datasets.map(({ label }) => label);
        expect(await labelsOf(tangent('x²', '1'))).toEqual(['P', 'Tangente', 'f']);
        expect(await labelsOf(integral('x²', '0', '1'))).toEqual(['f', 'Fläche']);
        expect(await labelsOf(integral('e^(-x)', '0', '1000'))).toEqual([
            'f',
            'Fläche (Ausschnitt)',
        ]);
    });
});

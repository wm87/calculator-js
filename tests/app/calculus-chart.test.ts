import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGraphPanel } from '../../src/calculus/graph-panel.ts';
import { createCalculusChart, type CalculusChart } from '../../src/calculus/graph.ts';
import { sceneOf, type CalculusScene } from '../../src/calculus/scene.ts';
import {
    reportDerivative,
    reportIntegral,
    reportTangent,
    type CalculusReport,
} from '../../src/core/calculus/reports.ts';

/** Aufruf an der Zeichenfläche mit den Einstellungen, die dabei galten */
interface Stroke {
    readonly method: string;
    readonly args: readonly unknown[];
    readonly dash: readonly number[];
    readonly fillStyle: unknown;
    readonly strokeStyle: unknown;
}

const [WIDTH, HEIGHT] = [480, 320];
const strokes: Stroke[] = [];
let chart: CalculusChart;

/** Zeichenfläche, die mitschreibt; mit ihr läuft das echte Chart.js auch ohne Canvas. */
function createContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
    let dash: readonly number[] = [];
    const state: Record<string, unknown> = { canvas };
    const record =
        (method: string) =>
        (...args: readonly unknown[]): unknown => {
            if (method === 'setLineDash') dash = args[0] as readonly number[];
            const { fillStyle, strokeStyle } = state;
            strokes.push({ method, args, dash, fillStyle, strokeStyle });
            return method === 'measureText' ? { width: 6 * String(args[0]).length } : undefined;
        };
    const context = new Proxy(state, {
        get: (target, name): unknown =>
            typeof name === 'symbol' || name in target ? Reflect.get(target, name) : record(name),
        has: () => true,
    });
    return context as unknown as CanvasRenderingContext2D;
}

const drawn = (method: string): Stroke[] => strokes.filter((stroke) => stroke.method === method);
/** Alles, was in den Graphen geschrieben wurde: Legende, Achsen und Kurzinfo */
const texts = (): string[] => drawn('fillText').map(({ args }) => String(args[0]));

function show({ graph }: CalculusReport, view: Partial<CalculusScene['view']> = {}): CalculusScene {
    const known = sceneOf(graph);
    if (known === null) throw new Error('kein Bild');
    const scene = { ...known, view: { ...known.view, ...view } };
    const canvas = document.createElement('canvas');
    const frame = document.createElement('div');
    frame.append(canvas);
    document.body.replaceChildren(frame);
    chart = createCalculusChart(canvas, scene);
    return scene;
}

beforeEach(() => {
    strokes.length = 0;
    vi.stubGlobal(
        'ResizeObserver',
        class {
            readonly observe = vi.fn();
            readonly unobserve = vi.fn();
            readonly disconnect = vi.fn();
        },
    );
    const element = HTMLElement.prototype;
    vi.spyOn(element, 'clientWidth', 'get').mockReturnValue(WIDTH);
    vi.spyOn(element, 'clientHeight', 'get').mockReturnValue(HEIGHT);
    const box = { left: 0, top: 0, right: WIDTH, bottom: HEIGHT, width: WIDTH, height: HEIGHT };
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(box as DOMRect);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
        this: HTMLCanvasElement,
    ) {
        return createContext(this);
    });
    // Ohne Seite kennt jsdom die Farbvariablen nicht; hier steht jede Farbe für ihren Namen.
    vi.spyOn(CSSStyleDeclaration.prototype, 'getPropertyValue').mockImplementation((name) => name);
});
afterEach(() => {
    chart.destroy();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('Graph von ANA mit dem echten Chart.js', () => {
    it('nennt in der Legende zuerst f und zeichnet nur die Ableitung gestrichelt', () => {
        show(reportDerivative('x²', 1, null));
        const legend = texts().filter((label) => label.startsWith('f'));
        expect(legend.slice(0, 2)).toEqual(['f', 'f′']);
        const dashes = new Set(drawn('stroke').map(({ dash }) => dash.join(' ')));
        // Ohne Muster stehen nur die Gitterlinien; f hat einen Strich, der nie endet.
        expect(dashes).toEqual(new Set(['', '1000000 0.001', '7 4']));
    });

    it('beschriftet die Achsen mit Dezimalpunkt und ohne Tausendertrennung', () => {
        show(reportIntegral('x³', '0', '20', null));
        const numbers = texts().filter((label) => /^−?\d/.test(label));
        expect(numbers).toContain('8000');
        expect(numbers.join(' ')).not.toMatch(/,/);
    });

    it('schreibt negative Zahlen mit Minuszeichen und den Nullpunkt als 0', () => {
        show(reportDerivative('x', 1, null), { from: -1e-16, to: 1e-16 });
        const numbers = texts().filter((label) => /^[-−]?\d/.test(label));
        expect(numbers).toContain('0');
        // Ob am Rand selbst ein Teilstrich steht, hängt bei Chart.js an der Rundung.
        expect(numbers).toContain('−8E−17');
        expect(numbers.join(' ')).not.toMatch(/-|E−[2-9]\d/);
    });

    it('füllt die Fläche und sagt, wenn eine Grenze außerhalb des Bilds liegt', () => {
        show(reportIntegral('x²', '0', '1', null));
        expect(texts()).toContain('Fläche');
        expect(drawn('fill').some(({ fillStyle }) => fillStyle === '--chart-area')).toBe(true);
        chart.destroy();
        strokes.length = 0;
        show(reportIntegral('e^(-x)', '0', '1000', null));
        expect(texts()).toContain('Fläche (Ausschnitt)');
    });

    it('lässt die Fläche ohne Inhalt weg', () => {
        show(reportIntegral('x²', '3', '3', null));
        expect(texts().some((label) => label.startsWith('Fläche'))).toBe(false);
    });

    it('hebt den Berührpunkt der Tangente hervor', () => {
        show(reportTangent('x²', '1', null));
        expect(texts()).toEqual(expect.arrayContaining(['f', 'Tangente', 'P']));
        expect(drawn('arc').length).toBeGreaterThan(0);
    });

    /** Öffnet die Sprechblase zu allen Kurven an der Stelle x = 0,5. */
    function point(): void {
        const { x, y } = chart.scales;
        if (x === undefined || y === undefined) throw new Error('Achsen fehlen');
        const position = { x: x.getPixelForValue(0.5), y: y.getPixelForValue(0.25) };
        const points = chart.data.datasets.map(({ data }, datasetIndex) => ({
            datasetIndex,
            index: data.findIndex((sample) => sample.x >= 0.5),
        }));
        chart.tooltip?.setActiveElements(points, position);
        chart.update();
    }
    const pressEscape = (): void => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    };

    it('nennt unter dem Zeiger die Werte der Kurven, aber nicht die der Fläche', () => {
        show(reportIntegral('x²', '0', '1', null));
        point();
        const [body, ...others] = chart.tooltip?.body ?? [];
        expect(others).toEqual([]);
        expect(body?.lines.join()).toMatch(/^f \(0\.5\d* \| 0\.25\d*\)$/);
        expect(chart.tooltip?.title.join('')).toBe('');
    });

    it('schließt die Sprechblase mit Escape', () => {
        show(reportIntegral('x²', '0', '1', null));
        point();
        expect(chart.tooltip?.opacity).toBe(1);
        pressEscape();
        expect(chart.tooltip?.getActiveElements()).toEqual([]);
        expect(chart.tooltip?.opacity).toBe(0);
    });

    it('hört nicht mehr auf Escape, wenn ein neuer Graph ihn ersetzt hat', () => {
        show(reportIntegral('x²', '0', '1', null));
        point();
        const draw = vi.spyOn(chart, 'draw');
        chart.destroy();
        pressEscape();
        expect(draw).not.toHaveBeenCalled();
    });

    it('zeichnet nach einem Farbwechsel in den neuen Farben', async () => {
        const panel = document.createElement('div');
        document.body.replaceChildren(panel);
        const graph = createGraphPanel(panel);
        graph.set(reportIntegral('x²', '0', '1', null));
        await graph.draw();
        const fills = (): unknown[] => drawn('fill').map(({ fillStyle }) => fillStyle);
        expect(fills()).toContain('--chart-area');
        const before = panel.querySelector('canvas');
        strokes.length = 0;
        vi.spyOn(CSSStyleDeclaration.prototype, 'getPropertyValue').mockImplementation(
            (name) => `dunkel${name}`,
        );
        document.dispatchEvent(new Event('themechange'));
        await vi.waitFor(() => {
            expect(fills()).toContain('dunkel--chart-area');
        });
        expect(fills()).not.toContain('--chart-area');
        expect(panel.querySelectorAll('canvas')).toHaveLength(1);
        expect(before?.isConnected).toBe(false);
        graph.set(null);
    });
});

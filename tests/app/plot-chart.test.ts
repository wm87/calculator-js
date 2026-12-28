import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Viewport } from '../../src/core/curve/sampling.ts';
import { discuss, intersect } from '../../src/core/curve/discussion.ts';
import { createPlotFunction } from '../../src/core/curve/plot-function.ts';
import { createPlotChart, type PlotChart } from '../../src/plot/chart.ts';
import { layersOf } from '../../src/plot/datasets.ts';
import { entriesOf } from '../../src/plot/legend.ts';
import { homeViewOf, type PlotScene } from '../../src/plot/scene.ts';
import { readChartColors } from '../../src/ui/chart-colors.ts';
import { press } from './harness.ts';

/** Aufruf an der Zeichenfläche mit den Einstellungen, die dabei galten */
interface Stroke {
    readonly method: string;
    readonly args: readonly unknown[];
    readonly dash: readonly number[];
    readonly fillStyle: unknown;
}

const WIDTH = 480;
const strokes: Stroke[] = [];
const blobs: string[] = [];
let height = 320;
/** In einem verborgenen Modus haben alle Elemente die Größe 0. */
let isHidden = false;
let frames: FrameRequestCallback[] = [];

/** Zeichenfläche, die mitschreibt; mit ihr läuft das echte Chart.js auch ohne Canvas. */
function createContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
    let dash: readonly number[] = [];
    const state: Record<string, unknown> = { canvas };
    const record =
        (method: string) =>
        (...args: readonly unknown[]): unknown => {
            if (method === 'setLineDash') dash = args[0] as readonly number[];
            strokes.push({ method, args, dash, fillStyle: state['fillStyle'] });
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
/** Alles, was in den Graphen geschrieben wurde: Legende, Achsen und Sprechblase */
const texts = (): string[] => drawn('fillText').map(({ args }) => String(args[0]));
const drawFrame = (): void => {
    for (const callback of frames.splice(0)) callback(0);
};

function sceneOf(
    source: string,
    min: number,
    max: number,
    options: Partial<PlotScene> = {},
): PlotScene {
    const interval = { from: min, to: max };
    const functions = source.split(' ; ').map((part) => createPlotFunction(part));
    const [first, second] = functions;
    return {
        functions,
        discussions: functions.map((plot) => discuss(plot, interval)),
        intersections:
            first === undefined || second === undefined
                ? []
                : (intersect(first, second, interval) ?? []),
        interval: { min, max },
        layers: { first: false, second: false, tangent: false },
        inspection: null,
        ...options,
    };
}

let canvas: HTMLCanvasElement;
let chart: PlotChart;
const onPick = vi.fn<(x: number) => void>();
const show = (scene: PlotScene, view: Viewport | null = null): void => {
    chart = createPlotChart(canvas, scene, view, onPick);
};
const sendAt = (event: MouseEvent, offsetX: number, offsetY: number): void => {
    Object.defineProperties(event, { offsetX: { value: offsetX }, offsetY: { value: offsetY } });
    canvas.dispatchEvent(event);
};
const clickAt = (offsetX: number, offsetY: number, init: MouseEventInit = {}): void => {
    sendAt(new MouseEvent('click', { detail: 1, bubbles: true, ...init }), offsetX, offsetY);
};
/** Texte des nächsten Bildes */
const textsAfter = (change: () => void): string[] => {
    strokes.length = 0;
    change();
    return texts();
};
/** Gewählter Ausschnitt; der Test scheitert, wenn noch der erste zu sehen ist. */
const moved = (): Viewport => {
    const view = chart.movedView();
    if (view === null) throw new Error('Der Ausschnitt ist unverändert');
    return view;
};

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    height = 320;
    isHidden = false;
    strokes.length = 0;
    blobs.length = 0;
    frames = [];
    onPick.mockClear();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
        frames.push(callback),
    );
    vi.stubGlobal('cancelAnimationFrame', () => {
        frames = [];
    });
    vi.stubGlobal(
        'ResizeObserver',
        class {
            readonly observe = vi.fn();
            readonly unobserve = vi.fn();
            readonly disconnect = vi.fn();
        },
    );
    const element = HTMLElement.prototype;
    vi.spyOn(element, 'clientWidth', 'get').mockImplementation(() => (isHidden ? 0 : WIDTH));
    vi.spyOn(element, 'clientHeight', 'get').mockImplementation(() => (isHidden ? 0 : height));
    vi.spyOn(element, 'getBoundingClientRect').mockImplementation(
        () => new DOMRect(0, 0, WIDTH, height),
    );
    vi.stubGlobal(
        'DOMRect',
        class {
            readonly left = 0;
            readonly top = 0;
            readonly right = isHidden ? 0 : WIDTH;
            readonly bottom = isHidden ? 0 : height;
            readonly width = isHidden ? 0 : WIDTH;
            readonly height = isHidden ? 0 : height;
        },
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
        this: HTMLCanvasElement,
    ) {
        return createContext(this);
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback, type = '') => {
        blobs.push(type);
        callback(new Blob(['PNG'], { type }));
    });
    canvas = document.createElement('canvas');
    const frame = document.createElement('div');
    frame.append(canvas);
    document.body.replaceChildren(frame);
});
afterEach(() => {
    chart.destroy();
    // jsdom wartet sonst für immer auf das Bild, dessen Zeitgeber hier verschwindet.
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('Graph mit dem echten Chart.js', () => {
    it('beschriftet Kurven, besondere Punkte und Achsen', () => {
        show(sceneOf('x²−1 ; x', -3, 3));
        const written = texts();
        for (const label of ['f1(x) = x²−1', 'f2(x) = x', 'N', 'T', 'Q']) {
            expect(written).toContain(label);
        }
        expect(written).not.toContain('H');
        // Die Kurven stehen vor den Punkten, auch wenn Chart.js sie zuletzt zeichnet.
        expect(written.indexOf('f1(x) = x²−1')).toBeLessThan(written.indexOf('N'));
        expect(written).toEqual(expect.arrayContaining(['−2', '0', '2']));
    });

    it('teilt die Achse periodischer Funktionen in Vielfache von π', () => {
        show(sceneOf('sin(x)', -6.3, 6.3));
        expect(texts()).toEqual(expect.arrayContaining(['−π', 'π', '2π']));
    });

    it('lässt auf niedrigen Flächen die Legende weg', () => {
        height = 120;
        show(sceneOf('x²', -3, 3));
        expect(texts()).not.toContain('f(x) = x²');
    });

    it('zeichnet Ableitungen, Tangente und Asymptoten mit eigenen Namen', () => {
        const layers = { first: true, second: true, tangent: true };
        const inspection = { x: 2, points: [{ y: 2.5, slope: 0.75 }] };
        show(sceneOf('x+1/x', -5, 5, { layers, inspection }));
        const written = texts();
        for (const label of ['f′', 'f″', 'Tangente', 'Asymptote']) {
            expect(written.filter((text) => text === label)).toHaveLength(1);
        }
    });

    it('zeichnet Kurven mit einem Strichmuster, damit steile Stücke keine Treppe werden', () => {
        show(sceneOf('x³', -3, 3));
        const curves = drawn('stroke').filter(({ dash }) => (dash[0] ?? 0) >= 1e6);
        expect(curves.length).toBeGreaterThan(0);
        expect(curves[0]?.dash).toHaveLength(2);
    });

    it.each([
        ['x²', 1e-5],
        ['x', 1e-16],
    ])('schreibt bei %s auf ±%d an den Nullpunkt der Achsen 0', (source, reach) => {
        show(sceneOf(source, -reach, reach));
        expect(texts()).toContain('0');
        // Ein Rundungsrest wäre viel kleiner als der Abstand der Teilstriche.
        const sizes = texts().map((text) => Math.abs(Number(text.replaceAll('−', '-'))));
        const marks = sizes.filter((size) => size > 0);
        expect(Math.min(...marks) / Math.max(...marks)).toBeGreaterThan(1e-6);
    });

    it('zeichnet Pole gestrichelt, Lücken als Kreis und die untersuchte Stelle durchgezogen', () => {
        show(sceneOf('1/x', -4, 4));
        const isVertical = (from: Stroke, to: Stroke | undefined): boolean =>
            from.args[0] === to?.args[0] && from.args[1] !== to?.args[1];
        const verticals = (dash: string): number => {
            const starts = drawn('moveTo');
            const ends = drawn('lineTo');
            return starts.filter(
                (start) =>
                    start.dash.join() === dash &&
                    isVertical(
                        start,
                        ends[ends.findIndex(({ args }) => args[0] === start.args[0])],
                    ),
            ).length;
        };
        expect(verticals('5,4')).toBe(1);
        const circles = (): number => drawn('arc').filter(({ args }) => args[2] === 4.5).length;
        expect(circles()).toBe(0);

        strokes.length = 0;
        chart.destroy();
        show(
            sceneOf('(x²−1)/(x−1)', -4, 4, { inspection: { x: 0, points: [{ y: 1, slope: 1 }] } }),
        );
        expect(verticals('5,4')).toBe(0);
        expect(circles()).toBe(1);
        expect(drawn('arc').some(({ args }) => args[2] === 3)).toBe(true);
    });

    it('meldet die angeklickte Stelle, gerundet auf den Bildpunkt', () => {
        show(sceneOf('x', -10, 10));
        clickAt(WIDTH / 2, height / 2);
        const x = onPick.mock.calls[0]?.[0] ?? NaN;
        expect(Math.abs(x)).toBeLessThan(2);
        expect(String(x).length).toBeLessThanOrEqual(5);
        // Achsenbeschriftung, Doppelklick und das Ende einer Geste wählen keine Stelle.
        clickAt(2, height / 2);
        clickAt(WIDTH / 2, height / 2, { detail: 2 });
        expect(onPick).toHaveBeenCalledTimes(1);
    });

    it('bewegt und vergrößert den Ausschnitt mit der Tastatur', () => {
        const scene = sceneOf('x³', -2, 2);
        show(scene);
        const home = homeViewOf(scene);
        expect(chart.movedView()).toBeNull();
        expect(press(canvas, 'ArrowRight', { ctrlKey: true })).toBe(false);
        expect(press(canvas, 'a')).toBe(false);
        expect(chart.movedView()).toBeNull();

        expect(press(canvas, 'ArrowRight')).toBe(true);
        expect(moved().from).toBeCloseTo(home.from + 0.4, 9);
        press(canvas, 'ArrowLeft');
        expect(chart.movedView()).toBeNull();
        press(canvas, 'ArrowUp');
        expect(moved().low).toBeGreaterThan(home.low);
        press(canvas, 'ArrowDown');
        press(canvas, '+');
        expect(moved().to - moved().from).toBeCloseTo(4 / 1.25, 9);
        press(canvas, '-');
        expect(chart.movedView()).toBeNull();
        press(canvas, '+');
        press(canvas, '0');
        expect(chart.movedView()).toBeNull();
    });

    it('bewegt und vergrößert ihn auch auf Zuruf, mehrere Schritte auf einmal', () => {
        const scene = sceneOf('x³', -2, 2);
        show(scene);
        const home = homeViewOf(scene);
        chart.steer('in', 2);
        expect(moved().to - moved().from).toBeCloseTo(4 / 1.25 ** 2, 9);
        chart.steer('out', 2);
        expect(chart.movedView()).toBeNull();
        chart.steer('up', 2);
        expect(moved().low).toBeCloseTo(home.low + 0.2 * (home.high - home.low), 9);
        expect(moved().from).toBeCloseTo(home.from, 9);
        chart.steer('down', 2);
        chart.steer('left');
        expect(moved().from).toBeCloseTo(home.from - 0.4, 9);
        chart.steer('right');
        expect(chart.movedView()).toBeNull();
    });

    it('tastet die Kurve beim Bewegen je Bild und danach noch einmal vollständig ab', () => {
        show(sceneOf('sin(50x)', -10, 10));
        const picturesDrawn = (): number => {
            const count = drawn('clearRect').length;
            strokes.length = 0;
            return count;
        };
        press(canvas, '+');
        press(canvas, '+');
        picturesDrawn();
        drawFrame();
        expect(picturesDrawn()).toBe(1);
        vi.advanceTimersByTime(1000);
        expect(picturesDrawn()).toBe(1);
        drawFrame();
        expect(picturesDrawn()).toBe(0);
    });

    it('behält einen gewählten Ausschnitt, bis er zurückgesetzt wird', () => {
        const scene = sceneOf('x²', -3, 3);
        show(scene);
        press(canvas, '+');
        const view = moved();
        chart.show({ ...scene, layers: { ...scene.layers, first: true } });
        expect(chart.movedView()).toEqual(view);
        chart.resetZoom();
        expect(chart.movedView()).toBeNull();

        // Ohne eigene Wahl folgt der Ausschnitt dem, was dazukommt: f″ reicht bis −12.
        const cubic = sceneOf('x³', -2, 2);
        chart.show(cubic);
        const withSecond = { ...cubic, layers: { ...cubic.layers, second: true } };
        chart.show(withSecond);
        press(canvas, 'ArrowRight');
        expect(moved().low).toBeCloseTo(homeViewOf(withSecond).low, 9);
        expect(moved().low).toBeLessThan(homeViewOf(cubic).low);

        chart.reveal(100, 10_000);
        expect(moved().from).toBeLessThan(100);
        expect(moved().to).toBeGreaterThan(100);
        expect(moved().high).toBeGreaterThan(10_000);
    });

    it('beginnt mit einem früher gewählten Ausschnitt und passt sich der Fläche an', () => {
        const view = { from: 1, to: 2, low: 0, high: 5 };
        show(sceneOf('x²', -3, 3), view);
        expect(moved()).toEqual(view);
        height = 200;
        chart.resize();
        expect(canvas.height).toBe(200);
        expect(moved()).toEqual(view);
    });

    it('speichert ein breites Bild mit Hintergrund und stellt den Graphen wieder her', async () => {
        document.documentElement.style.setProperty('--chart-paper', 'white');
        show(sceneOf('x²', -3, 3));
        const { width } = canvas;
        strokes.length = 0;
        const image = await chart.toBlob();
        expect(image?.type).toBe('image/png');
        expect(blobs).toEqual(['image/png']);
        const background = drawn('fillRect').find(({ args }) => args[2] === 1920);
        expect(background?.fillStyle).toBe('white');
        expect(drawn('drawImage')).toHaveLength(1);
        expect(canvas.width).toBe(width);
    });

    it('hört nach dem Ende auf nichts mehr', () => {
        show(sceneOf('x', -3, 3));
        press(canvas, '+');
        chart.destroy();
        strokes.length = 0;
        drawFrame();
        vi.advanceTimersByTime(1000);
        expect(press(canvas, '+')).toBe(false);
        clickAt(WIDTH / 2, height / 2);
        expect(onPick).not.toHaveBeenCalled();
        expect(strokes).toEqual([]);
    });
});

describe('Legende', () => {
    const layers = { first: true, second: true, tangent: true };
    const inspection = { x: 1, points: Array.from({ length: 5 }, () => ({ y: 1, slope: 1 })) };
    const crowded = (): PlotScene =>
        sceneOf('x²/4 ; sin(x)+1 ; cos(x)−1 ; x/2 ; 2−x', -6, 6, { layers, inspection });
    /** Beschriftungen ohne die Zahlen der Achsen */
    const names = (written: readonly string[]): string[] =>
        written.filter((text) => /^(f|Tang|[HNQTW]$)/.test(text));

    it.each([130, 200, 320])('hängt bei %d Pixeln Höhe nicht von der Reihenfolge ab', (size) => {
        height = size;
        const scene = crowded();
        show({ ...scene, layers: { first: false, second: false, tangent: false } });
        const added = textsAfter(() => {
            chart.show(scene);
        });
        chart.destroy();
        const direct = textsAfter(() => {
            show(scene);
        });
        expect(names(added)).toEqual(names(direct));
        expect(names(direct).length > 0).toBe(size > 130);
    });

    it('nennt Ableitungen und Tangenten mehrerer Funktionen nur einmal', () => {
        show(crowded());
        for (const label of ['f′', 'f″', 'Tangente']) {
            expect(texts().filter((text) => text === label)).toHaveLength(1);
        }
        expect(texts()).not.toContain('f1′');
    });

    it('nennt die Kurven nur noch kurz, wenn sie dem Graphen sonst zu viel Platz nähme', () => {
        height = 170;
        const long = 'x+sin(x)/10+cos(x)/20+1';
        show(sceneOf(Array.from({ length: 5 }, () => long).join(' ; '), -6, 6));
        expect(names(texts())).toEqual(expect.arrayContaining(['f1', 'f5', 'N']));
        expect(texts()).not.toContain(`f1(x) = ${long}`);
        height = 500;
        const written = textsAfter(() => {
            chart.resize();
        });
        expect(written).toContain(`f1(x) = ${long}`);
    });

    it.each([
        ['in einem verborgenen Modus', true],
        ['auf einer zu niedrigen Fläche', false],
    ])('erscheint nach dem Anlegen %s, sobald Platz ist', (_, isInitiallyHidden) => {
        [isHidden, height] = [isInitiallyHidden, 137];
        show(sceneOf('x²', -3, 3));
        expect(texts()).not.toContain('f(x) = x²');
        [isHidden, height] = [false, 320];
        const written = textsAfter(() => {
            chart.resize();
        });
        expect(written).toContain('f(x) = x²');
    });

    it('zeigt gemeinsame Einträge nicht in der Farbe einer der Funktionen', () => {
        const colors = { ...readChartColors(), text: 'Text', series: ['eins', 'zwei'] };
        const colorOf = (source: string): unknown => {
            const scene = sceneOf(source, -3, 3, { layers });
            const entries = entriesOf(
                layersOf(scene, homeViewOf(scene), false, colors),
                false,
                colors,
            );
            return entries.find(({ text }) => text === 'f′')?.strokeStyle;
        };
        expect(colorOf('x²')).toBe('eins');
        expect(colorOf('x² ; x')).toBe('Text');
    });

    it('blendet beim Anklicken keine Kurve aus', () => {
        show(sceneOf('x²', -3, 3));
        for (let x = 5; x < WIDTH; x += 10) clickAt(x, 12);
        height = 330;
        strokes.length = 0;
        chart.resize();
        expect(drawn('stroke').some(({ dash }) => (dash[0] ?? 0) >= 1e6)).toBe(true);
    });
});

describe('Sprechblase am Zeiger', () => {
    const FRAME_MS = 50;
    const hover = (): void => {
        sendAt(new MouseEvent('mousemove', { bubbles: true }), WIDTH / 2, height / 2);
    };
    const point = (type: string, pointerType: string): void => {
        const event = new Event(type, { bubbles: true });
        canvas.dispatchEvent(Object.assign(event, { pointerType }));
    };
    const touch = (type: string, count: number): void => {
        const finger = { offsetX: WIDTH / 2, offsetY: height / 2 };
        const touches = Array.from({ length: count }, () => finger);
        canvas.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { touches }));
    };
    const isOpenAfter = (change: () => void): boolean => {
        const written = textsAfter(() => {
            change();
            drawFrame();
            // Chart.js bearbeitet Ereignisse erst mit dem nächsten Bild von jsdom.
            vi.advanceTimersByTime(FRAME_MS);
        });
        // Nur dort stehen Koordinaten: (0 | 0)
        return written.some((text) => text.includes(' | '));
    };
    beforeEach(() => {
        // Der Punkt in der Mitte bleibt beim Vergrößern im Bild.
        show(sceneOf('x³', -3, 3));
    });

    it('schließt sich mit Escape, auch wenn der Fokus woanders liegt', () => {
        expect(isOpenAfter(hover)).toBe(true);
        const escape = (): boolean => press(document.body, 'Escape');
        expect(isOpenAfter(escape)).toBe(false);
        expect(strokes.length).toBeGreaterThan(0);
        // Ein neues Bild öffnet sie nicht wieder, erst der bewegte Zeiger.
        expect(isOpenAfter(() => press(canvas, '+'))).toBe(false);
        expect(isOpenAfter(hover)).toBe(true);
    });

    it('lässt Escape sonst in Ruhe', () => {
        strokes.length = 0;
        expect(press(document.body, 'Escape')).toBe(false);
        expect(strokes).toEqual([]);
    });

    it('bleibt nach einer Berührung nicht stehen', () => {
        point('pointerdown', 'touch');
        const land = (): void => {
            touch('touchstart', 1);
        };
        expect(isOpenAfter(land)).toBe(true);
        const lift = (): void => {
            // Die letzte Bewegung ist noch nicht bearbeitet, wenn der Finger schon weg ist.
            touch('touchmove', 1);
            touch('touchend', 0);
        };
        expect(isOpenAfter(lift)).toBe(false);
        // Danach schickt der Browser noch Mausereignisse derselben Stelle.
        expect(isOpenAfter(hover)).toBe(false);
        expect(isOpenAfter(() => press(canvas, '+'))).toBe(false);
        point('pointermove', 'mouse');
        expect(isOpenAfter(hover)).toBe(true);
    });
});

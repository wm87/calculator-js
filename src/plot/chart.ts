import {
    Chart,
    Legend,
    LinearScale,
    LineController,
    LineElement,
    PointElement,
    ScatterController,
    Tooltip,
    type ChartOptions,
} from 'chart.js';
import zoomPlugin from 'chartjs-plugin-zoom';
import type { SamplePoint, Viewport } from '../core/curve/sampling.ts';
import { readChartColors } from '../ui/chart-colors.ts';
import { isBrowserShortcut } from '../ui/dom.ts';
import { annotations } from './annotations.ts';
import { createAxes } from './axes.ts';
import { layersOf, type BaseChart, type Layer } from './datasets.ts';
import { createLegend } from './legend.ts';
import { homeViewOf, type PlotScene } from './scene.ts';
import { createTooltip } from './tooltip.ts';
import {
    isSameView,
    reveal,
    roundToPixel,
    smallestRange,
    takeStep,
    type Step,
} from './viewport.ts';

Chart.register(
    Legend,
    LinearScale,
    LineController,
    LineElement,
    PointElement,
    ScatterController,
    Tooltip,
    zoomPlugin,
);

export interface PlotChart {
    readonly show: (scene: PlotScene) => void;
    /** Verschiebt den Ausschnitt, falls der Punkt sonst nicht zu sehen wäre. */
    readonly reveal: (x: number, y: number) => void;
    /** Verschiebt oder vergrößert den Ausschnitt um so viele Tastendrücke. */
    readonly steer: (step: Step, count?: number) => void;
    readonly resetZoom: () => void;
    readonly resize: () => void;
    /** Selbst gewählter Ausschnitt; `null`, solange der erste zu sehen ist */
    readonly movedView: () => Viewport | null;
    readonly destroy: () => void;
    readonly toBlob: () => Promise<Blob | null>;
}

const KEYS: ReadonlyMap<string, Step> = new Map([
    ['ArrowLeft', 'left'],
    ['ArrowRight', 'right'],
    ['ArrowUp', 'up'],
    ['ArrowDown', 'down'],
    ['+', 'in'],
    ['-', 'out'],
]);
/** So lange muss der Ausschnitt ruhen, bis das vollständige Bild kommt. */
const SETTLE_MS = 150;
/** Breite des gespeicherten Bilds in Pixeln, genug für ein Arbeitsblatt */
const IMAGE_WIDTH = 1920;

/** Periodische Funktionen lesen sich besser mit einer Achse in Vielfachen von π. */
const usesAngles = ({ discussions }: PlotScene): boolean =>
    discussions?.some(({ period }) => period !== null && period.type !== 'number') === true;

/** Graph mit wählbarem Ausschnitt; Zeiger, Tastatur und Tasten bewegen denselben. */
class LiveChart implements PlotChart {
    readonly #canvas: HTMLCanvasElement;
    readonly #onPick: (x: number) => void;
    readonly #colors = readChartColors();
    readonly #limits: { readonly x: number; readonly y: number };
    readonly #legend = createLegend(() => this.#layers, this.#colors);
    readonly #tooltip = createTooltip(() => this.#view);
    readonly #listeners = new AbortController();
    readonly #chart: BaseChart;
    #scene: PlotScene;
    /** Ausschnitt, zu dem „Zoom 1:1“ zurückkehrt */
    #home: Viewport;
    #layers: readonly Layer[];
    #frame = 0;
    #settling = 0;
    /** Der Zeiger hat den Ausschnitt verändert; auch danach meldet der Browser einen Klick. */
    #hasMovedView = false;

    constructor(
        canvas: HTMLCanvasElement,
        scene: PlotScene,
        view: Viewport | null,
        onPick: (x: number) => void,
    ) {
        this.#canvas = canvas;
        this.#onPick = onPick;
        this.#scene = scene;
        this.#home = homeViewOf(scene);
        const { from, to, low, high } = this.#home;
        this.#limits = { x: smallestRange(from, to), y: smallestRange(low, high) };
        const start = view ?? this.#home;
        this.#layers = layersOf(scene, start, false, this.#colors);
        this.#chart = new Chart<'line' | 'scatter', SamplePoint[]>(canvas, {
            type: 'line',
            data: { datasets: this.#datasets },
            plugins: [
                annotations(() => this.#scene, this.#colors),
                this.#legend.plugin,
                this.#tooltip.plugin,
            ],
            options: this.#optionsFor(start),
        });
        this.#listen();
    }

    get #datasets(): Layer['dataset'][] {
        return this.#layers.map(({ dataset }) => dataset);
    }

    get #view(): Viewport {
        const { x, y } = this.#chart.scales;
        if (x === undefined || y === undefined) return this.#home;
        return { from: x.min, to: x.max, low: y.min, high: y.max };
    }

    #optionsFor(start: Viewport): ChartOptions<'line' | 'scatter'> {
        const [onPanStart, onPan] = [this.#noteGesture, this.#scheduleResample];
        return {
            responsive: true,
            // Dezimalpunkt wie überall im Rechner
            locale: 'en',
            maintainAspectRatio: false,
            animation: false,
            interaction: { mode: 'nearest', axis: 'x', intersect: false },
            plugins: {
                legend: this.#legend.options,
                tooltip: this.#tooltip.options,
                zoom: {
                    limits: { x: { minRange: this.#limits.x }, y: { minRange: this.#limits.y } },
                    pan: { enabled: true, mode: 'xy', onPanStart, onPan },
                    zoom: {
                        wheel: { enabled: true },
                        pinch: { enabled: true },
                        mode: 'xy',
                        onZoomStart: onPanStart,
                        onZoom: onPan,
                    },
                },
            },
            scales: createAxes(start, this.#colors, () => usesAngles(this.#scene)),
        };
    }

    // --- Bedienung ---

    readonly #noteGesture = (): undefined => {
        this.#hasMovedView = true;
    };

    #listen(): void {
        const { signal } = this.#listeners;
        const forgetGesture = (): void => {
            this.#hasMovedView = false;
        };
        this.#canvas.addEventListener('pointerdown', forgetGesture, { signal });
        this.#canvas.addEventListener('click', this.#pick, { signal });
        this.#canvas.addEventListener('keydown', this.#handleKey, { signal });
        this.#tooltip.listen(this.#chart, this.#canvas, signal);
    }

    readonly #pick = ({ offsetX, offsetY, detail }: MouseEvent): void => {
        const { left, right, top, bottom, width } = this.#chart.chartArea;
        const isInside = offsetX >= left && offsetX <= right && offsetY >= top && offsetY <= bottom;
        const x = this.#chart.scales['x']?.getValueForPixel(offsetX);
        if (this.#hasMovedView || detail > 1 || !isInside || x === undefined) return;
        const { from, to } = this.#view;
        this.#onPick(roundToPixel(x, (to - from) / width));
    };

    readonly #handleKey = (event: KeyboardEvent): void => {
        if (isBrowserShortcut(event)) return;
        const step = KEYS.get(event.key);
        if (step === undefined && event.key !== '0') return;
        event.preventDefault();
        if (step === undefined) this.resetZoom();
        else this.steer(step);
    };

    steer(step: Step, count = 1): void {
        let view = this.#view;
        for (let index = 0; index < count; index += 1) view = takeStep(view, step, this.#limits);
        this.#setLimits(view);
        this.#chart.update('none');
        this.#scheduleResample();
    }

    // --- Ausschnitt ---

    /** Tastet den sichtbaren Ausschnitt neu ab, damit die Kurve in jeder Vergrößerung stimmt. */
    #resample(view: Viewport, isMoving: boolean): void {
        this.#layers = layersOf(this.#scene, view, isMoving, this.#colors);
        this.#chart.data.datasets = this.#datasets;
        this.#chart.update('none');
    }

    #cancelResample(): void {
        cancelAnimationFrame(this.#frame);
        clearTimeout(this.#settling);
    }

    /** Zeigt sofort ein schnelles Bild und das vollständige, sobald die Bewegung endet. */
    readonly #scheduleResample = (): void => {
        this.#cancelResample();
        this.#frame = requestAnimationFrame(() => {
            this.#resample(this.#view, true);
        });
        this.#settling = window.setTimeout(() => {
            this.#resample(this.#view, false);
        }, SETTLE_MS);
    };

    /** Schreibt dorthin, wo auch das Zoom-Plugin den Ausschnitt ablegt. */
    #setLimits({ from, to, low, high }: Viewport): void {
        const { x, y } = this.#chart.scales;
        if (x !== undefined) Object.assign(x.options, { min: from, max: to });
        if (y !== undefined) Object.assign(y.options, { min: low, max: high });
    }

    #moveTo(view: Viewport): void {
        this.#cancelResample();
        this.#setLimits(view);
        this.#resample(view, false);
    }

    movedView(): Viewport | null {
        const view = this.#view;
        return isSameView(this.#home, view) ? null : view;
    }

    show(next: PlotScene): void {
        const moved = this.movedView();
        const { layers, discussions } = this.#scene;
        const isNewContent =
            next.layers.first !== layers.first ||
            next.layers.second !== layers.second ||
            next.discussions !== discussions;
        this.#scene = next;
        if (isNewContent) this.#home = homeViewOf(next);
        // Nur „Zeichnen“ verwirft einen selbst gewählten Ausschnitt.
        this.#moveTo(moved ?? this.#home);
    }

    reveal(x: number, y: number): void {
        this.#moveTo(reveal(this.#view, x, y));
    }

    resetZoom(): void {
        this.#moveTo(this.#home);
    }

    // --- Fläche ---

    resize(): void {
        this.#chart.resize();
    }

    destroy(): void {
        this.#cancelResample();
        this.#listeners.abort();
        this.#chart.destroy();
    }

    toBlob(): Promise<Blob | null> {
        const chart = this.#chart;
        // Ohne eigenen Hintergrund wäre das Bild durchsichtig.
        const copy = document.createElement('canvas');
        const screenRatio = chart.currentDevicePixelRatio;
        // Die Beschriftung unter dem Mauszeiger gehört nicht ins Bild.
        this.#tooltip.close(chart);
        chart.options.devicePixelRatio = Math.max(screenRatio, IMAGE_WIDTH / chart.width);
        chart.resize();
        [copy.width, copy.height] = [this.#canvas.width, this.#canvas.height];
        const context = copy.getContext('2d');
        if (context === null) return Promise.resolve(null);
        context.fillStyle = this.#colors.paper;
        context.fillRect(0, 0, copy.width, copy.height);
        context.drawImage(this.#canvas, 0, 0);
        chart.options.devicePixelRatio = screenRatio;
        chart.resize();
        return new Promise((resolve) => {
            copy.toBlob(resolve, 'image/png');
        });
    }
}

/**
 * Zeichnet die Szene. `view` ist ein früher gewählter Ausschnitt, der erhalten bleiben soll;
 * `onPick` meldet die angeklickte Stelle, gerundet auf die sichtbare Genauigkeit.
 */
export const createPlotChart = (
    canvas: HTMLCanvasElement,
    scene: PlotScene,
    view: Viewport | null,
    onPick: (x: number) => void,
): PlotChart => new LiveChart(canvas, scene, view, onPick);

import {
    Chart,
    Legend,
    LinearScale,
    LineController,
    LineElement,
    PointElement,
    ScatterController,
    Tooltip,
    type ChartDataset,
    type Plugin,
    type Scale,
} from 'chart.js';
import zoomPlugin from 'chartjs-plugin-zoom';
import { toFunction } from '../core/calculus/numeric.ts';
import type { Discussion } from '../core/curve/discussion.ts';
import type { PlotFunction } from '../core/curve/plot-function.ts';
import {
    angleTicks,
    chooseHeight,
    sampleCurve,
    valuesOf,
    type SamplePoint,
    type Viewport,
} from '../core/curve/sampling.ts';
import { formatNumber } from '../core/number-format.ts';
import { readChartColors, type ChartColors } from '../ui/chart-colors.ts';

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

interface Point {
    readonly x: number;
    readonly y: number;
}
type Dataset = ChartDataset<'line' | 'scatter', SamplePoint[]>;
type BaseChart = Chart<'line' | 'scatter', SamplePoint[]>;

export interface PlotLayers {
    readonly first: boolean;
    readonly second: boolean;
    readonly tangent: boolean;
}

export interface PlotScene {
    readonly functions: readonly PlotFunction[];
    /** Fehlt, solange die Kurvendiskussion noch rechnet. */
    readonly discussions: readonly Discussion[] | null;
    readonly intersections: readonly Point[];
    readonly interval: { readonly min: number; readonly max: number };
    readonly layers: PlotLayers;
    /** Untersuchte Stelle */
    readonly position: number | null;
}

export interface PlotChart {
    readonly show: (scene: PlotScene) => void;
    readonly resetZoom: () => void;
    readonly resize: () => void;
    readonly destroy: () => void;
    readonly toBlob: () => Promise<Blob | null>;
}

const MARKERS = {
    N: { color: 'zero', pointStyle: 'circle', pointRadius: 5.5, rotation: 0 },
    H: { color: 'high', pointStyle: 'triangle', pointRadius: 7, rotation: 0 },
    T: { color: 'low', pointStyle: 'triangle', pointRadius: 7, rotation: 180 },
    W: { color: 'turn', pointStyle: 'rectRot', pointRadius: 6, rotation: 0 },
    Q: { color: 'text', pointStyle: 'rect', pointRadius: 5, rotation: 0 },
} as const;
/** Mehr beschriftete Teilstriche passen auf Telefonen nicht nebeneinander. */
const MAX_ANGLE_TICKS = 10;
/** Weiter bewegte Zeiger verschieben den Ausschnitt, statt eine Stelle zu wählen. */
const MAX_CLICK_MOVE = 4;
/** Auf niedrigen Flächen zählt jede Zeile für die Kurve. */
const MIN_LEGEND_HEIGHT = 160;
/** Kleinster Ausschnitt beim Vergrößern; darunter reicht die Rechengenauigkeit nicht mehr. */
const MIN_ZOOM = 1e-7;

const format = (value: number): string => formatNumber(value, 6);

function markers(
    label: keyof typeof MARKERS,
    points: readonly Point[],
    colors: ChartColors,
): Dataset[] {
    if (points.length === 0) return [];
    const { color, ...style } = MARKERS[label];
    return [
        {
            type: 'scatter',
            label,
            data: points.map(({ x, y }) => ({ x, y })),
            backgroundColor: colors[color],
            borderColor: colors.paper,
            borderWidth: 1.5,
            ...style,
        },
    ];
}

function specialPoints({ discussions, intersections }: PlotScene, colors: ChartColors): Dataset[] {
    const all = discussions ?? [];
    const place = ({
        x,
        y,
    }: {
        readonly x: { readonly value: number };
        readonly y: { readonly value: number };
    }): Point => ({ x: x.value, y: y.value });
    const extrema = all.flatMap((discussion) => discussion.extrema);
    return [
        ...markers('Q', intersections, colors),
        ...markers(
            'N',
            all.flatMap(({ zeros }) => zeros.map(({ x }) => ({ x: x.value, y: 0 }))),
            colors,
        ),
        ...markers('H', extrema.filter(({ kind }) => kind === 'maximum').map(place), colors),
        ...markers('T', extrema.filter(({ kind }) => kind === 'minimum').map(place), colors),
        ...markers(
            'W',
            all.flatMap(({ inflections }) => inflections.map(place)),
            colors,
        ),
    ];
}

/** Stellen, an denen die Linie abreißt */
function breaksOf(discussion: Discussion | undefined): number[] {
    return discussion?.singularities.map(({ x }) => x.value) ?? [];
}

function curves(scene: PlotScene, view: Viewport, colors: ChartColors): Dataset[] {
    const { functions, discussions, layers, position } = scene;
    const line = { type: 'line', pointRadius: 0, parsing: false, pointStyle: 'line' } as const;
    return functions.flatMap((plot, index): Dataset[] => {
        const name = functions.length > 1 ? `f${index + 1}` : 'f';
        const color = colors.series[index % colors.series.length] ?? colors.text;
        const discussion = discussions?.[index];
        const breaks = breaksOf(discussion);
        const datasets: Dataset[] = [
            {
                ...line,
                label: `${name}(x) = ${plot.source}`,
                data: sampleCurve(plot.value, view, breaks),
                borderColor: color,
                borderWidth: 2.4,
            },
        ];
        const addDerivative = (label: string, f: PlotFunction['slope'], dash: number[]): void => {
            // Knicke von f sind Sprünge von f′.
            const kinks = discussion?.extrema.filter(({ isKink }) => isKink) ?? [];
            datasets.push({
                ...line,
                label: `${name}${label}`,
                data: sampleCurve(f, view, [...breaks, ...kinks.map(({ x }) => x.value)]),
                borderColor: color,
                borderDash: dash,
                borderWidth: 1.6,
            });
        };
        if (layers.first) addDerivative('′', plot.slope, [7, 4]);
        if (layers.second) addDerivative('″', plot.curvature, [2, 3]);
        if (layers.tangent && position !== null) {
            const [y, slope] = [plot.value(position), plot.slope(position)];
            if (!Number.isNaN(y) && !Number.isNaN(slope)) {
                datasets.push({
                    ...line,
                    label: `Tangente ${name}`,
                    data: [view.from, view.to].map((x) => ({ x, y: y + slope * (x - position) })),
                    borderColor: colors.text,
                    borderWidth: 1.2,
                });
            }
        }
        return datasets;
    });
}

function asymptotes({ discussions }: PlotScene, view: Viewport, colors: ChartColors): Dataset[] {
    return (discussions ?? []).flatMap((discussion) =>
        discussion.asymptotes.map(({ term, side }): Dataset => {
            const from = side === 'right' ? Math.max(view.from, 0) : view.from;
            const to = side === 'left' ? Math.min(view.to, 0) : view.to;
            return {
                type: 'line',
                label: 'Asymptote',
                pointRadius: 0,
                parsing: false,
                pointStyle: 'line',
                data: from < to ? sampleCurve(toFunction(term), { ...view, from, to }) : [],
                borderColor: colors.axis,
                borderDash: [4, 4],
                borderWidth: 1.2,
            };
        }),
    );
}

/** Zeichnet Pole als senkrechte Linien, Lücken als leere Kreise und die untersuchte Stelle. */
function annotations(scene: () => PlotScene, colors: ChartColors): Plugin<'line' | 'scatter'> {
    return {
        id: 'annotations',
        afterDatasetsDraw: ({ ctx, chartArea, scales }) => {
            const [xAxis, yAxis] = [scales['x'], scales['y']];
            if (xAxis === undefined || yAxis === undefined) return;
            const { discussions, position, functions } = scene();
            const { left, right, top, bottom } = chartArea;
            ctx.save();
            ctx.beginPath();
            ctx.rect(left, top, right - left, bottom - top);
            ctx.clip();

            const vertical = (x: number, color: string, dash: number[]): void => {
                const pixel = xAxis.getPixelForValue(x);
                ctx.setLineDash(dash);
                ctx.strokeStyle = color;
                ctx.lineWidth = 1.2;
                ctx.beginPath();
                ctx.moveTo(pixel, top);
                ctx.lineTo(pixel, bottom);
                ctx.stroke();
            };
            for (const { x, kind, below } of (discussions ?? []).flatMap(
                ({ singularities }) => singularities,
            )) {
                if (kind === 'pole') vertical(x.value, colors.pole, [5, 4]);
                if (kind !== 'gap' || below.type !== 'finite') continue;
                ctx.setLineDash([]);
                ctx.beginPath();
                ctx.arc(
                    xAxis.getPixelForValue(x.value),
                    yAxis.getPixelForValue(below.value.value),
                    4.5,
                    0,
                    2 * Math.PI,
                );
                ctx.fillStyle = colors.paper;
                ctx.strokeStyle = colors.text;
                ctx.lineWidth = 1.6;
                ctx.fill();
                ctx.stroke();
            }
            if (position !== null) {
                vertical(position, colors.axis, []);
                for (const { value } of functions) {
                    const y = value(position);
                    if (Number.isNaN(y)) continue;
                    ctx.beginPath();
                    ctx.arc(
                        xAxis.getPixelForValue(position),
                        yAxis.getPixelForValue(y),
                        3,
                        0,
                        2 * Math.PI,
                    );
                    ctx.fillStyle = colors.text;
                    ctx.fill();
                }
            }
            ctx.restore();
        },
    };
}

/** Periodische Funktionen lesen sich besser mit einer Achse in Vielfachen von π. */
const usesAngles = ({ discussions }: PlotScene): boolean =>
    discussions?.some(({ period }) => period !== null && period.type !== 'number') === true;

function initialView(scene: PlotScene): Viewport {
    const { functions, discussions, interval, layers } = scene;
    const { min: from, max: to } = interval;
    const values = functions.flatMap((plot) => [
        ...valuesOf(plot.value, from, to),
        ...(layers.first ? valuesOf(plot.slope, from, to) : []),
        ...(layers.second ? valuesOf(plot.curvature, from, to) : []),
    ]);
    const marked = (discussions ?? []).flatMap(({ extrema, inflections }) =>
        [...extrema, ...inflections].map(({ y }) => y.value),
    );
    const { low, high } = chooseHeight(values, marked);
    const margin = 0.07 * (high - low || 2);
    return { from, to, low: low - margin, high: high + margin };
}

export function createPlotChart(
    canvas: HTMLCanvasElement,
    initial: PlotScene,
    onPick: (x: number) => void,
): PlotChart {
    const colors = readChartColors();
    let scene = initial;
    let home = initialView(scene);

    const datasetsFor = (view: Viewport): Dataset[] => [
        // Marker zuerst: Chart.js zeichnet frühere Datensätze über spätere.
        ...specialPoints(scene, colors),
        ...curves(scene, view, colors),
        ...asymptotes(scene, view, colors),
    ];
    const viewOf = (chart: BaseChart): Viewport => {
        const [x, y] = [chart.scales['x'], chart.scales['y']];
        if (x === undefined || y === undefined) return home;
        return { from: x.min, to: x.max, low: y.min, high: y.max };
    };
    /** Tastet den sichtbaren Ausschnitt neu ab, damit die Kurve in jeder Vergrößerung glatt ist. */
    const resample = (chart: BaseChart): void => {
        chart.data.datasets = datasetsFor(viewOf(chart));
        chart.update('none');
    };
    let frame = 0;
    const scheduleResample = ({ chart }: { chart: Chart }): void => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
            resample(chart as unknown as BaseChart);
        });
    };

    let pressed = { x: 0, y: 0 };
    const rememberPress = ({ clientX, clientY }: PointerEvent): void => {
        pressed = { x: clientX, y: clientY };
    };
    const pickPosition = ({ clientX, clientY, offsetX, detail }: MouseEvent): void => {
        // Auch das Loslassen nach dem Verschieben meldet der Browser als Klick.
        const isDrag = Math.hypot(clientX - pressed.x, clientY - pressed.y) > MAX_CLICK_MOVE;
        const position = chart.scales['x']?.getValueForPixel(offsetX);
        if (!isDrag && detail < 2 && position !== undefined) onPick(position);
    };
    canvas.addEventListener('pointerdown', rememberPress);
    canvas.addEventListener('click', pickPosition);

    const ticks = { color: colors.text, font: { size: 10, weight: 600 }, includeBounds: false };
    const grid = {
        color: ({ tick }: { tick: { value: number } | undefined }) =>
            tick?.value === 0 ? colors.axis : colors.grid,
        lineWidth: ({ tick }: { tick: { value: number } | undefined }) =>
            tick?.value === 0 ? 1.4 : 1,
    };
    const border = { color: colors.axis };
    /** Beschriftung der x-Achse in Vielfachen von π; leer bei gewöhnlicher Teilung */
    let angleLabels: ReadonlyMap<number, string> = new Map();
    const useAngleTicks = (axis: Scale): void => {
        const marks = usesAngles(scene) ? angleTicks(axis.min, axis.max, MAX_ANGLE_TICKS) : null;
        angleLabels = new Map(marks?.map(({ value, label }) => [value, label]));
        if (marks !== null) axis.ticks = marks.map(({ value }) => ({ value }));
    };
    const labelValue = (value: number | string): string => format(Number(value));
    const labelPosition = (value: number | string): string =>
        angleLabels.get(Number(value)) ?? labelValue(value);

    const chart: BaseChart = new Chart<'line' | 'scatter', SamplePoint[]>(canvas, {
        type: 'line',
        data: { datasets: datasetsFor(home) },
        plugins: [annotations(() => scene, colors)],
        options: {
            responsive: true,
            // Dezimalpunkt wie überall im Rechner
            locale: 'en',
            maintainAspectRatio: false,
            animation: false,
            interaction: { mode: 'nearest', axis: 'x', intersect: false },
            plugins: {
                legend: {
                    display: canvas.clientHeight >= MIN_LEGEND_HEIGHT,
                    labels: {
                        // Die Kurven stehen in der Legende vor den Markern.
                        sort: (a, b) =>
                            Number(b.text.startsWith('f')) - Number(a.text.startsWith('f')) ||
                            (a.datasetIndex ?? 0) - (b.datasetIndex ?? 0),
                        // Mehrere Asymptoten brauchen nur einen Eintrag.
                        filter: ({ text, datasetIndex }, { datasets }) =>
                            text !== 'Asymptote' ||
                            datasets.findIndex(({ label }) => label === text) === datasetIndex,
                        color: colors.text,
                        boxHeight: 7,
                        padding: 8,
                        usePointStyle: true,
                        pointStyleWidth: 14,
                        font: { size: 10, weight: 600 },
                    },
                },
                tooltip: {
                    callbacks: {
                        title: () => '',
                        label: ({ dataset, parsed }) =>
                            `${dataset.label?.split('(x)')[0] ?? ''} (${format(parsed.x ?? NaN)} | ${format(parsed.y ?? NaN)})`,
                    },
                },
                zoom: {
                    limits: {
                        x: { minRange: MIN_ZOOM * (home.to - home.from) },
                        y: { minRange: MIN_ZOOM * (home.high - home.low) },
                    },
                    pan: { enabled: true, mode: 'xy', onPan: scheduleResample },
                    zoom: {
                        wheel: { enabled: true },
                        pinch: { enabled: true },
                        mode: 'xy',
                        onZoom: scheduleResample,
                    },
                },
            },
            scales: {
                x: {
                    type: 'linear',
                    min: home.from,
                    max: home.to,
                    ticks: { ...ticks, callback: labelPosition },
                    grid,
                    border,
                    afterBuildTicks: useAngleTicks,
                },
                y: {
                    type: 'linear',
                    min: home.low,
                    max: home.high,
                    ticks: { ...ticks, callback: labelValue },
                    grid,
                    border,
                },
            },
        },
    });

    /** Schreibt dorthin, wo auch das Zoom-Plugin den Ausschnitt ablegt. */
    const applyHome = (): void => {
        const [x, y] = [chart.scales['x'], chart.scales['y']];
        cancelAnimationFrame(frame);
        if (x !== undefined) Object.assign(x.options, { min: home.from, max: home.to });
        if (y !== undefined) Object.assign(y.options, { min: home.low, max: home.high });
    };
    const hasMoved = (): boolean => {
        const { from, to, low, high } = viewOf(chart);
        const isSame = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9 * (to - from);
        return !(
            isSame(from, home.from) &&
            isSame(to, home.to) &&
            isSame(low, home.low) &&
            isSame(high, home.high)
        );
    };

    return {
        show: (next) => {
            const isMoved = hasMoved();
            const layersChanged =
                next.layers.first !== scene.layers.first ||
                next.layers.second !== scene.layers.second ||
                next.discussions !== scene.discussions;
            scene = next;
            if (layersChanged) home = initialView(scene);
            // Einen selbst gewählten Ausschnitt verschiebt nur ein neuer Aufruf von „Zeichnen“.
            if (!isMoved) applyHome();
            chart.data.datasets = datasetsFor(isMoved ? viewOf(chart) : home);
            chart.update('none');
        },
        resetZoom: () => {
            applyHome();
            chart.data.datasets = datasetsFor(home);
            chart.update('none');
        },
        resize: () => {
            chart.resize();
        },
        destroy: () => {
            cancelAnimationFrame(frame);
            canvas.removeEventListener('pointerdown', rememberPress);
            canvas.removeEventListener('click', pickPosition);
            chart.destroy();
        },
        toBlob: () => {
            // Ohne eigenen Hintergrund wäre das Bild durchsichtig.
            const copy = document.createElement('canvas');
            [copy.width, copy.height] = [canvas.width, canvas.height];
            const context = copy.getContext('2d');
            if (context === null) return Promise.resolve(null);
            context.fillStyle = colors.paper;
            context.fillRect(0, 0, copy.width, copy.height);
            context.drawImage(canvas, 0, 0);
            return new Promise((resolve) => {
                copy.toBlob(resolve, 'image/png');
            });
        },
    };
}

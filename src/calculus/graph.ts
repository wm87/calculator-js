import {
    Chart,
    Filler,
    Legend,
    LinearScale,
    LineController,
    LineElement,
    PointElement,
    ScatterController,
    Tooltip,
    type ChartDataset,
} from 'chart.js';
import { toFunction } from '../core/calculus/numeric.ts';
import type { Curve, Graph } from '../core/calculus/reports.ts';
import { formatNumber } from '../core/number-format.ts';
import { readChartColors } from '../ui/chart-colors.ts';

Chart.register(
    Filler,
    Legend,
    LinearScale,
    LineController,
    LineElement,
    PointElement,
    ScatterController,
    Tooltip,
);

interface Point {
    readonly x: number;
    readonly y: number | null;
}
type Dataset = ChartDataset<'line' | 'scatter', Point[]>;
export type CalculusChart = Chart<'line' | 'scatter', Point[]>;

const SAMPLES = 600;

interface Window {
    readonly low: number;
    readonly high: number;
}

/**
 * Sichtbarer Wertebereich. Neben einem Pol sind einzelne Werte riesig; damit der Verlauf trotzdem
 * erkennbar bleibt, zählen nur die mittleren Werte.
 */
function chooseWindow(curves: readonly (readonly Point[])[]): Window {
    const values = curves
        .flat()
        .flatMap(({ y }) => (y === null ? [] : [y]))
        .sort((a, b) => a - b);
    const [lowest = -1] = values;
    const highest = values.at(-1) ?? 1;
    const quantile = (share: number): number =>
        values[Math.round(share * (values.length - 1))] ?? 0;
    const [low, high] = [quantile(0.06), quantile(0.94)];
    const spread = Math.max(high - low, 1e-6, 0.05 * Math.abs(high));
    const bottom = Math.max(lowest, low - 1.2 * spread);
    const top = Math.min(highest, high + 1.2 * spread);
    // Die x-Achse gehört ins Bild, sonst ist die Fläche nicht einzuordnen.
    return { low: Math.min(0, bottom), high: Math.max(0, top) };
}

function sample({ term }: Curve, from: number, to: number): Point[] {
    const f = toFunction(term);
    return Array.from({ length: SAMPLES + 1 }, (_, index) => {
        const x = from + ((to - from) * index) / SAMPLES;
        const y = f(x);
        return { x, y: Number.isNaN(y) ? null : y };
    });
}

/** Unterbricht die Linie an Polen, statt sie senkrecht durchzuziehen. */
function breakAtPoles(points: readonly Point[], { low, high }: Window): Point[] {
    const height = high - low;
    return points.map((point, index) => {
        const previous = points[index - 1]?.y ?? null;
        const isJump =
            point.y !== null &&
            previous !== null &&
            Math.sign(previous) !== Math.sign(point.y) &&
            Math.abs(point.y - previous) > height;
        const isFar = point.y !== null && (point.y > high + height || point.y < low - height);
        return isJump || isFar ? { x: point.x, y: null } : point;
    });
}

const format = (value: number | null): string => (value === null ? '–' : formatNumber(value, 6));

export function createCalculusChart(canvas: HTMLCanvasElement, graph: Graph): CalculusChart {
    const { curves, from, to, shaded, point } = graph;
    const colors = readChartColors();
    const samples = curves.map((curve) => sample(curve, from, to));
    const visible = chooseWindow(samples);
    const line = { type: 'line', pointRadius: 0, borderWidth: 2.2, parsing: false } as const;
    const datasets: Dataset[] = curves.map((curve, index) => ({
        ...line,
        label: curve.label,
        data: breakAtPoles(samples[index] ?? [], visible),
        borderColor: (curve.role === 'main' ? colors.series[0] : colors.turn) ?? colors.text,
        borderDash: curve.role === 'secondary' ? [7, 4] : [],
        pointStyle: 'line',
    }));
    const [first] = curves;
    if (shaded !== null && first !== undefined) {
        datasets.push({
            ...line,
            label: 'Fläche',
            data: breakAtPoles(sample(first, shaded.from, shaded.to), visible),
            borderWidth: 0,
            backgroundColor: colors.area,
            fill: 'origin',
            pointStyle: 'rect',
        });
    }
    if (point !== null) {
        datasets.unshift({
            type: 'scatter',
            label: 'P',
            data: [point],
            pointRadius: 6,
            backgroundColor: colors.text,
            borderColor: colors.paper,
            borderWidth: 2,
        });
    }

    const ticks = {
        color: colors.text,
        font: { size: 10, weight: 600 },
        includeBounds: false,
    };
    const scale = {
        type: 'linear' as const,
        ticks,
        grid: { color: colors.grid },
        border: { color: colors.axis },
    };
    const margin = 0.06 * (visible.high - visible.low);
    return new Chart<'line' | 'scatter', Point[]>(canvas, {
        type: 'line',
        data: { datasets },
        options: {
            responsive: true,
            // Dezimalpunkt wie überall im Rechner
            locale: 'en',
            maintainAspectRatio: false,
            animation: false,
            interaction: { mode: 'nearest', axis: 'x', intersect: false },
            plugins: {
                legend: {
                    labels: {
                        color: colors.text,
                        usePointStyle: true,
                        pointStyleWidth: 24,
                        padding: 10,
                        font: { size: 11, weight: 600 },
                    },
                },
                tooltip: {
                    filter: ({ dataset }) => dataset.label !== 'Fläche',
                    callbacks: {
                        title: () => '',
                        label: ({ dataset, parsed }) =>
                            `${dataset.label ?? ''}: (${format(parsed.x)} | ${format(parsed.y)})`,
                    },
                },
            },
            scales: {
                x: { ...scale, min: from, max: to },
                y: { ...scale, min: visible.low - margin, max: visible.high + margin },
            },
        },
    });
}

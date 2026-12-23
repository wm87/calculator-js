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
} from 'chart.js';
import zoomPlugin from 'chartjs-plugin-zoom';
import { formatNumber } from '../core/number-format.ts';
import type { PlotAnalysis, PlotPoint } from '../core/plot-analysis.ts';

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

type PlotDataset = ChartDataset<'line' | 'scatter', { x: number; y: number | null }[]>;
export type PlotChart = Chart<'line' | 'scatter', { x: number; y: number | null }[]>;

const SERIES_COLORS = ['#2563eb', '#e11d48', '#0d9488', '#d97706', '#7c3aed'] as const;
const TEXT_COLOR = '#0f172a';
const AXIS_COLOR = '#475569';
const GRID_COLOR = 'rgba(15, 23, 42, 0.12)';
const SLOPE_COLOR = '#0f766e';
const CURVATURE_COLOR = '#9333ea';

const format = (value: number): string => formatNumber(value, 6);

function markers(
    label: string,
    points: readonly PlotPoint[],
    color: string,
    style: Pick<PlotDataset, 'pointStyle' | 'pointRadius'> & { rotation?: number },
): PlotDataset[] {
    if (points.length === 0) return [];
    return [
        {
            type: 'scatter',
            label,
            data: points.map(({ x, y }) => ({ x, y })),
            backgroundColor: color,
            borderColor: '#ffffff',
            borderWidth: 2,
            ...style,
        },
    ];
}

function curves(analyses: readonly PlotAnalysis[], showDerivatives: boolean): PlotDataset[] {
    return analyses.flatMap(({ expression, samples }, index): PlotDataset[] => {
        const name = analyses.length > 1 ? `f${index + 1}` : 'f';
        const line = { type: 'line', pointRadius: 0, parsing: false } as const;
        const curve: PlotDataset = {
            ...line,
            label: `${name}: ${expression}`,
            data: samples.map(({ x, y }) => ({ x, y })),
            borderColor: SERIES_COLORS[index % SERIES_COLORS.length] ?? SERIES_COLORS[0],
            borderWidth: 2.4,
        };
        if (!showDerivatives) return [curve];
        return [
            curve,
            {
                ...line,
                label: `${name}'`,
                data: samples.map(({ x, slope }) => ({ x, y: slope })),
                yAxisID: 'yDerivative',
                borderColor: SLOPE_COLOR,
                borderDash: [6, 4],
                borderWidth: 1.6,
            },
            {
                ...line,
                label: `${name}''`,
                data: samples.map(({ x, curvature }) => ({ x, y: curvature })),
                yAxisID: 'yDerivative',
                borderColor: CURVATURE_COLOR,
                borderDash: [2, 3],
                borderWidth: 1.4,
            },
        ];
    });
}

/** Zeichnet Polstellen und Sprünge als senkrechte Linien. */
function discontinuityLines(analyses: readonly PlotAnalysis[]): Plugin<'line' | 'scatter'> {
    return {
        id: 'discontinuityLines',
        afterDatasetsDraw: ({ ctx, chartArea, scales }) => {
            const axis = scales['x'];
            if (axis === undefined) return;
            ctx.save();
            ctx.setLineDash([5, 4]);
            ctx.lineWidth = 1.35;
            for (const { x, type } of analyses.flatMap(({ discontinuities }) => discontinuities)) {
                const pixel = axis.getPixelForValue(x);
                if (pixel < chartArea.left || pixel > chartArea.right) continue;
                ctx.strokeStyle = type === 'jump' ? '#b45309' : '#7c3aed';
                ctx.beginPath();
                ctx.moveTo(pixel, chartArea.top);
                ctx.lineTo(pixel, chartArea.bottom);
                ctx.stroke();
            }
            ctx.restore();
        },
    };
}

export function createPlotChart(
    canvas: HTMLCanvasElement,
    analyses: readonly PlotAnalysis[],
    interval: { readonly min: number; readonly max: number },
    showDerivatives: boolean,
): PlotChart {
    const extrema = analyses.flatMap((analysis) => analysis.extrema);
    const ticks = { color: TEXT_COLOR, font: { size: 10, weight: 600 } };
    const grid = { color: GRID_COLOR };
    const border = { color: AXIS_COLOR };

    return new Chart<'line' | 'scatter', { x: number; y: number | null }[]>(canvas, {
        type: 'line',
        data: {
            datasets: [
                // Marker zuerst: Chart.js zeichnet frühere Datensätze über spätere.
                ...markers(
                    'N',
                    analyses.flatMap(({ roots }) => roots),
                    '#16a34a',
                    {
                        pointStyle: 'circle',
                        pointRadius: 5.5,
                    },
                ),
                ...markers(
                    'HP',
                    extrema.filter(({ kind }) => kind === 'maximum'),
                    '#dc2626',
                    {
                        pointStyle: 'triangle',
                        pointRadius: 8,
                    },
                ),
                ...markers(
                    'TP',
                    extrema.filter(({ kind }) => kind === 'minimum'),
                    '#1d4ed8',
                    {
                        pointStyle: 'triangle',
                        pointRadius: 8,
                        rotation: 180,
                    },
                ),
                ...markers(
                    'SP',
                    analyses.flatMap(({ saddlePoints }) => saddlePoints),
                    '#ea580c',
                    {
                        pointStyle: 'rectRot',
                        pointRadius: 7,
                    },
                ),
                ...curves(analyses, showDerivatives),
            ],
        },
        plugins: [discontinuityLines(analyses)],
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            interaction: { mode: 'nearest', intersect: false },
            plugins: {
                legend: {
                    labels: {
                        // Die Kurven stehen in der Legende vor den Markern.
                        sort: (a, b) =>
                            Number(b.text.startsWith('f')) - Number(a.text.startsWith('f')) ||
                            (a.datasetIndex ?? 0) - (b.datasetIndex ?? 0),
                        color: TEXT_COLOR,
                        boxWidth: 10,
                        boxHeight: 8,
                        padding: 8,
                        usePointStyle: true,
                        font: { size: 10, weight: 600 },
                    },
                },
                tooltip: {
                    callbacks: {
                        label: ({ dataset, parsed }) =>
                            `${dataset.label ?? ''} (${format(parsed.x ?? NaN)} | ${format(parsed.y ?? NaN)})`,
                    },
                },
                zoom: {
                    limits: { x: { ...interval, minRange: (interval.max - interval.min) / 1000 } },
                    pan: { enabled: true, mode: 'x' },
                    zoom: { wheel: { enabled: true }, pinch: { enabled: true }, mode: 'x' },
                },
            },
            scales: {
                x: { type: 'linear', ...interval, ticks, grid, border },
                y: { type: 'linear', ticks, grid, border },
                yDerivative: {
                    type: 'linear',
                    position: 'right',
                    display: showDerivatives,
                    grid: { drawOnChartArea: false },
                    ticks: { ...ticks, color: SLOPE_COLOR },
                },
            },
        },
    });
}

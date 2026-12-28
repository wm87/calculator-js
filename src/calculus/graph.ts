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
    type Plugin,
} from 'chart.js';
import type { SamplePoint } from '../core/curve/sampling.ts';
import { createAxes } from '../plot/axes.ts';
import { SOLID } from '../plot/strokes.ts';
import { createTooltip } from '../plot/tooltip.ts';
import { readChartColors, type ChartColors } from '../ui/chart-colors.ts';
import type { CalculusScene } from './scene.ts';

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

type Dataset = ChartDataset<'line' | 'scatter', SamplePoint[]>;
export type CalculusChart = Chart<'line' | 'scatter', SamplePoint[]>;

const AREA_LABEL = 'Fläche';

/** Linien, Fläche und Berührpunkt in der Reihenfolge, in der Chart.js sie übereinanderlegt */
function datasetsOf(
    { lines, area, isAreaCut, point }: CalculusScene,
    colors: ChartColors,
): readonly Dataset[] {
    const line = { type: 'line', pointRadius: 0, borderWidth: 2.2, parsing: false } as const;
    // Chart.js zeichnet frühere Datensätze über spätere. Die gestrichelte Linie liegt oben, damit
    // beide zu sehen sind, wo sie zusammenfallen wie bei eˣ und seiner Ableitung.
    const datasets: Dataset[] = lines.toReversed().map(({ label, role, points }) => ({
        ...line,
        label,
        data: [...points],
        borderColor: (role === 'main' ? colors.series[0] : colors.turn) ?? colors.text,
        borderDash: role === 'secondary' ? [7, 4] : [...SOLID],
        // Spitze Ecken ragten bei schnellen Schwingungen weit über die Kurve hinaus.
        borderJoinStyle: 'round',
        pointStyle: 'line',
    }));
    if (area.length > 0) {
        datasets.push({
            ...line,
            label: isAreaCut ? `${AREA_LABEL} (Ausschnitt)` : AREA_LABEL,
            data: [...area],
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
    return datasets;
}

export function createCalculusChart(
    canvas: HTMLCanvasElement,
    scene: CalculusScene,
): CalculusChart {
    const { view } = scene;
    const colors = readChartColors();
    const tooltip = createTooltip(() => view);
    const listening = new AbortController();
    const release: Plugin<'line' | 'scatter'> = {
        id: 'release',
        afterDestroy: () => {
            listening.abort();
        },
    };
    const chart: CalculusChart = new Chart<'line' | 'scatter', SamplePoint[]>(canvas, {
        type: 'line',
        data: { datasets: [...datasetsOf(scene, colors)] },
        plugins: [tooltip.plugin, release],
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
                        // In der Legende steht f vorn.
                        sort: (a, b) => Number(b.text === 'f') - Number(a.text === 'f'),
                        color: colors.text,
                        usePointStyle: true,
                        pointStyleWidth: 16,
                        padding: 10,
                        font: { size: 11, weight: 600 },
                    },
                },
                tooltip: {
                    ...tooltip.options,
                    filter: ({ dataset }) => dataset.label?.startsWith(AREA_LABEL) !== true,
                },
            },
            scales: createAxes(view, colors, () => false),
        },
    });
    tooltip.listen(chart, canvas, listening.signal);
    return chart;
}

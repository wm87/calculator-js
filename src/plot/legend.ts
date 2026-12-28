import type { ChartOptions, LegendItem, Plugin } from 'chart.js';
import type { ChartColors } from '../ui/chart-colors.ts';
import type { Layer } from './datasets.ts';
import { nameOf } from './study.ts';

/** Auf niedrigen Flächen zählt jede Zeile für die Kurve. */
const MIN_CHART_HEIGHT = 160;
/** Mehr von der Höhe bekommt die Legende nicht; der Graph ist wichtiger. */
const MAX_SHARE = 1 / 3;

/** Reihenfolge der Einträge: erst die Kurven, dann die Punkte, dann Hilfslinien */
const ORDER = ['curve', 'first', 'second', 'marker', 'tangent', 'asymptote'] as const;

/** Mehrere Funktionen teilen sich einen Eintrag für ihre Ableitungen: Er erklärt nur die Strichart. */
const SHARED_NAMES = {
    first: 'f′',
    second: 'f″',
    tangent: 'Tangente',
    asymptote: 'Asymptote',
} as const;

function entryOf(
    { role, index, label, symbol }: Layer,
    count: number,
    isShort: boolean,
    colors: ChartColors,
): LegendItem {
    const own = { ...symbol, fontColor: colors.text };
    if (role === 'marker') return { ...own, text: label };
    if (role === 'curve') return { ...own, text: isShort ? nameOf(index, count) : label };
    // In der Farbe einer der Funktionen läse sich der gemeinsame Eintrag, als gehörte er zu ihr.
    const isShared = count > 1 && (role === 'first' || role === 'second');
    const strokeStyle = isShared ? colors.text : symbol.strokeStyle;
    return { ...own, ...(strokeStyle !== undefined && { strokeStyle }), text: SHARED_NAMES[role] };
}

/** Einträge zu allem, was zu sehen ist; gleich benannte nur einmal */
export function entriesOf(
    layers: readonly Layer[],
    isShort: boolean,
    colors: ChartColors,
): LegendItem[] {
    const count = layers.filter(({ role }) => role === 'curve').length;
    const sorted = layers.toSorted((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role));
    const entries = new Map<string, LegendItem>();
    for (const layer of sorted) {
        const entry = entryOf(layer, count, isShort, colors);
        if (!entries.has(entry.text)) entries.set(entry.text, entry);
    }
    return [...entries.values()];
}

type LegendSettings = NonNullable<ChartOptions<'line' | 'scatter'>['plugins']>['legend'];

interface PlotLegend {
    readonly options: NonNullable<LegendSettings>;
    readonly plugin: Plugin<'line' | 'scatter'>;
}

/**
 * Legende, die dem Graphen genug Platz lässt: Wird sie zu hoch, nennt sie die Kurven nur noch kurz,
 * und passt auch das nicht, entfällt sie. Entschieden wird bei jeder neuen Anordnung. So hängt sie
 * nicht davon ab, wie hoch die Fläche beim Anlegen war und in welcher Reihenfolge etwas dazukam.
 */
export function createLegend(layers: () => readonly Layer[], colors: ChartColors): PlotLegend {
    let isShort = false;
    return {
        options: {
            // Sonst blendete ein Klick die erste Linie des Eintrags aus, und das nur bis zum nächsten Bild.
            onClick: () => undefined,
            labels: {
                generateLabels: () => entriesOf(layers(), isShort, colors),
                boxHeight: 7,
                padding: 8,
                usePointStyle: true,
                pointStyleWidth: 14,
                font: { size: 10, weight: 600 },
            },
        },
        plugin: {
            id: 'fitLegend',
            beforeInit: ({ legend }) => {
                if (legend === undefined) return;
                const update = legend.update.bind(legend);
                legend.update = (...size) => {
                    const { height } = legend.chart;
                    const limit = height < MIN_CHART_HEIGHT ? 0 : MAX_SHARE * height;
                    legend.options.display = true;
                    for (const next of [false, true]) {
                        isShort = next;
                        update(...size);
                        if (legend.height <= limit) return;
                    }
                    legend.options.display = false;
                    update(...size);
                };
            },
        },
    };
}

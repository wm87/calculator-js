import { formatNumber } from '../core/number-format.ts';
import type { PlotAnalysis, PlotPoint, PlotSample } from '../core/plot-analysis.ts';
import { button, h } from '../ui/dom.ts';

interface Row {
    readonly x: number;
    readonly cells: readonly (HTMLElement | string)[];
}

const format = (value: number | null | undefined, digits = 6): string =>
    value === null || value === undefined ? '–' : formatNumber(value, digits);

function badge(code: 'HP' | 'N' | 'POL' | 'SP' | 'SPR' | 'TP'): HTMLElement {
    return h('span', { class: `badge-${code.toLowerCase()}` }, code);
}

function nearestSample({ samples }: PlotAnalysis, x: number): PlotSample | undefined {
    const first = samples[0];
    const second = samples[1];
    if (first === undefined || second === undefined) return first;
    return samples[Math.round((x - first.x) / (second.x - first.x))];
}

function describeExtremum(
    { minimum, maximum }: PlotAnalysis,
    { y, kind }: PlotAnalysis['extrema'][number],
): string {
    const bound = kind === 'maximum' ? maximum : minimum;
    // Die Randwerte stammen vom Raster; das verfeinerte Extremum darf sie nur übertreffen.
    const isGlobal =
        bound !== null && (kind === 'maximum' ? y >= bound.y - 1e-6 : y <= bound.y + 1e-6);
    const scope = isGlobal ? 'Globales' : 'Lokales';
    return kind === 'maximum' ? `${scope} Maximum (HP)` : `${scope} Minimum (TP)`;
}

function stationaryRows(analysis: PlotAnalysis, name: string): Row[] {
    const row = (point: PlotPoint, code: 'HP' | 'SP' | 'TP', description: string): Row => {
        const sample = nearestSample(analysis, point.x);
        return {
            x: point.x,
            cells: [
                name,
                badge(code),
                format(point.x),
                format(point.y),
                format(sample?.slope, 4),
                format(sample?.curvature, 4),
                description,
            ],
        };
    };
    return [
        ...analysis.extrema.map((point) =>
            row(point, point.kind === 'maximum' ? 'HP' : 'TP', describeExtremum(analysis, point)),
        ),
        ...analysis.saddlePoints.map((point) => row(point, 'SP', 'Terrassen-/Sattelpunkt')),
    ];
}

function rootRows(analysis: PlotAnalysis, name: string): Row[] {
    return analysis.roots.map(({ x, y, kind }) => ({
        x,
        cells: [
            name,
            badge('N'),
            format(x),
            format(y),
            format(nearestSample(analysis, x)?.slope, 4),
            kind === 'touch'
                ? 'Berühr-Nullstelle (gerade Vielfachheit)'
                : kind === 'sign-change'
                  ? 'Einfache/ungerade Nullstelle (VZW)'
                  : 'Nullstelle am Rand',
        ],
    }));
}

function discontinuityRows({ discontinuities }: PlotAnalysis, name: string): Row[] {
    return discontinuities.map(({ x, type }) => ({
        x,
        cells: [
            name,
            badge(type === 'jump' ? 'SPR' : 'POL'),
            format(x),
            type === 'jump' ? 'Sprung oder Pol (lim⁻ ≠ lim⁺)' : 'Polstelle / Definitionslücke',
        ],
    }));
}

function boundaryRows({ samples, minimum, maximum }: PlotAnalysis, name: string): Row[] {
    const entries: [
        string,
        { readonly x: number; readonly y: number | null } | null | undefined,
    ][] = [
        ['x_min', samples[0]],
        ['x_max', samples.at(-1)],
        ['inf/min [a,b]', minimum],
        ['sup/max [a,b]', maximum],
    ];
    return entries.flatMap(([label, point]) =>
        point?.y == null
            ? []
            : [{ x: point.x, cells: [name, label, format(point.x), format(point.y)] }],
    );
}

/** Tabellen der Kurvendiskussion; die x-Spalte übernimmt den Wert in den Inspektor. */
export function renderAnalysis(
    analyses: readonly PlotAnalysis[],
    onSelect: (x: number) => void,
): HTMLElement[] {
    if (analyses.length === 0) {
        return [h('p', { class: 'plot-empty' }, 'Keine Analyse-Werte vorhanden.')];
    }

    const section = (
        title: string,
        headers: readonly string[],
        rowsOf: (analysis: PlotAnalysis, name: string) => readonly Row[],
    ): HTMLElement => {
        const xColumn = headers.findIndex((header) => header.startsWith('x'));
        const rows = analyses.flatMap((analysis, index) =>
            rowsOf(analysis, analyses.length > 1 ? `f${index + 1}` : 'f'),
        );
        const body = rows.map(({ x, cells }) =>
            h(
                'tr',
                {},
                ...cells.map((content, column) =>
                    h(
                        'td',
                        {},
                        column === xColumn && typeof content === 'string'
                            ? button(
                                  content,
                                  () => {
                                      onSelect(x);
                                  },
                                  { class: 'plot-jump', title: 'x im Inspektor setzen' },
                              )
                            : content,
                    ),
                ),
            ),
        );
        const empty = h(
            'tr',
            {},
            h('td', { colspan: headers.length }, 'Keine Einträge im gewählten Intervall.'),
        );
        return h(
            'section',
            {},
            h('h2', { class: 'plot-sec-title' }, title),
            h(
                'table',
                { class: 'plot-extrema-table' },
                h(
                    'thead',
                    {},
                    h('tr', {}, ...headers.map((header) => h('th', { scope: 'col' }, header))),
                ),
                h('tbody', {}, ...(body.length === 0 ? [empty] : body)),
            ),
        );
    };

    return [
        section(
            '1. Stationäre Punkte (Extrema & Sattelpunkte)',
            ['f', 'Typ', 'x₀', 'f(x₀)', "f'(x₀)", "f''(x₀)", 'Klassifikation'],
            stationaryRows,
        ),
        section(
            '2. Nullstellen',
            ['f', 'Typ', 'x₀', 'f(x₀)', "f'(x₀)", 'Vielfachheit / Verhalten'],
            rootRows,
        ),
        section(
            '3. Singularitäten & Unstetigkeiten',
            ['f', 'Typ', 'x₀', 'Charakterisierung'],
            discontinuityRows,
        ),
        section('4. Rand- & Intervallwerte', ['f', 'Kenngröße', 'x', 'f(x)'], boundaryRows),
    ];
}

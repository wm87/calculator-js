import { formatNumber } from '../core/number-format.ts';
import { button, downloadCsv, h } from '../ui/dom.ts';
import { renderEmpty } from '../ui/report.ts';
import { evaluateAt, gridOf } from './evaluate.ts';
import type { Drawing } from './reading.ts';
import { nameOf } from './study.ts';
import { digitsOf, writeNumber } from './ticks.ts';

const TABLE_ROWS = 20;
const EXPORT_ROWS = 400;
/** Ziffern der Stellen in der Datei; bei sehr schmalen Intervallen sind es mehr. */
const EXPORT_DIGITS = 12;

interface TableRow {
    readonly x: number;
    readonly values: readonly number[];
}

const rowsOf = ({ functions, range }: Drawing, count: number): TableRow[] =>
    gridOf(range.from, range.to, count).map((x) => ({
        x: x.value,
        values: functions.map((plot) => evaluateAt(plot, 'value', x, 'quick')),
    }));

const namesOf = ({ functions }: Drawing): string[] =>
    functions.map((_, index) => nameOf(index, functions.length));

function writeCell(value: number, digits: number): string {
    if (Number.isNaN(value)) return '–';
    return Number.isFinite(value) ? writeNumber(value, digits) : 'zu groß';
}

function renderTable(drawing: Drawing): HTMLElement {
    const rows = rowsOf(drawing, TABLE_ROWS);
    const digits = digitsOf(rows.map(({ x }) => x));
    const titles = ['x', ...namesOf(drawing).map((name) => `${name}(x)`)];
    return h(
        'table',
        { class: 'plot-values' },
        h('thead', {}, h('tr', {}, ...titles.map((title) => h('th', { scope: 'col' }, title)))),
        h(
            'tbody',
            {},
            ...rows.map(({ x, values }) =>
                h(
                    'tr',
                    {},
                    h('th', { scope: 'row' }, writeNumber(x, digits)),
                    ...values.map((value) => h('td', {}, writeCell(value, digits))),
                ),
            ),
        ),
    );
}

function exportCsv(drawing: Drawing): void {
    const rows = rowsOf(drawing, EXPORT_ROWS);
    const digits = Math.max(EXPORT_DIGITS, digitsOf(rows.map(({ x }) => x)));
    const lines = rows.map(({ x, values }) => [
        formatNumber(x, digits),
        ...values.map((value) => (Number.isFinite(value) ? formatNumber(value) : '')),
    ]);
    downloadCsv([['x', ...namesOf(drawing)], ...lines], 'plot-data.csv');
}

export interface ValuesPanel {
    /** Merkt sich, wozu die Tabelle gehören soll, und räumt die alte weg; `null` leert den Bereich. */
    readonly set: (drawing: Drawing | null) => void;
    /** Rechnet die Tabelle, falls sie noch fehlt; das dauert und lohnt sich erst, wenn man sie sieht. */
    readonly open: () => void;
}

export function createValuesPanel(panel: HTMLElement): ValuesPanel {
    let pending: Drawing | null = null;
    return {
        set: (drawing) => {
            pending = drawing;
            panel.replaceChildren(
                ...(drawing === null ? [renderEmpty('Noch keine Wertetabelle.')] : []),
            );
        },
        open: () => {
            if (pending === null) return;
            const drawing = pending;
            panel.replaceChildren(
                h(
                    'div',
                    { class: 'report-header' },
                    h('h2', {}, 'Wertetabelle'),
                    button(
                        'CSV',
                        () => {
                            exportCsv(drawing);
                        },
                        {
                            title: `${EXPORT_ROWS + 1} Zeilen als CSV speichern`,
                            'data-plot-export-csv': true,
                        },
                    ),
                ),
                renderTable(drawing),
            );
            // Scheitert die Rechnung, bleibt sie ausstehend und der Bereich leer.
            pending = null;
        },
    };
}

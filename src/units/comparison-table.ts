import { displayRational, formatRational } from '../core/exact/decimal.ts';
import { digitsFor, type Answer, type Precision } from '../core/units/answer.ts';
import type { UnitCategory } from '../core/units/categories.ts';
import { convert, isExactResult, writeResult, type Conversion } from '../core/units/convert.ts';
import { parseUnit } from '../core/units/parse.ts';
import { button, downloadCsv, h } from '../ui/dom.ts';
import { renderEmpty } from '../ui/report.ts';
import { tryOrNull } from './unit-choice.ts';

/** Die Angabe in einer Einheit der Größe */
interface Row {
    readonly unit: string;
    readonly name: string;
    /** Fehlt, wo es keinen Wert gibt: 0 km/l hat keinen Kehrwert in l/(100 km). */
    readonly result: { readonly conversion: Conversion; readonly digits: number } | null;
}

export interface ComparisonTable {
    /** Vergleicht eine Umrechnung in allen Einheiten der Größe; ohne Größe gibt es keine Tabelle. */
    readonly show: (
        answer: Answer,
        category: UnitCategory | undefined,
        precision: Precision,
    ) => void;
    readonly clear: () => void;
}

const NO_VALUE = '–';

const rowsOf = (
    { quantity, conversion: { value, from } }: Answer,
    { units }: UnitCategory,
    precision: Precision,
): Row[] =>
    units.map(({ unit, name }) => {
        const conversion = tryOrNull(() =>
            convert(value, from, parseUnit(unit), quantity.isRounded),
        );
        const result =
            conversion === null
                ? null
                : { conversion, digits: digitsFor(quantity, conversion, precision) };
        return { unit, name, result };
    });

const isExactRow = ({ result }: Row): boolean =>
    result !== null && isExactResult(result.conversion, result.digits);

function writeCell(row: Row): string {
    if (row.result === null) return NO_VALUE;
    const { conversion, digits } = row.result;
    return `${isExactRow(row) ? '' : '≈ '}${writeResult(conversion, digits, displayRational)}`;
}

/** Reine Zahlen, mit denen eine Tabellenkalkulation rechnet; gerundete nennt die letzte Spalte. */
const toCells = (rows: readonly Row[]): readonly (readonly string[])[] => [
    ['Wert', 'Einheit', 'Name', 'Genauigkeit'],
    ...rows.map((row) => {
        const { unit, name, result } = row;
        if (result === null) return [NO_VALUE, unit, name, ''];
        const value = writeResult(result.conversion, result.digits, formatRational);
        return [value, unit, name, isExactRow(row) ? 'exakt' : 'gerundet'];
    }),
];

function renderTable(
    caption: string,
    rows: readonly Row[],
    target: string,
    buttons: ReadonlyMap<string, HTMLButtonElement>,
): HTMLElement {
    const head = ['Einheit', 'Wert'].map((title) =>
        h('th', { scope: 'col', role: 'columnheader' }, title),
    );
    const body = rows.map((row) =>
        h(
            'tr',
            { class: row.unit === target ? 'is-target' : '', role: 'row' },
            h(
                'th',
                { scope: 'row', role: 'rowheader' },
                buttons.get(row.unit) ?? row.unit,
                h('span', {}, row.name),
            ),
            h('td', { role: 'cell' }, writeCell(row)),
        ),
    );
    // Die Zeilen brechen um. Manche Browser sehen darin ohne die Rollen keine Tabelle mehr.
    return h(
        'table',
        { class: 'conv-table', role: 'table' },
        h('caption', { class: 'sr-only' }, caption),
        h('thead', { role: 'rowgroup' }, h('tr', { role: 'row' }, ...head)),
        h('tbody', { role: 'rowgroup' }, ...body),
    );
}

/**
 * Vergleichstabelle in ihrem Bereich. Jede Zeile ist eine Taste, die in ihre Einheit umrechnet;
 * `isListed` sagt dabei, ob die Größe auch die Ausgangseinheit anbietet.
 */
export function createComparisonTable(
    panel: HTMLElement,
    onChoose: (unit: string, category: UnitCategory, isListed: boolean) => void,
): ComparisonTable {
    let buttons: ReadonlyMap<string, HTMLButtonElement> = new Map();

    const show: ComparisonTable['show'] = (answer, category, precision) => {
        if (category === undefined) {
            panel.replaceChildren(
                renderEmpty('Zu diesen Einheiten gibt es keine Vergleichstabelle.'),
            );
            return;
        }
        const { from, to } = answer.conversion;
        const rows = rowsOf(answer, category, precision);
        const focused = [...buttons].find(([, key]) => key === document.activeElement)?.[0];
        buttons = new Map(
            rows.map(({ unit, name }) => [
                unit,
                button(
                    unit,
                    () => {
                        onChoose(
                            unit,
                            category,
                            rows.some((row) => row.unit === from.text),
                        );
                    },
                    {
                        title: `Nach ${name} umrechnen`,
                        'aria-label': `Nach ${name} umrechnen: ${unit}`,
                        'aria-pressed': unit === to.text,
                    },
                ),
            ]),
        );
        const csv = button(
            'CSV',
            () => {
                downloadCsv(toCells(rows), 'umrechnung.csv');
            },
            { title: 'Tabelle als CSV speichern', 'data-conv-csv': true },
        );
        const caption = `${answer.question} in allen Einheiten: ${category.label}`;
        panel.replaceChildren(
            h('div', { class: 'report-header' }, h('h2', {}, answer.question), csv),
            renderTable(caption, rows, to.text, buttons),
        );
        // Die Tabelle entsteht neu; wer sie mit der Tastatur bedient, bleibt auf seiner Zeile.
        if (focused !== undefined) buttons.get(focused)?.focus({ preventScroll: true });
    };

    return {
        show,
        clear: () => {
            const hadFocus = panel.contains(document.activeElement);
            panel.replaceChildren(renderEmpty('Noch keine Tabelle.'));
            if (hadFocus) panel.focus();
        },
    };
}

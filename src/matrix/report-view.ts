import type { Derivation, Part, Report } from '../core/matrix/evaluate.ts';
import {
    describeCount,
    formatEntry,
    formatExact,
    formatOperation,
    isUnwieldy,
    isWrittenExactly,
    relationOf,
    typesetMinus,
    writeEigenvalue,
    writeEntry,
    type NumberStyle,
} from '../core/matrix/format.ts';
import { isRational, type Entry, type Matrix } from '../core/matrix/field.ts';
import { columnsOf, describeSize } from '../core/matrix/matrix.ts';
import { MATRIX_NAMES, type MatrixName } from '../core/matrix/syntax.ts';
import { button, h } from '../ui/dom.ts';

/** Zellen zeigen weniger Stellen als einzelne Zahlen, damit breite Matrizen lesbar bleiben. */
const CELL_DIGITS = 6;
const TOOLTIP_DIGITS = 15;
/** Mehr Spalten passen je nach Bildschirm nicht nebeneinander. */
const MAX_VISIBLE_COLUMNS = 3;
/** So viele Zeichen einer Zeile passen auch auf ein schmales Telefon. */
const MAX_VISIBLE_LENGTH = 20;

interface TableOptions {
    readonly name?: string | undefined;
    /** Senkrechte Trennlinie nach dieser Spalte, für erweiterte Matrizen. */
    readonly split?: number;
    readonly onStore?: ((name: MatrixName, rows: Matrix) => void) | undefined;
}

/** Voller Bruch oder so viele Ziffern, wie bei einer gerundeten Zahl feststehen */
function writeTooltip(entry: Entry): string {
    if (isRational(entry)) return typesetMinus(formatExact(entry));
    const { text, isExact } = writeEntry(entry, 'decimal', TOOLTIP_DIGITS);
    return typesetMinus(isExact ? text : `≈ ${text}`);
}

/** Zeichen der breitesten Zeile; die Spalten richten sich nach ihrem längsten Eintrag. */
function widthOf(rows: readonly HTMLElement[]): number {
    const widths: number[] = [];
    for (const { children } of rows) {
        for (const [column, { textContent }] of [...children].entries()) {
            widths[column] = Math.max(widths[column] ?? 0, textContent.length);
        }
    }
    return widths.reduce((sum, width) => sum + width, 0);
}

function renderMatrix(
    rows: Matrix,
    style: NumberStyle,
    { name, split = 0, onStore }: TableOptions = {},
): HTMLElement {
    // Ein zu langer Bruch genügt, um die ganze Matrix einheitlich gerundet zu zeigen.
    const cellStyle = rows.flat().some(isUnwieldy) ? 'decimal' : style;
    const isExact = isWrittenExactly(rows, cellStyle, CELL_DIGITS);
    const body = rows.map((row) =>
        h(
            'tr',
            {},
            ...row.map((entry, column) =>
                h(
                    'td',
                    {
                        class: split > 0 && column === split ? 'is-split' : '',
                        title: writeTooltip(entry),
                    },
                    typesetMinus(writeEntry(entry, cellStyle, CELL_DIGITS).text),
                ),
            ),
        ),
    );
    const relation = relationOf({ isExact });
    const prefix = name === undefined ? (isExact ? '' : relation) : `${name} ${relation}`;
    const table = h(
        'table',
        { class: 'matrix-value', 'aria-label': `${name ?? 'Matrix'}, ${describeSize(rows)}` },
        h('tbody', {}, ...body),
    );
    // Was seitlich übersteht, muss sich auch mit der Tastatur scrollen lassen.
    const isWide = columnsOf(rows) > MAX_VISIBLE_COLUMNS || widthOf(body) > MAX_VISIBLE_LENGTH;
    const scroller = h(
        'div',
        {
            class: 'matrix-overflow',
            ...(isWide && { tabindex: 0, role: 'group', 'aria-label': 'Scrollbare Matrix' }),
        },
        table,
    );
    return h(
        'div',
        { class: 'matrix-figure' },
        h(
            'div',
            { class: 'matrix-term' },
            ...(prefix === '' ? [] : [h('span', { class: 'matrix-name' }, prefix)]),
            h('div', { class: 'matrix-brackets' }, scroller),
        ),
        ...(onStore === undefined
            ? []
            : [
                  h(
                      'div',
                      { class: 'matrix-store', role: 'group', 'aria-label': 'Speichern in' },
                      ...MATRIX_NAMES.map((target) =>
                          button(
                              `→ ${target}`,
                              () => {
                                  onStore(target, rows);
                              },
                              { title: `${name ?? 'Ergebnis'} in ${target} speichern` },
                          ),
                      ),
                  ),
              ]),
    );
}

function renderPart(part: Part, style: NumberStyle, onStore: TableOptions['onStore']): HTMLElement {
    switch (part.type) {
        case 'text':
            return h('p', { class: 'matrix-note' }, part.text);
        case 'scalar': {
            if (part.name === undefined) {
                const text = typesetMinus(formatEntry(part.value, style));
                return h('p', { class: 'matrix-scalar' }, text);
            }
            const written = writeEntry(part.value, style);
            const text = `${part.name} ${relationOf(written)} ${typesetMinus(written.text)}`;
            return h('p', { class: 'matrix-note' }, text);
        }
        case 'matrix':
            return renderMatrix(part.rows, style, { name: part.name, onStore });
        case 'eigenvalue': {
            const { eigenvalue } = part;
            const { multiplicity, vectors } = eigenvalue;
            const written = writeEigenvalue(eigenvalue, style);
            return h(
                'div',
                { class: 'matrix-eigenvalue' },
                h(
                    'p',
                    {},
                    `λ ${relationOf(written)} ${typesetMinus(written.text)}`,
                    ...(multiplicity > 1 ? [h('small', {}, describeCount(eigenvalue))] : []),
                ),
                ...(vectors === null ? [] : [renderMatrix(vectors, style, { name: 'v' })]),
            );
        }
    }
}

function renderDerivation(
    { start, steps, split }: Derivation,
    style: NumberStyle,
): HTMLDetailsElement {
    const count = steps.length === 1 ? '1 Schritt' : `${steps.length} Schritte`;
    return h(
        'details',
        { class: 'report-details' },
        h('summary', {}, `Rechenweg (${count})`),
        h(
            'ol',
            {},
            h('li', {}, h('p', {}, 'Ausgangslage'), renderMatrix(start, style, { split })),
            ...steps.map(({ operations, matrix }) =>
                h(
                    'li',
                    {},
                    h(
                        'p',
                        {},
                        operations
                            .map((operation) => typesetMinus(formatOperation(operation, style)))
                            .join(',  '),
                    ),
                    renderMatrix(matrix, style, { split }),
                ),
            ),
        ),
    );
}

export function renderReport(
    { parts, derivation }: Report,
    style: NumberStyle,
    onStore: (name: MatrixName, rows: Matrix) => void,
): HTMLElement[] {
    return [
        ...parts.map((part) => renderPart(part, style, onStore)),
        ...(derivation === null ? [] : [renderDerivation(derivation, style)]),
    ];
}

/** Einzeilige Zusammenfassung für Verlauf und Sprachausgabe. */
export function summarize({ parts }: Report, style: NumberStyle): string {
    const [main] = parts;
    switch (main?.type) {
        case 'scalar':
            return typesetMinus(formatEntry(main.value, style));
        case 'matrix':
            return `${describeSize(main.rows)}-Matrix`;
        case 'text':
            return main.text;
        case 'eigenvalue': {
            const values = parts.flatMap((part) =>
                part.type === 'eigenvalue' ? [writeEigenvalue(part.eigenvalue, 'decimal')] : [],
            );
            const list = values.map(({ text }) => typesetMinus(text)).join('; ');
            return values.every(({ isExact }) => isExact) ? list : `≈ ${list}`;
        }
        case undefined:
            return '';
    }
}

import type { Derivation, Part, Report } from '../core/matrix/evaluate.ts';
import {
    formatDecimal,
    formatEigenvalue,
    formatEntry,
    formatExact,
    formatOperation,
    isUnwieldy,
    type NumberStyle,
} from '../core/matrix/format.ts';
import { isRational, type Entry, type Matrix } from '../core/matrix/field.ts';
import { columnsOf, describeSize } from '../core/matrix/matrix.ts';
import { MATRIX_NAMES, type MatrixName } from '../core/matrix/syntax.ts';
import { button, h } from '../ui/dom.ts';

/** Zellen zeigen weniger Stellen als einzelne Zahlen, damit breite Matrizen lesbar bleiben. */
const CELL_DIGITS = 6;
/** Mehr Spalten passen je nach Bildschirm nicht nebeneinander. */
const MAX_VISIBLE_COLUMNS = 3;

interface TableOptions {
    readonly name?: string | undefined;
    /** Senkrechte Trennlinie nach dieser Spalte, für erweiterte Matrizen. */
    readonly split?: number;
    readonly onStore?: ((name: MatrixName, rows: Matrix) => void) | undefined;
}

function renderMatrix(
    rows: Matrix,
    style: NumberStyle,
    { name, split = 0, onStore }: TableOptions = {},
): HTMLElement {
    // Ein zu langer Bruch genügt, um die ganze Matrix einheitlich gerundet zu zeigen.
    const isRounded = style === 'fraction' && rows.flat().some(isUnwieldy);
    const format = (entry: Entry): string =>
        isRounded || style === 'decimal' || !isRational(entry)
            ? formatDecimal(entry, CELL_DIGITS)
            : formatEntry(entry, style);
    const body = rows.map((row) =>
        h(
            'tr',
            {},
            ...row.map((entry, column) =>
                h(
                    'td',
                    {
                        class: split > 0 && column === split ? 'is-split' : '',
                        title: isRational(entry) ? formatExact(entry) : String(entry),
                    },
                    format(entry),
                ),
            ),
        ),
    );
    const relation = isRounded ? '≈' : '=';
    const prefix = name === undefined ? (isRounded ? '≈' : '') : `${name} ${relation}`;
    const table = h(
        'table',
        { class: 'matrix-value', 'aria-label': `${name ?? 'Matrix'}, ${describeSize(rows)}` },
        h('tbody', {}, ...body),
    );
    // Was seitlich übersteht, muss sich auch mit der Tastatur scrollen lassen.
    const isWide = columnsOf(rows) > MAX_VISIBLE_COLUMNS;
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
            const value = formatEntry(part.value, style);
            return h(
                'p',
                { class: part.name === undefined ? 'matrix-scalar' : 'matrix-note' },
                part.name === undefined ? value : `${part.name} = ${value}`,
            );
        }
        case 'matrix':
            return renderMatrix(part.rows, style, { name: part.name, onStore });
        case 'eigenvalue': {
            const { eigenvalue } = part;
            const { multiplicity, vectors } = eigenvalue;
            return h(
                'div',
                { class: 'matrix-eigenvalue' },
                h(
                    'p',
                    {},
                    `λ = ${formatEigenvalue(eigenvalue, style)}`,
                    ...(multiplicity > 1 ? [h('small', {}, `Vielfachheit ${multiplicity}`)] : []),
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
                            .map((operation) => formatOperation(operation, style))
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
            return formatEntry(main.value, style);
        case 'matrix':
            return `${describeSize(main.rows)}-Matrix`;
        case 'text':
            return main.text;
        case 'eigenvalue':
            return parts
                .flatMap((part) =>
                    part.type === 'eigenvalue'
                        ? [formatEigenvalue(part.eigenvalue, 'decimal')]
                        : [],
                )
                .join('; ');
        case undefined:
            return '';
    }
}

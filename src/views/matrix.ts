import { toCsv } from '../core/csv.ts';
import { CalculatorError, toUserMessage } from '../core/errors.ts';
import {
    add,
    columnCount,
    createMatrix,
    identity,
    invert,
    MAX_MATRIX_SIZE,
    multiply,
    subtract,
    transpose,
    type Matrix,
} from '../core/matrix.ts';
import { formatNumber, parseDecimal } from '../core/number-format.ts';
import { button, downloadCsv, h, requireElement } from '../ui/dom.ts';
import type { TextField } from '../ui/text-field.ts';
import type { View } from './view.ts';

type MatrixName = 'A' | 'B';

const DISPLAY_DIGITS = 8;
const EXACT_DIGITS = 15;
const MAX_HISTORY = 30;
const RANDOM_LIMIT = 9;

const formatDisplay = (value: number): string => formatNumber(value, DISPLAY_DIGITS);
const formatExact = (value: number): string => formatNumber(value, EXACT_DIGITS);
const describeSize = (matrix: Matrix): string => `${matrix.length}×${columnCount(matrix)} Matrix`;

function clampSize(raw: string): number {
    const size = Math.trunc(parseDecimal(raw) ?? 2);
    return Math.min(MAX_MATRIX_SIZE, Math.max(1, size));
}

function randomize(matrix: Matrix): number[][] {
    return createMatrix(
        matrix.length,
        columnCount(matrix),
        () => Math.floor(Math.random() * (2 * RANDOM_LIMIT + 1)) - RANDOM_LIMIT,
    );
}

/** Eingaberaster einer Matrix samt Feldern für ihre Dimensionen. */
class MatrixEditor {
    readonly name: MatrixName;
    readonly grid: HTMLElement;
    readonly sizeFields: readonly HTMLElement[];
    readonly #rows: HTMLInputElement;
    readonly #columns: HTMLInputElement;

    constructor(name: MatrixName) {
        this.name = name;
        this.grid = h('div', { id: `matrix${name}`, class: 'matrix-grid' });
        this.#rows = this.#sizeInput(`rows${name}`);
        this.#columns = this.#sizeInput(`cols${name}`);
        this.sizeFields = [
            h('label', {}, `Zeilen ${name} `, this.#rows),
            h('label', {}, `Spalten ${name} `, this.#columns),
        ];
        this.write(identity(2));
    }

    #sizeInput(id: string): HTMLInputElement {
        return h('input', { id, type: 'number', min: 1, max: MAX_MATRIX_SIZE });
    }

    write(matrix: Matrix): void {
        this.#rows.value = String(matrix.length);
        this.#columns.value = String(columnCount(matrix));
        const rows = matrix.map((values, row) =>
            h(
                'tr',
                {},
                ...values.map((value, column) =>
                    h(
                        'td',
                        {},
                        h('input', {
                            type: 'text',
                            inputmode: 'decimal',
                            autocomplete: 'off',
                            'aria-label': `${this.name}, Zeile ${row + 1}, Spalte ${column + 1}`,
                            value: formatExact(value),
                        }),
                    ),
                ),
            ),
        );
        this.grid.replaceChildren(h('table', { class: 'matrix' }, h('tbody', {}, ...rows)));
    }

    read(): number[][] {
        return Array.from(this.grid.querySelectorAll('tr'), (row, rowIndex) =>
            Array.from(row.querySelectorAll('input'), (input, columnIndex) => {
                const value = parseDecimal(input.value);
                input.toggleAttribute('aria-invalid', value === null);
                if (value === null) {
                    throw new CalculatorError(
                        'input',
                        `Keine gültige Zahl in ${this.name}, Zeile ${rowIndex + 1}, Spalte ${columnIndex + 1}.`,
                    );
                }
                return value;
            }),
        );
    }

    /** Übernimmt die eingestellten Dimensionen; neue Zellen kommen aus der Einheitsmatrix. */
    resize(): void {
        const values = this.read();
        this.write(
            createMatrix(
                clampSize(this.#rows.value),
                clampSize(this.#columns.value),
                (row, column) => values[row]?.[column] ?? (row === column ? 1 : 0),
            ),
        );
    }
}

export function createMatrixView(): View {
    const root = requireElement('#view1', HTMLElement);
    const a = new MatrixEditor('A');
    const b = new MatrixEditor('B');
    let history: { readonly label: string; readonly summary: string }[] = [];
    let focusedCell: TextField | null = null;

    const result = h('div', { id: 'result', role: 'status' });
    const historyList = h('div', { id: 'history' });

    const showResult = (title: string, ...content: readonly HTMLElement[]): void => {
        result.classList.remove('is-error');
        result.replaceChildren(h('div', { class: 'result-title' }, title), ...content);
    };

    const showMatrix = (title: string, matrix: Matrix, note?: string): void => {
        const rows = matrix.map((row) =>
            h('tr', {}, ...row.map((value) => h('td', {}, formatDisplay(value)))),
        );
        showResult(
            title,
            h('table', { class: 'result-table' }, h('tbody', {}, ...rows)),
            h(
                'div',
                { class: 'result-actions' },
                ...[a, b].map((editor) =>
                    button(`Ergebnis → ${editor.name}`, () => {
                        editor.write(matrix);
                    }),
                ),
            ),
            ...(note === undefined ? [] : [h('div', { class: 'result-note' }, note)]),
        );
    };

    const showError = (error: unknown): void => {
        showResult('Fehler', h('div', { class: 'result-note' }, toUserMessage(error)));
        result.classList.add('is-error');
    };

    const renderHistory = (): void => {
        historyList.replaceChildren(
            ...(history.length === 0
                ? [h('div', { class: 'history-empty' }, 'Noch keine Matrix-Rechnungen.')]
                : history.map(({ label, summary }, index) =>
                      h(
                          'div',
                          { class: index === 0 ? 'latest' : 'step' },
                          h('strong', {}, label),
                          h('div', {}, summary),
                      ),
                  )),
        );
    };

    const record = (label: string, summary: string): void => {
        history = [{ label, summary }, ...history].slice(0, MAX_HISTORY);
        renderHistory();
    };

    const publish = (label: string, matrix: Matrix): void => {
        showMatrix(label, matrix);
        record(label, describeSize(matrix));
    };

    const publishInverse = (editor: MatrixEditor): void => {
        const { determinant, inverse } = invert(editor.read());
        if (inverse === null) {
            throw new CalculatorError(
                'domain',
                `Matrix ${editor.name} ist singulär (det = 0), keine Inverse.`,
            );
        }
        const label = `${editor.name}⁻¹`;
        showMatrix(label, inverse, `det(${editor.name}) = ${formatDisplay(determinant)}`);
        record(label, `det = ${formatDisplay(determinant)}`);
    };

    const action = (name: string, label: string, run: () => void): HTMLButtonElement =>
        button(
            label,
            () => {
                try {
                    run();
                } catch (error) {
                    showError(error);
                }
            },
            { 'data-mat-action': name },
        );

    const editorCard = (editor: MatrixEditor): HTMLElement =>
        h(
            'div',
            { class: 'box-mat' },
            h('h2', {}, `Matrix ${editor.name}`),
            editor.grid,
            h(
                'div',
                { class: 'operations' },
                button(
                    `Export ${editor.name} (CSV)`,
                    () => {
                        try {
                            const rows = editor.read().map((row) => row.map(formatExact));
                            downloadCsv(toCsv(rows), `matrix-${editor.name}.csv`);
                        } catch (error) {
                            showError(error);
                        }
                    },
                    { id: `download${editor.name}` },
                ),
                action(`trans${editor.name}`, `${editor.name}ᵀ Transponieren`, () => {
                    publish(`${editor.name}ᵀ`, transpose(editor.read()));
                }),
            ),
        );

    const clearHistory = (): void => {
        history = [];
        renderHistory();
    };

    root.replaceChildren(
        h('h1', {}, 'Matrix Pro Elite'),
        h(
            'div',
            { class: 'box-mat' },
            h('h2', {}, 'Dimensionen & Schnellaktionen'),
            h('div', { class: 'matrix-controls' }, ...a.sizeFields, ...b.sizeFields),
            h(
                'div',
                { class: 'operations' },
                action('resize', 'Größe anwenden', () => {
                    a.resize();
                    b.resize();
                }),
                action('swap', 'A ↔ B tauschen', () => {
                    const previousA = a.read();
                    a.write(b.read());
                    b.write(previousA);
                    record('A ↔ B', 'Matrizen getauscht');
                }),
                action('identity', 'Einheitsmatrix A', () => {
                    const current = a.read();
                    a.write(identity(current.length, columnCount(current)));
                }),
                action('random', 'Zufall A & B', () => {
                    a.write(randomize(a.read()));
                    b.write(randomize(b.read()));
                }),
            ),
        ),
        editorCard(a),
        editorCard(b),
        h(
            'div',
            { class: 'box-mat' },
            h('h2', {}, 'Operationen'),
            h(
                'div',
                { class: 'operations' },
                action('add', 'A + B', () => {
                    publish('A + B', add(a.read(), b.read()));
                }),
                action('sub', 'A − B', () => {
                    publish('A − B', subtract(a.read(), b.read()));
                }),
                action('mul', 'A × B', () => {
                    publish('A × B', multiply(a.read(), b.read()));
                }),
                action('detA', 'det(A)', () => {
                    const { determinant } = invert(a.read());
                    const text = formatDisplay(determinant);
                    showResult('det(A)', h('div', { class: 'result-scalar' }, text));
                    record('det(A)', text);
                }),
                action('invA', 'A⁻¹ Inverse', () => {
                    publishInverse(a);
                }),
                action('invB', 'B⁻¹ Inverse', () => {
                    publishInverse(b);
                }),
            ),
            result,
        ),
        h(
            'div',
            { class: 'box-mat' },
            h('h2', {}, 'Verlauf'),
            button('Verlauf löschen', clearHistory, { id: 'clearHistory' }),
            historyList,
        ),
    );

    root.addEventListener('focusin', ({ target }) => {
        if (target instanceof HTMLInputElement && target.closest('.matrix-grid')) {
            focusedCell = target;
        }
    });
    renderHistory();

    return {
        field: () => (focusedCell?.isConnected ? focusedCell : null),
        activate: () => undefined,
        execute: () => undefined,
        clear: () => {
            result.replaceChildren();
            result.classList.remove('is-error');
        },
        reset: () => {
            a.write(identity(2));
            b.write(identity(2));
            result.replaceChildren();
            clearHistory();
        },
    };
}

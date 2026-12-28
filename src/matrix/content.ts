import { build, columnsOf, entryAt, MAX_SIZE } from '../core/matrix/matrix.ts';

/** Einträge einer Matrix, wie sie in den Zellen stehen */
export type Texts = readonly (readonly string[])[];

/** Inhalt eines Blatts; jede Änderung ergibt einen neuen. */
export interface Content {
    /** Alle Zellen bis zur Höchstgröße, damit Verkleinern und Vergrößern nichts verliert. */
    readonly texts: Texts;
    readonly rows: number;
    readonly columns: number;
}

export interface Position {
    readonly row: number;
    readonly column: number;
}

export const ORIGIN: Position = { row: 0, column: 0 };

type TextAt = (row: number, column: number) => string;

const DEFAULT_SIZE = 2;
const RANDOM_LIMIT = 9;

export const identityText: TextAt = (row, column) => (row === column ? '1' : '0');
export const zeroText: TextAt = () => '0';
export const randomText: TextAt = () =>
    String(Math.floor(Math.random() * (2 * RANDOM_LIMIT + 1)) - RANDOM_LIMIT);

export const filled = (textAt: TextAt): Texts => build(MAX_SIZE, MAX_SIZE, textAt);

export const INITIAL: Content = {
    texts: filled(identityText),
    rows: DEFAULT_SIZE,
    columns: DEFAULT_SIZE,
};

/** Einträge in der eingestellten Größe */
export const visibleTexts = ({ texts, rows, columns }: Content): Texts =>
    texts.slice(0, rows).map((row) => row.slice(0, columns));

/** Inhalt aus genau diesen Einträgen; außerhalb steht wieder die Einheitsmatrix. */
export const contentOf = (texts: Texts): Content => ({
    texts: filled((row, column) => texts[row]?.[column] ?? identityText(row, column)),
    rows: texts.length,
    columns: columnsOf(texts),
});

export const withText = (content: Content, { row, column }: Position, text: string): Content => ({
    ...content,
    texts: content.texts.map((line, index) => (index === row ? line.with(column, text) : line)),
});

/**
 * Fügt eine Tabelle ab der Zelle ein und vergrößert die Matrix passend. Kürzere Zeilen enden mit 0.
 * `null`, wenn die Tabelle nicht hineinpasst.
 */
export function pasteInto(
    { texts, rows, columns }: Content,
    { row, column }: Position,
    table: Texts,
): Content | null {
    // Als einzelne Argumente für `Math.max` wären sehr viele Zeilen zu viel für den Stapel.
    const width = table.reduce((most, line) => Math.max(most, line.length), 0);
    const [bottom, right] = [row + table.length, column + width];
    if (bottom > MAX_SIZE || right > MAX_SIZE) return null;
    return {
        texts: filled((r, c) => {
            const isInside = r >= row && r < bottom && c >= column && c < right;
            return isInside ? (table[r - row]?.[c - column] ?? '0') : entryAt(texts, r, c);
        }),
        rows: Math.max(rows, bottom),
        columns: Math.max(columns, right),
    };
}

/**
 * Markierte und kopierte Ergebnismatrizen im HTML der Zwischenablage. Ihre Zellen zeigen wenige
 * Ziffern und nennen ein ≈ nur vor der ganzen Matrix; jede trägt aber im Tooltip, was wirklich
 * feststeht.
 */
export const readResultTables = (html: string): string[][][] =>
    html
        .split('class="matrix-value"')
        .slice(1)
        .map((start) => readTooltips(start.slice(0, start.indexOf('</table'))))
        .filter((table) => table.length > 0);

const readTooltips = (table: string): string[][] =>
    table
        .split('<tr')
        .map((row) =>
            Array.from(row.matchAll(/<td[^>]*\stitle="([^"]*)"/g), ([, title = '']) =>
                title.replace('≈ ', '≈'),
            ),
        )
        .filter((row) => row.length > 0);

const isSameTexts = (left: Texts, right: Texts): boolean =>
    left.length === right.length &&
    left.every((row, index) => {
        const other = right[index];
        return row.length === other?.length && row.every((text, column) => text === other[column]);
    });

/** Ob beide Blätter dasselbe zeigen; was jenseits der Größe steht, sieht niemand. */
export const isSameContent = (left: Content, right: Content): boolean =>
    isSameTexts(visibleTexts(left), visibleTexts(right));

const readEntries = (texts: Texts): Texts =>
    texts.map((row) => row.map((text) => text.trim() || '0'));

/** Ob beide dieselben Einträge meinen; eine leere Zelle zählt wie ihr Platzhalter als 0. */
export const isSameEntries = (left: Texts, right: Texts): boolean =>
    isSameTexts(readEntries(left), readEntries(right));

/** Länger soll eine Matrix neben ihrer Rechnung nicht sein. */
const MAX_LENGTH = 40;

/** Einzeilig wie `[1 2; 3 4]`; von großen Matrizen steht nur der Anfang da. */
export function writeTexts(texts: Texts): string {
    let content = '';
    for (const row of texts) {
        for (const [column, text] of row.entries()) {
            // Der Verlauf schreibt viele Matrizen, und ein Bruch darin kann tausende Ziffern haben.
            if (content.length > MAX_LENGTH) break;
            const separator = column > 0 ? ' ' : '; ';
            content += (content === '' ? '' : separator) + (text.replace(/\s+/g, '') || '0');
        }
    }
    return `[${content.length > MAX_LENGTH ? `${content.slice(0, MAX_LENGTH)}…` : content}]`;
}

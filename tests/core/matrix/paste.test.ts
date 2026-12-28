import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseEntry } from '../../../src/core/matrix/evaluate.ts';
import { parseTable } from '../../../src/core/matrix/format.ts';

/** Zellen in einer Zeile, damit die Tabellen unten lesbar bleiben */
const write = (table: readonly (readonly string[])[]): string =>
    table.map((row) => row.join(' | ')).join(' / ');

/** Je eine Zelle: Leerraum und Trennzeichen gehören zum Ausdruck. */
const SINGLE_CELLS = [
    '1 + 2',
    '1/2 + 1/3',
    '1 - 2',
    'sin 30',
    '- 5',
    '√ 2',
    '7 mod 3',
    '5 %',
    '|1 - 2|',
    '≈1.41 + 1',
    'log(8, 2)',
    'log(8; 2)',
    'log(8,2)',
    'max(1; (2, 3); 4)',
    'max(1,2)',
];

describe('parseTable mit Ausdrücken', () => {
    it.each(SINGLE_CELLS)('lässt %j in einer Zelle', (source) => {
        expect(parseTable(source)).toEqual([[source]]);
    });

    it.each([
        // Eigene Ergebnisse, so wie sie in der Anzeige stehen
        ['≈ 3.2426407', '≈3.2426407'],
        ['≈\u00A0-1.5E-7\r\n\r\n', '≈-1.5E-7'],
        ['≈ 1.41 ≈ 2.5', '≈1.41 | ≈2.5'],
        ['≈ 3.8 ± 1.1', '≈3.8±1.1'],
        ['3.8 ± 1.1 2\n0 -5 ± 3', '3.8±1.1 | 2 / 0 | -5±3'],
        // Mit deutschem Dezimalkomma, auch wenn die Spalte allein steht
        ['3,8 ± 1,1', '3,8±1,1'],
        ['3,8 ± 1,1\r\n-0,5', '3,8±1,1 / -0,5'],
        ['3,8 ± 1,1, 2,5', '3,8±1,1 | 2,5'],
        ['≈ 1,5\n2,5', '≈1,5 / 2,5'],
        ['≈1,5, ≈2,5', '≈1,5 | ≈2,5'],
        ['≈1,2,3', '≈1 | 2 | 3'],
        ['≈ 1.41\t2', '≈1.41 | 2'],
        ['[≈ 1.41 2; 3 ≈ 4.5]', '≈1.41 | 2 / 3 | ≈4.5'],
        ['log(8, 2), 3', 'log(8, 2) | 3'],
        ['log(8; 2); 3', 'log(8; 2) | 3'],
        ['log(8; 2) 3', 'log(8; 2) | 3'],
        ['[log(8; 2) 3; 4 5]', 'log(8; 2) | 3 / 4 | 5'],
        // Andere Programme schreiben Zehnerpotenzen klein; 1e5 hieße hier e·5.
        ['1.5e-3', '1.5E-3'],
        ['≈ 1.5e-3', '≈1.5E-3'],
        ['1.5e-3 + 1', '1.5E-3 + 1'],
        ['2 · (1e5 + 2e-7)', '2 · (1E5 + 2E-7)'],
        ['1e5 + 2\n3e5', '1E5 + 2 / 3E5'],
        ['log(1e5; 10) 2e+3', 'log(1E5; 10) | 2E+3'],
        ['1e5 + 2\t3', '1E5 + 2 | 3'],
        ['2e + 3', '2e + 3'],
        ['(2e+3)/5', '(2e+3)/5'],
        ['1 + 2e3x', '1 + 2e3x'],
        // Eine Spalte aus Ausdrücken
        ['1 + 2\n3 + 4', '1 + 2 / 3 + 4'],
        ['≈ 1.41\n≈ 2.5', '≈1.41 / ≈2.5'],
    ])('hält %j zusammen', (source, table) => {
        expect(write(parseTable(source))).toBe(table);
    });

    it.each([
        ['1 2', '1 | 2'],
        ['1 -2', '1 | -2'],
        ['−1 −2', '−1 | −2'],
        ['1/2 1/3', '1/2 | 1/3'],
        ['2 π', '2 | π'],
        ['2 (3+4)', '2 | (3+4)'],
        // Ein Teil wäre für sich keine Zahl, die Zeile als Ganzes aber auch nicht.
        ['- 5 3', '- | 5 | 3'],
        ['(1 2', '(1 | 2'],
        ['1) 2', '1) | 2'],
        ['1 + 2 3\n4 5 6 7', '1 | + | 2 | 3 / 4 | 5 | 6 | 7'],
    ])('trennt %j weiter in Spalten', (source, table) => {
        expect(write(parseTable(source))).toBe(table);
    });

    const cell = fc.constantFrom('0', '-7', '3/2', '1.5', '√2', '≈1.41', '2·π', '(1+2)', 'cos(60)');
    const table = fc
        .tuple(fc.integer({ min: 1, max: 8 }), fc.integer({ min: 2, max: 8 }))
        .chain(([rows, columns]) =>
            fc.array(fc.array(cell, { minLength: columns, maxLength: columns }), {
                minLength: rows,
                maxLength: rows,
            }),
        );

    it('liest jede Tabelle mit jedem Trennzeichen wieder so ein, wie sie war', async () => {
        await fc.assert(
            fc.property(
                table,
                fc.constantFrom('\t', ';', ' ', '  ', ', ', ' ; '),
                fc.constantFrom('\n', '\r\n'),
                (rows, separator, lineBreak) => {
                    const source = rows.map((row) => row.join(separator)).join(lineBreak);
                    expect(parseTable(source)).toEqual(rows);
                    expect(parseTable(`${source}${lineBreak}`)).toEqual(rows);
                },
            ),
        );
    });

    it('lässt einen Ausdruck mit Leerraum um seine Rechenzeichen in einer Zelle', async () => {
        const term = fc.constantFrom('1', '2.5', '√2', 'sin(30)', 'log(8, 2)', '≈1.41');
        const operator = fc.constantFrom('+', '−', '·', '÷');
        await fc.assert(
            fc.property(
                term,
                fc.array(fc.tuple(operator, term), { minLength: 1 }),
                (first, rest) => {
                    const source = [first, ...rest.flat()].join(' ');
                    expect(parseTable(source)).toEqual([[source]]);
                },
            ),
        );
    });

    it('zerlegt eine Summe nicht, die sich von Hand getippt ebenso liest', () => {
        const read = (source: string) => parseEntry(parseTable(source)[0]?.[0] ?? '', 'DEG');
        expect(read('1/2 + 1/3')).toEqual({ n: 5n, d: 6n });
        expect(read('1.5e-3 + 1')).toEqual({ n: 2003n, d: 2000n });
    });

    it.each([
        ['sehr viele Zeilen', '1\t2\n'.repeat(130_000), 130_000],
        ['sehr viele Umbrüche zwischen zwei Zahlen', `1${'\n'.repeat(130_000)}2`, 2],
        ['sehr viel Leerraum nach einer Klammer', `[1]${' '.repeat(130_000)}`, 1],
        ['sehr viele offene Klammern', '('.repeat(130_000), 1],
    ])('bleibt bei großen Mengen linear: %s', (_name, source, rows) => {
        expect(parseTable(source)).toHaveLength(rows);
    });
});

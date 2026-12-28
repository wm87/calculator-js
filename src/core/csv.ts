const NUMBER = /^[+−-]?\d+(?:\.\d+)?(?:E[+−-]?\d+)?$/i;

/**
 * Maskiert nach RFC 4180. Mit dem Dezimalkomma trennt ein Semikolon die Felder, wie es deutsche
 * Tabellenkalkulationen lesen; umgeschrieben werden nur Zahlen, keine Namen oder Ausdrücke.
 */
export function toCsv(rows: readonly (readonly string[])[], decimal: ',' | '.' = '.'): string {
    const separator = decimal === ',' ? ';' : ',';
    const write = (field: string): string => {
        const text = NUMBER.test(field) ? field.replaceAll('−', '-').replace('.', decimal) : field;
        const isPlain = !text.includes(separator) && !/["\r\n]/.test(text);
        return isPlain ? text : `"${text.replaceAll('"', '""')}"`;
    };
    return rows.map((row) => row.map(write).join(separator)).join('\r\n');
}

/** Zahlen und feste Spaltennamen; Felder mit Sonderzeichen werden nach RFC 4180 maskiert. */
export function toCsv(rows: readonly (readonly string[])[]): string {
    return rows
        .map((row) =>
            row
                .map((field) =>
                    /[",\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field,
                )
                .join(','),
        )
        .join('\r\n');
}

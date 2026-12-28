/** Basen, in denen Zahlen eingegeben und angezeigt werden */
export const INPUT_BASES = {
    HEX: { radix: 16, prefix: '0x', label: 'Hexadezimal' },
    DEC: { radix: 10, prefix: '', label: 'Dezimal' },
    OCT: { radix: 8, prefix: '0o', label: 'Oktal' },
    BIN: { radix: 2, prefix: '0b', label: 'Binär' },
} as const;
export type InputBase = keyof typeof INPUT_BASES;
export const INPUT_BASE_NAMES = Object.keys(INPUT_BASES) as readonly InputBase[];

/** Name der Basis mit diesem Grundwert; alles andere ist dezimal. */
export function baseNameOf(radix: number): InputBase {
    return INPUT_BASE_NAMES.find((name) => INPUT_BASES[name].radix === radix) ?? 'DEC';
}

import { CalculatorError } from './errors.ts';

export const NUMBER_BASES = {
    DEC: { radix: 10, label: 'Dezimal (10)', digits: /^\d(?:_?\d)*$/, prefix: '' },
    BIN: { radix: 2, label: 'Binär (2)', digits: /^[01](?:_?[01])*$/, prefix: '0B' },
    OCT: { radix: 8, label: 'Oktal (8)', digits: /^[0-7](?:_?[0-7])*$/, prefix: '0O' },
    HEX: { radix: 16, label: 'Hexadezimal (16)', digits: /^[\dA-F](?:_?[\dA-F])*$/, prefix: '0X' },
} as const;

export type NumberBase = keyof typeof NUMBER_BASES;

export const NUMBER_BASE_NAMES = Object.keys(NUMBER_BASES) as readonly NumberBase[];

/** Liest eine Ganzzahl beliebiger Größe. Leere Eingaben ergeben `null`. */
export function parseInteger(raw: string, base: NumberBase): bigint | null {
    const { digits, prefix } = NUMBER_BASES[base];
    const source = raw.replace(/\s+/g, '').replaceAll('−', '-').toUpperCase();
    if (source === '') return null;

    const negative = source.startsWith('-');
    let magnitude = source.replace(/^[+-]/, '');
    if (prefix !== '' && magnitude.startsWith(prefix)) magnitude = magnitude.slice(prefix.length);
    if (!digits.test(magnitude)) {
        throw new CalculatorError('input', `Ungültige Ziffern für ${base}`);
    }

    const value = BigInt(
        (base === 'DEC' ? '' : prefix.toLowerCase()) + magnitude.replaceAll('_', ''),
    );
    return negative ? -value : value;
}

export function formatInteger(value: bigint, base: NumberBase): string {
    return value.toString(NUMBER_BASES[base].radix).toUpperCase();
}

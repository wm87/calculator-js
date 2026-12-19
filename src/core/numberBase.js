function parseWithRadix(raw, prefix) {
    const negative = raw.startsWith('-');
    const unsigned = raw
        .replace(/^[+-]/, '')
        .replace(/^0[bxo]/i, '')
        .replaceAll('_', '');
    const value = BigInt(`${prefix}${unsigned}`);
    return negative ? -value : value;
}

const BASE_CONFIG = {
    dec: {
        label: 'dez',
        pattern: /^[+-]?\d(?:_?\d)*$/,
        promptText: 'Dezimalzahl eingeben (z. B. 42 oder -15):',
        errorText: 'Ungültige Dezimalzahl (nur Ganzzahlen erlaubt).',
        parse: (raw) => BigInt(raw.replaceAll('_', '')),
    },
    bin: {
        label: 'bin',
        pattern: /^[+-]?(?:0b)?[01](?:_?[01])*$/i,
        promptText: 'Binärzahl eingeben (z. B. 101010):',
        errorText: 'Ungültige Binärzahl (nur 0 und 1 erlaubt).',
        parse: (raw) => parseWithRadix(raw, '0b'),
    },
    oct: {
        label: 'oct',
        pattern: /^[+-]?(?:0o)?[0-7](?:_?[0-7])*$/i,
        promptText: 'Oktalzahl eingeben (z. B. 52):',
        errorText: 'Ungültige Oktalzahl (nur Ziffern 0–7 erlaubt).',
        parse: (raw) => parseWithRadix(raw, '0o'),
    },
    hex: {
        label: 'hex',
        pattern: /^[+-]?(?:0x)?[0-9a-f](?:_?[0-9a-f])*$/i,
        promptText: 'Hexadezimalzahl eingeben (z. B. 2A):',
        errorText: 'Ungültige Hexadezimalzahl (nur 0–9 und A–F erlaubt).',
        parse: (raw) => parseWithRadix(raw, '0x'),
    },
};

function sanitizeInput(value) {
    return String(value ?? '')
        .trim()
        .replace(/\s+/g, '');
}

function formatBigInt(value, base) {
    const negative = value < 0n;
    const absVal = negative ? -value : value;
    const radixMap = { dec: 10, bin: 2, oct: 8, hex: 16 };
    const radix = radixMap[base];
    let formatted = absVal.toString(radix);
    if (base === 'hex') formatted = formatted.toUpperCase();
    return `${negative ? '-' : ''}${formatted}`;
}

export function convertBase(fromBase, toBase, rawInput = null) {
    const fromCfg = BASE_CONFIG[fromBase];
    const toCfg = BASE_CONFIG[toBase];
    if (!fromCfg || !toCfg) return null;

    let input = rawInput;
    if (input === null) {
        const displayEl = document.getElementById('display');
        const initial =
            displayEl && typeof displayEl.value === 'string' ? displayEl.value.trim() : '';
        input = window.prompt(fromCfg.promptText, initial);
        if (input === null) return null;
    }

    const cleaned = sanitizeInput(input);
    if (!cleaned || !fromCfg.pattern.test(cleaned)) {
        return { error: fromCfg.errorText, formatted: `Fehler: ${fromCfg.errorText}` };
    }

    try {
        const value = fromCfg.parse(cleaned);
        const sourceText = formatBigInt(value, fromBase);
        const targetText = formatBigInt(value, toBase);
        return {
            value,
            from: sourceText,
            to: targetText,
            formatted: `${sourceText} (${fromCfg.label}) = ${targetText} (${toCfg.label})`,
        };
    } catch {
        return { error: fromCfg.errorText, formatted: `Fehler: ${fromCfg.errorText}` };
    }
}

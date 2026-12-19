// src/core/tokenizer.js
const TOKEN_PATTERN =
    /(sin⁻¹|cos⁻¹|tan⁻¹|asin|acos|atan|sinh|cosh|tanh|sin|cos|tan|log|ln|mod|√|π|e|\d+(?:[.,]\d+)?|[+\-−×÷*/^%()²³!])/gi;

const FUNCTIONS = new Set([
    'sin⁻¹',
    'cos⁻¹',
    'tan⁻¹',
    'asin',
    'acos',
    'atan',
    'sinh',
    'cosh',
    'tanh',
    'sin',
    'cos',
    'tan',
    'log',
    'ln',
    '√',
]);
const CONSTANTS = new Set(['π', 'e']);
const POSTFIX_TOKENS = new Set(['!', '²', '³', '%']);
const BINARY_AND_OPEN_TOKENS = new Set(['+', '-', '×', '÷', 'mod', '^', '(']);

function isNumberToken(token) {
    return /^\d+(?:\.\d+)?$/.test(token);
}

function normalizeToken(raw) {
    const lower = raw.toLowerCase();
    if (
        [
            'sin⁻¹',
            'cos⁻¹',
            'tan⁻¹',
            'asin',
            'acos',
            'atan',
            'sinh',
            'cosh',
            'tanh',
            'sin',
            'cos',
            'tan',
            'log',
            'ln',
            'mod',
        ].includes(lower)
    ) {
        return lower;
    }
    if (raw === '√' || raw === 'π') return raw;
    if (lower === 'e' && raw.length === 1) return 'e';
    if (/^\d+(?:[.,]\d+)?$/.test(raw)) return raw.replace(',', '.');
    if (raw === '−') return '-';
    if (raw === '*') return '×';
    if (raw === '/') return '÷';
    return raw;
}

export function tokenize(expr) {
    const source = String(expr ?? '').trim();
    if (!source) return [];

    const rawTokens = [];
    TOKEN_PATTERN.lastIndex = 0;

    let match;
    let cursor = 0;
    while ((match = TOKEN_PATTERN.exec(source)) !== null) {
        const gap = source.slice(cursor, match.index);
        if (gap.trim()) {
            throw new Error(`Ungültiges Zeichen: ${gap.trim()[0]}`);
        }
        rawTokens.push(normalizeToken(match[0]));
        cursor = TOKEN_PATTERN.lastIndex;
    }

    const remainder = source.slice(cursor);
    if (remainder.trim()) {
        throw new Error(`Ungültiges Zeichen: ${remainder.trim()[0]}`);
    }

    const unaryNormalized = [];
    for (const token of rawTokens) {
        const prev = unaryNormalized[unaryNormalized.length - 1];
        if (
            token === '-' &&
            prev === '-' &&
            (unaryNormalized.length === 1 ||
                BINARY_AND_OPEN_TOKENS.has(unaryNormalized[unaryNormalized.length - 2]))
        ) {
            unaryNormalized[unaryNormalized.length - 1] = '+';
            continue;
        }
        if (token === '+' && (unaryNormalized.length === 0 || BINARY_AND_OPEN_TOKENS.has(prev))) {
            continue;
        }
        unaryNormalized.push(token);
    }

    const result = [];
    for (const current of unaryNormalized) {
        const prev = result[result.length - 1];
        const prevEnds =
            prev !== undefined &&
            (isNumberToken(prev) ||
                CONSTANTS.has(prev) ||
                POSTFIX_TOKENS.has(prev) ||
                prev === ')');
        const currStarts =
            isNumberToken(current) ||
            CONSTANTS.has(current) ||
            FUNCTIONS.has(current) ||
            current === '(';

        if (prevEnds && currStarts) result.push('×');
        result.push(current);
    }

    return result;
}

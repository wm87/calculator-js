import { absolute, type Rational } from '../exact/rational.ts';
import { toPolynomialDegree } from './polynomials.ts';
import {
    factorsOf,
    isExponential,
    isFunction,
    isNegative,
    isNumber,
    negate,
    isOne,
    power,
    product,
    splitCoefficient,
    splitPower,
    termsOf,
    type FunctionName,
    type Term,
} from './term.ts';

/**
 * Formelsatz ohne Bezug zum Ausgabeformat. Klammern, Brüche und Wurzeln werden nur hier
 * entschieden; Text, LaTeX und MathML setzen dieselbe Struktur um.
 */
export type Notation =
    | {
          readonly type: 'fenced';
          readonly kind: 'bars' | 'round' | 'square';
          readonly body: Notation;
      }
    | { readonly type: 'fraction'; readonly numerator: Notation; readonly denominator: Notation }
    | { readonly type: 'function'; readonly name: string }
    | {
          readonly type: 'integral';
          readonly from?: Notation | undefined;
          readonly to?: Notation | undefined;
      }
    | { readonly type: 'number'; readonly text: string }
    | { readonly type: 'operator'; readonly symbol: string }
    | { readonly type: 'root'; readonly radicand: Notation; readonly index: number }
    | { readonly type: 'row'; readonly items: readonly Notation[] }
    | {
          readonly type: 'script';
          readonly base: Notation;
          readonly superscript?: Notation | undefined;
          readonly subscript?: Notation | undefined;
      }
    | { readonly type: 'symbol'; readonly name: string }
    | { readonly type: 'text'; readonly text: string }
    /** Malzeichen, das im Formelsatz entfällt; `isTight` heißt ohne Zwischenraum. */
    | { readonly type: 'times'; readonly isTight: boolean };

// --- Bausteine -----------------------------------------------------------------------------------

export const symbol = (name: string): Notation => ({ type: 'symbol', name });
export const operator = (name: string): Notation => ({ type: 'operator', symbol: name });
export const text = (content: string): Notation => ({ type: 'text', text: content });
export const row = (...items: readonly Notation[]): Notation => ({ type: 'row', items });
export const parentheses = (body: Notation): Notation => ({ type: 'fenced', kind: 'round', body });
export const superscript = (base: Notation, exponent: Notation): Notation => ({
    type: 'script',
    base,
    superscript: exponent,
});
export const subscript = (base: Notation, index: Notation): Notation => ({
    type: 'script',
    base,
    subscript: index,
});
const fractionOf = (numerator: Notation, denominator: Notation): Notation => ({
    type: 'fraction',
    numerator,
    denominator,
});
const numeral = (value: bigint | number): Notation => ({ type: 'number', text: String(value) });

/** Klammerpaare in allen Ausgabeformaten */
export const FENCES = {
    bars: ['|', '|'],
    round: ['(', ')'],
    square: ['[', ']'],
} as const;

const FUNCTION_LABELS: Readonly<Record<Exclude<FunctionName, 'abs'>, string>> = {
    C: 'C',
    Ci: 'Ci',
    Ei: 'Ei',
    S: 'S',
    Si: 'Si',
    acos: 'arccos',
    asin: 'arcsin',
    atan: 'arctan',
    cos: 'cos',
    cosh: 'cosh',
    erf: 'erf',
    erfi: 'erfi',
    ln: 'ln',
    sin: 'sin',
    sinh: 'sinh',
    tan: 'tan',
    tanh: 'tanh',
};
/** Nur hier ist sin²(x) für (sin x)² üblich. */
const SQUARED_BY_NAME: ReadonlySet<FunctionName> = new Set<FunctionName>([
    'acos',
    'asin',
    'atan',
    'cos',
    'cosh',
    'ln',
    'sin',
    'sinh',
    'tan',
    'tanh',
]);

// --- Terme setzen --------------------------------------------------------------------------------

function isUnitFraction({ n, d }: Rational): boolean {
    return n === 1n && d > 1n;
}

/** Wurzelexponenten wie ½, ⅓ und 3/2; andere Brüche bleiben Exponenten. */
function rootIndex(exponent: Term): number | null {
    if (!isNumber(exponent) || !isUnitFraction(exponent.value)) return null;
    return exponent.value.d <= 9n ? Number(exponent.value.d) : null;
}

/** Potenzen und Funktionen brauchen in einem Produkt keine Klammern, Summen schon. */
function writeFactor(term: Term): Notation {
    return term.type === 'sum' ? parentheses(writeTerm(term)) : writeTerm(term);
}

function writeBase(term: Term): Notation {
    const isAtomic =
        term.type === 'variable' ||
        term.type === 'constant' ||
        isFunction(term, 'abs') ||
        (isNumber(term) && term.value.d === 1n && term.value.n >= 0n);
    return isAtomic ? writeTerm(term) : parentheses(writeTerm(term));
}

function writeCall(name: FunctionName, argument: Term, exponent: Term | null): Notation {
    if (name === 'abs') {
        const bars: Notation = { type: 'fenced', kind: 'bars', body: writeTerm(argument) };
        return exponent === null ? bars : superscript(bars, writeTerm(exponent));
    }
    const label: Notation = { type: 'function', name: FUNCTION_LABELS[name] };
    // ln|x| kommt ohne zweites Klammerpaar aus.
    const inner = isFunction(argument, 'abs')
        ? writeTerm(argument)
        : parentheses(writeTerm(argument));
    if (exponent === null) return row(label, inner);
    return SQUARED_BY_NAME.has(name) && isNumber(exponent) && exponent.value.n > 0n
        ? row(superscript(label, writeTerm(exponent)), inner)
        : superscript(parentheses(row(label, inner)), writeTerm(exponent));
}

function writePower(base: Term, exponent: Term): Notation {
    const index = rootIndex(exponent);
    if (index !== null) return { type: 'root', radicand: writeTerm(base), index };
    if (base.type === 'function') return writeCall(base.name, base.argument, exponent);
    return superscript(writeBase(base), writeTerm(exponent));
}

/** Zähler oder Nenner; Wurzeln mit gleichem Index werden unter ein Zeichen geschrieben. */
interface Side {
    coefficient: bigint;
    readonly factors: Term[];
    readonly radicands: Map<number, Term[]>;
}

function createSide(coefficient: bigint): Side {
    return { coefficient, factors: [], radicands: new Map() };
}

function addFactor(side: Side, factor: Term): void {
    const [base, exponent] = splitPower(factor);
    const index = rootIndex(exponent);
    if (index === null) side.factors.push(factor);
    else side.radicands.set(index, [...(side.radicands.get(index) ?? []), base]);
}

/** Schreibt √2/(2·√x) als 1/√(2x) und √3·f(x)/3 als f(x)/√3. */
function moveRadicalsBelow(numerator: Side, denominator: Side): void {
    const below = denominator.radicands.get(2) ?? [];
    const above = numerator.radicands.get(2) ?? [];
    const remaining = above.filter((radicand) => {
        if (!isNumber(radicand) || denominator.coefficient % radicand.value.n !== 0n) return true;
        denominator.coefficient /= radicand.value.n;
        below.push(radicand);
        return false;
    });
    if (below.length > 0) denominator.radicands.set(2, below);
    if (remaining.length > 0) numerator.radicands.set(2, remaining);
    else numerator.radicands.delete(2);
}

/** Ob die Formel mit einer Ziffer beginnt; davor muss ein Malzeichen sichtbar bleiben. */
function startsWithDigit(notation: Notation): boolean {
    switch (notation.type) {
        case 'number':
            return true;
        case 'script':
            return startsWithDigit(notation.base);
        case 'row':
            return notation.items[0] !== undefined && startsWithDigit(notation.items[0]);
        case 'fraction':
            return true;
        default:
            return false;
    }
}

function startsWithFunction(notation: Notation): boolean {
    const [head] = notation.type === 'row' ? notation.items : [];
    return (head?.type === 'script' ? head.base : head)?.type === 'function';
}

/** Faktoren mit Malzeichen dazwischen: 3x, x² sin(x), aber 2·3ˣ */
function joinFactors(items: readonly Notation[]): Notation {
    const joined = items.flatMap((item, index): Notation[] => {
        const previous = items[index - 1];
        if (previous === undefined) return [item];
        if (startsWithDigit(item)) return [operator('·'), item];
        // 2x und 2√3 stehen eng beieinander, vor Funktionsnamen bleibt Platz: 2 ln(x)
        const isTight = previous.type === 'number' && !startsWithFunction(item);
        return [{ type: 'times', isTight }, item];
    });
    return joined.length === 1 && joined[0] !== undefined ? joined[0] : row(...joined);
}

function writeSide({ coefficient, factors, radicands }: Side, hasNeighbour = false): Notation {
    const roots = [...radicands].map(([index, parts]) => ({ index, radicand: product(...parts) }));
    const writeRoot = ({ index, radicand }: (typeof roots)[number]): Notation => ({
        type: 'root',
        radicand: writeTerm(radicand),
        index,
    });
    const isPlain = coefficient === 1n && factors.length + roots.length > 0;
    const isAlone = isPlain && factors.length + roots.length === 1 && !hasNeighbour;
    const items = [
        ...(isPlain ? [] : [numeral(coefficient)]),
        ...roots.filter(({ radicand }) => radicand.isConstant).map(writeRoot),
        ...factors.map(isAlone ? writeTerm : writeFactor),
        ...roots.filter(({ radicand }) => !radicand.isConstant).map(writeRoot),
    ];
    return joinFactors(items);
}

/** Produkt ohne Vorzeichen; Faktoren mit negativem Exponenten kommen in den Nenner. */
function writeProduct(term: Term, flipped: Term | null = null): Notation {
    const [coefficient, rest] = splitCoefficient(term);
    const numerator = createSide(absolute(coefficient.n));
    const denominator = createSide(coefficient.d);
    for (const factor of isOne(rest) ? [] : factorsOf(rest)) {
        if (factor === flipped) {
            const [base, exponent] = splitPower(factor);
            // Ein Faktor nimmt das Minuszeichen auf: −(x − 1)·eˣ wird zu (1 − x)·eˣ.
            if (isNegative(exponent)) denominator.factors.push(negate(base));
            else numerator.factors.push(negate(base));
            continue;
        }
        const [base, exponent] = splitPower(factor);
        // e^(−x) bleibt stehen, 1/x² und 1/e werden zum Bruch.
        if (isNegative(exponent) && (exponent.isConstant ? true : !isExponential(factor))) {
            addFactor(denominator, power(base, negate(exponent)));
        } else {
            addFactor(numerator, factor);
        }
    }
    // √2/2 bleibt bei reinen Zahlen die vertraute Form.
    if (!term.isConstant) moveRadicalsBelow(numerator, denominator);
    const isWhole = denominator.factors.length === 0 && denominator.radicands.size === 0;
    if (denominator.coefficient === 1n && isWhole) return writeSide(numerator);
    // Lange Zähler stehen lieber hinter dem Zahlenbruch.
    if (isWhole && numerator.factors.some((factor) => termsOf(factor).length > 2)) {
        const number = fractionOf(numeral(numerator.coefficient), numeral(denominator.coefficient));
        return joinFactors([number, writeSide({ ...numerator, coefficient: 1n }, true)]);
    }
    return fractionOf(writeSide(numerator), writeSide(denominator));
}

/** Summenfaktor mit gemischten Vorzeichen, der ein Minus vor dem Produkt aufnehmen kann */
function findFlippable(term: Term): Term | null {
    const isMixed = (candidate: Term): boolean =>
        candidate.type === 'sum' && candidate.terms.some(isNegative);
    const factors = factorsOf(term);
    return (
        factors.find(isMixed) ??
        factors.find((factor) => {
            const [base, exponent] = splitPower(factor);
            return (
                isMixed(base) &&
                isNumber(exponent) &&
                exponent.value.n === -1n &&
                exponent.value.d === 1n
            );
        }) ??
        null
    );
}

/** Bei gemischten Summen steht ein positiver Summand vorn: 1 − x² statt −x² + 1. */
function orderSummands(term: Term): readonly Term[] {
    const terms = termsOf(term);
    const [first] = terms;
    if (first === undefined || !isNegative(first)) return terms;
    if (terms.length > 2 && toPolynomialDegree(term) !== null) return terms;
    const positive = terms.find((part) => !isNegative(part));
    return positive === undefined
        ? terms
        : [positive, ...terms.filter((part) => part !== positive)];
}

/** Setzt einen Term in üblicher Schreibweise. */
export function writeTerm(term: Term): Notation {
    switch (term.type) {
        case 'variable':
        case 'constant':
            return symbol(term.name);
        case 'number':
        case 'product': {
            if (!isNegative(term)) return writeProduct(term);
            const flipped = findFlippable(term);
            return flipped === null
                ? row(operator('−'), writeProduct(term))
                : writeProduct(term, flipped);
        }
        case 'power': {
            const isDenominator =
                isNegative(term.exponent) && (term.exponent.isConstant || !isExponential(term));
            return isDenominator ? writeProduct(term) : writePower(term.base, term.exponent);
        }
        case 'function':
            return writeCall(term.name, term.argument, null);
        case 'sum': {
            const items = orderSummands(term).flatMap((part, index): Notation[] => {
                const isMinus = isNegative(part);
                const written = writeTerm(isMinus ? negate(part) : part);
                if (index === 0) return isMinus ? [operator('−'), written] : [written];
                return [operator(isMinus ? ' − ' : ' + '), written];
            });
            return row(...items);
        }
    }
}

/** Faktor vor einer weiteren Formel; Summen und negative Terme werden geklammert. */
export function writeAsFactor(term: Term): Notation {
    return term.type === 'sum' || isNegative(term) ? parentheses(writeTerm(term)) : writeTerm(term);
}

// --- Text ----------------------------------------------------------------------------------------

/** Ob ein Teil ohne Klammern neben `/` oder `^` stehen darf. */
function isCompact(notation: Notation): boolean {
    switch (notation.type) {
        case 'number':
        case 'symbol':
        case 'fenced':
        case 'root':
            return true;
        case 'script':
            return isCompact(notation.base);
        case 'row': {
            const [head, tail, ...rest] = notation.items;
            const name = head?.type === 'script' ? head.base : head;
            return name?.type === 'function' && tail?.type === 'fenced' && rest.length === 0;
        }
        default:
            return false;
    }
}

/** Exponenten sind geklammert, sobald sie mehr als ein Zeichen oder eine Zahl sind. */
function wrapExponent(notation: Notation): string {
    const content = toText(notation);
    const isPlain = notation.type === 'number' || notation.type === 'symbol';
    return isPlain && !content.startsWith('−') ? content : `(${content})`;
}

function wrapText(notation: Notation): string {
    const content = toText(notation);
    return isCompact(notation) ? content : `(${content})`;
}

/** Einzeilige Schreibweise, die der Parser unverändert wieder einliest. */
export function toText(notation: Notation): string {
    switch (notation.type) {
        case 'number':
        case 'text':
            return notation.text;
        case 'symbol':
        case 'function':
            return notation.name;
        case 'operator':
            return notation.symbol;
        case 'times':
            return '·';
        case 'row': {
            const [head, tail, ...rest] = notation.items;
            // sin²(x) wird zu sin(x)^2, damit der Exponent eindeutig bleibt.
            if (head?.type === 'script' && head.base.type === 'function' && tail !== undefined) {
                const exponent = head.superscript;
                const power = exponent === undefined ? '' : `^${wrapExponent(exponent)}`;
                const { subscript: index } = head;
                const base = index === undefined ? '' : `_${wrapText(index)}`;
                return `${toText(head.base)}${base}${toText(tail)}${power}${rest.map(toText).join('')}`;
            }
            return notation.items.map(toText).join('');
        }
        case 'fenced': {
            const body = toText(notation.body);
            const [open, close] = FENCES[notation.kind];
            return `${open}${body}${close}`;
        }
        case 'fraction':
            return `${wrapText(notation.numerator)}/${wrapText(notation.denominator)}`;
        case 'root':
            return notation.index === 2
                ? `√(${toText(notation.radicand)})`
                : `${wrapText(notation.radicand)}^(1/${notation.index})`;
        case 'script': {
            const lower =
                notation.subscript === undefined ? '' : `_${wrapText(notation.subscript)}`;
            const upper =
                notation.superscript === undefined ? '' : `^${wrapExponent(notation.superscript)}`;
            return `${toText(notation.base)}${lower}${upper}`;
        }
        case 'integral': {
            const from = notation.from === undefined ? '' : `[${toText(notation.from)}`;
            const to = notation.to === undefined ? '' : `; ${toText(notation.to)}]`;
            return `∫${from}${to} `;
        }
    }
}

// --- LaTeX ---------------------------------------------------------------------------------------

const LATEX_SYMBOLS: Readonly<Record<string, string>> = {
    π: '\\pi',
    γ: '\\gamma',
    '∞': '\\infty',
    e: '\\mathrm{e}',
};
const LATEX_OPERATORS: Readonly<Record<string, string>> = {
    '·': ' \\cdot ',
    '−': '-',
    ' − ': ' - ',
    ' ≈ ': ' \\approx ',
    ' ∈ ': ' \\in ',
    ' ≠ ': ' \\neq ',
    ' ≥ ': ' \\geq ',
    ' ≤ ': ' \\leq ',
    ' → ': ' \\to ',
    ' ~ ': ' \\sim ',
    '± ': '\\pm ',
    '′': "'",
};
const LATEX_FUNCTIONS: ReadonlySet<string> = new Set([
    'arccos',
    'arcsin',
    'arctan',
    'cos',
    'cosh',
    'lim',
    'ln',
    'sin',
    'sinh',
    'tan',
    'tanh',
]);

export function toLatex(notation: Notation): string {
    switch (notation.type) {
        case 'number':
            return notation.text.replace(/E\+?(-?\d+)$/, ' \\cdot 10^{$1}');
        case 'text':
            return `\\text{${notation.text}}`;
        case 'symbol':
            return (
                LATEX_SYMBOLS[notation.name] ??
                notation.name.replace(/[′″‴]/, (prime) => "'".repeat('′″‴'.indexOf(prime) + 1))
            );
        case 'function':
            return LATEX_FUNCTIONS.has(notation.name)
                ? `\\${notation.name}`
                : `\\operatorname{${notation.name}}`;
        case 'operator':
            return LATEX_OPERATORS[notation.symbol] ?? notation.symbol;
        case 'times':
            return notation.isTight ? '' : '\\,';
        case 'row':
            return notation.items.map(toLatex).join('');
        case 'fenced': {
            const [open, close] = FENCES[notation.kind];
            return `\\left${open}${toLatex(notation.body)}\\right${close}`;
        }
        case 'fraction':
            return `\\frac{${toLatex(notation.numerator)}}{${toLatex(notation.denominator)}}`;
        case 'root': {
            const index = notation.index === 2 ? '' : `[${notation.index}]`;
            return `\\sqrt${index}{${toLatex(notation.radicand)}}`;
        }
        case 'script': {
            const lower =
                notation.subscript === undefined ? '' : `_{${toLatex(notation.subscript)}}`;
            const upper =
                notation.superscript === undefined ? '' : `^{${toLatex(notation.superscript)}}`;
            return `${toLatex(notation.base)}${lower}${upper}`;
        }
        case 'integral': {
            const from = notation.from === undefined ? '' : `_{${toLatex(notation.from)}}`;
            const to = notation.to === undefined ? '' : `^{${toLatex(notation.to)}}`;
            return `\\int${from}${to} `;
        }
    }
}

/** Kurzform für Meldungen und den Verlauf. */
export function formatTerm(term: Term): string {
    return toText(writeTerm(term));
}

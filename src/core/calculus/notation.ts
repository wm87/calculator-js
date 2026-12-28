import { formatRational } from '../exact/decimal.ts';
import { absolute, type Rational } from '../exact/rational.ts';
import { gatherHighPowers, isRearranged, opposite } from './high-powers.ts';
import { formatLong, gatherLongNumbers, isLong, powerFrom } from './long-numbers.ts';
import { ALONE, IN_FORMULA, ROUNDED } from './number-powers.ts';
import { toPolynomialDegree } from './polynomials.ts';
import {
    factorsOf,
    isExponential,
    isFunction,
    isNegative,
    isNumber,
    negate,
    isOne,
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
    | {
          readonly type: 'number';
          readonly text: string;
          /** Eine Dezimalzahl, die aus einem gerundeten Wert stammt */
          readonly isRounded?: true;
      }
    | { readonly type: 'operator'; readonly symbol: OperatorSymbol }
    | {
          readonly type: 'root';
          readonly radicand: Notation;
          readonly index: number;
          /** ∛ gibt es auch für negative Zahlen, hoch ⅓ nur für positive und null. */
          readonly isReal?: boolean;
      }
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

// --- Bindung -------------------------------------------------------------------------------------

/** Wie stark eine Formel zusammenhält, von schwach nach stark */
export const BINDING = {
    relation: 0,
    sum: 1,
    sign: 2,
    product: 3,
    choice: 4,
    power: 5,
    atom: 6,
} as const;
type Binding = (typeof BINDING)[keyof typeof BINDING];

/**
 * Alle Rechen- und Satzzeichen mit ihrer LaTeX-Form und ihrer Bindung; die Zwischenräume gehören
 * dazu. Ein Zeichen, das hier fehlt, lässt sich nicht setzen und fällt schon beim Übersetzen auf.
 */
const OPERATORS = {
    ' + ': [' + ', BINDING.sum],
    ' − ': [' - ', BINDING.sum],
    '+': ['+', BINDING.sign],
    '+ ': ['+ ', BINDING.sign],
    '−': ['-', BINDING.sign],
    '± ': ['\\pm ', BINDING.sign],
    '·': [' \\cdot ', BINDING.product],
    ' · ': [' \\cdot ', BINDING.product],
    ' × ': [' \\times ', BINDING.product],
    ' ÷ ': [' \\div ', BINDING.product],
    ' mod ': [' \\bmod ', BINDING.product],
    ' d': [' d', BINDING.product],
    ' nCr ': [' \\mathbin{\\mathrm{nCr}} ', BINDING.choice],
    ' nPr ': [' \\mathbin{\\mathrm{nPr}} ', BINDING.choice],
    '!': ['!', BINDING.power],
    '%': ['\\%', BINDING.power],
    '°': ['^{\\circ}', BINDING.power],
    '′': ["'", BINDING.power],
    ' = ': [' = ', BINDING.relation],
    '= ': ['= ', BINDING.relation],
    ' ≈ ': [' \\approx ', BINDING.relation],
    '≈ ': ['\\approx ', BINDING.relation],
    ' ≠ ': [' \\neq ', BINDING.relation],
    ' < ': [' < ', BINDING.relation],
    ' > ': [' > ', BINDING.relation],
    ' ≤ ': [' \\leq ', BINDING.relation],
    ' ≥ ': [' \\geq ', BINDING.relation],
    ' ~ ': [' \\sim ', BINDING.relation],
    ' ∈ ': [' \\in ', BINDING.relation],
    ' → ': [' \\to ', BINDING.relation],
    ' ↦ ': [' \\mapsto ', BINDING.relation],
    ' | ': [' \\mid ', BINDING.relation],
    '  mit  ': [' \\text{ mit } ', BINDING.relation],
    ', ': [', ', BINDING.relation],
    ',  ': [',\\quad ', BINDING.relation],
    '; ': ['; ', BINDING.relation],
    ' ': [' ', BINDING.relation],
    '(': ['(', BINDING.relation],
    ')': [')', BINDING.relation],
    '[': ['[', BINDING.relation],
    ']': [']', BINDING.relation],
} as const satisfies Readonly<Record<string, readonly [latex: string, binding: Binding]>>;
export type OperatorSymbol = keyof typeof OPERATORS;

/** sin(x), ln|x| und sin²(x) */
function isCall([head, tail, ...rest]: readonly Notation[]): boolean {
    const name = head?.type === 'script' ? head.base : head;
    return name?.type === 'function' && tail?.type === 'fenced' && rest.length === 0;
}

/** Lange Ketten fragen jede Teilformel erneut; so wird jede nur einmal durchgesehen. */
const knownBindings = new WeakMap<Notation, Binding>();

function weakestOf(items: readonly Notation[]): Binding {
    const parts = isCall(items) ? items.slice(0, 1) : items;
    return parts.map(bindingOf).reduce((a, b) => (a < b ? a : b), BINDING.atom);
}

function bindingOf(notation: Notation): Binding {
    switch (notation.type) {
        case 'fenced':
        case 'function':
        case 'symbol':
        case 'text':
            return BINDING.atom;
        case 'number':
            // In 30°² gehörte das Quadrat sonst nur zum Gradzeichen.
            return notation.text.includes('°') ? BINDING.power : BINDING.atom;
        case 'root':
            return notation.index === 2 || notation.isReal === true ? BINDING.atom : BINDING.power;
        case 'script':
            return notation.superscript === undefined ? BINDING.atom : BINDING.power;
        case 'fraction':
        case 'integral':
        case 'times':
            return BINDING.product;
        case 'operator':
            return OPERATORS[notation.symbol][1];
        case 'row': {
            const binding = knownBindings.get(notation) ?? weakestOf(notation.items);
            knownBindings.set(notation, binding);
            return binding;
        }
    }
}

/** Klammert einen Teil, der schwächer bindet als seine Umgebung. */
export const enclose = (notation: Notation, minimum: Binding): Notation =>
    bindingOf(notation) < minimum ? parentheses(notation) : notation;

// --- Bausteine -----------------------------------------------------------------------------------

export const symbol = (name: string): Notation => ({ type: 'symbol', name });
export const operator = (name: OperatorSymbol): Notation => ({ type: 'operator', symbol: name });
export const text = (content: string): Notation => ({ type: 'text', text: content });
export const row = (...items: readonly Notation[]): Notation => ({ type: 'row', items });
export const parentheses = (body: Notation): Notation => ({ type: 'fenced', kind: 'round', body });
/** Der Exponent gilt für die ganze Basis; mehr als ein Zeichen kommt deshalb in Klammern. */
export const superscript = (base: Notation, exponent: Notation): Notation => ({
    type: 'script',
    base: enclose(base, BINDING.atom),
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
export const numeral = (value: bigint | number | string): Notation => ({
    type: 'number',
    text: String(value),
});

/** Setzt eine formatierte Dezimalzahl mit üblicher Schreibweise der Zehnerpotenz: 1.5·10⁻⁷ */
export function writeFormatted(source: string, write: typeof numeral = numeral): Notation {
    if (source.startsWith('-')) return row(operator('−'), writeFormatted(source.slice(1), write));
    const [mantissa = '', exponent] = source.split('E');
    if (exponent === undefined) return write(mantissa);
    const size = writeFormatted(exponent.replace('+', ''));
    return row(write(mantissa), operator('·'), superscript(numeral('10'), size));
}

/** Ob lange Brüche als Dezimalzahlen dastehen, weil sie aus einem gerundeten Wert stammen */
let writesDecimals = false;

/** Alles, was `compute` setzt, zeigt lange Zahlen mit zwölf Ziffern und kennzeichnet sie. */
export function withDecimals<T>(compute: () => T): T {
    const outer = writesDecimals;
    writesDecimals = true;
    try {
        return compute();
    } finally {
        writesDecimals = outer;
    }
}

/** Näherung; neben langen Zahlen aus einem gerundeten Wert steht sie in derselben Schreibweise. */
export const writeRational = (value: Rational, digits: number): Notation =>
    writeFormatted(writesDecimals ? formatLong(value, digits) : formatRational(value, digits));

const roundedNumeral: typeof numeral = (value) => ({
    type: 'number',
    text: String(value),
    isRounded: true,
});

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
    return term.type === 'sum' ? parentheses(writePart(term)) : writePart(term);
}

function writeBase(term: Term): Notation {
    const isAtomic =
        term.type === 'variable' ||
        term.type === 'constant' ||
        isFunction(term, 'abs') ||
        (isNumber(term) && term.value.d === 1n && term.value.n >= 0n);
    return isAtomic ? writePart(term) : parentheses(writePart(term));
}

function writeCall(name: FunctionName, argument: Term, exponent: Term | null): Notation {
    if (name === 'abs') {
        const bars: Notation = { type: 'fenced', kind: 'bars', body: writePart(argument) };
        return exponent === null ? bars : superscript(bars, writePart(exponent));
    }
    const label: Notation = { type: 'function', name: FUNCTION_LABELS[name] };
    // ln|x| kommt ohne zweites Klammerpaar aus.
    const inner = isFunction(argument, 'abs')
        ? writePart(argument)
        : parentheses(writePart(argument));
    if (exponent === null) return row(label, inner);
    return SQUARED_BY_NAME.has(name) && isNumber(exponent) && exponent.value.n > 0n
        ? row(superscript(label, writePart(exponent)), inner)
        : superscript(parentheses(row(label, inner)), writePart(exponent));
}

function writePower(base: Term, exponent: Term): Notation {
    const index = rootIndex(exponent);
    if (index !== null) return { type: 'root', radicand: writePart(base), index };
    if (base.type === 'function') return writeCall(base.name, base.argument, exponent);
    return superscript(writeBase(base), writePart(exponent));
}

/** Zähler oder Nenner; Wurzeln mit gleichem Index werden unter ein Zeichen geschrieben. */
interface Side {
    coefficient: bigint;
    /** Dezimalzahl an der Stelle eines langen Bruchs; `coefficient` ist dann 1. */
    decimal: Notation | null;
    readonly factors: Term[];
    readonly radicands: Map<number, Term[]>;
}

function createSide(coefficient: bigint): Side {
    return { coefficient, decimal: null, factors: [], radicands: new Map() };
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
export function startsWithDigit(notation: Notation): boolean {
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

function writeSide(side: Side, hasNeighbour = false): Notation {
    const { coefficient, decimal, factors, radicands } = side;
    const roots = [...radicands].flatMap(([index, parts]) => {
        // √2·√x = √(2x), aber Umgestelltes stünde danach wieder mit seinen langen Zahlen da.
        const usual = parts.filter((part) => !isRearranged(part));
        const joined = usual.length === 0 ? [] : [product(...usual)];
        return [...joined, ...parts.filter(isRearranged)].map((radicand) => ({ index, radicand }));
    });
    const writeRoot = ({ index, radicand }: (typeof roots)[number]): Notation => ({
        type: 'root',
        radicand: writePart(radicand),
        index,
    });
    const isPlain = decimal === null && coefficient === 1n && factors.length + roots.length > 0;
    const isAlone = isPlain && factors.length + roots.length === 1 && !hasNeighbour;
    const items = [
        ...(isPlain ? [] : [decimal ?? numeral(coefficient)]),
        ...roots.filter(({ radicand }) => radicand.isConstant).map(writeRoot),
        ...factors.map((part) => (isAlone ? writePart(part) : writeFactor(part))),
        ...roots.filter(({ radicand }) => !radicand.isConstant).map(writeRoot),
    ];
    return joinFactors(items);
}

/** Produkt ohne Vorzeichen; Faktoren mit negativem Exponenten kommen in den Nenner. */
function writeProduct(term: Term, flipped: Term | null = null): Notation {
    const [coefficient, rest] = splitCoefficient(term);
    const { n, d } = coefficient;
    const isDecimal = writesDecimals && isLong(coefficient);
    const numerator = createSide(isDecimal ? 1n : absolute(n));
    const denominator = createSide(isDecimal ? 1n : d);
    if (isDecimal) {
        numerator.decimal = writeFormatted(formatLong({ n: absolute(n), d }), roundedNumeral);
    }
    for (const factor of isOne(rest) ? [] : factorsOf(rest)) {
        if (factor === flipped) {
            const [base, exponent] = splitPower(factor);
            // Ein Faktor nimmt das Minuszeichen auf: −(x − 1)·eˣ wird zu (1 − x)·eˣ.
            if (isNegative(exponent)) denominator.factors.push(opposite(base));
            else numerator.factors.push(opposite(base));
            continue;
        }
        const [base, exponent] = splitPower(factor);
        // e^(−x) bleibt stehen, 1/x² und 1/e werden zum Bruch.
        if (isNegative(exponent) && (exponent.isConstant ? true : !isExponential(factor))) {
            addFactor(denominator, powerFrom(base, negate(exponent)));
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
export const writeTerm = (term: Term): Notation => writePart(term);

/** `isInFormula` heißt, dass neben dem Teil noch Glieder mit x stehen. */
function writePart(part: Term, isInFormula = !part.isConstant): Notation {
    const term = writesDecimals
        ? gatherLongNumbers(gatherHighPowers(part, ROUNDED))
        : gatherHighPowers(part, isInFormula ? IN_FORMULA : ALONE);
    switch (term.type) {
        case 'variable':
        case 'constant':
            return symbol(term.name);
        case 'number':
        case 'product': {
            if (!isNegative(term)) return writeProduct(term);
            const flipped = findFlippable(term);
            return flipped === null
                ? row(operator('−'), enclose(writeProduct(term), BINDING.sign))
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
                const written = enclose(
                    writePart(isMinus ? opposite(part) : part, !term.isConstant),
                    BINDING.product,
                );
                if (index === 0) return isMinus ? [operator('−'), written] : [written];
                return [operator(isMinus ? ' − ' : ' + '), written];
            });
            return row(...items);
        }
    }
}

/**
 * Faktor vor einer weiteren Formel; Summen und negative Terme werden geklammert. Mit `isInFormula`
 * steht auch eine lange Zahl so da wie neben x: 1/12^120·((x + 12)^120)′
 */
export function writeAsFactor(term: Term, isInFormula = !term.isConstant): Notation {
    const written = writePart(term, isInFormula);
    return term.type === 'sum' || isNegative(term) ? parentheses(written) : written;
}

/** Schreibt die Teile einer Zeile; vor einem Gradzeichen ist `marked` das Letzte, was dort steht. */
function writeItems(
    items: readonly Notation[],
    write: (item: Notation, marked: Notation | null) => string,
): string[] {
    const endOf = (item: Notation): Notation =>
        item.type === 'row' ? endOf(item.items.at(-1) ?? item) : item;
    return items.map((item, index) => {
        const next = items[index + 1];
        const isMarked = next?.type === 'number' && next.text === '°';
        return write(item, isMarked ? endOf(item) : null);
    });
}

// --- Text ----------------------------------------------------------------------------------------

/** Exponenten sind geklammert, sobald sie mehr als ein Zeichen oder eine Zahl sind. */
function wrapExponent(notation: Notation): string {
    const isPlain = notation.type === 'number' || notation.type === 'symbol';
    return isPlain ? toText(notation) : `(${toText(notation)})`;
}

/** Neben `/` dürfen Potenzen ohne Klammern stehen: x^2/y^3 */
const wrapText = (notation: Notation): string => toText(enclose(notation, BINDING.power));

/**
 * Einzeilige Schreibweise. Der Parser liest sie mit demselben Wert wieder ein; nur für γ und für
 * Namen mit Index wie x_1 gibt es keine Eingabe.
 */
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
            if (
                head?.type === 'script' &&
                head.base.type === 'function' &&
                tail?.type === 'fenced'
            ) {
                const { superscript: exponent, subscript: base } = head;
                // Die Basis eines Logarithmus ist in der Eingabe ein zweites Argument: log(8; 2)
                const inner = base === undefined ? tail.body : row(tail.body, operator('; '), base);
                const call = `${toText(head.base)}${toText({ ...tail, body: inner })}`;
                const power = exponent === undefined ? '' : `^${wrapExponent(exponent)}`;
                return `${call}${power}${rest.map(toText).join('')}`;
            }
            return writeItems(notation.items, (item, marked) =>
                // In 180/π° gehörte das Gradzeichen nur zum Nenner.
                marked?.type === 'fraction' ? `(${toText(item)})` : toText(item),
            ).join('');
        }
        case 'fenced': {
            const body = toText(notation.body);
            const [open, close] = FENCES[notation.kind];
            return `${open}${body}${close}`;
        }
        case 'fraction':
            return `${wrapText(notation.numerator)}/${wrapText(notation.denominator)}`;
        case 'root': {
            const { radicand, index, isReal = false } = notation;
            return index === 2 || isReal
                ? `${index === 2 ? '√' : '∛'}(${toText(radicand)})`
                : toText(superscript(radicand, fractionOf(numeral(1), numeral(index))));
        }
        case 'script': {
            const lower =
                notation.subscript === undefined ? '' : `_${wrapExponent(notation.subscript)}`;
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
    α: '\\alpha',
    β: '\\beta',
    γ: '\\gamma',
    π: '\\pi',
    e: '\\mathrm{e}',
    '∞': '\\infty',
    ℝ: '\\mathbf{R}',
};
/** Zeichen, die in Winkeln wie 30° 15′ 20″ neben den Ziffern stehen */
const LATEX_MARKS: Readonly<Record<string, string>> = {
    '°': '^{\\circ}',
    '′': "'",
    '″': "''",
    ' ': '\\,',
};
const LATEX_FUNCTIONS: ReadonlySet<string> = new Set([
    'arccos',
    'arcsin',
    'arctan',
    'cos',
    'cosh',
    'cot',
    'csc',
    'lim',
    'ln',
    'log',
    'sec',
    'sin',
    'sinh',
    'tan',
    'tanh',
]);

/** Hinter \pi braucht ein Buchstabe ein Leerzeichen, sonst entsteht \pir; gedruckt wird es nicht. */
function joinLatex(joined: string, part: string): string {
    const isMerging = /^[a-z]/i.test(part) && /\\[a-z]+$/i.test(joined);
    return `${joined}${isMerging ? ' ' : ''}${part}`;
}

export function toLatex(notation: Notation): string {
    switch (notation.type) {
        case 'number':
            return notation.text.replace(/[°′″ ]/g, (mark) => LATEX_MARKS[mark] ?? mark);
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
            return OPERATORS[notation.symbol][0];
        case 'times':
            return notation.isTight ? '' : '\\,';
        case 'row':
            return writeItems(notation.items, (item, marked) => {
                // Zwei Hochstellungen hintereinander wie in 10^{-8}^{\circ} liest LaTeX nicht.
                const isRaised = marked?.type === 'script' && marked.superscript !== undefined;
                return isRaised ? `${toLatex(item)}{}` : toLatex(item);
            }).reduce(joinLatex, '');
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

/** Ob zwei Formeln dasselbe zeigen: 2 hoch ⅓ steht wie ∛2 als Wurzel da. */
export const isSameFormula = (a: Notation, b: Notation): boolean =>
    toText(a) === toText(b) || toLatex(a) === toLatex(b);

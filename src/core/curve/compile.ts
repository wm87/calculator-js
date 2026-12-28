import { buildFunction } from '../calculus/parse.ts';
import { certainSign, isUndefined, preciseValue } from '../calculus/precise.ts';
import { Ci, Ei, erf, erfi, fresnelC, fresnelS, Si } from '../calculus/special-functions.ts';
import type { Term } from '../calculus/term.ts';
import type { Value } from '../calculus/value.ts';
import { CalculatorError } from '../errors.ts';
import { SMALLEST_NORMAL } from '../exact/rational.ts';
import {
    applyBinary,
    applyFunction,
    applyPostfix,
    modulo,
    roundHalfAway,
    toRadians,
} from '../expression/math-functions.ts';
import { hasVariable, partsOf, type Expression } from '../expression/parser.ts';
import type { BinaryOperator, FunctionName, PostfixOperator } from '../expression/tokenizer.ts';

export type RealFunction = (x: number) => number;

/**
 * Wert oder `NaN`, wo die Funktion nicht definiert ist. JavaScript liefert an Polstellen ±∞; damit
 * gerechnet, wäre 1/(1/x) bei 0 wieder eine gewöhnliche Zahl. ±∞ steht hier nur für Überlauf.
 */
export type Apply = (...values: readonly number[]) => number;

const SMALLEST = Number.MIN_VALUE;

/**
 * Ein Ergebnis zu nah an null für eine Gleitkommazahl behält sein Vorzeichen. Als Nenner wäre die 0
 * sonst ein Pol, den es nicht gibt, etwa in 1/(1 + 1/e^(−x²)) bei x = 30.
 */
const keepNonzero = (result: number): number => {
    if (result !== 0) return result;
    return Object.is(result, -0) ? -SMALLEST : SMALLEST;
};

const multiply = (a: number, b: number): number =>
    a === 0 || b === 0 ? a * b : keepNonzero(a * b);

function divide(a: number, b: number): number {
    if (b === 0) return NaN;
    return a === 0 ? a / b : keepNonzero(a / b);
}

function raise(base: number, exponent: number): number {
    // JavaScript rechnet NaN⁰ = 1; ein Teil ohne Wert hat aber auch als Potenz keinen.
    if (Number.isNaN(base)) return NaN;
    if (base === 0) return exponent > 0 ? 0 : NaN;
    return keepNonzero(base ** exponent);
}

/** Von einem bloß unterschrittenen Argument ist nur bekannt, dass es nicht null ist. */
const naturalLogarithm = (value: number): number => (value > SMALLEST ? Math.log(value) : NaN);

function logarithm(value: number, base = 10): number {
    if (!(value > SMALLEST) || !(base > SMALLEST) || base === 1) return NaN;
    if (base === 10) return Math.log10(value);
    return base === 2 ? Math.log2(value) : Math.log(value) / Math.log(base);
}

/** Zählende Funktionen lehnen Brüche mit einer Meldung ab; im Graphen ist dort eine Lücke. */
const orUndefined =
    (apply: Apply): Apply =>
    (...values) => {
        try {
            return apply(...values);
        } catch (error) {
            if (error instanceof CalculatorError) return error.code === 'overflow' ? Infinity : NaN;
            throw error;
        }
    };

const unary =
    (apply: (value: number) => number): Apply =>
    (value = NaN) =>
        apply(value);

export const FUNCTIONS: Readonly<Record<FunctionName, Apply>> = {
    C: unary(fresnelC),
    Ci: unary(Ci),
    Ei: unary(Ei),
    S: unary(fresnelS),
    Si: unary(Si),
    abs: unary(Math.abs),
    acos: unary(Math.acos),
    acosh: unary(Math.acosh),
    asin: unary(Math.asin),
    asinh: unary(Math.asinh),
    atan: unary(Math.atan),
    atanh: unary((value) => (Math.abs(value) < 1 ? Math.atanh(value) : NaN)),
    ceil: unary(Math.ceil),
    cos: unary(Math.cos),
    cosh: unary(Math.cosh),
    cot: unary((value) => divide(Math.cos(value), Math.sin(value))),
    csc: unary((value) => divide(1, Math.sin(value))),
    erf: unary(erf),
    erfi: unary(erfi),
    exp: unary((value) => keepNonzero(Math.exp(value))),
    floor: unary(Math.floor),
    ggT: orUndefined((...values) => applyFunction('ggT', values, 'RAD')),
    kgV: orUndefined((...values) => applyFunction('kgV', values, 'RAD')),
    ln: unary(naturalLogarithm),
    log: (value = NaN, base) => logarithm(value, base),
    max: Math.max,
    min: Math.min,
    round: unary(roundHalfAway),
    sec: unary((value) => divide(1, Math.cos(value))),
    sign: unary(Math.sign),
    sin: unary(Math.sin),
    sinh: unary(Math.sinh),
    tan: unary(Math.tan),
    tanh: unary(Math.tanh),
    '√': unary(Math.sqrt),
    '∛': unary(Math.cbrt),
};

export const OPERATORS: Readonly<Record<BinaryOperator, (a: number, b: number) => number>> = {
    '+': (a, b) => a + b,
    '-': (a, b) => a - b,
    '×': multiply,
    '÷': divide,
    '^': raise,
    mod: (a, b) => (b === 0 ? NaN : modulo(a, b)),
    nCr: orUndefined((a = NaN, b = NaN) => applyBinary('nCr', a, b)),
    nPr: orUndefined((a = NaN, b = NaN) => applyBinary('nPr', a, b)),
};

export const SUFFIXES: Readonly<Record<PostfixOperator, Apply>> = {
    '!': orUndefined((value = NaN) => applyPostfix('!', value)),
    '%': unary((value) => value / 100),
    '°': unary((value) => toRadians(value, 'DEG')),
};

function constant(value: number): RealFunction {
    if (Number.isFinite(value)) return () => value;
    throw new CalculatorError('overflow', 'Zahl zu groß');
}

/** Eine Zahl wie 1E-400 gäbe es als Gleitkommazahl nicht; als 0 gerechnet stimmte kein Produkt. */
function literal(text: string): RealFunction {
    const value = Number(text);
    const isLost = value < SMALLEST_NORMAL && /[1-9]/.test(text.replace(/E.*/i, ''));
    if (isLost) throw new CalculatorError('overflow', 'Zahl zu klein');
    return constant(value);
}

/** `null`, wo der exakte Kern an der Größe oder an einer offenen Entscheidung scheitert */
function buildFixedTerm(expression: Expression, ans: Value | null): Term | null {
    try {
        return buildFunction(expression, ans).term;
    } catch (error) {
        const isOpen =
            error instanceof CalculatorError &&
            (error.code === 'overflow' || error.code === 'undecided');
        if (isOpen) return null;
        throw error;
    }
}

/**
 * Wert einer Rechnung ohne x. Ein Sprung macht aus einem Rundungsfehler einen ganzen Schritt: Mit
 * Gleitkommazahlen wäre floor(4,35·100) 434 statt 435.
 */
export function fixedValue(expression: Expression, ans: Value | null): number | null {
    const term = buildFixedTerm(expression, ans);
    if (term === null) return null;
    const { value } = preciseValue(term);
    if (value === 0) return (certainSign(term) ?? 0) * SMALLEST;
    return Number.isNaN(value) && !isUndefined(term) ? null : value;
}

/** Ausdrücke ohne Teile */
export const LEAVES: ReadonlySet<Expression['type']> = new Set([
    'angle',
    'ans',
    'constant',
    'number',
]);

/**
 * Übersetzt den Syntaxbaum; er wird nur einmal durchlaufen, nicht für jede Stelle neu. Teile ohne x
 * rechnet der exakte Kern aus, solange `isExact` gilt.
 */
function translate(expression: Expression, ans: Value | null, isExact = true): RealFunction {
    if (isExact && !LEAVES.has(expression.type) && !hasVariable(expression)) {
        const value = fixedValue(expression, ans);
        return value === null ? translate(expression, ans, false) : () => value;
    }
    const convert = (part: Expression): RealFunction => translate(part, ans, isExact);
    switch (expression.type) {
        case 'number':
            return literal(expression.text);
        case 'angle': {
            const { degrees, minutes, seconds } = expression;
            const total = Number(degrees) + Number(minutes) / 60 + Number(seconds) / 3600;
            return constant(toRadians(total, 'DEG'));
        }
        case 'constant':
            return constant(expression.name === 'e' ? Math.E : Math.PI);
        case 'variable':
            return (x) => x;
        case 'ans': {
            if (ans === null || !Number.isFinite(ans.value)) {
                throw new CalculatorError('ans-unavailable', 'ANS ist noch nicht verfügbar');
            }
            return constant(ans.value);
        }
        case 'group':
            return convert(expression.body);
        case 'negate': {
            const operand = convert(expression.operand);
            return (x) => -operand(x);
        }
        case 'binary': {
            const apply = OPERATORS[expression.operator];
            const [left, right] = [convert(expression.left), convert(expression.right)];
            return (x) => apply(left(x), right(x));
        }
        case 'postfix': {
            const apply = SUFFIXES[expression.operator];
            const operand = convert(expression.operand);
            return (x) => apply(operand(x));
        }
        case 'call': {
            const apply = FUNCTIONS[expression.name];
            const values = expression.values.map(convert);
            const [first, second] = values;
            if (values.length === 1 && first !== undefined) return (x) => apply(first(x));
            // Für f′ von max(sin x; cos x) wird f sehr oft gebraucht; ohne Liste geht es doppelt so schnell.
            if (values.length === 2 && first !== undefined && second !== undefined) {
                return (x) => apply(first(x), second(x));
            }
            return (x) => apply(...values.map((value) => value(x)));
        }
    }
}

/** Zahlenwerte eines gelesenen Terms: `NaN`, wo er nicht definiert ist, ±∞ bei Überlauf */
export function compileExpression(expression: Expression, ans: Value | null = null): RealFunction {
    const evaluate = translate(expression, ans);
    return (x) => {
        const value = evaluate(x);
        return Math.abs(value) < SMALLEST_NORMAL ? 0 : value;
    };
}

/** Teile einer Eingabe, an denen sie springen oder abknicken kann */
export interface Seams {
    /** Stufenfunktionen ohne `levels` wie x!; die Funktion springt höchstens, wo eine von ihnen springt. */
    readonly steps: readonly RealFunction[];
    /** Ausdrücke, bei deren Vorzeichenwechsel ein Knick liegen kann: a − b in max(a; b), u in |u| */
    readonly corners: readonly RealFunction[];
    /** Nenner; wo einer null ist, hat die Funktion keinen Wert, auch wenn sonst nichts darauf hindeutet. */
    readonly divisors: readonly RealFunction[];
    /**
     * Was eine Stufenfunktion rundet, wie u in floor(u). Sie springt nur, wo es eine ganze Zahl
     * erreicht; berührt es sie bloß, wie sin x die 1, gibt es dort einen einzelnen Wert.
     */
    readonly levels: readonly RealFunction[];
}
export const NO_SEAMS: Seams = { steps: [], corners: [], divisors: [], levels: [] };

const STEPS: ReadonlySet<BinaryOperator | FunctionName | PostfixOperator> = new Set<
    BinaryOperator | FunctionName | PostfixOperator
>(['!', 'ggT', 'kgV', 'nCr', 'nPr']);

/** Umrechnung, nach der die Stufen bei ganzen Zahlen liegen */
const LEVELS: Readonly<Partial<Record<FunctionName, (u: number) => number>>> = {
    ceil: (u) => u,
    floor: (u) => u,
    round: (u) => u + 0.5,
    sign: (u) => u / (1 + Math.abs(u)),
};

function levelsOf(part: Expression, ans: Value | null): readonly RealFunction[] {
    const align = part.type === 'call' ? LEVELS[part.name] : undefined;
    if (part.type === 'call' && align !== undefined) {
        return part.values.slice(0, 1).map((value) => {
            const u = translate(value, ans);
            return (x: number) => align(u(x));
        });
    }
    if (part.type !== 'binary' || part.operator !== 'mod') return [];
    const [a, b] = [translate(part.left, ans), translate(part.right, ans)];
    return [(x) => a(x) / b(x)];
}

function cornersOf(part: Expression, ans: Value | null): readonly RealFunction[] {
    if (part.type !== 'call') return [];
    const values = part.values.map((value) => translate(value, ans));
    if (part.name === 'abs' || part.name === '∛') return values;
    if (part.name !== 'max' && part.name !== 'min') return [];
    return values.flatMap((a, index) =>
        values.slice(index + 1).map(
            (b): RealFunction =>
                (x) =>
                    a(x) - b(x),
        ),
    );
}

/** Sucht die Nähte einer Eingabe, etwa für x + floor(x)/1000, wo sie im Verlauf untergehen. */
export function seamsOf(expression: Expression, ans: Value | null = null): Seams {
    const moving = partsOf(expression).filter(hasVariable);
    return {
        steps: moving
            .filter(
                (part) =>
                    (part.type === 'call' && STEPS.has(part.name)) ||
                    ((part.type === 'binary' || part.type === 'postfix') &&
                        STEPS.has(part.operator)),
            )
            .map((part) => translate(part, ans)),
        corners: moving.flatMap((part) => cornersOf(part, ans)),
        divisors: moving
            .flatMap((part) =>
                part.type === 'binary' && part.operator === '÷' ? [part.right] : [],
            )
            .filter(hasVariable)
            .map((divisor) => translate(divisor, ans)),
        levels: moving.flatMap((part) => levelsOf(part, ans)),
    };
}

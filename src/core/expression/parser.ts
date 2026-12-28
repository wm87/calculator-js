import { CalculatorError, inputError, shorten, syntaxError } from '../errors.ts';
import {
    isFreeName,
    tokenize,
    tooLong,
    wordAt,
    type AngleLiteral,
    type BinaryOperator,
    type FunctionName,
    type PostfixOperator,
    type Token,
    type Vocabulary,
} from './tokenizer.ts';

/**
 * Gelesener Ausdruck. Er bewahrt Klammern und Schreibweisen, damit Formelsatz und Rechenweg zeigen
 * können, was wirklich eingegeben wurde.
 */
export type Expression =
    | AngleLiteral
    | { readonly type: 'number'; readonly text: string }
    | { readonly type: 'constant'; readonly name: 'e' | 'π' }
    | { readonly type: 'ans' }
    | { readonly type: 'variable'; readonly name: string; readonly word?: CalledWord }
    | { readonly type: 'group'; readonly body: Expression }
    | { readonly type: 'negate'; readonly operand: Expression }
    | {
          readonly type: 'binary';
          readonly operator: BinaryOperator;
          readonly left: Expression;
          readonly right: Expression;
          /**
           * Kurze Schreibweise: fehlendes Malzeichen wie in 2π, Bruchstrich statt ÷ oder
           * hochgestellte Ziffern statt ^
           */
          readonly isCompact: boolean;
      }
    | {
          readonly type: 'postfix';
          readonly operator: PostfixOperator;
          readonly operand: Expression;
      }
    | {
          readonly type: 'call';
          readonly name: FunctionName;
          readonly values: readonly Expression[];
      };

/** Wort direkt vor einer Klammer, in dem Variablen stehen: `foo(2)` oder `mg(h+2)` */
interface CalledWord {
    readonly text: string;
    readonly letters: ReadonlySet<string>;
}

type TokenOf<Type extends Token['type']> = Extract<Token, { readonly type: Type }>;

/** Wie viele Argumente eine Funktion nimmt und wie man mehrere davon schreibt */
interface Signature {
    readonly minimum: number;
    readonly maximum: number;
    readonly example: string;
}

/** Ableitungen wachsen mit jeder Ebene; bei Funktionstermen ist deshalb früher Schluss. */
const MAX_NESTING_DEPTH: Readonly<Record<Vocabulary, number>> = { function: 100, variables: 200 };
/** So viel vom Rest der Eingabe zeigt eine Meldung. */
const EXCERPT_LENGTH = 8;

const UNARY: Signature = { minimum: 1, maximum: 1, example: '' };
const SIGNATURES: Readonly<Partial<Record<FunctionName, Signature>>> = {
    ggT: { minimum: 2, maximum: 2, example: 'ggT(12; 18)' },
    kgV: { minimum: 2, maximum: 2, example: 'kgV(12; 18)' },
    log: { minimum: 1, maximum: 2, example: 'log(8; 2)' },
    max: { minimum: 2, maximum: Infinity, example: 'max(1; 2)' },
    min: { minimum: 2, maximum: Infinity, example: 'min(1; 2)' },
};
const INVERSES: Readonly<Partial<Record<FunctionName, FunctionName>>> = {
    cos: 'acos',
    cosh: 'acosh',
    sin: 'asin',
    sinh: 'asinh',
    tan: 'atan',
    tanh: 'atanh',
};
const WITHOUT_INVERSE: ReadonlySet<FunctionName> = new Set<FunctionName>(['cot', 'csc', 'sec']);

const incomplete = (message = 'Ausdruck unvollständig'): CalculatorError =>
    new CalculatorError('incomplete', message);

const binary = (
    operator: BinaryOperator,
    left: Expression,
    right: Expression,
    isCompact: boolean,
): Expression => ({ type: 'binary', operator, left, right, isCompact });

const negated = (operand: Expression, isNegative = true): Expression =>
    isNegative ? { type: 'negate', operand } : operand;

const exponentOf = ({ digits, isNegative }: TokenOf<'superscript'>): Expression =>
    negated({ type: 'number', text: digits }, isNegative);

/** sin⁻¹, sin^-1 und sin^(−1) meinen die Umkehrfunktion, nicht den Kehrwert. */
function isMinusOne(expression: Expression): boolean {
    if (expression.type === 'group') return isMinusOne(expression.body);
    const { operand } = expression.type === 'negate' ? expression : { operand: null };
    return operand?.type === 'number' && Number(operand.text) === 1;
}

function inverseOf(name: FunctionName, label: string): FunctionName {
    if (WITHOUT_INVERSE.has(name)) throw syntaxError(`arc${name} wird nicht unterstützt`);
    const inverse = INVERSES[name];
    if (inverse === undefined) throw syntaxError(`${shorten(label)}⁻¹ wird nicht unterstützt`);
    return inverse;
}

/**
 * Zu mehreren Variablen direkt vor einer Klammer ihr gemeinsames Wort. Die Kreiszahl gehört nie
 * dazu: In `2πr(r+h)` steht nur r vor der Klammer.
 */
function findCalledWords(source: string, tokens: readonly Token[]): ReadonlyMap<Token, CalledWord> {
    const words = new Map<Token, CalledWord>();
    for (const [index, { type, start }] of tokens.entries()) {
        if (type !== 'paren' || source[start] !== '(') continue;
        const run: Token[] = [];
        let next = start;
        for (let before = index - 1; ; before -= 1) {
            const token = tokens[before];
            const isLetter =
                token?.type === 'variable' || (token?.type === 'constant' && token.name === 'e');
            if (!isLetter || token.end !== next) break;
            run.push(token);
            next = token.start;
        }
        const variables = run.filter((token) => token.type === 'variable');
        if (variables.length < 2) continue;
        const letters = new Set(variables.map(({ name }) => name));
        const text = wordAt(source, next).split('π').at(-1) ?? '';
        for (const token of variables) words.set(token, { text, letters });
    }
    return words;
}

/**
 * Rekursiver Abstieg, von schwacher zu starker Bindung. Alle Modi mit reellen Zahlen lesen so; BIN
 * und CONV haben eine eigene Sprache.
 *
 *     sum      = product (('+' | '-') product)*
 *     product  = signed (('×' | '÷' | 'mod')? signed)*     implizite Multiplikation
 *     signed   = ('+' | '-') signed | choice
 *     choice   = power (('nCr' | 'nPr') power)*
 *     power    = postfix ('^' exponent)?                   rechtsassoziativ
 *     exponent = ('+' | '-') exponent | power
 *     postfix  = operand ('!' | '%' | '°' | hochzahl)*
 *     operand  = zahl | winkel | konstante | ANS | variable | '(' sum ')' | '|' sum '|'
 *              | funktion (hochzahl | '^' '-'? operand)? argument
 *     argument = ('+' | '-') argument | operand | '(' sum ((';' | ',') sum)* ')'
 *
 * Eine Funktion ohne Klammern wirkt nur auf den nächsten Operanden, `sin x²` ist also (sin x)².
 */
class Parser {
    readonly #source: string;
    readonly #tokens: readonly Token[];
    readonly #words: ReadonlyMap<Token, CalledWord>;
    readonly #maximumDepth: number;
    #position = 0;
    #depth = 0;
    /** Offene Betragsstriche; der nächste Strich schließt dann, statt einen Faktor zu beginnen. */
    #openBars = 0;

    constructor(source: string, vocabulary: Vocabulary) {
        this.#source = source;
        this.#tokens = tokenize(source, vocabulary);
        this.#words = findCalledWords(source, this.#tokens);
        this.#maximumDepth = MAX_NESTING_DEPTH[vocabulary];
    }

    parse(): Expression {
        const result = this.#sum();
        const rest = this.#peek();
        if (rest?.type === 'paren') throw syntaxError('Schließende Klammer ohne Gegenstück');
        if (rest !== undefined) throw this.#missingOperator(rest);
        return result;
    }

    #peek(): Token | undefined {
        return this.#tokens[this.#position];
    }

    #take<Type extends Token['type']>(type: Type): TokenOf<Type> | null {
        const token = this.#peek();
        if (token?.type !== type) return null;
        this.#position += 1;
        return token as TokenOf<Type>;
    }

    #takeOperator(...operators: readonly BinaryOperator[]): TokenOf<'operator'> | null {
        const token = this.#peek();
        if (token?.type !== 'operator' || !operators.includes(token.operator)) return null;
        this.#position += 1;
        return token;
    }

    #missing(part: string, { start }: Token): CalculatorError {
        const rest = this.#source.slice(start);
        const excerpt =
            rest.length > EXCERPT_LENGTH ? `${rest.slice(0, EXCERPT_LENGTH)}…` : rest.trimEnd();
        return syntaxError(`${part} fehlt vor „${excerpt}“`);
    }

    /** Nach einem vollständigen Teil steht etwas, das ihn nicht fortsetzt. */
    #missingOperator(token: Token): CalculatorError {
        if (token.type !== 'separator') return this.#missing('Operator', token);
        if (!token.isComma) return syntaxError('Semikolon nur zwischen Argumenten');
        // Nach „1,“ fehlen beim Tippen vielleicht nur die Nachkommastellen.
        return token === this.#tokens.at(-1)
            ? incomplete()
            : syntaxError('Komma nur in Zahlen und zwischen Argumenten');
    }

    #nested<T>(parse: () => T): T {
        this.#depth += 1;
        if (this.#depth > this.#maximumDepth) throw tooLong();
        const value = parse();
        this.#depth -= 1;
        return value;
    }

    #sum(): Expression {
        let left = this.#product();
        for (;;) {
            const token = this.#takeOperator('+', '-');
            if (token === null) return left;
            left = binary(token.operator, left, this.#product(), false);
        }
    }

    #product(): Expression {
        let left = this.#signed();
        for (;;) {
            const token = this.#takeOperator('×', '÷', 'mod');
            if (token !== null) {
                left = binary(token.operator, left, this.#signed(), token.isFraction);
            } else if (this.#startsImplicitFactor()) {
                left = binary('×', left, this.#signed(), true);
            } else return left;
        }
    }

    #startsImplicitFactor(): boolean {
        const token = this.#peek();
        switch (token?.type) {
            case undefined:
            case 'operator':
            case 'postfix':
            case 'separator':
            case 'superscript':
                return false;
            case 'number': {
                const previous = this.#tokens[this.#position - 1];
                if (previous?.type === 'angle') {
                    // 30°15 wäre sonst 30°·15, beim Tippen von 30°15′ sogar mit einem Ergebnis.
                    throw incomplete('Minuten mit ′ und Sekunden mit ″ abschließen');
                }
                // `1 000` ist mehrdeutig und wird abgelehnt, statt still 1 × 000 zu rechnen.
                return previous?.type !== 'number';
            }
            case 'paren':
                return token.value === '(';
            case 'bar':
                return this.#openBars === 0;
            case 'angle':
            case 'ans':
            case 'constant':
            case 'function':
            case 'variable':
                return true;
        }
    }

    /** Beliebig viele Vorzeichen vor einem Teil, der ohne Vorzeichen mit `parse` gelesen wird */
    #withSigns(parse: () => Expression): Expression {
        const token = this.#takeOperator('+', '-');
        if (token === null) return parse();
        const operand = this.#nested(() => this.#withSigns(parse));
        return negated(operand, token.operator === '-');
    }

    #signed(): Expression {
        return this.#withSigns(() => this.#choice());
    }

    #choice(): Expression {
        let left = this.#power();
        for (;;) {
            const token = this.#takeOperator('nCr', 'nPr');
            if (token === null) return left;
            left = binary(token.operator, left, this.#power(), false);
        }
    }

    #power(): Expression {
        const base = this.#postfix();
        if (this.#takeOperator('^') === null) return base;
        const exponent = this.#nested(() => this.#withSigns(() => this.#power()));
        return binary('^', base, exponent, false);
    }

    #postfix(): Expression {
        let operand = this.#operand();
        for (;;) {
            const token = this.#take('postfix') ?? this.#take('superscript');
            if (token === null) return operand;
            operand =
                token.type === 'postfix'
                    ? { type: 'postfix', operator: token.operator, operand }
                    : binary('^', operand, exponentOf(token), true);
        }
    }

    #operand(): Expression {
        const token = this.#peek();
        if (token === undefined) throw incomplete();
        this.#position += 1;
        switch (token.type) {
            case 'angle': {
                const { type, degrees, minutes, seconds } = token;
                return { type, degrees, minutes, seconds };
            }
            case 'number':
                return { type: 'number', text: token.text };
            case 'constant':
                return { type: 'constant', name: token.name };
            case 'ans':
                return { type: 'ans' };
            case 'variable': {
                const word = this.#words.get(token);
                return { type: 'variable', name: token.name, ...(word && { word }) };
            }
            case 'function':
                return this.#nested(() => this.#call(token));
            case 'bar':
                return this.#absolute();
            case 'paren':
                if (token.value === ')') throw this.#missing('Operand', token);
                return { type: 'group', body: this.#body() };
            case 'separator':
                return this.#decimals(token);
            case 'operator':
            case 'postfix':
            case 'superscript':
                throw this.#missing('Operand', token);
        }
    }

    /** Dezimalzahl ohne führende Null; an jeder anderen Stelle ist `,5` das nächste Argument. */
    #decimals(comma: TokenOf<'separator'>): Expression {
        const before = this.#tokens[this.#position - 2];
        const isStart =
            before === undefined ||
            before.type === 'operator' ||
            before.type === 'paren' ||
            before.type === 'bar' ||
            (before.type === 'separator' && !before.isComma);
        const next = this.#peek();
        const isNext = isStart && comma.isComma && next?.start === comma.end;
        const hasNoPoint = (text: string): boolean => /^\d+(?:E|$)/.test(text);
        this.#position += 1;
        if (isNext && next.type === 'number' && hasNoPoint(next.text)) {
            return { type: 'number', text: `.${next.text}` };
        }
        if (isNext && next.type === 'angle' && hasNoPoint(next.degrees)) {
            const { type, degrees, minutes, seconds } = next;
            return { type, degrees: `0.${degrees}`, minutes, seconds };
        }
        throw this.#missing('Operand', comma);
    }

    #absolute(): Expression {
        this.#openBars += 1;
        const body = this.#nested(() => this.#sum());
        const end = this.#peek();
        if (end === undefined) throw incomplete();
        if (end.type === 'paren') throw this.#missing('Betragsstrich', end);
        if (end.type !== 'bar') throw this.#missingOperator(end);
        this.#openBars -= 1;
        this.#position += 1;
        return { type: 'call', name: 'abs', values: [body] };
    }

    #call({ name, base, start, end }: TokenOf<'function'>): Expression {
        const label = this.#source.slice(start, end);
        const token = this.#take('superscript');
        const exponent = token === null ? this.#functionExponent() : exponentOf(token);
        const isInverse = exponent !== null && isMinusOne(exponent);
        const called = isInverse ? inverseOf(name, label) : name;
        const values = this.#arguments(called, label, base !== null);
        const call: Expression = {
            type: 'call',
            name: called,
            values: base === null ? values : [...values, { type: 'number', text: base }],
        };
        if (exponent === null || isInverse) return call;
        return binary('^', call, exponent, token !== null);
    }

    /** Exponent zwischen Name und Argument wie in sin^2(x); er gilt für den Funktionswert. */
    #functionExponent(): Expression | null {
        if (this.#takeOperator('^') === null) return null;
        const isNegative = this.#takeOperator('-') !== null;
        return negated(
            this.#nested(() => this.#operand()),
            isNegative,
        );
    }

    #arguments(name: FunctionName, label: string, hasBase: boolean): Expression[] {
        const signature = hasBase ? UNARY : (SIGNATURES[name] ?? UNARY);
        const token = this.#peek();
        const start = this.#position + 1;
        const isListed = token?.type === 'paren' && token.value === '(';
        const isSigned = token?.type === 'operator' && '+-'.includes(token.operator);
        // Hinter log2 gehört das Zeichen eher zu log(2) + 1 als zum Argument.
        if (isSigned && hasBase && /\d$/.test(label)) {
            throw syntaxError(`Das Argument fehlt: ${shorten(label)}(…)`);
        }
        const values = isListed ? this.#list(signature) : [this.#plainArgument()];
        const { minimum, maximum, example } = signature;
        if (values.length < minimum) {
            const inside = this.#tokens.slice(start, this.#position);
            // Aus max(1,2) ist eine einzige Zahl geworden.
            const isSwallowed = inside.some((part) => part.type === 'number' && part.hasComma);
            if (isSwallowed) throw useSemicolon(example);
        }
        if (values.length < minimum || values.length > maximum) {
            throw syntaxError(describeCount(shorten(label), signature));
        }
        return values;
    }

    /** Ohne Klammern gilt eine Funktion nur für den nächsten Operanden: √16+9 = 13 */
    #plainArgument(): Expression {
        return this.#withSigns(() => this.#operand());
    }

    /** Liest nach der öffnenden Klammer einen einzelnen Ausdruck samt schließender Klammer. */
    #body(): Expression {
        const [body, separator] = this.#item();
        if (separator !== null) throw this.#missingOperator(separator);
        return body;
    }

    /** Liest ab der öffnenden Klammer alle Argumente bis einschließlich der schließenden. */
    #list({ maximum, example }: Signature): Expression[] {
        this.#position += 1;
        const values: Expression[] = [];
        for (;;) {
            const [value, separator] = this.#item();
            values.push(value);
            if (separator === null) return values;
            // In max(1,2,3) wäre das erste Komma ein Dezimalkomma und das zweite ein Trennzeichen.
            if (separator.isBetweenDigits && maximum > 1) throw useSemicolon(example);
        }
    }

    /** Ein Ausdruck in Klammern mit dem Trennzeichen dahinter; `null` steht für die Klammer zu. */
    #item(): readonly [Expression, TokenOf<'separator'> | null] {
        const bars = this.#openBars;
        this.#openBars = 0;
        const value = this.#nested(() => this.#sum());
        this.#openBars = bars;
        const token = this.#peek();
        if (token === undefined) throw incomplete();
        this.#position += 1;
        if (token.type === 'separator') return [value, token];
        if (token.type === 'paren' && token.value === ')') return [value, null];
        throw this.#missingOperator(token);
    }
}

const useSemicolon = (example: string): CalculatorError =>
    syntaxError(`Argumente mit Semikolon trennen: ${example}`);

function describeCount(label: string, { minimum, maximum, example }: Signature): string {
    if (maximum === 1) return `${label} nimmt nur ein Argument`;
    if (minimum === 1) return `${label} nimmt höchstens ${maximum} Argumente`;
    if (maximum > minimum) return `${label} braucht mindestens ${minimum} Argumente`;
    return `${label} braucht zwei Zahlen: ${example}`;
}

export function parseExpression(source: string, vocabulary: Vocabulary = 'variables'): Expression {
    return new Parser(source, vocabulary).parse();
}

export interface FunctionTerm {
    /** Eingabe ohne vorangestelltes `f(x) =` */
    readonly source: string;
    readonly expression: Expression;
}

const NAME_PATTERN = /^\s*(?:(\p{L}[\p{L}\d_₀-₉]*)[′″‴]?\s*\(\s*x\s*\)|y)\s*=(?!=)/iu;

/** Liest einen Funktionsterm in x, auch mit einem Namen davor: `f(x) = …`, `gewinn(x) = …`, `y = …` */
export function parseFunctionTerm(input: string): FunctionTerm {
    const match = NAME_PATTERN.exec(input);
    const isNamed = match !== null && isFreeName(match[1] ?? 'y');
    const source = (isNamed ? input.slice(match[0].length) : input).trim();
    if (source.includes('=')) {
        throw inputError('Gleichungen löst STD; hier steht ein Term in x');
    }
    return { source, expression: parseExpression(source, 'function') };
}

export function childrenOf(expression: Expression): readonly Expression[] {
    switch (expression.type) {
        case 'group':
            return [expression.body];
        case 'negate':
        case 'postfix':
            return [expression.operand];
        case 'binary':
            return [expression.left, expression.right];
        case 'call':
            return expression.values;
        case 'angle':
        case 'ans':
        case 'constant':
        case 'number':
        case 'variable':
            return [];
    }
}

/** Der Ausdruck und alle Teile darin, von außen nach innen und von links nach rechts */
export const partsOf = (expression: Expression): readonly Expression[] => [
    expression,
    ...childrenOf(expression).flatMap(partsOf),
];

export const hasVariable = (expression: Expression): boolean =>
    expression.type === 'variable' || childrenOf(expression).some(hasVariable);

/** Namen der Variablen in der Reihenfolge ihres Auftretens */
export const variablesOf = (expression: Expression): string[] => [
    ...new Set(partsOf(expression).flatMap((part) => (part.type === 'variable' ? part.name : []))),
];

/**
 * Wort, das wohl als Funktionsname gemeint war, wie in `foo(2)`. Fehlt nur der Wert eines einzigen
 * Buchstabens, ist es eher ein Produkt.
 */
export function unknownFunctionIn(
    expression: Expression,
    known: ReadonlySet<string> | ReadonlyMap<string, unknown> = new Set(),
): string | null {
    for (const part of partsOf(expression)) {
        if (part.type !== 'variable' || part.word === undefined) continue;
        const { text, letters } = part.word;
        if ([...letters].filter((name) => !known.has(name)).length > 1) return text;
    }
    return null;
}

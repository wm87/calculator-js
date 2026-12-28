import { spend, withBudget } from '../budget.ts';
import { CalculatorError, shorten } from '../errors.ts';
import {
    absolute,
    add,
    bitLength,
    divide,
    greatestCommonDivisor,
    integerRoot,
    leastCommonMultiple,
    multiply,
    negate,
    rational,
    squareRoot,
    ZERO,
    type Rational,
} from '../exact/rational.ts';
import type { Answer } from './answer.ts';
import { isRounded, RoundedArithmetic, type Quantity } from './approximation.ts';
import { INPUT_BASES, baseNameOf, type InputBase } from './bases.ts';
import { writeRounded } from './inspect.ts';
import {
    abbreviate,
    abbreviateExpression,
    equate,
    format as formatValue,
    writeDecimal,
} from './positional.ts';
import {
    FUNCTIONS,
    canContinue,
    incomplete,
    MAX_EXACT_BITS,
    OPERATORS,
    syntaxError,
    tokenize,
    tooLarge,
    type FunctionName,
    type Literal,
    type Operator,
    type Token,
} from './tokenize.ts';
import {
    countOnes,
    fromGray,
    leadingZeros,
    nameOf,
    rangeOf,
    reverseBits,
    rotateLeft,
    swapBytes,
    toGray,
    toPattern,
    trailingZeros,
    wrap,
    type WordFormat,
} from './word.ts';

export interface RadixOptions {
    readonly base: InputBase;
    readonly format: WordFormat;
    readonly ans?: Answer | null;
}

/** Ergebnis einer Operation, das nicht in das Wort passt */
export interface Overflow {
    readonly operation: string;
    readonly exact: bigint;
}

export interface RadixResult extends Answer {
    /** Der Ausdruck, wie er verstanden wurde, mit vollständigen Präfixen */
    readonly text: string;
    /** Die erste Operation, deren Ergebnis abgeschnitten wurde */
    readonly overflow: Overflow | null;
    /** Wo der Ausdruck etwas anderes bedeutet, als man erwarten könnte */
    readonly notes: readonly string[];
}

const MAX_NESTING_DEPTH = 100;
/** Eine Viertelsekunde; so lange rechnet erst eine Kette von Brüchen mit Tausenden Ziffern. */
const MAX_STEPS = 250_000;

/** Wo BIN anders rechnet, als man es aus Mathematik oder STD kennt, sagt das Ergebnis es dazu. */
const NOTES = {
    remainder: 'Rest mit dem Vorzeichen des Dividenden wie in C, anders als in STD',
    root: 'ganzzahlige Wurzel',
    zeroPower: '0⁰ gilt hier als 1 wie in Programmiersprachen',
} as const;

/** `Überlauf: 127 + 1 = 128 passt nicht in int8` */
export function describeOverflow({ operation, exact }: Overflow, format: WordFormat): string {
    const wanted = writeDecimal(rational(exact));
    const sum =
        operation === wanted ? wanted : `${abbreviateExpression(operation)} ${equate(wanted)}`;
    return `Überlauf: ${sum} passt nicht in ${nameOf(format)}`;
}

/** In fester Breite zählt jedes Bit; von einer gerundeten Zahl steht das letzte nicht fest. */
export const roundedInWord = (name: string, width: number): CalculatorError =>
    new CalculatorError(
        'domain',
        `${name} ist gerundet; ${width} Bit brauchen eine genaue ganze Zahl`,
    );

const notWhole = (purpose: string): CalculatorError =>
    new CalculatorError('domain', `Nur ganze Zahlen für ${purpose} erlaubt`);
/** Ob eine gerundete Zahl ganz ist, steht nicht fest, und ihre letzten Ziffern sind Zufall. */
const notKnownWhole = (purpose: string): CalculatorError =>
    new CalculatorError(
        'domain',
        `Nur genaue ganze Zahlen für ${purpose} erlaubt; ANS ist gerundet`,
    );
const divisionByZero = (): CalculatorError => new CalculatorError('domain', 'Division durch null');
/** Wofür `DIV` und `MOD` ganze Zahlen brauchen */
const DIVISION = 'DIV und MOD';

/** Teuer ist nur das Kürzen. Die Faktoren sind gemessen; bei langen Zahlen zählt das Quadrat. */
function spendOnReduction(...values: readonly bigint[]): void {
    const length = values.reduce((total, value) => total + bitLength(value), 0);
    spend(Math.ceil(length / 12 + (length / 400) ** 2));
}

/** Zwischenergebnis mit seiner Schreibweise und deren Bindungsstärke */
interface Part {
    readonly value: Quantity;
    readonly text: string;
    readonly level: number;
}

const UNARY_LEVEL = 7;
const POWER_LEVEL = 8;
/** Mit hochgestelltem Exponenten */
const RAISED_LEVEL = 9;
const ATOM_LEVEL = 10;

class Evaluator {
    readonly #tokens: readonly Token[];
    readonly #format: WordFormat;
    readonly #ans: Answer | null;
    /** Rechnet weiter, sobald ein gerundetes ANS eingegangen ist */
    readonly #rounded: RoundedArithmetic | null;
    /** Durch Weitertippen kann ein fehlendes Rechenzeichen noch entbehrlich werden. */
    readonly #isOpenEnded: boolean;
    #position = 0;
    #depth = 0;
    #overflow: Overflow | null = null;
    readonly #notes = new Set<string>();

    constructor(source: string, { base, format, ans = null }: RadixOptions) {
        this.#tokens = tokenize(source, base);
        this.#format = format;
        this.#ans = ans;
        this.#rounded = ans?.error == null ? null : new RoundedArithmetic(ans.value, ans.error);
        this.#isOpenEnded = canContinue(source, base);
    }

    /** Leere Eingaben ergeben `null`. */
    evaluate(): RadixResult | null {
        if (this.#tokens.length === 0) return null;
        try {
            return this.#evaluate();
        } catch (error) {
            const overflow = this.#overflow;
            const isAffected = error instanceof CalculatorError && error.code === 'domain';
            if (overflow === null || !isAffected) throw error;
            // Der Fehler spricht dann über den abgeschnittenen Wert, der nirgends sonst steht.
            const wrapped = writeDecimal(rational(wrap(overflow.exact, this.#format)));
            const cause = `${describeOverflow(overflow, this.#format)} und zählt als ${wrapped}`;
            throw new CalculatorError('domain', `${cause}. ${error.message}`);
        }
    }

    #evaluate(): RadixResult {
        const { value, text } = this.#binary(1);
        const rest = this.#tokens[this.#position];
        if (rest?.type === 'symbol' && rest.symbol === ')') {
            throw syntaxError('Schließende Klammer ohne Gegenstück');
        }
        if (rest?.type === 'symbol' && rest.symbol === ',') {
            throw syntaxError('Komma nur zwischen Argumenten; Dezimalstellen folgen einem Punkt');
        }
        if (rest !== undefined) throw this.#missingOperator();
        const answer = isRounded(value)
            ? this.#arithmetic().toAnswer(value)
            : { value, error: null };
        return { ...answer, text, overflow: this.#overflow, notes: [...this.#notes] };
    }

    /** Am Ende der Eingabe ist die Zahl ohne Rechenzeichen davor vielleicht noch nicht fertig. */
    #missingOperator(): CalculatorError {
        const token = this.#tokens[this.#position];
        if (token?.type === 'unfinished' && token.canFollowOperand) return token.error;
        const isLast = this.#position === this.#tokens.length - 1;
        const code = isLast && this.#isOpenEnded ? 'incomplete' : 'syntax';
        return new CalculatorError(code, 'Operator fehlt');
    }

    /** Gerundete Zahlen gibt es nur, wenn schon ANS gerundet ist. */
    #arithmetic(): RoundedArithmetic {
        if (this.#rounded === null) throw new Error('Gerundete Zahl ohne gerundetes ANS');
        return this.#rounded;
    }

    #take(symbol: string): boolean {
        const token = this.#tokens[this.#position];
        if (token?.type !== 'symbol' || token.symbol !== symbol) return false;
        this.#position += 1;
        return true;
    }

    #nested<T>(parse: () => T): T {
        this.#depth += 1;
        if (this.#depth > MAX_NESTING_DEPTH) throw syntaxError('Ausdruck zu tief verschachtelt');
        const result = parse();
        this.#depth -= 1;
        return result;
    }

    #wrapText({ text, level }: Part, minimum: number): string {
        return level < minimum ? `(${text})` : text;
    }

    /** Zweistellige Operatoren ab der angegebenen Bindungsstärke, alle linksassoziativ */
    #binary(minimum: number): Part {
        let left = this.#unary();
        for (;;) {
            const token = this.#tokens[this.#position];
            if (token?.type !== 'operator') return left;
            const { level } = OPERATORS[token.operator];
            if (level < minimum) return left;
            this.#position += 1;
            const right = this.#binary(level + 1);
            const symbol = this.#symbolOf(token.operator, left.value, right.value);
            const text = `${this.#wrapText(left, level)} ${symbol} ${this.#wrapText(right, level + 1)}`;
            left = {
                value: this.#apply(token.operator, left.value, right.value, text),
                text,
                level,
            };
        }
    }

    /** Feste Breiten kennen keine Brüche. Geht eine Teilung nicht auf, heißt sie deshalb DIV. */
    #symbolOf(operator: Operator, a: Quantity, b: Quantity): string {
        const isCut =
            operator === 'DIV' &&
            this.#format.width !== null &&
            !isRounded(a) &&
            !isRounded(b) &&
            b.n !== 0n &&
            a.n % b.n !== 0n;
        return OPERATORS[isCut ? 'IDIV' : operator].symbol;
    }

    #unary(): Part {
        const token = this.#tokens[this.#position];
        if (token?.type === 'operator' && (token.operator === 'SUB' || token.operator === 'ADD')) {
            this.#position += 1;
            const literal = token.operator === 'SUB' ? this.#negativeLiteral() : null;
            if (literal !== null) return literal;
            const inner = this.#nested(() => this.#unary());
            if (token.operator === 'ADD') return inner;
            // Ohne Klammern hieße −(0x80) in 8 Bit −128, denn dort gehört das Minus zur Zahl.
            const isPattern =
                !isRounded(inner.value) && inner.value.n < 0n && inner.text.startsWith('0');
            const isAmbiguous = isPattern || inner.text.startsWith('−');
            const text = `−${isAmbiguous ? `(${inner.text})` : this.#wrapText(inner, UNARY_LEVEL)}`;
            const value = isRounded(inner.value)
                ? this.#arithmetic().negate(inner.value)
                : this.#store(negate(inner.value), text);
            return { value, text, level: UNARY_LEVEL };
        }
        if (this.#take('~')) {
            const inner = this.#nested(() => this.#unary());
            const text = `NOT ${this.#wrapText(inner, UNARY_LEVEL)}`;
            const value = ~this.#integer(inner.value, 'NOT');
            return { value: rational(wrap(value, this.#format)), text, level: UNARY_LEVEL };
        }
        return this.#power();
    }

    /** −128 ist in 8 Bit darstellbar, 128 nicht: Minus und Zahl gehören zusammen. */
    #negativeLiteral(): Part | null {
        const token = this.#tokens[this.#position];
        const next = this.#tokens[this.#position + 1];
        const isRaised =
            next?.type === 'superscript' || (next?.type === 'symbol' && next.symbol === '**');
        if (token?.type !== 'number' || isRaised) return null;
        this.#position += 1;
        const text = `−${this.#accept(token)}`;
        const value = this.#store(negate(this.#magnitudeOf(token)), text);
        return { value, text, level: UNARY_LEVEL };
    }

    /** Muster wie 0xFF stehen auch hinter einem Minus für −1; nur 0x80 ist dort der Betrag 128. */
    #magnitudeOf({ value, radix }: Literal): Rational {
        const { width, isSigned } = this.#format;
        if (radix === 10 || width === null || !isSigned) return value;
        const isPattern = value.n > rangeOf(width, true).max + 1n;
        return isPattern ? rational(wrap(value.n, this.#format)) : value;
    }

    /** `**` bindet stärker als ein Minus davor und ist rechtsassoziativ. */
    #power(): Part {
        const base = this.#raised();
        if (!this.#take('**')) return base;
        const exponent = this.#nested(() => this.#unary());
        const text = `${this.#wrapText(base, RAISED_LEVEL)}**${this.#wrapText(exponent, POWER_LEVEL)}`;
        const count = this.#integer(exponent.value, 'Potenzen');
        return { value: this.#raise(base.value, count, text), text, level: POWER_LEVEL };
    }

    /** Ein hochgestellter Exponent gehört zu seinem Operanden: 2²**3 = (2²)**3. */
    #raised(): Part {
        const base = this.#operand();
        const token = this.#tokens[this.#position];
        if (token?.type !== 'superscript') return base;
        this.#position += 1;
        const text = `${this.#wrapText(base, ATOM_LEVEL)}${token.text}`;
        return { value: this.#raise(base.value, token.value, text), text, level: RAISED_LEVEL };
    }

    #raise(base: Quantity, count: bigint, text: string): Quantity {
        if (isRounded(base)) return this.#arithmetic().power(base, count);
        const { n, d } = base;
        // So viele Stellen kommen mindestens je Faktor hinzu; 0, 1 und −1 wachsen nie.
        const growth = BigInt(Math.max(bitLength(n), bitLength(d)) - 1);
        const size = absolute(count);
        if (size * growth > MAX_EXACT_BITS) throw tooLarge();
        if (count < 0n && n === 0n) throw divisionByZero();
        if (count === 0n && n === 0n) this.#notes.add(NOTES.zeroPower);
        const [top, bottom] = count < 0n ? [d ** size, n ** size] : [n ** size, d ** size];
        if (bottom !== 1n) spendOnReduction(top, bottom);
        return this.#store(rational(top, bottom), text);
    }

    #operand(): Part {
        const token = this.#tokens[this.#position];
        if (token === undefined) throw incomplete();
        this.#position += 1;
        const atom = (value: Quantity, text: string): Part => ({ value, text, level: ATOM_LEVEL });
        switch (token.type) {
            case 'number': {
                const text = this.#accept(token);
                return atom(this.#literal(token, text), text);
            }
            case 'function': {
                const parts = this.#nested(() => this.#arguments(token.name));
                const values = parts.map(({ value }) => value);
                const list = parts.map(({ text }) => text).join('; ');
                const text = `${token.name.toLowerCase()}(${list})`;
                if (token.name === 'SQRT') return this.#root(values[0] ?? ZERO, text);
                return atom(this.#call(token.name, values, text), text);
            }
            case 'symbol':
                if (token.symbol === '(') {
                    const inner = this.#nested(() => this.#binary(1));
                    this.#close();
                    return inner;
                }
                if (token.symbol === 'ANS') {
                    return atom(this.#readAns(), 'ANS');
                }
                throw syntaxError('Operand fehlt');
            case 'operator':
            case 'superscript':
                throw syntaxError('Operand fehlt');
            case 'unfinished':
                throw token.canBeOperand ? token.error : syntaxError('Operand fehlt');
        }
    }

    #readAns(): Quantity {
        if (this.#ans === null) {
            throw new CalculatorError('ans-unavailable', 'ANS ist noch nicht verfügbar');
        }
        if (this.#ans.error === null) return this.#store(this.#ans.value, 'ANS');
        const { width } = this.#format;
        if (width !== null) throw roundedInWord(`ANS ≈ ${writeRounded(this.#ans)}`, width);
        return this.#arithmetic().ans;
    }

    #close(): void {
        if (this.#take(')')) return;
        if (this.#position >= this.#tokens.length) throw incomplete();
        throw this.#missingOperator();
    }

    #arguments(name: FunctionName): Part[] {
        // √9 kommt ohne Klammern aus.
        if (!this.#take('(')) return [this.#unary()];
        const values = [this.#binary(1)];
        while (this.#take(',')) values.push(this.#binary(1));
        this.#close();
        if (values.length !== FUNCTIONS[name]) {
            const count = FUNCTIONS[name] === 1 ? 'ein Argument' : 'zwei Argumente';
            throw syntaxError(`${name.toLowerCase()} braucht ${count}`);
        }
        return values;
    }

    /** Prüft eine eingegebene Zahl und gibt sie so zurück, wie sie verstanden wurde. */
    #accept({ value, radix, misleading }: Literal): string {
        const digits = abbreviate(formatValue(value, radix));
        const text = `${INPUT_BASES[baseNameOf(radix)].prefix}${digits}`;
        const quoted = shorten(text);
        if (misleading !== null) {
            this.#notes.add(`${shorten(misleading)} gilt in HEX als ${quoted}`);
        }
        const { width } = this.#format;
        if (width === null) return text;
        const whole = this.#integer(value, `die Breite ${width} Bit`);
        if (whole > rangeOf(width, false).max) {
            throw new CalculatorError('overflow', `${quoted} passt nicht in ${width} Bit`);
        }
        return text;
    }

    /**
     * Wert einer eingegebenen Zahl. Hexadezimale, oktale und binäre Zahlen dürfen das ganze Wort
     * füllen und gelten als Bitmuster; Dezimalzahlen außerhalb des Wertebereichs sind ein Überlauf.
     */
    #literal({ value, radix }: Literal, text: string): Rational {
        const isPattern = radix !== 10 && this.#format.width !== null;
        return isPattern ? rational(wrap(value.n, this.#format)) : this.#store(value, text);
    }

    #integer(value: Quantity, purpose: string): bigint {
        if (isRounded(value)) throw notKnownWhole(purpose);
        if (value.d !== 1n) throw notWhole(purpose);
        return value.n;
    }

    /**
     * Schneidet auf das Wort ab und merkt sich den ersten Überlauf. Ohne feste Breite begrenzt nur
     * der Rechenaufwand die Größe.
     */
    #store(exact: Rational, operation: string): Rational {
        if (this.#format.width === null) {
            const length = Math.max(bitLength(exact.n), bitLength(exact.d));
            if (length - 1 > MAX_EXACT_BITS) throw tooLarge();
            return exact;
        }
        const whole = this.#integer(exact, `die Breite ${this.#format.width} Bit`);
        const wrapped = wrap(whole, this.#format);
        if (wrapped !== whole) this.#overflow ??= { operation, exact: whole };
        return rational(wrapped);
    }

    /** Rechnet mit mindestens einer gerundeten Zahl. */
    #approximate(operator: Operator, a: Quantity, b: Quantity): Quantity {
        const arithmetic = this.#arithmetic();
        switch (operator) {
            case 'ADD':
                return arithmetic.add(a, b);
            case 'SUB':
                return arithmetic.add(a, isRounded(b) ? arithmetic.negate(b) : negate(b));
            case 'MUL':
                return arithmetic.multiply(a, b);
            case 'DIV':
                if (!isRounded(b) && b.n === 0n) throw divisionByZero();
                return arithmetic.divide(a, b);
            default: {
                const isDivision = operator === 'IDIV' || operator === 'MOD';
                const purpose = isDivision ? DIVISION : OPERATORS[operator].symbol;
                throw notKnownWhole(purpose);
            }
        }
    }

    #apply(operator: Operator, a: Quantity, b: Quantity, text: string): Quantity {
        if (isRounded(a) || isRounded(b)) return this.#approximate(operator, a, b);
        if (operator === 'DIV' || a.d !== 1n || b.d !== 1n) spendOnReduction(a.n, a.d, b.n, b.d);
        switch (operator) {
            case 'ADD':
                return this.#store(add(a, b), text);
            case 'SUB':
                return this.#store(add(a, negate(b)), text);
            case 'MUL':
                return this.#store(multiply(a, b), text);
            case 'DIV':
            case 'IDIV':
            case 'MOD': {
                if (b.n === 0n) throw divisionByZero();
                if (operator === 'DIV' && this.#format.width === null) {
                    return this.#store(divide(a, b), text);
                }
                // Wie in C wird zur Null hin gerundet, der Rest hat das Vorzeichen des Dividenden.
                const [x, y] = [this.#integer(a, DIVISION), this.#integer(b, DIVISION)];
                if (operator !== 'MOD') return this.#store(rational(x / y), text);
                const rest = x % y;
                if (rest !== 0n && rest < 0n !== y < 0n) this.#notes.add(NOTES.remainder);
                return this.#store(rational(rest), text);
            }
            default:
                return this.#bitwise(operator, a, b, text);
        }
    }

    #bitwise(
        operator: Exclude<Operator, 'ADD' | 'DIV' | 'IDIV' | 'MOD' | 'MUL' | 'SUB'>,
        left: Rational,
        right: Rational,
        text: string,
    ): Rational {
        const { symbol } = OPERATORS[operator];
        const [a, b] = [this.#integer(left, symbol), this.#integer(right, symbol)];
        const fit = (value: bigint): Rational => rational(wrap(value, this.#format));
        switch (operator) {
            case 'AND':
                return fit(a & b);
            case 'NAND':
                return fit(~(a & b));
            case 'OR':
                return fit(a | b);
            case 'NOR':
                return fit(~(a | b));
            case 'XOR':
                return fit(a ^ b);
            case 'XNOR':
                return fit(~(a ^ b));
            case 'SHL':
                return this.#store(rational(this.#shiftLeft(a, b)), text);
            case 'SHR':
                return fit(a >> this.#shiftCount(b));
            case 'LSR': {
                const { width } = this.#format;
                if (width === null) {
                    throw new CalculatorError('domain', '>>> braucht eine feste Wortbreite');
                }
                return fit(toPattern(a, width) >> this.#shiftCount(b));
            }
        }
    }

    #shiftCount(count: bigint): bigint {
        if (count < 0n) throw new CalculatorError('domain', 'Schiebeweite darf nicht negativ sein');
        return count;
    }

    #shiftLeft(value: bigint, count: bigint): bigint {
        if (this.#shiftCount(count) > MAX_EXACT_BITS && value !== 0n) throw tooLarge();
        return value === 0n ? 0n : value << count;
    }

    #width(name: string): number {
        const { width } = this.#format;
        if (width === null) {
            throw new CalculatorError('domain', `${name} braucht eine feste Wortbreite`);
        }
        return width;
    }

    /** Exakte Wurzel. Ist sie irrational, steht bei ganzen Zahlen sichtbar abgerundet ⌊sqrt(2)⌋. */
    #root(value: Quantity, text: string): Part {
        if (isRounded(value)) {
            throw new CalculatorError('domain', 'Wurzel nur aus genauen Zahlen; ANS ist gerundet');
        }
        if (value.n < 0n) throw new CalculatorError('domain', 'Wurzel aus einer negativen Zahl');
        const exact = squareRoot(value);
        if (exact !== null) return { value: exact, text, level: ATOM_LEVEL };
        if (value.d !== 1n) {
            throw new CalculatorError(
                'domain',
                'Wurzel ist irrational; abgerundet wird nur bei ganzen Zahlen',
            );
        }
        this.#notes.add(NOTES.root);
        return { value: rational(integerRoot(value.n)), text: `⌊${text}⌋`, level: ATOM_LEVEL };
    }

    #call(
        function_: Exclude<FunctionName, 'SQRT'>,
        values: readonly Quantity[],
        text: string,
    ): Rational {
        const name = function_.toLowerCase();
        const [x = 0n, y = 0n] = values.map((value) => this.#integer(value, name));
        const fit = (value: bigint | number): Rational =>
            rational(wrap(BigInt(value), this.#format));
        const pattern = (): bigint => toPattern(x, this.#width(name));
        switch (function_) {
            case 'ABS':
                return this.#store(rational(absolute(x)), text);
            case 'BSWAP':
                return fit(swapBytes(pattern(), this.#width(name)));
            case 'CLZ':
                return fit(leadingZeros(pattern(), this.#width(name)));
            case 'CTZ':
                return fit(trailingZeros(pattern(), this.#width(name)));
            case 'GCD':
                spendOnReduction(x, y);
                return this.#store(rational(greatestCommonDivisor(x, y)), text);
            case 'LCM':
                if (x === 0n || y === 0n) return fit(0);
                spendOnReduction(x, y);
                return this.#store(rational(absolute(leastCommonMultiple(x, y))), text);
            case 'GRAY':
                return fit(toGray(this.#natural(x, name)));
            case 'UNGRAY':
                return fit(fromGray(this.#natural(x, name)));
            case 'MAX':
                return fit(x > y ? x : y);
            case 'MIN':
                return fit(x < y ? x : y);
            case 'POPCNT':
                return fit(countOnes(this.#natural(x, name)));
            case 'REV':
                return fit(reverseBits(pattern(), this.#width(name)));
            case 'ROL':
                return fit(rotateLeft(pattern(), this.#width(name), y));
            case 'ROR':
                return fit(rotateLeft(pattern(), this.#width(name), -y));
        }
    }

    /** Bitmuster; ohne feste Breite haben negative Zahlen unendlich viele Einsen. */
    #natural(value: bigint, name: string): bigint {
        const { width } = this.#format;
        if (width !== null) return toPattern(value, width);
        if (value < 0n) {
            throw new CalculatorError(
                'domain',
                `${name} braucht für negative Zahlen eine Wortbreite`,
            );
        }
        return value;
    }
}

/** Wertet einen Ausdruck aus. Leere Eingaben ergeben `null`. */
export const evaluateRadix = (source: string, options: RadixOptions): RadixResult | null =>
    withBudget(
        MAX_STEPS,
        () => new Evaluator(source, options).evaluate(),
        () => {
            throw new CalculatorError('overflow', 'Ausdruck zu aufwendig');
        },
    );

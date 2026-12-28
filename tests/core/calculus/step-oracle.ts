/**
 * Unabhängiger Auswerter für die Zeilen eines Rechenwegs. Er liest die Textform und rechnet in
 * Gleitkommazahlen, ohne die Computeralgebra zu benutzen: Eine Zeile `∫ f dx = …` stimmt, wenn die
 * Ableitung der rechten Seite den Integranden links ergibt.
 */

type Node =
    | { readonly type: 'call'; readonly name: string; readonly argument: Node }
    | { readonly type: 'integral'; readonly body: Node; readonly variable: string }
    | { readonly type: 'name'; readonly name: string }
    | { readonly type: 'number'; readonly value: number }
    | { readonly type: 'power'; readonly base: Node; readonly exponent: Node }
    | { readonly type: 'product'; readonly factors: readonly Node[] }
    | { readonly type: 'reciprocal'; readonly argument: Node }
    | { readonly type: 'sum'; readonly terms: readonly Node[] };

type Values = Readonly<Record<string, number>>;

const gauss = (f: (t: number) => number, from: number, to: number): number => {
    // Zusammengesetzte Regel mit drei Stützstellen; genügt für die glatten Integranden unten.
    const count = 400;
    const h = (to - from) / count;
    const offset = Math.sqrt(0.6) / 2;
    let total = 0;
    for (let index = 0; index < count; index += 1) {
        const middle = from + (index + 0.5) * h;
        total += 8 * f(middle) + 5 * (f(middle - offset * h) + f(middle + offset * h));
    }
    return (total * h) / 18;
};

const EULER = 0.5772156649015329;
/** Integralfunktionen aus ihrer Definition */
const SPECIAL: Readonly<Record<string, (x: number) => number>> = {
    C: (x) => gauss((t) => Math.cos((Math.PI * t * t) / 2), 0, x),
    S: (x) => gauss((t) => Math.sin((Math.PI * t * t) / 2), 0, x),
    Ci: (x) =>
        x > 0
            ? EULER + Math.log(x) + gauss((t) => (t === 0 ? 0 : (Math.cos(t) - 1) / t), 0, x)
            : NaN,
    Ei: (x) =>
        EULER + Math.log(Math.abs(x)) + gauss((t) => (t === 0 ? 1 : Math.expm1(t) / t), 0, x),
    Si: (x) => gauss((t) => (t === 0 ? 1 : Math.sin(t) / t), 0, x),
    erf: (x) => (2 / Math.sqrt(Math.PI)) * gauss((t) => Math.exp(-t * t), 0, x),
    erfi: (x) => (2 / Math.sqrt(Math.PI)) * gauss((t) => Math.exp(t * t), 0, x),
};
const FUNCTIONS: Readonly<Record<string, (x: number) => number>> = {
    ...SPECIAL,
    abs: Math.abs,
    arccos: Math.acos,
    arcsin: Math.asin,
    arctan: Math.atan,
    cos: Math.cos,
    cosh: Math.cosh,
    ln: (x) => (x > 0 ? Math.log(x) : NaN),
    sin: Math.sin,
    sinh: Math.sinh,
    tan: Math.tan,
    tanh: Math.tanh,
    '√': Math.sqrt,
};
const FUNCTION_NAMES = Object.keys(FUNCTIONS).sort((a, b) => b.length - a.length);
const TOKEN = new RegExp(
    `∫ | d[a-z]\\d*(?![a-zA-Zé(])|\\d+(?:\\.\\d+)?|${FUNCTION_NAMES.join('|')}|[a-zA-Zπγ]\\d*|[-−+·/^()|]`,
    'gu',
);

const isMinus = (token: string | undefined): boolean => token === '−' || token === '-';

class Reader {
    readonly #tokens: readonly string[];
    #position = 0;

    constructor(source: string) {
        this.#tokens = source.match(TOKEN) ?? [];
        const [read, given] = [this.#tokens.join(''), source].map((part) => part.replace(/ /g, ''));
        if (read !== given) throw new Error(`Nicht lesbar: ${source}`);
    }

    read(): Node {
        const result = this.#sum();
        if (this.#position < this.#tokens.length) {
            throw new Error(`Unerwartet: ${this.#tokens.slice(this.#position).join(' ')}`);
        }
        return result;
    }

    #next(): string | undefined {
        return this.#tokens[this.#position];
    }

    #take(expected?: string): string {
        const token = this.#next();
        if (token === undefined || (expected !== undefined && token !== expected)) {
            throw new Error(`Erwartet ${expected ?? 'Zeichen'}, gefunden ${token ?? 'Ende'}`);
        }
        this.#position += 1;
        return token;
    }

    #sum(): Node {
        const terms: Node[] = [];
        let sign = 1;
        if (isMinus(this.#next())) {
            this.#take();
            sign = -1;
        }
        for (;;) {
            const factors = this.#product();
            terms.push({
                type: 'product',
                factors: sign < 0 ? [{ type: 'number', value: -1 }, ...factors] : factors,
            });
            const token = this.#next();
            if (token !== '+' && !isMinus(token)) return { type: 'sum', terms };
            this.#take();
            sign = token === '+' ? 1 : -1;
        }
    }

    #product(): Node[] {
        const factors = [this.#power()];
        for (;;) {
            const token = this.#next();
            if (token !== '·' && token !== '/') return factors;
            this.#take();
            const factor = this.#power();
            factors.push(token === '·' ? factor : { type: 'reciprocal', argument: factor });
        }
    }

    #power(): Node {
        const base = this.#primary();
        if (this.#next() !== '^') return base;
        this.#take();
        const exponent = this.#primary();
        // sin(x)^2 ist (sin x)²
        return { type: 'power', base, exponent };
    }

    #primary(): Node {
        const token = this.#take();
        if (token === '∫ ') {
            const body: Node = { type: 'product', factors: this.#signedProduct() };
            const end = this.#take();
            if (!end.startsWith(' d')) throw new Error(`Integral ohne Ende: ${end}`);
            return { type: 'integral', body, variable: end.slice(2) };
        }
        if (token === '(') {
            const inner = this.#sum();
            this.#take(')');
            return inner;
        }
        if (token === '|') {
            const argument = this.#sum();
            this.#take('|');
            return { type: 'call', name: 'abs', argument };
        }
        if (/^\d/.test(token)) return { type: 'number', value: Number(token) };
        if (token in FUNCTIONS) return { type: 'call', name: token, argument: this.#primary() };
        return { type: 'name', name: token };
    }

    /** Der Integrand darf mit einem Minus beginnen: ∫ −sin(x) dx */
    #signedProduct(): Node[] {
        if (!isMinus(this.#next())) return this.#product();
        this.#take();
        return [{ type: 'number', value: -1 }, ...this.#product()];
    }
}

const CONSTANTS: Values = { e: Math.E, π: Math.PI, γ: EULER };

/** Größter Summand der laufenden Auswertung; so groß wie seine letzte Stelle kann der Fehler sein. */
let magnitude = 0;

function evaluate(node: Node, values: Values): number {
    switch (node.type) {
        case 'number':
            return node.value;
        case 'name': {
            const value = values[node.name] ?? CONSTANTS[node.name];
            if (value === undefined) throw new Error(`Unbekannter Name ${node.name}`);
            return value;
        }
        case 'sum':
            return node.terms.reduce((total, term) => {
                const value = evaluate(term, values);
                if (Number.isFinite(value)) magnitude = Math.max(magnitude, Math.abs(value));
                return total + value;
            }, 0);
        case 'product':
            return node.factors.reduce((result, factor) => result * evaluate(factor, values), 1);
        case 'reciprocal':
            return 1 / evaluate(node.argument, values);
        case 'power':
            return evaluate(node.base, values) ** evaluate(node.exponent, values);
        case 'call':
            return FUNCTIONS[node.name]?.(evaluate(node.argument, values)) ?? Number.NaN;
        case 'integral':
            throw new Error('Ein Integral hat hier keinen Wert');
    }
}

const stepAt = (x: number): number => 4e-4 * Math.max(0.05, Math.min(1, Math.abs(x)));

/** Ableitung über Differenzen vierter Ordnung */
function slopeOf(f: (x: number) => number, x: number): number {
    const h = stepAt(x);
    return (8 * (f(x + h) - f(x - h)) - (f(x + 2 * h) - f(x - 2 * h))) / (12 * h);
}

function hasIntegral(node: Node): boolean {
    switch (node.type) {
        case 'integral':
            return true;
        case 'sum':
            return node.terms.some(hasIntegral);
        case 'product':
            return node.factors.some(hasIntegral);
        default:
            return false;
    }
}

/** `u = g(x)` */
interface Assignment {
    readonly name: string;
    readonly value: Node;
}

/** Ableitung der rechten Seite; Integrale werden durch ihren Integranden ersetzt. */
function differentiateAt(
    node: Node,
    name: string,
    x: number,
    assignment: Assignment | null,
): number {
    if (!hasIntegral(node)) return slopeOf((t) => evaluate(node, { [name]: t }), x);
    switch (node.type) {
        case 'sum':
            return node.terms.reduce(
                (total, term) => total + differentiateAt(term, name, x, assignment),
                0,
            );
        case 'product': {
            // Vorfaktoren eines Integrals müssen in der Umgebung konstant sein.
            const outside = node.factors.filter((factor) => !hasIntegral(factor));
            const inside = node.factors.filter(hasIntegral);
            const [integral] = inside;
            if (integral === undefined || inside.length > 1)
                throw new Error('Produkt von Integralen');
            const scale: Node = { type: 'product', factors: outside };
            const drift = slopeOf((t) => evaluate(scale, { [name]: t }), x);
            if (Math.abs(drift) > 1e-6) return Number.NaN;
            return evaluate(scale, { [name]: x }) * differentiateAt(integral, name, x, assignment);
        }
        case 'integral': {
            if (node.variable === name) return evaluate(node.body, { [name]: x });
            if (node.variable !== assignment?.name) {
                throw new Error(`Variable ${node.variable} ohne Zuweisung`);
            }
            const inner = (t: number): number => evaluate(assignment.value, { [name]: t });
            return evaluate(node.body, { [node.variable]: inner(x) }) * slopeOf(inner, x);
        }
        default:
            throw new Error('Integral an unerwarteter Stelle');
    }
}

const SAMPLES = [-4.31, -2.73, -1.62, -0.83, -0.37, 0.29, 0.61, 0.87, 1.37, 1.91, 2.83, 4.57];

export interface Line {
    /** Integral auf der linken Seite, ohne Leerraum am Rand */
    readonly left: string;
    readonly right: string;
    /** Alle Integrale der rechten Seite */
    readonly announced: readonly string[];
}

/** Teilt `∫ f dx = …` an der ersten Gleichheit. */
export function splitLine(source: string): Line {
    const index = source.indexOf(' = ');
    const [left, right] = [source.slice(0, index), source.slice(index + 3)];
    const [formula = ''] = right.split('  mit  ');
    return { left, right, announced: formula.match(/∫ .*? d[a-z]\d*(?![a-zA-Zé(])/gu) ?? [] };
}

/**
 * Stellen, an denen die Zeile nicht stimmt. `null`, wenn keine Stelle auswertbar war; das ist
 * ebenfalls ein Fehler.
 */
export function findErrors(source: string): readonly string[] | null {
    const { left, right } = splitLine(source.replace(/ \+ C$/, ''));
    const [formula = '', condition] = right.split('  mit  ');
    const parts = /^g′ = (.*), {2}g = (.*)$/u.exec(condition ?? '');
    const [integral] = /^∫ .* d[a-z]\d*$/u.exec(left) ?? [];
    if (integral === undefined) throw new Error(`Keine Integralzeile: ${source}`);
    const variable = /d([a-z]\d*)$/u.exec(left)?.[1] ?? 'x';
    const assignment = condition === undefined || parts !== null ? null : readAssignment(condition);
    // Bei partieller Integration stehen g′ und g daneben und müssen zusammenpassen.
    const claims = [[left, formula]];
    if (parts !== null) claims.push([`∫ (${parts[1] ?? ''}) d${variable}`, parts[2] ?? '']);
    const checks = claims.map((sides) => sides.map((side) => new Reader(side).read()));
    const errors: string[] = [];
    for (const [leftNode, rightNode] of checks) {
        if (leftNode === undefined || rightNode === undefined) return null;
        let checked = 0;
        for (const x of SAMPLES) {
            magnitude = 0;
            const expected = differentiateAt(leftNode, variable, x, null);
            const actual = differentiateAt(rightNode, variable, x, assignment);
            if (!Number.isFinite(expected) || !Number.isFinite(actual)) continue;
            checked += 1;
            const rounding = (8 * Number.EPSILON * magnitude) / stepAt(x);
            const tolerance = 1e-5 * Math.max(1e-3, Math.abs(expected)) + rounding;
            if (Math.abs(actual - expected) > tolerance) {
                errors.push(`${variable} = ${x}: ${expected} statt ${actual}`);
            }
        }
        if (checked === 0) return null;
    }
    return errors;
}

function readAssignment(source: string): Assignment {
    const [name = '', value = ''] = source.split(' = ');
    return { name, value: new Reader(value).read() };
}

/** Wert eines Terms in x, geschrieben wie im Rechenweg */
export function valueAt(source: string, x: number): number {
    return evaluate(new Reader(source).read(), { x });
}

/** Bestimmtes Integral mit derselben zusammengesetzten Regel, für glatte Integranden */
export function integrate(source: string, from: number, to: number): number {
    const node = new Reader(source).read();
    const count = 40;
    let total = 0;
    for (let index = 0; index < count; index += 1) {
        const [left, right] = [index, index + 1].map((k) => from + ((to - from) * k) / count);
        total += gauss((x) => evaluate(node, { x }), left ?? from, right ?? to);
    }
    return total;
}

/** Liest `π/2`, `(2·π)`, `∞` oder `(π^(−))`; das Zeichen am Ende nennt die Seite des Grenzwerts. */
function readBound(source: string): { readonly value: number; readonly side: -1 | 0 | 1 } {
    const plain = source.replace(/^\((.*)\)$/u, '$1');
    if (plain.endsWith('∞')) return { value: plain === '∞' ? 1e7 : -1e7, side: 0 };
    const [, point = plain, sign] = /^(.*)\^\(([+−])\)$/u.exec(plain) ?? [];
    const side = sign === undefined ? 0 : sign === '+' ? 1 : -1;
    return { value: evaluate(new Reader(point).read(), {}), side };
}

/** Bis zur schließenden Klammer oder ein einzelnes Zeichen */
function takeGroup(source: string): readonly [group: string, rest: string] {
    if (!source.startsWith('(')) {
        const [plain = ''] = /^[^ ^]+/u.exec(source) ?? [];
        return [plain, source.slice(plain.length)];
    }
    let depth = 0;
    for (let index = 0; index < source.length; index += 1) {
        if (source[index] === '(') depth += 1;
        if (source[index] === ')') depth -= 1;
        if (depth === 0) return [source.slice(0, index + 1), source.slice(index + 1)];
    }
    throw new Error(`Klammer fehlt: ${source}`);
}

/**
 * Wert von `[F]_a^b + [F]_c^d` aus dem Hauptsatz. Jede Grenze wird aus dem Inneren des Intervalls
 * angenähert, weil F dort nur einen Grenzwert haben muss.
 */
export function evaluateBrackets(source: string): number {
    let rest = source;
    let total = 0;
    while (rest !== '') {
        const end = rest.indexOf(']_');
        const body = new Reader(rest.slice(rest.indexOf('[') + 1, end)).read();
        const [lower, afterLower] = takeGroup(rest.slice(end + 2));
        const [upper, afterUpper] = takeGroup(afterLower.slice(1));
        const [a, b] = [readBound(lower), readBound(upper)];
        const direction = a.value < b.value ? 1 : -1;
        const near = ({ value }: { readonly value: number }, sign: number): number =>
            evaluate(body, { x: value + sign * 1e-9 * Math.max(1, Math.abs(value)) });
        // Der Grenzwert muss von der Seite kommen, von der die Schreibweise spricht.
        if (a.side === -direction || b.side === direction) throw new Error('Falsche Seite');
        total += near(b, -direction) - near(a, direction);
        rest = afterUpper;
    }
    return total;
}

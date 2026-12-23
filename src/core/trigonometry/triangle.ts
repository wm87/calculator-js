import {
    operator,
    parentheses,
    row,
    subscript,
    superscript,
    symbol,
    type Notation,
} from '../calculus/notation.ts';
import { costOf } from '../calculus/simplify.ts';
import {
    call,
    HALF,
    integer,
    isNumber,
    isZero,
    PI,
    power,
    product,
    quotient,
    squareRoot,
    subtermsOf,
    subtract,
    sum,
    TWO,
    type Term,
} from '../calculus/term.ts';
import type { Value } from '../calculus/value.ts';
import { CalculatorError } from '../errors.ts';
import type { AngleUnit } from '../expression/evaluator.ts';
import { withExact } from '../standard/exact.ts';
import { chain as equals, present } from '../standard/result.ts';
import type { CalculationStep } from '../standard/steps.ts';
import { convertAngle, writeAngle } from './angle.ts';

export const SIDES = ['a', 'b', 'c'] as const;
export const ANGLES = ['α', 'β', 'γ'] as const;
export type Side = (typeof SIDES)[number];
export type Angle = (typeof ANGLES)[number];
export type Part = Angle | Side;
export type Given = ReadonlyMap<Part, Value>;

export interface Triangle {
    readonly sides: Readonly<Record<Side, Value>>;
    /** Im gewählten Winkelmaß */
    readonly angles: Readonly<Record<Angle, Value>>;
    readonly perimeter: Value;
    readonly area: Value;
    readonly heights: Readonly<Record<Side, Value>>;
    readonly inradius: Value;
    readonly circumradius: Value;
    /** Etwa „rechtwinklig bei γ, gleichschenklig“ */
    readonly kind: string;
    readonly steps: readonly CalculationStep[];
}

export interface TriangleResult {
    /** Kongruenzsatz, nach dem das Dreieck bestimmt ist */
    readonly theorem: string;
    /** Bei zwei Seiten und einem nicht eingeschlossenen Winkel manchmal zwei Lösungen */
    readonly triangles: readonly Triangle[];
}

type Index = 0 | 1 | 2;

const NUMERIC_ZERO = 1e-9;
/** Längere exakte Werte bremsen die folgenden Schritte und sind kaum lesbar. */
const MAX_COST = 26;
const OTHERS: readonly (readonly [Index, Index])[] = [
    [1, 2],
    [2, 0],
    [0, 1],
];

const inputError = (message: string): CalculatorError => new CalculatorError('input', message);
const impossible = (message: string): CalculatorError => new CalculatorError('domain', message);

/** Rechnet mit Zahlen und, solange alle Werte exakt bekannt sind, zugleich mit Termen. */
function derive(
    inputs: readonly Value[],
    compute: (...values: readonly number[]) => number,
    build: (...terms: readonly Term[]) => Term,
): Value {
    const value = compute(...inputs.map((input) => input.value));
    const terms = inputs.flatMap(({ exact }) => (exact === null ? [] : [exact]));
    if (terms.length < inputs.length) return { value, exact: null };
    const result = withExact(value, () => build(...terms));
    const isShort = result.exact !== null && costOf(result.exact) <= MAX_COST;
    return isShort ? result : { value, exact: null };
}

const square = (term: Term): Term => power(term, TWO);
const HALF_TURN: Value = { value: Math.PI, exact: PI };

/** Seite gegenüber dem eingeschlossenen Winkel: c² = a² + b² − 2ab·cos γ */
const cosineLawSide = (a: Value, b: Value, gamma: Value): Value =>
    derive(
        [a, b, gamma],
        (x = 0, y = 0, angle = 0) => Math.sqrt(x * x + y * y - 2 * x * y * Math.cos(angle)),
        (x = TWO, y = TWO, angle = TWO) =>
            squareRoot(subtract(sum(square(x), square(y)), product(TWO, x, y, call('cos', angle)))),
    );

/** Winkel gegenüber der Seite a aus allen drei Seiten */
const cosineLawAngle = (a: Value, b: Value, c: Value): Value =>
    derive(
        [a, b, c],
        (x = 0, y = 0, z = 0) =>
            Math.acos(Math.min(1, Math.max(-1, (y * y + z * z - x * x) / (2 * y * z)))),
        (x = TWO, y = TWO, z = TWO) =>
            call(
                'acos',
                quotient(subtract(sum(square(y), square(z)), square(x)), product(TWO, y, z)),
            ),
    );

/** Seite aus dem Sinussatz: a/sin α = b/sin β */
const sineLawSide = (b: Value, alpha: Value, beta: Value): Value =>
    derive(
        [b, alpha, beta],
        (y = 0, first = 0, second = 0) => (y * Math.sin(first)) / Math.sin(second),
        (y = TWO, first = TWO, second = TWO) =>
            quotient(product(y, call('sin', first)), call('sin', second)),
    );

/** Ein ausgerechneter Winkel wie 90° oder π/5, nicht nur arccos(4/5) */
const isResolved = ({ exact }: Value): boolean =>
    exact !== null && subtermsOf(exact).every(({ type }) => type !== 'function');

const thirdAngle = (alpha: Value, beta: Value): Value =>
    derive(
        [HALF_TURN, alpha, beta],
        (half = 0, x = 0, y = 0) => half - x - y,
        (half = PI, x = TWO, y = TWO) => subtract(subtract(half, x), y),
    );

// --- Formeln -------------------------------------------------------------------------------------

const squared = (base: Notation): Notation => superscript(base, { type: 'number', text: '2' });
const times = operator('·');
const fraction = (numerator: Notation, denominator: Notation): Notation => ({
    type: 'fraction',
    numerator,
    denominator,
});
const functionOf = (name: string, argument: Notation): Notation =>
    row({ type: 'function', name }, parentheses(argument));

/** Baut ein Dreieck aus seinen Seiten; bekannte Winkel (im Bogenmaß) bleiben unverändert. */
class Construction {
    readonly #unit: AngleUnit;
    readonly #sides: (Value | null)[];
    readonly #angles: (Value | null)[];
    readonly #steps: CalculationStep[] = [];

    constructor(
        sides: readonly (Value | null)[],
        angles: readonly (Value | null)[],
        unit: AngleUnit,
    ) {
        this.#sides = [...sides];
        this.#angles = [...angles];
        this.#unit = unit;
    }

    #side(index: Index): Value {
        const side = this.#sides[index];
        if (side === null || side === undefined) throw new Error('Seite fehlt noch');
        return side;
    }

    #angle(index: Index): Value {
        const angle = this.#angles[index];
        if (angle === null || angle === undefined) throw new Error('Winkel fehlt noch');
        return angle;
    }

    #write(angle: Value): Notation {
        return writeAngle(convertAngle(angle, 'RAD', this.#unit), this.#unit);
    }

    #add(rule: string, ...parts: readonly Notation[]): void {
        this.#steps.push({ rule, formula: equals(...parts) });
    }

    setSide(index: Index, value: Value): void {
        this.#sides[index] = value;
    }

    setAngle(index: Index, value: Value): void {
        this.#angles[index] = value;
    }

    /** Winkel in Notation, etwa für eigene Schritte */
    writeAngle(angle: Value): Notation {
        return this.#write(angle);
    }

    /** Kosinussatz, wenn alle Seiten bekannt sind; er trifft besondere Winkel exakt. */
    #angleFromSides(index: Index): Value | null {
        const [i, j] = OTHERS[index] ?? [0, 1];
        const [a, b, c] = [this.#sides[index], this.#sides[i], this.#sides[j]];
        if (a == null || b == null || c == null) return null;
        return cosineLawAngle(a, b, c);
    }

    /** Dritte Seite aus zwei Seiten und dem Winkel dazwischen */
    completeSide(index: Index): void {
        const [i, j] = OTHERS[index] ?? [0, 1];
        const side = cosineLawSide(this.#side(i), this.#side(j), this.#angle(index));
        this.#sides[index] = side;
        const [a, b] = [symbol(SIDES[i]), symbol(SIDES[j])];
        this.#add(
            `Kosinussatz für ${SIDES[index]}`,
            squared(symbol(SIDES[index])),
            row(
                squared(a),
                operator(' + '),
                squared(b),
                operator(' − '),
                { type: 'number', text: '2' },
                a,
                b,
                times,
                functionOf('cos', symbol(ANGLES[index])),
            ),
        );
        this.#add('Wurzel ziehen', symbol(SIDES[index]), present(side).main);
    }

    completeAngle(index: Index): void {
        if (this.#angles[index] !== null) return;
        const [i, j] = OTHERS[index] ?? [0, 1];
        const known = [this.#angles[i], this.#angles[j]];
        const [first, second] = known;
        if (first !== null && first !== undefined && second !== null && second !== undefined) {
            const direct = this.#angleFromSides(index);
            const angle =
                direct !== null && isResolved(direct) ? direct : thirdAngle(first, second);
            this.#angles[index] = angle;
            this.#add(
                `Winkelsumme für ${ANGLES[index]}`,
                symbol(ANGLES[index]),
                row(
                    this.#write(HALF_TURN),
                    operator(' − '),
                    symbol(ANGLES[i]),
                    operator(' − '),
                    symbol(ANGLES[j]),
                ),
                this.#write(angle),
            );
            return;
        }
        const angle = cosineLawAngle(this.#side(index), this.#side(i), this.#side(j));
        this.#angles[index] = angle;
        const [a, b, c] = [index, i, j].map((k) => symbol(SIDES[k]));
        if (a === undefined || b === undefined || c === undefined) return;
        this.#add(
            `Kosinussatz für ${ANGLES[index]}`,
            functionOf('cos', symbol(ANGLES[index])),
            fraction(
                row(squared(b), operator(' + '), squared(c), operator(' − '), squared(a)),
                row({ type: 'number', text: '2' }, b, c),
            ),
        );
        this.#add('Umkehrfunktion anwenden', symbol(ANGLES[index]), this.#write(angle));
    }

    /** Seite `index` aus der bekannten Seite `from` und den gegenüberliegenden Winkeln */
    completeBySines(index: Index, from: Index, known: Value | null = null): void {
        if (this.#sides[index] !== null && known === null) return;
        const side = known ?? sineLawSide(this.#side(from), this.#angle(index), this.#angle(from));
        this.#sides[index] = side;
        this.#add(
            `Sinussatz für ${SIDES[index]}`,
            symbol(SIDES[index]),
            fraction(
                row(symbol(SIDES[from]), times, functionOf('sin', symbol(ANGLES[index]))),
                functionOf('sin', symbol(ANGLES[from])),
            ),
            present(side).main,
        );
    }

    explain(step: CalculationStep): void {
        this.#steps.push(step);
    }

    build(): Triangle {
        const [a, b, c] = [this.#side(0), this.#side(1), this.#side(2)];
        const radians = [this.#angle(0), this.#angle(1), this.#angle(2)] as const;
        const perimeter = derive(
            [a, b, c],
            (x = 0, y = 0, z = 0) => x + y + z,
            (...terms) => sum(...terms),
        );
        const area = areaOf(a, b, c);
        this.#add(
            'Fläche nach Heron, s ist der halbe Umfang',
            symbol('F'),
            {
                type: 'root',
                index: 2,
                radicand: row(
                    symbol('s'),
                    ...SIDES.map((side) =>
                        parentheses(row(symbol('s'), operator(' − '), symbol(side))),
                    ),
                ),
            },
            present(area).main,
        );
        const heightOn = (side: Value): Value =>
            derive(
                [area, side],
                (surface = 0, length = 1) => (2 * surface) / length,
                (surface = TWO, length = TWO) => quotient(product(TWO, surface), length),
            );
        const inUnit = (angle: Value): Value => convertAngle(angle, 'RAD', this.#unit);
        return {
            sides: { a, b, c },
            angles: { α: inUnit(radians[0]), β: inUnit(radians[1]), γ: inUnit(radians[2]) },
            perimeter,
            area,
            heights: { a: heightOn(a), b: heightOn(b), c: heightOn(c) },
            inradius: derive(
                [area, perimeter],
                (surface = 0, length = 1) => (2 * surface) / length,
                (surface = TWO, length = TWO) => quotient(product(TWO, surface), length),
            ),
            circumradius: derive(
                [a, b, c, area],
                (x = 0, y = 0, z = 0, surface = 1) => (x * y * z) / (4 * surface),
                (x = TWO, y = TWO, z = TWO, surface = TWO) =>
                    quotient(product(x, y, z), product(integer(4), surface)),
            ),
            kind: classify([a, b, c]),
            steps: this.#steps,
        };
    }
}

/** Fläche nach Heron, ohne den halben Umfang als Zwischenwert: 16·F² = 4a²b² − (a² + b² − c²)² */
function areaOf(a: Value, b: Value, c: Value): Value {
    return derive(
        [a, b, c],
        (x = 0, y = 0, z = 0) => {
            // Nach Kahan der Größe nach geordnet; so bleiben auch sehr flache Dreiecke genau.
            const [p = 0, q = 0, r = 0] = [x, y, z].sort((m, n) => n - m);
            return Math.sqrt((p + (q + r)) * (r - (p - q)) * (r + (p - q)) * (p + (q - r))) / 4;
        },
        (x = TWO, y = TWO, z = TWO) => {
            const mixed = subtract(sum(square(x), square(y)), square(z));
            const radicand = subtract(product(integer(4), square(x), square(y)), square(mixed));
            return quotient(squareRoot(radicand), integer(4));
        },
    );
}

const isSame = (a: Value, b: Value): boolean =>
    Math.abs(a.value - b.value) <= NUMERIC_ZERO * Math.max(a.value, b.value);

function classify(sides: readonly [Value, Value, Value]): string {
    const lengths = sides.map(({ value }) => value);
    const largest = lengths.indexOf(Math.max(...lengths)) as Index;
    const [i, j] = OTHERS[largest] ?? [0, 1];
    const difference = derive(
        [sides[i], sides[j], sides[largest]],
        (x = 0, y = 0, z = 0) => (x * x + y * y - z * z) / (z * z),
        (x = TWO, y = TWO, z = TWO) =>
            quotient(subtract(sum(square(x), square(y)), square(z)), square(z)),
    );
    const isRight =
        difference.exact !== null && isNumber(difference.exact)
            ? isZero(difference.exact)
            : Math.abs(difference.value) < NUMERIC_ZERO;
    const [a, b, c] = sides;
    const pairs = [isSame(a, b), isSame(b, c), isSame(a, c)].filter(Boolean).length;
    if (pairs === 3) return 'gleichseitig';
    const shape = isRight
        ? `rechtwinklig bei ${ANGLES[largest]}`
        : difference.value < 0
          ? `stumpfwinklig bei ${ANGLES[largest]}`
          : 'spitzwinklig';
    return pairs > 0 ? `${shape}, gleichschenklig` : shape;
}

// --- Kongruenzsätze ------------------------------------------------------------------------------

function requirePositive(given: Given): void {
    for (const [part, { value }] of given) {
        if (!(value > 0) || !Number.isFinite(value)) {
            throw inputError(`${part} muss größer als 0 sein`);
        }
    }
}

/** Der Winkel an der längsten Seite kommt zuerst: Dort zeigt sich, ob er 90° hat. */
function complete(construction: Construction, sides: readonly (Value | null)[] = []): Triangle {
    const order = ([0, 1, 2] as const).toSorted(
        (i, j) => (sides[j]?.value ?? 0) - (sides[i]?.value ?? 0),
    );
    for (const index of order) construction.completeAngle(index);
    return construction.build();
}

/** Zwei Seiten und ein Gegenwinkel: b/sin β = a/sin α hat für β bis zu zwei Lösungen. */
function solveAmbiguous(
    sides: readonly (Value | null)[],
    angles: readonly (Value | null)[],
    unit: AngleUnit,
    opposite: Index,
    other: Index,
): Triangle[] {
    const [a, b, alpha] = [sides[opposite], sides[other], angles[opposite]];
    if (a == null || b == null || alpha == null) throw new Error('Angaben fehlen');
    const third = (3 - opposite - other) as Index;
    // a² = b² + x² − 2bx·cos α ist eine quadratische Gleichung für die dritte Seite x.
    const root = derive(
        [a, b, alpha],
        (x = 0, y = 0, angle = 0) => x * x - (y * Math.sin(angle)) ** 2,
        (x = TWO, y = TWO, angle = TWO) =>
            subtract(square(x), square(product(y, call('sin', angle)))),
    );
    const isTouching = Math.abs(root.value) <= NUMERIC_ZERO * a.value * a.value;
    if (root.value < 0 && !isTouching) {
        throw impossible(
            `Kein Dreieck möglich: ${SIDES[opposite]} ist zu kurz für ${ANGLES[opposite]} und ${SIDES[other]}`,
        );
    }
    const candidates = (isTouching ? [0] : [1, -1]).map((sign) =>
        derive(
            [b, alpha, root],
            (y = 0, angle = 0, radicand = 0) =>
                y * Math.cos(angle) + sign * Math.sqrt(Math.max(0, radicand)),
            (y = TWO, angle = TWO, radicand = TWO) =>
                sum(product(y, call('cos', angle)), product(integer(sign), power(radicand, HALF))),
        ),
    );
    const lengths = candidates.filter(({ value }) => value > NUMERIC_ZERO * b.value);
    if (lengths.length === 0) {
        throw impossible(
            `Kein Dreieck möglich: Zu ${ANGLES[opposite]} gehört hier die längste Seite`,
        );
    }
    return lengths.map((length, index) => {
        const construction = new Construction(sides, angles, unit);
        const sine = derive(
            [a, b, alpha],
            (x = 1, y = 0, angle = 0) => (y * Math.sin(angle)) / x,
            (x = TWO, y = TWO, angle = TWO) => quotient(product(y, call('sin', angle)), x),
        );
        const angleName =
            lengths.length > 1
                ? subscript(symbol(ANGLES[other]), { type: 'number', text: String(index + 1) })
                : symbol(ANGLES[other]);
        construction.explain({
            rule: `Sinussatz für ${ANGLES[other]}`,
            formula: equals(
                functionOf('sin', symbol(ANGLES[other])),
                fraction(
                    row(symbol(SIDES[other]), times, functionOf('sin', symbol(ANGLES[opposite]))),
                    symbol(SIDES[opposite]),
                ),
                present(sine).main,
            ),
        });
        const isAcute = lengths.length === 1 || index === 0;
        const beta = cosineLawAngle(b, length, a);
        const arcsine = functionOf('arcsin', present(sine).main);
        const half = construction.writeAngle(HALF_TURN);
        construction.explain({
            rule: isAcute
                ? 'Umkehrfunktion anwenden'
                : 'Auch der stumpfe Winkel hat diesen Sinus und passt',
            formula: equals(
                angleName,
                isAcute && beta.value <= Math.PI / 2 + NUMERIC_ZERO
                    ? arcsine
                    : row(half, operator(' − '), arcsine),
                construction.writeAngle(beta),
            ),
        });
        construction.setAngle(other, beta);
        construction.completeAngle(third);
        construction.completeBySines(third, opposite, length);
        return construction.build();
    });
}

/** Berechnet ein Dreieck aus genau drei Angaben, darunter mindestens eine Seite. */
export function solveTriangle(given: Given, unit: AngleUnit): TriangleResult {
    if (given.size < 3) {
        const missing = 3 - given.size;
        throw new CalculatorError(
            'incomplete',
            missing === 1 ? 'Noch eine Angabe fehlt' : `Noch ${missing} Angaben fehlen`,
        );
    }
    if (given.size > 3)
        throw inputError('Bitte genau drei Angaben, die übrigen Felder leer lassen');
    requirePositive(given);
    const sides = SIDES.map((name) => given.get(name) ?? null);
    const angles = ANGLES.map((name) => {
        const angle = given.get(name);
        return angle === undefined ? null : convertAngle(angle, unit, 'RAD');
    });
    const indices = [0, 1, 2] as const;
    const knownSides = indices.filter((index) => sides[index] !== null);
    const knownAngles = indices.filter((index) => angles[index] !== null);
    if (knownSides.length === 0) {
        throw inputError('Drei Winkel legen nur die Form fest. Gib mindestens eine Seite an.');
    }
    const total = angles.reduce((result, angle) => result + (angle?.value ?? 0), 0);
    if (total >= Math.PI * (1 - NUMERIC_ZERO)) {
        throw impossible('Die Winkel sind zusammen zu groß für ein Dreieck');
    }
    if (knownSides.length === 3) {
        const lengths = sides.map((side) => side?.value ?? 0);
        const longest = Math.max(...lengths);
        const rest = lengths.reduce((a, b) => a + b, 0) - longest;
        if (rest <= longest * (1 + NUMERIC_ZERO)) {
            throw impossible('Kein Dreieck: Die längste Seite ist zu lang für die beiden anderen');
        }
        return {
            theorem: 'SSS',
            triangles: [complete(new Construction(sides, angles, unit), sides)],
        };
    }
    if (knownSides.length === 1) {
        const [side] = knownSides;
        if (side === undefined) throw new Error('Seite fehlt');
        const construction = new Construction(sides, angles, unit);
        for (const index of indices) construction.completeAngle(index);
        for (const index of indices) construction.completeBySines(index, side);
        const isBetween = !knownAngles.includes(side);
        return { theorem: isBetween ? 'WSW' : 'SWW', triangles: [construction.build()] };
    }
    const [angle] = knownAngles;
    if (angle === undefined) throw new Error('Winkel fehlt');
    if (!knownSides.includes(angle)) {
        const construction = new Construction(sides, angles, unit);
        construction.completeSide(angle);
        return { theorem: 'SWS', triangles: [complete(construction)] };
    }
    const other = knownSides.find((index) => index !== angle) ?? angle;
    return { theorem: 'SSW', triangles: solveAmbiguous(sides, angles, unit, angle, other) };
}

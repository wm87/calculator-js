import {
    operator,
    parentheses,
    row,
    subscript,
    superscript,
    symbol,
    toText,
    type Notation,
} from '../calculus/notation.ts';
import { certainSign, undecidable } from '../calculus/precise.ts';
import { integer, ONE, PI, power, subtermsOf, TWO, type Term } from '../calculus/term.ts';
import type { Value } from '../calculus/value.ts';
import { CalculatorError } from '../errors.ts';
import type { AngleUnit } from '../expression/evaluator.ts';
import { UNIT_ANGLE } from '../standard/formula.ts';
import { chain as equals, present, splitApproximation } from '../standard/result.ts';
import type { CalculationStep } from '../standard/steps.ts';
import { convertAngle, writeAngle, writeAngleWithDecimal, writeWithDecimal } from './angle.ts';
import {
    apply,
    compare,
    compareAngles,
    exactly,
    measure,
    minus,
    outOfRange,
    over,
    plus,
    quantityOf,
    root,
    roughly,
    signOf,
    square,
    times,
    type Measure,
    type Quantity,
    type Sign,
} from './quantity.ts';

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
    /** Rechter Winkel; mit gerundeten Angaben stimmt er nur ungefähr. */
    readonly rightAngle: Angle | null;
    readonly steps: readonly CalculationStep[];
}

export interface TriangleResult {
    /** Kongruenzsatz, nach dem das Dreieck bestimmt ist */
    readonly theorem: string;
    /** Bei zwei Seiten und einem nicht eingeschlossenen Winkel manchmal zwei Lösungen */
    readonly triangles: readonly Triangle[];
}

type Index = 0 | 1 | 2;

/** Angaben in der Reihenfolge a, b, c und α, β, γ */
interface Known {
    readonly sides: readonly (Measure | null)[];
    /** Im Bogenmaß */
    readonly angles: readonly (Measure | null)[];
    /** Im gewählten Maß, so wie sie eingegeben sind */
    readonly shown: readonly (Value | null)[];
    readonly unit: AngleUnit;
    /** Kehrwert der Größenordnung als Zehnerpotenz, damit 3·10¹⁶⁰ so kurz ist wie 3 */
    readonly scale: Term;
}

const INDICES = [0, 1, 2] as const;
const OTHERS: readonly (readonly [Index, Index])[] = [
    [1, 2],
    [2, 0],
    [0, 1],
];
/** Erst ab dieser Größenordnung machen die Nullen eine Zahl lang. */
const MIN_SCALED_EXPONENT = 12;

const inputError = (message: string): CalculatorError => new CalculatorError('input', message);

/** Fehler in einer einzelnen Angabe; die Ansicht kennzeichnet damit ihr Feld. */
export class PartError extends CalculatorError {
    readonly part: Part;
    /** Derselbe Fehler ohne den Namen der Angabe */
    readonly reason: CalculatorError;

    constructor(part: Part, reason: CalculatorError) {
        super(reason.code, `${part}: ${reason.message}`);
        this.part = part;
        this.reason = reason;
    }
}

const impossible = (message: string): CalculatorError => new CalculatorError('domain', message);

// --- Sätze ---------------------------------------------------------------------------------------

const TWICE = exactly(TWO);
const HALF_TURN: Value = { value: Math.PI, exact: PI };
const writeHalfTurn = (unit: AngleUnit): Notation =>
    writeAngle(convertAngle(HALF_TURN, 'RAD', unit), unit);

/** Seite gegenüber dem eingeschlossenen Winkel: c² = a² + b² − 2ab·cos γ */
const cosineLawSide = (a: Quantity, b: Quantity, gamma: Quantity): Quantity =>
    root(minus(plus(square(a), square(b)), times(TWICE, a, b, apply('cos', gamma))));

/** Kosinus des Winkels gegenüber der Seite a */
const cosineOf = (a: Quantity, b: Quantity, c: Quantity): Quantity =>
    over(minus(plus(square(b), square(c)), square(a)), times(TWICE, b, c));

/** Winkel gegenüber der Seite a aus allen drei Seiten */
const cosineLawAngle = (a: Quantity, b: Quantity, c: Quantity): Quantity =>
    apply('acos', cosineOf(a, b, c));

/** Seite aus dem Sinussatz: a/sin α = b/sin β */
const sineLawSide = (b: Quantity, alpha: Quantity, beta: Quantity): Quantity =>
    over(times(b, apply('sin', alpha)), apply('sin', beta));

const thirdAngle = (alpha: Quantity, beta: Quantity): Quantity =>
    minus(minus(exactly(PI), alpha), beta);

/** Fläche nach Heron, ohne den halben Umfang als Zwischenwert: 16·F² = 4a²b² − (a² + b² − c²)² */
function areaOf(a: Quantity, b: Quantity, c: Quantity): Quantity {
    const four = exactly(integer(4));
    const mixed = minus(plus(square(a), square(b)), square(c));
    return over(root(minus(times(four, square(a), square(b)), square(mixed))), four);
}

/** Ein ausgerechneter Winkel wie 90° oder π/5, nicht nur arccos(4/5) */
const isResolved = ({ exact }: Value): boolean =>
    exact !== null && subtermsOf(exact).every(({ type }) => type !== 'function');

// --- Formeln -------------------------------------------------------------------------------------

const squared = (base: Notation): Notation => superscript(base, { type: 'number', text: '2' });
const dot = operator('·');
const fraction = (numerator: Notation, denominator: Notation): Notation => ({
    type: 'fraction',
    numerator,
    denominator,
});
const functionOf = (name: string, argument: Notation): Notation =>
    row({ type: 'function', name }, parentheses(argument));

/** Seite mal Sinus eines Winkels, wie sie im Sinussatz stehen */
const sideTimesSine = (side: Index, angle: Index): Notation =>
    row(symbol(SIDES[side]), dot, functionOf('sin', symbol(ANGLES[angle])));

/** Baut ein Dreieck aus seinen Seiten und Winkeln auf und schreibt den Weg mit. */
class Construction {
    readonly #known: Known;
    readonly #sides: (Measure | null)[];
    readonly #angles: (Measure | null)[];
    readonly #shown: (Value | null)[];
    readonly #steps: CalculationStep[] = [];

    constructor(known: Known) {
        this.#known = known;
        this.#sides = [...known.sides];
        this.#angles = [...known.angles];
        this.#shown = [...known.shown];
    }

    #side(index: Index): Measure {
        const side = this.#sides[index];
        if (side === null || side === undefined) throw new Error('Seite fehlt noch');
        return side;
    }

    #angle(index: Index): Measure {
        const angle = this.#angles[index];
        if (angle === null || angle === undefined) throw new Error('Winkel fehlt noch');
        return angle;
    }

    /** Winkel im gewählten Maß */
    #shownAngle(index: Index): Value {
        const { unit } = this.#known;
        const shown = this.#shown[index] ?? measure(over(this.#angle(index), unitOf(unit)));
        this.#shown[index] = shown;
        return shown;
    }

    /** Länge mit kurzem exaktem Wert; was keine Gleitkommazahl mehr ist, lässt sich nicht zeichnen. */
    #length(quantity: Quantity): Measure {
        const length = measure(quantity, this.#known.scale);
        if (length.value === 0 || !Number.isFinite(length.value)) throw outOfRange();
        return length;
    }

    #add(rule: string, ...parts: readonly Notation[]): void {
        this.#steps.push({ rule, formula: equals(...parts) });
    }

    explain(step: CalculationStep): void {
        this.#steps.push(step);
    }

    writeAngle(index: Index): Notation {
        return writeAngleWithDecimal(this.#shownAngle(index), this.#known.unit);
    }

    setAngle(index: Index, quantity: Quantity): void {
        this.#angles[index] = measure(quantity);
    }

    /** Dritte Seite aus zwei Seiten und dem Winkel dazwischen */
    completeSide(index: Index): void {
        const [i, j] = OTHERS[index] ?? [0, 1];
        const side = this.#length(cosineLawSide(this.#side(i), this.#side(j), this.#angle(index)));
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
                dot,
                functionOf('cos', symbol(ANGLES[index])),
            ),
        );
        this.#add('Wurzel ziehen', symbol(SIDES[index]), writeWithDecimal(side));
    }

    /** Kosinussatz, wenn alle Seiten bekannt sind; er trifft besondere Winkel exakt. */
    #angleFromSides(index: Index): Measure | null {
        const [i, j] = OTHERS[index] ?? [0, 1];
        const [a, b, c] = [this.#sides[index], this.#sides[i], this.#sides[j]];
        if (a == null || b == null || c == null) return null;
        return measure(cosineLawAngle(a, b, c));
    }

    completeAngle(index: Index): void {
        if (this.#angles[index] !== null) return;
        const [i, j] = OTHERS[index] ?? [0, 1];
        const [first, second] = [this.#angles[i], this.#angles[j]];
        const direct = this.#angleFromSides(index);
        if (first != null && second != null) {
            const isDirect = direct !== null && isResolved(direct);
            this.#angles[index] = isDirect ? direct : measure(thirdAngle(first, second));
            this.#add(
                `Winkelsumme für ${ANGLES[index]}`,
                symbol(ANGLES[index]),
                row(
                    writeHalfTurn(this.#known.unit),
                    operator(' − '),
                    symbol(ANGLES[i]),
                    operator(' − '),
                    symbol(ANGLES[j]),
                ),
                this.writeAngle(index),
            );
            return;
        }
        if (direct === null) throw new Error('Seiten fehlen noch');
        this.#angles[index] = direct;
        const [a, b, c] = [symbol(SIDES[index]), symbol(SIDES[i]), symbol(SIDES[j])];
        this.#add(
            `Kosinussatz für ${ANGLES[index]}`,
            functionOf('cos', symbol(ANGLES[index])),
            fraction(
                row(squared(b), operator(' + '), squared(c), operator(' − '), squared(a)),
                row({ type: 'number', text: '2' }, b, c),
            ),
        );
        this.#add('Umkehrfunktion anwenden', symbol(ANGLES[index]), this.writeAngle(index));
    }

    /** Seite `index` aus der bekannten Seite `from` und den gegenüberliegenden Winkeln */
    completeBySines(index: Index, from: Index): void {
        if (this.#sides[index] !== null) return;
        const side = sineLawSide(this.#side(from), this.#angle(index), this.#angle(from));
        this.setSideBySines(index, from, side);
    }

    /** Seite, die schon auf anderem Weg bekannt ist, aber mit dem Sinussatz erklärt wird */
    setSideBySines(index: Index, from: Index, quantity: Quantity): void {
        const side = this.#length(quantity);
        this.#sides[index] = side;
        this.#add(
            `Sinussatz für ${SIDES[index]}`,
            symbol(SIDES[index]),
            fraction(sideTimesSine(from, index), functionOf('sin', symbol(ANGLES[from]))),
            writeWithDecimal(side),
        );
    }

    build(): Triangle {
        const { scale } = this.#known;
        const [a, b, c] = [this.#side(0), this.#side(1), this.#side(2)];
        const perimeter = measure(plus(a, b, c), scale);
        const area = measure(areaOf(a, b, c), power(scale, TWO));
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
            writeWithDecimal(area),
        );
        const twiceArea = times(TWICE, area);
        const heightOn = (side: Quantity): Value => measure(over(twiceArea, side), scale);
        const circumradius = over(times(a, b, c), times(TWICE, twiceArea));
        return {
            sides: { a, b, c },
            angles: { α: this.#shownAngle(0), β: this.#shownAngle(1), γ: this.#shownAngle(2) },
            perimeter,
            area,
            heights: { a: heightOn(a), b: heightOn(b), c: heightOn(c) },
            inradius: measure(over(twiceArea, perimeter), scale),
            circumradius: measure(circumradius, scale),
            ...this.#classify(),
            steps: this.#steps,
        };
    }

    /** Der größte Winkel; sind zwei als Gleitkommazahl gleich, entscheiden ihre Gegenseiten. */
    #largest(): Index {
        return INDICES.reduce((best, index) => {
            const difference = this.#angle(index).value - this.#angle(best).value;
            if (difference !== 0) return difference > 0 ? index : best;
            return compare(this.#side(index), this.#side(best)).sign > 0 ? index : best;
        });
    }

    /** Gleiche Seiten haben gleiche Gegenwinkel; es genügt, eines von beidem zu entscheiden. */
    #compareParts(index: Index, other: Index): Sign {
        const sides = (): Sign => compare(this.#side(index), this.#side(other));
        const angles = (): Sign => compareAngles(this.#angle(index), this.#angle(other));
        const areAnglesExact = [index, other].every((i) => this.#angle(i).exact !== null);
        const [first, second] = areAnglesExact ? [angles, sides] : [sides, angles];
        const comparison = first();
        if (comparison.isProven) return comparison;
        const alternative = second();
        return alternative.isProven ? alternative : comparison;
    }

    /** Positiv für spitze und negativ für stumpfe Winkel */
    #sharpness(index: Index): Sign {
        const angle = this.#angle(index);
        const byAngle = (): Sign => compareAngles(exactly(PI), times(TWICE, angle));
        if (isResolved(angle)) return byAngle();
        const [i, j] = OTHERS[index] ?? [0, 1];
        const cosine = signOf(cosineOf(this.#side(index), this.#side(i), this.#side(j)));
        if (cosine.isProven || cosine.isRounded) return cosine;
        return byAngle();
    }

    #classify(): Pick<Triangle, 'kind' | 'rightAngle'> {
        const equal = OTHERS.map((pair) => ({ pair, ...this.#compareParts(...pair) })).filter(
            (comparison) => comparison.sign === 0,
        );
        const nearly = equal.every(({ isProven }) => isProven) ? '' : 'ungefähr ';
        if (equal.length === 3) return { kind: `${nearly}gleichseitig`, rightAngle: null };
        const largest = this.#largest();
        const name = ANGLES[largest];
        // Zwei gleiche Winkel sind immer spitz, auch wenn sie sich kaum noch von 90° unterscheiden.
        const isBaseAngle = equal.some((same) => same.isProven && same.pair.includes(largest));
        const acute = { sign: 1, isProven: true } as const;
        const { sign, isProven } = isBaseAngle ? acute : this.#sharpness(largest);
        const shape =
            sign > 0
                ? 'spitzwinklig'
                : sign < 0
                  ? `stumpfwinklig bei ${name}`
                  : `${isProven ? '' : 'ungefähr '}rechtwinklig bei ${name}`;
        return {
            kind: equal.length > 0 ? `${shape}, ${nearly}gleichschenklig` : shape,
            rightAngle: sign === 0 ? name : null,
        };
    }
}

// --- Kongruenzsätze ------------------------------------------------------------------------------

const unitOf = (unit: AngleUnit): Quantity => exactly(UNIT_ANGLE[unit]);

/** Der Rest muss positiv sein, sonst gibt es kein Dreieck oder es bleibt offen. */
function requireRoom({ sign, isProven, isRounded }: Sign, message: string): void {
    if (sign > 0) return;
    if (isProven) throw impossible(message);
    throw new CalculatorError(
        'undecided',
        isRounded
            ? 'Die gerundeten Angaben sind für dieses Dreieck zu ungenau'
            : 'Ob es dieses Dreieck gibt, lässt sich nicht entscheiden',
    );
}

function requirePositive(part: Part, { value, exact }: Value): void {
    const sign = exact === null ? Math.sign(value) : certainSign(exact);
    if (sign === null) throw new PartError(part, undecidable());
    if (sign !== 1) throw new PartError(part, inputError('bitte eine Zahl größer als 0'));
    if (value === 0 || !Number.isFinite(value)) throw new PartError(part, outOfRange());
}

/** Ein Winkel, neben dem kein zweiter mehr Platz hat, ist für sich allein schon falsch. */
function requireAcceptable(part: Angle, angle: Measure, unit: AngleUnit): void {
    const { sign, isProven } = compareAngles(exactly(PI), angle);
    if (sign > 0 || !isProven) return;
    const limit = toText(writeHalfTurn(unit));
    throw new PartError(part, inputError(`bitte einen Winkel kleiner als ${limit}`));
}

/** Größenordnung der längsten Seite, soweit sie die Zahlen lang macht */
function scaleOf(sides: readonly (Measure | null)[]): Term {
    const longest = Math.max(...sides.map((side) => side?.value ?? 0));
    const exponent = longest === 0 ? 0 : Math.floor(Math.log10(longest));
    if (Math.abs(exponent) < MIN_SCALED_EXPONENT) return ONE;
    return power(integer(10), integer(-exponent));
}

function read(given: Given, unit: AngleUnit): Known {
    for (const [part, value] of given) requirePositive(part, value);
    const sides = SIDES.map((name) => {
        const side = given.get(name);
        return side === undefined ? null : { ...quantityOf(side), ...side };
    });
    const shown = ANGLES.map((name) => given.get(name) ?? null);
    const angles = shown.map((angle) =>
        angle === null ? null : measure(times(quantityOf(angle), unitOf(unit))),
    );
    for (const [index, part] of ANGLES.entries()) {
        const angle = angles[index];
        if (angle != null) requireAcceptable(part, angle, unit);
    }
    return { sides, angles, shown, unit, scale: scaleOf(sides) };
}

/** Der Winkel an der längsten Seite kommt zuerst: Dort zeigt sich, ob er 90° hat. */
function complete(construction: Construction, sides: readonly (Measure | null)[] = []): Triangle {
    const order = INDICES.toSorted((i, j) => (sides[j]?.value ?? 0) - (sides[i]?.value ?? 0));
    for (const index of order) construction.completeAngle(index);
    return construction.build();
}

function solveBySides(known: Known): Triangle {
    const [a, b, c] = known.sides
        .flatMap((side) => (side === null ? [] : [side]))
        .toSorted((x, y) => y.value - x.value);
    if (a === undefined || b === undefined || c === undefined) throw new Error('Seite fehlt');
    const { sign, isProven } = compare(a, b);
    // Zu zwei gleichen Seiten passt jede kürzere dritte, auch wenn sie nur gerundet bekannt sind.
    if (sign !== 0 || !isProven) {
        const message = 'Kein Dreieck: Die längste Seite ist zu lang für die beiden anderen';
        requireRoom(compare(plus(b, c), a), message);
    }
    return complete(new Construction(known), known.sides);
}

/** Zwei Seiten und ein Gegenwinkel: b/sin β = a/sin α hat für β bis zu zwei Lösungen. */
function solveAmbiguous(known: Known, opposite: Index, other: Index): Triangle[] {
    const [a, b, alpha] = [known.sides[opposite], known.sides[other], known.angles[opposite]];
    if (a == null || b == null || alpha == null) throw new Error('Angaben fehlen');
    const names = [SIDES[opposite], SIDES[other], ANGLES[opposite], ANGLES[other]] as const;
    const third = (3 - opposite - other) as Index;

    const sine = over(times(b, apply('sin', alpha)), a);
    // Reicht a genau bis zur dritten Seite, ist sin β = 1; ist a kürzer, gibt es kein Dreieck.
    const reach = signOf(minus(exactly(ONE), sine));
    if (reach.sign < 0) {
        throw impossible(
            `Kein Dreieck möglich: ${names[0]} ist zu kurz für ${names[2]} und ${names[1]}`,
        );
    }
    const order = compare(a, b).sign;
    if (order <= 0) {
        const room = compareAngles(exactly(PI), times(TWICE, alpha));
        requireRoom(room, `Kein Dreieck möglich: Zu ${names[2]} gehört hier die längste Seite`);
    }

    // a² = b² + x² − 2bx·cos α ist eine quadratische Gleichung für die dritte Seite x.
    const middle = times(b, apply('cos', alpha));
    const offset = root(minus(square(a), square(times(b, apply('sin', alpha)))));
    const lengths =
        reach.sign === 0
            ? [reach.isProven ? middle : roughly(middle)]
            : order >= 0
              ? [plus(middle, offset)]
              : [plus(middle, offset), minus(middle, offset)];

    const { main: sineValue } = present(measure(sine));
    const sineFormula = fraction(sideTimesSine(other, opposite), symbol(names[0]));
    // Ein gerundeter Sinus gehört nicht in eine Gleichung; dort steht dann der Bruch.
    const [isRounded] = splitApproximation(sineValue);
    const arcsine = functionOf('arcsin', isRounded ? sineFormula : sineValue);

    return lengths.map((length, index) => {
        const construction = new Construction(known);
        const isObtuse = index === 1;
        const angleName =
            lengths.length > 1
                ? subscript(symbol(names[3]), { type: 'number', text: String(index + 1) })
                : symbol(names[3]);
        const supplement = row(writeHalfTurn(known.unit), operator(' − '), arcsine);
        construction.setAngle(other, cosineLawAngle(b, length, a));
        construction.explain({
            rule: `Sinussatz für ${names[3]}`,
            formula: equals(functionOf('sin', symbol(names[3])), sineFormula, sineValue),
        });
        construction.explain({
            rule: isObtuse
                ? 'Auch der stumpfe Winkel hat diesen Sinus und passt'
                : 'Umkehrfunktion anwenden',
            formula: equals(
                angleName,
                isObtuse ? supplement : arcsine,
                construction.writeAngle(other),
            ),
        });
        if (order >= 0) construction.explain(excludeObtuse(known.unit, names[2], names[3]));
        construction.completeAngle(third);
        construction.setSideBySines(third, opposite, length);
        return construction.build();
    });
}

/** Liegt α gegenüber der längeren Seite, bleibt neben ihm kein Platz für einen stumpfen Winkel. */
function excludeObtuse(unit: AngleUnit, alpha: Angle, beta: Angle): CalculationStep {
    const half = writeHalfTurn(unit);
    return {
        rule: 'Der stumpfe Winkel mit diesem Sinus passt nicht mehr ins Dreieck',
        formula: row(
            symbol(alpha),
            operator(' + '),
            parentheses(row(half, operator(' − '), symbol(beta))),
            operator(' ≥ '),
            half,
        ),
    };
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
    const known = read(given, unit);
    const knownSides = INDICES.filter((index) => known.sides[index] !== null);
    const knownAngles = INDICES.filter((index) => known.angles[index] !== null);
    if (knownSides.length === 0) {
        throw inputError('Drei Winkel legen nur die Form fest. Gib mindestens eine Seite an.');
    }
    const angles = known.angles.flatMap((angle) => (angle === null ? [] : [angle]));
    if (angles.length > 0) {
        const room = compareAngles(exactly(PI), plus(...angles));
        requireRoom(room, 'Die Winkel sind zusammen zu groß für ein Dreieck');
    }
    if (knownSides.length === 3) return { theorem: 'SSS', triangles: [solveBySides(known)] };
    if (knownSides.length === 1) {
        const [side] = knownSides;
        if (side === undefined) throw new Error('Seite fehlt');
        const construction = new Construction(known);
        for (const index of INDICES) construction.completeAngle(index);
        for (const index of INDICES) construction.completeBySines(index, side);
        const isBetween = !knownAngles.includes(side);
        return { theorem: isBetween ? 'WSW' : 'SWW', triangles: [construction.build()] };
    }
    const [angle] = knownAngles;
    if (angle === undefined) throw new Error('Winkel fehlt');
    if (!knownSides.includes(angle)) {
        const construction = new Construction(known);
        construction.completeSide(angle);
        return { theorem: 'SWS', triangles: [complete(construction)] };
    }
    const other = knownSides.find((index) => index !== angle) ?? angle;
    return { theorem: 'SSW', triangles: solveAmbiguous(known, angle, other) };
}

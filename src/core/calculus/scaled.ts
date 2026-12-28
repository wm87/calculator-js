import {
    add,
    bitLength,
    fromNumber,
    negate,
    SMALLEST_NORMAL,
    toNumber,
    type Rational,
} from '../exact/rational.ts';
import { certainSign, preciseValue } from './precise.ts';
import { Ci, Ei, erf, erfi, fresnelC, fresnelS, Si } from './special-functions.ts';
import {
    childrenOf,
    constantValue,
    expand,
    GAMMA,
    integer,
    isFunction,
    isPositiveConstant,
    mapChildren,
    product,
    subtermsOf,
    ZERO,
    type FunctionName,
    type FunctionTerm,
    type PowerTerm,
    type Term,
} from './term.ts';

/**
 * Gleitkommazahlen mit eigenem Zweierexponenten: Ein Wert r steht für r·2^scale. So hat auch
 * (x + 365)^365/365^365 überall seine fünfzehn Ziffern, obwohl Zähler und Nenner jenseits von 10³⁰⁸
 * liegen. Das dauert je Stelle etwa fünfmal so lange wie mit gewöhnlichen Zahlen; `numeric.ts` fragt
 * deshalb nur dort nach, wo ein Zwischenwert den Zahlenbereich verlassen hat.
 *
 * Ein Ergebnis ist auf die üblichen Ziffern richtig, oder es gilt als nicht erhältlich. Deshalb
 * wandert zu jedem Wert mit, wie unsicher er ist.
 */

/** Zweierexponent des zuletzt berechneten Werts */
let scale = 0;
/**
 * Unsicherheit des zuletzt berechneten Werts über das übliche Runden hinaus, als Fehler seines
 * natürlichen Logarithmus: In e^(10¹²) macht schon der Rundungsfehler von 10¹² ein Zehntausendstel
 * aus. Ein genauer Wert hat 0, ein gewöhnlich gerundeter ROUNDED.
 *
 * Auch eine Null kann gerundet sein: 1 − tanh(20) ist nicht 0. Bei ihr steht in `scale`, wie groß
 * der wahre Wert höchstens ist, wieder als Zweierexponent. Von sin(e^800) ist nur das bekannt.
 */
let doubt = 0;
/** Wie oft ein Wert auch hier nicht zu bekommen war, etwa bei sin(e^800) */
let misses = 0;

const ROUNDED = 2 ** -200;
/** Mehr darf ein Ergebnis nicht unsicher sein. */
const MAX_DOUBT = 2 ** -30;
/** So nahe an 0 rechnen cos u oder e^u mit u = 0 richtig weiter. */
const MAX_LIMIT = -33;
/** Werte mit größerem oder kleinerem Zweierexponenten sind als Gleitkommazahl sicher ±Infinity oder 0. */
const RANGE = 1100;
/** Zweierexponent des Rundungsfehlers einer Summe, bezogen auf ihren größten Summanden */
const ROUNDING_EXPONENT = -52;
/** Ab hier steht vom Wert wenig mehr als seine Größe und sein Vorzeichen fest. */
const VAGUE = 0.25;
/** Von solchen Werten steht nur fest, dass sie jenseits aller anderen liegen; `scale` ist ±∞. */
const BEYOND = 2;

/** Wert ohne seinen Exponenten; der steht danach in `scale`, die Unsicherheit in `doubt`. */
type Part = (x: number) => number;

/** So viele Stellen genügen, damit beim Runden auf 53 nichts verloren geht. */
const LEADING_BITS = 128;

/** In diesem Bereich bleiben die Werte, damit auch ihr Produkt eine gewöhnliche Zahl ist. */
const LARGEST = 2 ** 300;
const SMALLEST = 2 ** -300;

/** Darüber wäre schon der Fehler eines Exponenten keine gewöhnliche Zahl mehr. */
const LARGEST_SCALE = 2 ** 900;

/** Bleibt bei einer Auslöschung weniger übrig, zählt auch das übliche Runden zum Fehler. */
const SAFE_SHARE = 2 ** -22;

/** value·2^exponent; ein zu großer oder zu kleiner Wert gibt seinen Zweierexponenten ab. */
function settle(value: number, exponent: number, uncertainty: number): number {
    doubt = uncertainty;
    const size = Math.abs(value);
    if (Math.abs(exponent) > LARGEST_SCALE && size > 0)
        return Math.sign(value) * beyond(exponent > 0);
    if (size >= SMALLEST && size <= LARGEST) {
        scale = exponent;
        return value;
    }
    if (size === 0 || Number.isNaN(size)) {
        scale = 0;
        return value;
    }
    const shift = Math.floor(Math.log2(size));
    scale = exponent + shift;
    // 2^1074 gibt es nicht als Gleitkommazahl.
    return shift < -1000 ? value * 2 ** 1000 * 2 ** (-shift - 1000) : value * 2 ** -shift;
}

/** Der Wert ist auch hier nicht zu bekommen. */
function miss(): number {
    misses += 1;
    return settle(NaN, 0, 0);
}

/** Größer oder kleiner als jede Zahl, deren Exponent sich noch angeben lässt */
function beyond(isLarge: boolean): number {
    scale = isLarge ? Infinity : -Infinity;
    doubt = BEYOND;
    return 1;
}

/** Eine Null, von der nur feststeht, dass der wahre Wert höchstens 2^limit groß ist */
function vanish(limit: number): number {
    scale = limit;
    doubt = ROUNDED;
    return 0;
}

/** Größter möglicher Zweierexponent des zuletzt berechneten Werts */
const limitOf = (value: number): number =>
    value === 0 ? scale : Math.log2(Math.abs(value)) + scale + doubt / Math.LN2;

/** Zweierlogarithmus von 2^a + 2^b */
function addExponents(a: number, b: number): number {
    const [low, high] = [Math.min(a, b), Math.max(a, b)];
    return Math.abs(high) === Infinity ? high : high + Math.log2(1 + 2 ** (low - high));
}

/**
 * Ob mit der Zahl weiter genau gerechnet werden kann: Summen und Produkte zweier solcher Zahlen
 * passen ohne Runden in eine Gleitkommazahl.
 */
const isShort = (value: number): boolean =>
    Number.isInteger(value * 1024) && Math.abs(value) < 2 ** 20;

/** Rundungsfehler einer Zahl, die `count`-mal eingeht; bis 8192-mal ist er das übliche Runden. */
const roundingOf = (count: number): number => (count > 8192 ? count * 2 ** -53 : ROUNDED);

/** value·2^shift mit shift ≤ 0; was daneben nicht mehr zählt, wird null. */
function lower(value: number, shift: number): number {
    if (!Number.isFinite(value)) return value;
    if (shift < -1000) return shift < -1400 ? 0 : value * 2 ** -1000 * 2 ** (shift + 1000);
    return value * 2 ** shift;
}

/** Gewöhnliche Gleitkommazahl; ±Infinity, wenn der Wert zu groß ist */
function toDouble(value: number, exponent: number): number {
    if (exponent === 0 || value === 0 || !Number.isFinite(value)) return value;
    const shift = Math.floor(Math.log2(Math.abs(value)));
    const mantissa = value * 2 ** -shift;
    const total = exponent + shift;
    if (total > RANGE) return mantissa * Infinity;
    if (total < -RANGE) return mantissa * 0;
    if (total > 1000) return mantissa * 2 ** 1000 * 2 ** (total - 1000);
    // Gerundet wird erst im letzten Schritt, auch wenn dabei Ziffern wegfallen.
    return total < -1000 ? mantissa * 2 ** (total + 1000) * 2 ** -1000 : mantissa * 2 ** total;
}

/** Kurze Brüche rundet `toNumber` genau; `null` bei langen, für die es zu lange dauerte. */
const toOrdinaryNumber = (value: Rational): number | null =>
    bitLength(value.n) <= LEADING_BITS && bitLength(value.d) <= LEADING_BITS
        ? toNumber(value)
        : null;

/** Ganze Zahl als Wert mit Exponent; von langen Zahlen zählen nur die führenden Stellen. */
function fromInteger(value: bigint): number {
    const excess = bitLength(value) - LEADING_BITS;
    if (excess <= 0) return settle(Number(value), 0, ROUNDED);
    return settle(Number(value >> BigInt(excess)), excess, ROUNDED);
}

/** Bruch als Wert mit Exponent, auch mit Tausenden von Ziffern */
function fromRational(value: Rational): number {
    const quick = toOrdinaryNumber(value);
    if (quick !== null) {
        const isExact = isShort(quick) && 1024n % value.d === 0n;
        return settle(quick, 0, isExact ? 0 : ROUNDED);
    }
    const above = fromInteger(value.n);
    const exponent = scale;
    const below = fromInteger(value.d);
    return settle(above / below, exponent - scale, ROUNDED);
}

/** Darüber hat ein Exponent keine Stellen mehr hinter dem Komma. */
const LARGEST_EXPONENT = 2 ** 50;

/** Unausgewertete Summe zweier Zahlen; die zweite hält fest, was beim Runden der ersten wegfiel. */
type Pair = readonly [high: number, low: number];

/** a·b nach Dekker: in Hälften zerlegt, deren Produkte genau sind */
function multiplyExactly(a: number, b: number): Pair {
    const split = (value: number): Pair => {
        const shifted = value * (2 ** 27 + 1);
        const high = shifted - (shifted - value);
        return [high, value - high];
    };
    const [[a1, a2], [b1, b2]] = [split(a), split(b)];
    const result = a * b;
    return [result, a1 * b1 - result + a1 * b2 + a2 * b1 + a2 * b2];
}

function multiplyPairs([a, c]: Pair, [b, d]: Pair): Pair {
    const [high, low] = multiplyExactly(a, b);
    return [high, low + a * d + c * b];
}

function addPairs([a, c]: Pair, [b, d]: Pair): Pair {
    const high = a + b;
    const back = high - a;
    return [high, a - (high - back) + (b - back) + c + d];
}

// ln 2 = LN2_HIGH + LN2_LOW auf 85 Bit
const LN2_HIGH = 6.93147180369123816e-1;
const LN2_LOW = 1.9082149292705877e-10;

/** e^(exponent + rest); `uncertainty` ist die Unsicherheit des Exponenten selbst. */
function exponential(exponent: number, uncertainty: number, rest = 0): number {
    if (exponent === 0) return settle(1, 0, uncertainty);
    const size = Math.abs(exponent);
    if (size === Infinity) return beyond(exponent > 0);
    const isExact = uncertainty === 0 && size <= LARGEST_EXPONENT;
    const error = isExact ? ROUNDED : 2 * size * uncertainty + roundingOf(size);
    if (!(size > 200)) return settle(Math.exp(exponent), 0, error);
    const count = Math.round(exponent / Math.LN2);
    if (size > LARGEST_EXPONENT) return settle(1, count, error);
    const [high, low] = multiplyExactly(count, LN2_HIGH);
    return settle(Math.exp(exponent - high - low - count * LN2_LOW + rest), count, error);
}

/** 2^exponent; `error` ist der Fehler seines natürlichen Logarithmus. */
function powerOfTwo(exponent: number, error: number): number {
    if (Math.abs(exponent) === Infinity) return beyond(exponent > 0);
    const whole = Math.round(exponent);
    return settle(2 ** (exponent - whole), whole, error);
}

/** √u für u = value·2^exponent */
function squareRoot(value: number, exponent: number, uncertainty: number): number {
    const odd = Math.abs(exponent % 2);
    const root = Math.sqrt(value * 2 ** odd);
    const isExact = uncertainty === 0 && exponent === 0 && isShort(root) && root * root === value;
    return settle(root, (exponent - odd) / 2, isExact ? 0 : 0.5 * uncertainty + ROUNDED);
}

/** uʳ für u > 0 mit u = value·2^exponent */
function raise(value: number, exponent: number, power: Rational, uncertainty: number): number {
    const height = toNumber(power);
    if (!Number.isFinite(exponent)) return height === 0 ? miss() : beyond(exponent * height > 0);
    if (height === 0.5) return squareRoot(value, exponent, uncertainty);
    const size = Math.abs(height);
    // Der Rundungsfehler der Basis geht so oft ein, wie sie Faktor ist.
    const error = uncertainty === 0 ? 0 : size * uncertainty + roundingOf(size);
    if (exponent === 0) {
        const quick = value ** height;
        // 0,5^2000 läuft unter; die 0 ist dann nicht der genaue Wert.
        const isExact =
            error === 0 && height >= 1 && quick !== 0 && isShort(value) && isShort(quick);
        if (isExact && Number.isInteger(height)) return settle(quick, 0, 0);
        if (quick >= SMALLEST && quick <= LARGEST) return settle(quick, 0, error + ROUNDED);
    }
    const shift = Math.round(Math.log2(value));
    const mantissa = value * 2 ** -shift;
    const total = exponent + shift;
    // Der ganze Teil von total·r wird zum Exponenten; der Rest ist mit dem Bruch r genau bekannt.
    const [above, below] = [Number(power.n), Number(power.d)];
    const isExact = Number.isSafeInteger(total * above) && Number.isSafeInteger(below);
    const product = isExact ? total * above : total * height;
    const unit = isExact ? below : 1;
    const rest = ((product % unit) + unit) % unit;
    const whole = (product - rest) / unit;
    const lost = error + (isExact ? ROUNDED : roundingOf(Math.abs(product)));
    if (size > 1000) {
        const extra = height * Math.log2(mantissa);
        const result = powerOfTwo(extra + rest / unit, lost + roundingOf(Math.abs(extra)));
        return settle(result, scale + whole, doubt);
    }
    return settle(mantissa ** height * 2 ** (rest / unit), whole, lost);
}

/**
 * Der zuletzt berechnete Wert als gewöhnliches Argument einer Funktion; `NaN`, wenn von ihm kaum
 * etwas feststeht. Dass er jenseits aller Gleitkommazahlen liegt, genügt dagegen.
 */
function toArgument(value: number): number {
    if (value === 0) {
        if (doubt === 0) return 0;
        if (scale > MAX_LIMIT) return miss();
        // Als Exponent einer Potenz ist der Fehler der Null der Fehler des Logarithmus.
        doubt = Math.max(ROUNDED, 2 ** scale);
        return 0;
    }
    if (!(doubt > VAGUE)) return toDouble(value, scale);
    const [size, margin] = [Math.log2(Math.abs(value)) + scale, doubt / Math.LN2];
    const isFar = size - margin > RANGE;
    if (!isFar && !(size + margin < -RANGE)) return miss();
    doubt = ROUNDED;
    return value * (isFar ? Infinity : 0);
}

/** Polynome mit doppelter Genauigkeit; `null` für alle anderen Terme */
function compilePair(term: Term): ((x: number) => Pair) | null {
    const combine = (
        parts: readonly Term[],
        join: (a: Pair, b: Pair) => Pair,
    ): ((x: number) => Pair) | null => {
        const compiled = parts.map(compilePair).filter((part) => part !== null);
        const [first, ...others] = compiled;
        if (first === undefined || compiled.length < parts.length) return null;
        return (x) => others.reduce((total, part) => join(total, part(x)), first(x));
    };
    switch (term.type) {
        case 'number': {
            const high = toOrdinaryNumber(term.value);
            if (high === null || !Number.isFinite(high)) return null;
            const pair: Pair = [high, toNumber(add(term.value, negate(fromNumber(high))))];
            return () => pair;
        }
        case 'variable':
            return (x) => [x, 0];
        case 'sum':
            return combine(term.terms, addPairs);
        case 'product':
            return combine(term.factors, multiplyPairs);
        case 'power': {
            const { base, exponent } = term;
            const count = exponent.type === 'number' ? toNumber(exponent.value) : NaN;
            const inner = compilePair(base);
            if (inner === null || !Number.isInteger(count) || count < 1 || count > 16) return null;
            return (x) => {
                const value = inner(x);
                let result = value;
                for (let k = 1; k < count; k += 1) result = multiplyPairs(result, value);
                return result;
            };
        }
        default:
            return null;
    }
}

/** Was beim Runden des zuletzt berechneten Exponenten wegfiel */
let remainder = 0;

/**
 * Verbessert den Exponenten `value` von e^u, sinh u oder cosh u an der Stelle x: In e^(x²) wird
 * aus dem Rundungsfehler von x² ein Vielfaches davon. Bei großen Polynomen hält deshalb eine zweite
 * Zahl fest, was wegfiel.
 */
function compileRefinement(term: Term): (x: number, value: number) => number {
    const precise = compilePair(term);
    return (x, value) => {
        remainder = 0;
        const isWide = Math.abs(value) > 1000 && Math.abs(value) <= LARGEST_EXPONENT;
        if (precise === null || !isWide) return value;
        const [high, low] = precise(x);
        remainder = low;
        doubt = 0;
        return high;
    };
}

// --- Übersetzen ----------------------------------------------------------------------------------

/** Summand, von dem kaum mehr als die Größe feststeht */
interface Vague {
    readonly value: number;
    readonly own: number;
    readonly unsure: number;
    readonly limit: number;
}

/** Um so viele Zweierpotenzen muss ein Wert größer sein, damit ein anderer neben ihm nicht zählt. */
const DOMINANCE = 64;

/** `isCancelled` weiß, ob sich gerundete Summanden an der Stelle genau aufheben. */
function compileSum(parts: readonly Part[], isCancelled: (x: number) => boolean): Part {
    return (x) => {
        // `error` ist der Fehler von `total` über das übliche Runden hinaus.
        let [total, largest, top, error] = [0, 0, 0, 0];
        let isExact = true;
        /** Zweierexponent dessen, was die unbekannten Summanden höchstens ausmachen */
        let open = -Infinity;
        let leader: Vague | null = null;
        for (const part of parts) {
            const value = part(x);
            const [own, unsure] = [scale, doubt];
            if (Number.isNaN(value)) return settle(NaN, 0, 0);
            if (value === 0 && unsure === 0) continue;
            if (unsure > 0) isExact = false;
            if (value === 0 || unsure > VAGUE) {
                const next: Vague = { value, own, unsure, limit: limitOf(value) };
                const isLeading = value !== 0 && next.limit >= (leader?.limit ?? -Infinity);
                open = addExponents(open, isLeading ? (leader?.limit ?? -Infinity) : next.limit);
                if (isLeading) leader = next;
                continue;
            }
            const shift = largest === 0 ? 0 : own - top;
            if (shift > 0) {
                total = lower(total, -shift);
                largest = lower(largest, -shift);
                error = lower(error, -shift);
            }
            if (shift > 0 || largest === 0) top = own;
            const next = shift < 0 ? lower(value, shift) : value;
            const sum = total + next;
            const back = sum - total;
            if (shift !== 0 || total - (sum - back) + (next - back) !== 0) isExact = false;
            largest = Math.max(largest, Math.abs(next));
            error += Math.abs(next) * unsure;
            total = sum;
        }
        if (leader !== null) {
            const { value, own, unsure, limit } = leader;
            const others = addExponents(open, Math.log2(largest) + top);
            if (limit - (2 * unsure) / Math.LN2 > others + DOMINANCE) {
                [scale, doubt] = [own, unsure];
                return value;
            }
            open = addExponents(open, limit);
        }
        if (isExact) return settle(total, top, 0);
        const [rest, rounding] = [Math.abs(total), largest * 2 ** ROUNDING_EXPONENT];
        const hidden = 2 ** (open - top);
        if (hidden > rounding) error += hidden;
        if (rest < largest * SAFE_SHARE) error += rounding;
        if (rest > 0 && 2 * error <= rest) {
            return settle(total, top, (2 * error) / rest + ROUNDED);
        }
        if (isCancelled(x)) return settle(0, 0, 0);
        return vanish(addExponents(open, Math.log2(rest + error) + top));
    };
}

/**
 * |sin x| − sin x ist, wo sin x positiv ist, genau 0, obwohl beide Summanden gerundet sind. Das
 * zeigt erst die Formel, in der u oder −u statt |u| steht.
 */
function compileCancellation(term: Term, visit: (part: Term) => Part): (x: number) => boolean {
    const inner = subtermsOf(term).flatMap((part) =>
        isFunction(part, 'abs') && !part.isConstant ? [part.argument] : [],
    );
    if (inner.length === 0) return () => false;
    const known = new Map<string, boolean>();
    const cancels = (signs: ReadonlyMap<string, number>): boolean => {
        const resolve = (part: Term): Term => {
            const sign = isFunction(part, 'abs') ? signs.get(part.argument.key) : undefined;
            const resolved = mapChildren(part, resolve);
            if (sign === undefined || !isFunction(resolved, 'abs')) return resolved;
            return product(integer(sign), resolved.argument);
        };
        return expand(resolve(term)).key === ZERO.key;
    };
    return (x) => {
        const signs = new Map<string, number>();
        for (const argument of inner) {
            const value = visit(argument)(x);
            if (value === 0 || Number.isNaN(value) || doubt > VAGUE) return false;
            signs.set(argument.key, Math.sign(value));
        }
        const pattern = [...signs.values()].join(' ');
        const isZero = known.get(pattern) ?? cancels(signs);
        known.set(pattern, isZero);
        return isZero;
    };
}

const isPowerOfTwo = (value: number): boolean => Number.isInteger(Math.log2(Math.abs(value)));

/** Ob a·b ohne Runden herauskommt */
const isExactProduct = (a: number, b: number): boolean =>
    isPowerOfTwo(a) || isPowerOfTwo(b) || (isShort(a) && isShort(b) && isShort(a * b));

function compileProduct(parts: readonly Part[]): Part {
    return (x) => {
        let [total, exponent, error] = [1, 0, 0];
        let [isZero, isOpen] = [false, false];
        for (const part of parts) {
            const value = part(x);
            if (Number.isNaN(value)) return settle(NaN, 0, 0);
            if (value === 0) {
                if (doubt === 0) isZero = true;
                else isOpen = true;
            }
            exponent += scale;
            if (value === 0) continue;
            error += doubt;
            if (error === 0 && !(exponent === 0 && isExactProduct(total, value))) error = ROUNDED;
            total = settle(total * value, exponent, error);
            exponent = scale;
        }
        if (isZero) return settle(0, 0, 0);
        // e^(e^1000)·e^(−e^999)
        if (Number.isNaN(exponent)) return miss();
        [scale, doubt] = [exponent, error];
        return isOpen ? vanish(limitOf(total)) : total;
    };
}

function compilePower({ base, exponent }: PowerTerm, visit: (part: Term) => Part): Part {
    if (base.type === 'constant' && base.name === 'e') {
        const inner = visit(exponent);
        const refine = compileRefinement(exponent);
        return (x) => exponential(refine(x, toArgument(inner(x))), doubt, remainder);
    }
    const inner = visit(base);
    if (exponent.type === 'number') {
        const { value: power } = exponent;
        const height = toNumber(power);
        const isWhole = power.d === 1n;
        const isOdd = isWhole && power.n % 2n !== 0n;
        return (x) => {
            const value = inner(x);
            if (value === 0) {
                if (doubt === 0) return settle(height < 0 ? NaN : 0, 0, 0);
                return height < 0 ? miss() : vanish(scale * height);
            }
            if (value > 0) return raise(value, scale, power, doubt);
            if (!isWhole || Number.isNaN(value)) return settle(NaN, 0, 0);
            const size = raise(-value, scale, power, doubt);
            return isOdd ? -size : size;
        };
    }
    const power = visit(exponent);
    // 0^π ist 0; mit x im Exponenten muss die Basis dagegen positiv sein.
    const isZeroAllowed = isPositiveConstant(exponent);
    return (x) => {
        const value = inner(x);
        const [own, unsure] = [scale, doubt];
        const factor = power(x);
        if (Number.isNaN(factor)) return settle(NaN, 0, 0);
        const height = toDouble(factor, scale);
        if (value === 0 && isZeroAllowed) {
            return unsure === 0 ? settle(0, 0, 0) : vanish(own * height);
        }
        if (value === 0 && unsure > 0) return miss();
        if (!(value > 0)) return settle(NaN, 0, 0);
        const logarithm = Math.log2(value) + own;
        const size = Math.abs(height);
        const error = unsure === 0 ? 0 : size * unsure + roundingOf(size);
        if (logarithm === 0) return settle(1, 0, error);
        if (factor === 0) {
            const lost = doubt === 0 ? 0 : Math.abs(logarithm) * 2 ** scale;
            return lost > VAGUE ? miss() : settle(1, 0, error + lost);
        }
        // Auch der Exponent kann winzig sein, wo die Basis riesig ist.
        if (doubt > VAGUE || (Math.abs(own) === Infinity && scale < 0)) return miss();
        const product = toDouble(factor * logarithm, scale);
        if (Math.abs(product) === Infinity) return beyond(product > 0);
        const total = error + 2 * Math.abs(product) * doubt + roundingOf(Math.abs(product));
        const quick = own === 0 ? value ** height : 0;
        if (quick >= SMALLEST && quick <= LARGEST) return settle(quick, 0, total);
        return powerOfTwo(product, total);
    };
}

type NumericFunction = (x: number) => number;

/**
 * Funktionen, die nie sehr groß werden, und tan. Für sehr große Argumente haben die meisten einen
 * Grenzwert.
 */
const ORDINARY: Partial<Readonly<Record<FunctionName, NumericFunction>>> = {
    C: fresnelC,
    Ci,
    S: fresnelS,
    Si,
    atan: Math.atan,
    cos: Math.cos,
    erf,
    sin: Math.sin,
    tan: Math.tan,
    tanh: Math.tanh,
};

/** Bis zu diesem Betrag des Arguments schwingt die Funktion; danach hat sie ihren Grenzwert. */
const WAVES: Partial<Readonly<Record<FunctionName, number>>> = {
    C: 2 ** 53,
    Ci: Number.MAX_VALUE,
    S: 2 ** 53,
    cos: Infinity,
    sin: Infinity,
    tan: Infinity,
};

/** f(u) ist für winzige u auf alle Stellen dieses Vielfache von u. */
const SLOPES: Partial<Readonly<Record<FunctionName, number>>> = {
    C: 1,
    Si: 1,
    asin: 1,
    atan: 1,
    erf: 2 / Math.sqrt(Math.PI),
    erfi: 2 / Math.sqrt(Math.PI),
    sin: 1,
    sinh: 1,
    tan: 1,
    tanh: 1,
};

const EULER_GAMMA = constantValue(GAMMA);

/** Ei(x) = eˣ/x·(1 + 1!/x + 2!/x² + …); ab |x| = 200 genügen dafür wenige Glieder. */
function exponentialIntegral(x: number, uncertainty: number): number {
    if (Math.abs(x) <= 200) {
        const value = Ei(x);
        return settle(value, 0, ROUNDED + (uncertainty * Math.exp(x)) / Math.abs(value));
    }
    let [sum, term] = [1, 1];
    for (let k = 1; Math.abs(term) > 1e-17; k += 1) {
        term *= k / x;
        sum += term;
    }
    const size = exponential(x, uncertainty);
    if (Math.abs(scale) === Infinity) return Math.sign(x) * size;
    return settle((size * sum) / x, scale, doubt);
}

/** erfi(x) = e^(x²)/(x·√π)·(1 + 1/(2x²) + 3/(2x²)² + …) */
function imaginaryError(x: number, uncertainty: number): number {
    const square = x * x;
    if (Math.abs(x) <= 14) return settle(erfi(x), 0, ROUNDED + uncertainty * (1 + 2 * square));
    let [sum, term] = [1, 1];
    for (let k = 1; Math.abs(term) > 1e-17; k += 1) {
        term *= (2 * k - 1) / (2 * square);
        sum += term;
    }
    const lost = square > LARGEST_EXPONENT ? 0 : multiplyExactly(x, x)[1];
    const size = exponential(square, 2 * uncertainty, lost);
    if (scale === Infinity) return Math.sign(x) * size;
    return settle((size * sum) / (x * Math.sqrt(Math.PI)), scale, doubt);
}

function logarithm(value: number): number {
    if (value === 0 && doubt > 0) return miss();
    if (!(value > 0)) return settle(NaN, 0, 0);
    // Von e^(e^1000) ist auch der Logarithmus zu groß.
    if (Math.abs(scale) === Infinity) return miss();
    const uncertainty = doubt;
    const shift = Math.round(Math.log2(value));
    const total = scale + shift;
    // Der Logarithmus der Mantisse ist höchstens 0,35 groß; so hebt sich nichts auf.
    const result =
        total === 0
            ? Math.log(value * 2 ** scale)
            : Math.log(value * 2 ** -shift) + total * Math.LN2;
    if (uncertainty === 0 && result === 0) return settle(0, 0, 0);
    // Nahe 1 zählt schon der übliche Rundungsfehler der Zahl.
    const isNear = uncertainty > 0 && Math.abs(result) < SAFE_SHARE;
    const error = uncertainty + (isNear ? 2 ** ROUNDING_EXPONENT : 0);
    return result === 0
        ? vanish(Math.log2(error))
        : settle(result, 0, error / Math.abs(result) + ROUNDED);
}

function hyperbolic(name: 'cosh' | 'sinh', value: number, uncertainty: number): number {
    const size = Math.abs(value);
    if (size <= 200) return settle(Math[name](value), 0, (1 + size) * uncertainty + ROUNDED);
    const half = exponential(size, uncertainty, Math.sign(value) * remainder) / 2;
    return name === 'sinh' && value < 0 ? -half : half;
}

/** f(u) für ein u = value·2^exponent, das zu klein für eine gewöhnliche Rechnung ist */
function applyToTiny(name: FunctionName, value: number): number {
    const uncertainty = Math.max(doubt, ROUNDED);
    const slope = SLOPES[name];
    if (slope !== undefined) return settle(slope * value, scale, uncertainty);
    switch (name) {
        case 'S':
            return settle((Math.PI / 6) * value ** 3, 3 * scale, 3 * uncertainty);
        case 'Ei':
        case 'Ci': {
            if (name === 'Ci' && value < 0) return settle(NaN, 0, 0);
            const result = logarithm(Math.abs(value));
            return settle(result + EULER_GAMMA, scale, doubt);
        }
        default:
            return settle(name === 'acos' ? Math.PI / 2 : 1, 0, ROUNDED);
    }
}

/** Was von einer Schwingung bleibt, wenn ihre Phase nicht feststeht */
function boundWave(name: FunctionName, u: number): number {
    switch (name) {
        case 'cos':
        case 'sin':
            return vanish(0);
        case 'Ci':
            return u > 0 ? vanish(-Math.log2(u)) : settle(NaN, 0, 0);
        case 'C':
        case 'S':
            return settle(Math.sign(u) / 2, 0, 1 / Math.abs(u));
        default:
            return miss();
    }
}

/** f(u) mit einer gewöhnlichen Rechnung für f */
function applyOrdinary(name: FunctionName, apply: NumericFunction, u: number): number {
    const [size, uncertainty] = [Math.abs(u), doubt];
    // Auch das übliche Runden verschiebt ein sehr großes Argument um ganze Schwingungen.
    const shift = uncertainty === 0 ? 0 : size * Math.max(uncertainty, 2 ** -53);
    const isWave = size <= (WAVES[name] ?? -1);
    if (isWave && !(shift < MAX_DOUBT)) return boundWave(name, u);
    const result = apply(u);
    // Ci hat für u > 2^1024 höchstens den Betrag 1/u.
    if (result === 0) return vanish(-1024);
    const isUncertain = uncertainty > 2 ** -50;
    const change = isUncertain ? Math.abs(apply(u * (1 + 2 * uncertainty)) - result) : 0;
    // Nahe einer Nullstelle wie bei tan(7π) zählt schon das übliche Runden des Arguments.
    const isNear = isWave && Math.abs(result) < SAFE_SHARE * size;
    const error = change + (isNear ? shift : 0);
    if (2 * error > Math.abs(result)) return vanish(Math.log2(Math.abs(result) + error));
    return settle(result, 0, error / Math.abs(result) + ROUNDED);
}

/** arcsin u oder arccos u; nahe ±1 macht der Fehler ε von u bis zu √(2ε) aus. */
function inverse(name: 'acos' | 'asin', u: number): number {
    const [result, uncertainty] = [Math[name](u), doubt];
    if (uncertainty === 0) return settle(result, 0, result === 0 ? 0 : ROUNDED);
    const isNear = 1 - Math.abs(u) < SAFE_SHARE;
    const lost = Math.abs(u) * uncertainty + (isNear ? 2 ** ROUNDING_EXPONENT : 0);
    const error = Math.min(Math.sqrt(2 * lost), lost / Math.sqrt(1 - u * u));
    if (2 * error > Math.abs(result)) return vanish(Math.log2(Math.abs(result) + error));
    return settle(result, 0, (2 * error) / Math.abs(result) + ROUNDED);
}

/**
 * Konstanten kennt `precise.ts` auf alle Stellen; `null`, wenn der Wert zu groß oder zu klein für
 * eine Gleitkommazahl ist. Auch Ei(−1000) ist dort 0.
 */
function compileConstant(term: FunctionTerm): Part | null {
    const { value, isCertain } = preciseValue(term);
    const isZero = value === 0 && certainSign(term) === 0;
    const isNormal = Number.isFinite(value) && Math.abs(value) >= SMALLEST_NORMAL;
    if (!isCertain || !(isZero || isNormal)) return null;
    return () => settle(value, 0, isZero ? 0 : ROUNDED);
}

/** Kleinere Argumente ändern an der ersten Näherung einer Funktion keine Stelle. */
const TINY_EXPONENT = -300;

function compileFunction(term: FunctionTerm, visit: (part: Term) => Part): Part {
    const constant = term.isConstant ? compileConstant(term) : null;
    if (constant !== null) return constant;
    const { name } = term;
    const argument = visit(term.argument);
    if (name === 'abs') return (x) => Math.abs(argument(x));
    if (name === 'ln') return (x) => logarithm(argument(x));
    const ordinary = ORDINARY[name];
    const isOdd = name === 'S' || SLOPES[name] !== undefined;
    const refine = compileRefinement(term.argument);
    return (x) => {
        const inner = argument(x);
        if (inner === 0) {
            // Eine gerundete Null bleibt eine; cos(0) und cosh(0) sind genau 1.
            if (isOdd) return doubt > 0 && scale > 0 ? miss() : inner;
            if (doubt === 0 && name.startsWith('cos')) return settle(1, 0, 0);
        } else if (scale < 0) {
            const size = Math.log2(Math.abs(inner)) + scale;
            if (size + doubt / Math.LN2 < TINY_EXPONENT) return applyToTiny(name, inner);
        }
        const u = toArgument(inner);
        if (Number.isNaN(u)) return u;
        if (ordinary !== undefined) return applyOrdinary(name, ordinary, u);
        if (name === 'acos' || name === 'asin') return inverse(name, u);
        if (name === 'sinh' || name === 'cosh') return hyperbolic(name, refine(x, u), doubt);
        return name === 'Ei' ? exponentialIntegral(u, doubt) : imaginaryError(u, doubt);
    };
}

function compile(term: Term, visit: (part: Term) => Part): Part {
    switch (term.type) {
        case 'number': {
            const value = fromRational(term.value);
            const [own, unsure] = [scale, doubt];
            return () => {
                scale = own;
                doubt = unsure;
                return value;
            };
        }
        case 'constant': {
            const value = constantValue(term);
            return () => settle(value, 0, ROUNDED);
        }
        case 'variable':
            return (x) => settle(x, 0, 0);
        case 'sum':
            return compileSum(term.terms.map(visit), compileCancellation(term, visit));
        case 'product':
            return compileProduct(term.factors.map(visit));
        case 'power':
            return compilePower(term, visit);
        case 'function':
            return compileFunction(term, visit);
    }
}

/** Jeder Teil wird je Stelle nur einmal berechnet; Ableitungen bestehen fast nur aus Wiederholungen. */
function compileShared(term: Term): Part {
    const shared = new Map<string, Part>();
    const visit = (part: Term): Part => {
        const known = shared.get(part.key);
        if (known !== undefined) return known;
        const evaluate = compile(part, visit);
        if (childrenOf(part).length === 0) return evaluate;
        let [last, value, own, unsure, isMissed] = [NaN, NaN, 0, 0, false];
        const remembering: Part = (x) => {
            if (x === last) {
                if (isMissed) misses += 1;
                scale = own;
                doubt = unsure;
                return value;
            }
            const before = misses;
            value = evaluate(x);
            [last, own, unsure, isMissed] = [x, scale, doubt, misses !== before];
            return value;
        };
        shared.set(part.key, remembering);
        return remembering;
    };
    return visit(term);
}

/** Der zuletzt berechnete Wert als Gleitkommazahl; `null`, wenn seine Ziffern nicht feststehen */
function toResult(value: number): number | null {
    // Wie klein ein Wert sein muss, um nicht zu zählen, weiß nur, wer die Funktion verwendet.
    if (value === 0) return doubt === 0 || scale < -RANGE ? value : null;
    if (Number.isNaN(value) || doubt <= MAX_DOUBT) return toDouble(value, scale);
    // Dass er zu groß oder zu klein für jede Gleitkommazahl ist, steht oft trotzdem fest.
    const size = Math.log2(Math.abs(value)) + scale;
    const margin = doubt / Math.LN2;
    if (size - margin > RANGE) return value * Infinity;
    return size + margin < -RANGE ? value * 0 : null;
}

/**
 * Funktion, deren Zwischenwerte beliebig groß und klein werden dürfen: ±Infinity steht für ein zu
 * großes Ergebnis, `NaN` außerhalb des Definitionsbereichs und `null`, wo ein Zwischenwert auch so
 * nicht zu bekommen ist oder die Ziffern des Ergebnisses nicht feststehen.
 */
export function toScaledFunction(term: Term): (x: number) => number | null {
    const evaluate = compileShared(term);
    return (x) => {
        const before = misses;
        const result = toResult(evaluate(x));
        return misses === before ? result : null;
    };
}

/** Zweierlogarithmus des Betrags einer Konstanten, auch weit außerhalb der Gleitkommazahlen */
export function magnitudeOf(term: Term): number {
    const value = compileShared(term)(NaN);
    return Math.log2(Math.abs(value)) + scale;
}

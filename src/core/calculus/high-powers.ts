import { Memo, spend } from '../budget.ts';
import {
    absolute,
    add,
    divide,
    floorOf,
    greatestCommonDivisor,
    leastCommonMultiple,
    multiply,
    negate as negateRational,
    ONE as RATIONAL_ONE,
    toNumber,
    type Rational,
} from '../exact/rational.ts';
import { callFrom, commonScaleOf, powerFrom, productFrom, sumFrom } from './long-numbers.ts';
import {
    ALONE,
    bitsOfRatio,
    costOfNumber,
    costOfPower,
    factor,
    IN_FORMULA,
    lengthOf,
    MAX_BITS,
    rootNear,
    sizeOf,
    spreadCost,
    timesPower,
    wholePartOf,
    type Factored,
    type Standard,
} from './number-powers.ts';
import { writeShortest, type Written } from './power-search.ts';
import {
    factorsOf,
    isFunction,
    isNumber,
    isOne,
    number,
    splitCoefficient,
    splitPower,
    type NumberTerm,
    type PowerTerm,
    type SumTerm,
    type Term,
} from './term.ts';

/**
 * (1 + x/365)^365 steht im Kern als (x + 365)^365/365^365, und dieser Nenner hat 936 Ziffern; aus
 * 1,01^3650 wird ein Bruch mit zweimal 7300. Zum Schreiben kommen solche Zahlen wieder in ihre
 * Potenzen. Hier wird nur umgestellt, nie gerundet; die Terme entstehen von Hand, denn die Funktionen
 * aus `term.ts` stellten die langen Zahlen sofort wieder her. Unter allen Formen gewinnt die, deren
 * Zahlen nach dem Maß aus `number-powers.ts` am wenigsten Aufwand machen.
 */

/** Bis zu dieser Länge, rund fünf Ziffern, bleibt ein Zahlenfaktor vor der Potenz einer Summe. */
const MAX_FACTOR_BITS = 16;
/** Längere Zahlen werden nie ausgeschrieben, auch wenn sich keine gemeinsame Potenz findet. */
const MAX_WRITTEN_BITS = 100_000;
/** Zahlen in einer Klammer stören mehr als die davor: Dort erkennt man die Formel wieder. */
const INSIDE = 2;
/** Aufschlag für eine Klammer, die durch eine fremde Zahl geteilt ist */
const FOREIGN_COST = 4;
/** In längeren Summen wird kein gemeinsamer Zahlenfaktor gesucht. */
const MAX_SUMMANDS = 8;
/** Alle Verteilungen auf mehr Potenzen zu vergleichen, lohnt sich nicht. */
const MAX_POWERS = 4;
/** So viele Bits zu zerlegen kostet ungefähr einen Schritt. */
const BITS_PER_STEP = 60;

const isPlain = ({ n, d }: Rational): boolean => n === d;
const inverse = ({ n, d }: Rational): Rational => ({ n: d, d: n });
const magnitude = ({ n, d }: Rational): Rational => ({ n: absolute(n), d });
const sumOf = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

// --- Umgestellte Terme ---------------------------------------------------------------------------

/** Fertig umgestellte Terme; ein zweiter Durchgang fände andere und schlechtere Klammern. */
const finished = new WeakSet<Term>();

function finish(term: Term): Term {
    finished.add(term);
    return term;
}

/** Ein einzelner Faktor bleibt ohne Kennzeichen: Er kann auch in ganz anderen Termen stehen. */
const finishProduct = (factors: readonly Term[]): Term =>
    factors.length === 1 ? productFrom(factors) : finish(productFrom(factors));

const isFinished = (term: Term): boolean => finished.has(term) || finished.has(splitPower(term)[0]);

/** Der Term mit anderem Vorzeichen; anders als mit `negate` bleibt sonst alles, wie es dasteht. */
export function opposite(term: Term): Term {
    if (isNumber(term)) return number(negateRational(term.value));
    if (term.type === 'sum') {
        const turned = sumFrom(term.terms.map(opposite));
        return isFinished(term) ? finish(turned) : turned;
    }
    const [coefficient] = splitCoefficient(term);
    const factors = factorsOf(term).filter((part) => !isNumber(part));
    const lead = number(negateRational(coefficient));
    const turned = isOne(lead) ? factors : [lead, ...factors];
    return isFinished(term) ? finishProduct(turned) : productFrom(turned);
}

/** Ob der Term von Hand umgestellt ist und die Funktionen aus `term.ts` ihn wieder verdürben */
export const isRearranged = isFinished;

// --- Zahlen für sich -----------------------------------------------------------------------------

/** 1/(100/99)^5000 = (99/100)^5000, aber 1/2^300 bleibt so. */
function uprightPower(base: Rational, exponent: bigint): Term {
    const isFlipped = exponent < 0n ? base.d !== 1n : base.n === 1n;
    return powerFrom(
        number(isFlipped ? inverse(base) : base),
        number({ n: isFlipped ? -exponent : exponent, d: 1n }),
    );
}

/** Zahl und Faktoren, die sich nicht zu ihr schlagen lassen */
interface Constant {
    readonly value: Rational;
    readonly factors: readonly Term[];
}

function writeConstant({ powers, rest }: Written): Constant {
    const isEndless = lengthOf(rest) > MAX_WRITTEN_BITS;
    const sorted = [...rest].sort(([a], [b]) => (a < b ? -1 : 1));
    const roots = sorted.flatMap(([base, count]) => {
        const part = add(count, { n: -floorOf(count), d: 1n });
        return part.n === 0n ? [] : [powerFrom(number({ n: base, d: 1n }), number(part))];
    });
    const others = isEndless
        ? [...rest].map(([base, count]) => uprightPower({ n: base, d: 1n }, floorOf(count)))
        : [];
    const written = powers.map(({ base, exponent }) => uprightPower(base, BigInt(exponent)));
    return {
        value: isEndless ? RATIONAL_ONE : wholePartOf(rest),
        factors: [...roots, ...others, ...written],
    };
}

type NumericPower = PowerTerm & { base: NumberTerm; exponent: NumberTerm };

const isNumericPower = (term: Term): term is NumericPower =>
    term.type === 'power' && isNumber(term.base) && isNumber(term.exponent);

/** 1,0001^10000 steht schon im Kern so da. */
const isLongPower = (term: Term): term is NumericPower =>
    isNumericPower(term) && term.exponent.value.d === 1n;

/** √3 oder 2^(1/3) */
const isNumericRoot = (term: Term): term is NumericPower =>
    isNumericPower(term) && term.exponent.value.d !== 1n;

/** Produkt aller Zahlen unter den Faktoren */
const coefficientOf = (factors: readonly Term[]): Rational =>
    factors.reduce(
        (total, part) => (isNumber(part) ? multiply(total, part.value) : total),
        RATIONAL_ONE,
    );

// --- Potenzen von Summen -------------------------------------------------------------------------

/** Zahl, durch die man eine Klammer teilen kann */
interface Divisor {
    readonly value: Rational;
    readonly factors: Factored;
}

interface Power {
    /** Stelle unter den Faktoren */
    readonly index: number;
    readonly sum: SumTerm;
    /** Die Summe oder ihr Betrag */
    readonly base: Term;
    readonly exponent: NumberTerm;
    readonly height: number;
    /** Zweierlogarithmus der Konstanten in der Summe */
    readonly distance: number;
    /** Geteilt durch eine dieser Zahlen steht die Klammer wohl wie eingegeben da. */
    readonly own: readonly Divisor[];
}

/** Die Summe, die mit einem Zahlenexponenten in der Potenz steht, auch unter Betragsstrichen */
function raisedSumOf(term: Term): SumTerm | null {
    const [base, exponent] = splitPower(term);
    const inner = isFunction(base, 'abs') ? base.argument : base;
    return inner.type === 'sum' && !inner.isConstant && isNumber(exponent) ? inner : null;
}

/**
 * Aus 1 + x/365 wird im Kern x + 365, aus x + 0,3333 wird 10000·x + 3333: Der Hauptnenner steht vor
 * dem Summanden, der eingegeben nur aus Buchstaben bestand oder 1 war. Neben einem gerundeten Wert
 * verrät er sich selbst.
 */
function divisorsOf({ terms }: SumTerm, { isRounded }: Standard): readonly Divisor[] {
    if (terms.length > MAX_SUMMANDS) return [];
    const scale = isRounded ? commonScaleOf(terms) : null;
    const coefficients = terms.map((part) => magnitude(splitCoefficient(part)[0]));
    const distinct = new Map(
        (scale === null ? coefficients : [scale]).map((value) => [number(value).key, value]),
    );
    return [...distinct.values()]
        .filter((value) => !isPlain(value))
        .map((value) => ({ value, factors: factor(value) }));
}

/** Zweierlogarithmus des Betrags einer Zahl oder Zahlenpotenz */
function bitsOfFactor(term: Term): number {
    if (isNumber(term)) return bitsOfRatio(term.value);
    return isNumericPower(term) ? toNumber(term.exponent.value) * bitsOfRatio(term.base.value) : 0;
}

/**
 * Zweierlogarithmus der Konstanten in der Summe; er sagt, wie weit die Klammer von 1 entfernt ist.
 * Neben hohen Potenzen anderer Summen sagt er das nicht: (x + 2)³⁶⁰ − 900000·(8/5)³⁶⁵
 */
function distanceOf({ terms }: SumTerm): number {
    if (terms.some((part) => factorsOf(part).some((own) => raisedSumOf(own) !== null))) return 0;
    const constant = terms.find(({ isConstant }) => isConstant);
    return constant === undefined ? 0 : sumOf(factorsOf(constant).map(bitsOfFactor));
}

function toPower(term: Term, index: number, standard: Standard): Power | null {
    const sum = raisedSumOf(term);
    const [base, exponent] = splitPower(term);
    if (sum === null || !isNumber(exponent)) return null;
    const height = toNumber(exponent.value);
    if (Math.abs(height) < 2) return null;
    const own = divisorsOf(sum, standard);
    return { index, sum, base, exponent, height, distance: distanceOf(sum), own };
}

const powersAmong = (factors: readonly Term[], standard: Standard): Power[] =>
    factors.flatMap((part, index) => toPower(part, index, standard) ?? []);

const basesOf = (powers: readonly Power[]): ReadonlySet<bigint> =>
    new Set(powers.flatMap(({ own }) => own.flatMap(({ factors }) => [...factors.keys()])));

/** Durch welche Zahl jede Klammer geteilt wird und was davon als Zahlenfaktor übrig bleibt */
interface Distribution {
    readonly divisors: ReadonlyMap<Power, Rational>;
    readonly rest: Factored;
    /** Aufschlag für Klammern, die so wohl niemand eingibt */
    readonly oddness: number;
}

/**
 * Teilt die gewählten Klammern durch einen eigenen Koeffizienten: 12 und 365 in
 * (x + 12)¹²⁰·(x + 365)³⁶⁵. Es ist der, mit dem die Klammer und die Zahl davor am kürzesten werden.
 */
function divideByOwn(
    value: Factored,
    chosen: readonly Power[],
    costOfRest: (rest: Factored) => number,
): Distribution {
    const divisors = new Map<Power, Rational>();
    let rest = value;
    for (const power of chosen) {
        const options = power.own.map(({ value: divisor, factors }) => {
            const left = timesPower(rest, factors, power.exponent.value);
            const cost =
                power.own.length === 1 ? 0 : costOfRest(left) + costOfDivided(power, divisor);
            return { divisor, left, cost };
        });
        const [first, ...others] = options;
        if (first === undefined) continue;
        const best = others.reduce((a, b) => (b.cost < a.cost ? b : a), first);
        divisors.set(power, best.divisor);
        rest = best.left;
    }
    return { divisors, rest, oddness: 0 };
}

/** In 1/(x/730 + 1/2)³ erkennt man 8/(x/365 + 1)³ kaum wieder. */
function oddnessOf({ own }: Power, divisor: Rational): number {
    const isOwn = own.length === 0 || own.some(({ value }) => isPlain(divide(value, divisor)));
    return isOwn ? 0 : FOREIGN_COST;
}

/**
 * Was übrig ist, geht nach der Höhe an die Potenzen: (x + 1)²⁰⁰·2²⁰⁰ = (2x + 2)²⁰⁰. Beim Ableiten und
 * Integrieren verschiebt sich der Exponent um eins, deshalb wird gerundet. `null`, wenn es nichts zu
 * verteilen gibt.
 */
function shareOut(start: Distribution, powers: readonly Power[]): Distribution | null {
    const divisors = new Map(start.divisors);
    let { rest, oddness } = start;
    let isShared = false;
    for (const power of powers) {
        const length = lengthOf(rest);
        if (length <= MAX_FACTOR_BITS) break;
        const share = rootNear(rest, -power.height, length);
        if (share === null) continue;
        rest = timesPower(rest, factor(share, rest.keys()), power.exponent.value);
        const divisor = multiply(divisors.get(power) ?? RATIONAL_ONE, share);
        divisors.set(power, divisor);
        oddness += oddnessOf(power, divisor);
        isShared = true;
    }
    return isShared ? { divisors, rest, oddness } : null;
}

/** Aufwand für die Potenz einer Summe, deren Klammer durch eine Zahl geteilt wird */
function costOfDivided({ sum, height, distance }: Power, divisor: Rational): number {
    const inside = sum.terms.map((part) =>
        costOfNumber(divide(splitCoefficient(part)[0], divisor)),
    );
    return INSIDE * sumOf(inside) + spreadCost(height * (distance - bitsOfRatio(divisor)));
}

/**
 * Kurz sollen alle Zahlen sein und die Klammern nahe an 1: In 5³⁰·(x + 256)³⁶⁵/2²⁸⁹⁰ hat der
 * Zahlenfaktor weniger Ziffern als in 10³⁰·(x/256 + 1)³⁶⁵, aber niemand sieht der Formel an, wie groß
 * ihr Wert ist.
 */
function costOfDistribution(
    { divisors, oddness }: Distribution,
    written: Written,
    powers: readonly Power[],
): number {
    const divided = powers.map((power) =>
        costOfDivided(power, divisors.get(power) ?? RATIONAL_ONE),
    );
    return written.cost + sumOf(divided) + oddness;
}

/** Verteilung und die Zahl, die danach vor den Klammern steht */
interface Distributed {
    readonly divisors: ReadonlyMap<Power, Rational>;
    readonly written: Written;
}

/** Beste Verteilung; ohne Teiler bleiben alle Klammern, wie sie sind. */
function distribute(value: Factored, powers: readonly Power[], standard: Standard): Distributed {
    const candidates = powers.slice(0, MAX_POWERS).filter(({ own }) => own.length > 0);
    let best: (Distributed & { readonly cost: number }) | null = null;
    for (let choice = 0; choice < 2 ** candidates.length; choice += 1) {
        const start = divideByOwn(
            value,
            candidates.filter((_, bit) => ((choice >> bit) & 1) === 1),
            (rest) => writeShortest(rest, standard).cost,
        );
        // Neben einem gerundeten Wert stammt der Rest aus dessen Hauptnenner.
        for (const distribution of [start, standard.isRounded ? null : shareOut(start, powers)]) {
            if (distribution === null) continue;
            const { divisors, rest } = distribution;
            const written = writeShortest(rest, standard);
            const cost = costOfDistribution(distribution, written, powers);
            if (best === null || cost < best.cost) best = { divisors, written, cost };
        }
    }
    return best ?? { divisors: new Map(), written: writeShortest(value, standard) };
}

/** Summand mal Zahl, dessen eigene hohe Potenzen dabei neu umgestellt werden */
function scaleSummand(part: Term, scale: Rational, standard: Standard): Term {
    const [coefficient, rest] = splitCoefficient(part);
    const share = multiply(coefficient, scale);
    if (isNumber(part)) return gather([number(share)], standard) ?? number(share);
    const source = isPlain(share) ? factorsOf(rest) : [number(share), ...factorsOf(rest)];
    return gather(source, standard) ?? finishProduct(source);
}

const scaleSum = ({ terms }: SumTerm, scale: Rational, standard: Standard): SumTerm =>
    finish(sumFrom(terms.map((part) => scaleSummand(part, scale, standard)))) as SumTerm;

// --- Summen --------------------------------------------------------------------------------------

/** Summe, die durch eine Zahl geteilt wurde */
interface Scaled {
    readonly scale: Factored;
    readonly sum: SumTerm;
}

/** Zahlenfaktor, der übrig bleibt, wenn jede hohe Potenz durch ihre eigene Konstante geteilt ist */
function shareOf(
    coefficient: Rational,
    factors: readonly Term[],
    standard: Standard,
): Rational | null {
    const powers = powersAmong(factors, standard);
    const value = factor(coefficient, basesOf(powers));
    // Durch diese Zahl wird die ganze Summe geteilt; wie lang sie ist, zählt erst dort.
    const { rest } = divideByOwn(value, powers, () => 0);
    return lengthOf(rest) > MAX_WRITTEN_BITS ? null : wholePartOf(rest);
}

/** Gemeinsamer Zahlenfaktor der Summanden, die danach nur noch ganze Zahlen vor sich haben */
function contentOf(terms: readonly Term[]): Rational {
    const shares = terms.map((part) => coefficientOf(factorsOf(part)));
    return {
        n: shares.reduce((gcd, { n }) => greatestCommonDivisor(gcd, n), 0n),
        d: shares.reduce((lcm, { d }) => leastCommonMultiple(lcm, d), 1n),
    };
}

const scaledForms = new Memo<readonly Scaled[]>(500);

/**
 * Aus 1/((1 + x/365)^120/2 + 1) wird im Kern 2·365¹²⁰/((x + 365)¹²⁰ + 2·365¹²⁰). Geteilt durch die
 * passende Zahl bleiben in jedem Summanden kurze Faktoren übrig. Welche das ist, verrät einer von
 * ihnen: sein Zahlenfaktor, nur dessen Potenzen oder was davon nach dem Umstellen der Klammern
 * bleibt. In 12³⁶⁵/((x + 12)³⁶⁵ + x·(x + 12)³⁶⁰) steht die lange Zahl davor.
 */
function scaledFormsOf(sum: SumTerm, standard: Standard): readonly Scaled[] {
    const name = `${standard.name} ${sum.key}`;
    const known = scaledForms.get(name);
    if (known !== undefined) return known;
    const { terms } = sum;
    const split = terms.map((part) => splitCoefficient(part));
    const forms = new Map<string, Scaled>();
    const powers = split.flatMap(([, rest]) => powersAmong(factorsOf(rest), standard));
    const likely = basesOf(powers);
    const collect = (scale: Rational): SumTerm | null => {
        const { key } = number(scale);
        if (isPlain(scale) || forms.has(key)) return null;
        const scaled = scaleSum(sum, inverse(scale), standard);
        forms.set(key, { scale: factor(scale, likely), sum: scaled });
        return scaled;
    };
    // In x − 0,0512… verrät sich der Hauptnenner; anders geteilt verschwände der gerundete Wert.
    const common = standard.isRounded && powers.length === 0 ? commonScaleOf(terms) : null;
    if (common !== null) collect(common);
    for (const [coefficient, rest] of common === null ? split : []) {
        const own = magnitude(coefficient);
        const share = shareOf(coefficient, factorsOf(rest), standard) ?? coefficient;
        const { rest: left } = writeShortest(factor(own, likely), standard);
        for (const scale of [magnitude(share), divide(own, wholePartOf(left)), own]) {
            const scaled = collect(scale);
            if (scaled !== null) collect(multiply(scale, contentOf(scaled.terms)));
        }
    }
    const result = [...forms.values()];
    scaledForms.set(name, result);
    return result;
}

const isLongSum = ({ terms }: SumTerm, limit: number): boolean =>
    terms.some((part) => sizeOf(splitCoefficient(part)[0]) > limit);

/** Ob eine Summe selbst wieder hohe Potenzen oder lange Zahlen enthält */
function isScalable(sum: SumTerm, isForced: boolean, standard: Standard): boolean {
    if (isFinished(sum) || sum.terms.length > MAX_SUMMANDS) return false;
    const hasPowers = sum.terms.some((part) =>
        factorsOf(part).some((own) => toPower(own, 0, standard) !== null),
    );
    return hasPowers ? isForced || isLongSum(sum, MAX_FACTOR_BITS) : isLongSum(sum, MAX_BITS);
}

// --- Produkte ------------------------------------------------------------------------------------

/** Aufwand für einen Faktor, so wie er dasteht; Funktionen bleiben außer Betracht. */
function costOf(term: Term, standard: Standard): number {
    if (isNumber(term)) return costOfNumber(term.value);
    if (isNumericPower(term)) {
        const { base, exponent } = term;
        return isLongPower(term)
            ? costOfPower(base.value, toNumber(exponent.value))
            : costOfNumber(base.value);
    }
    const sum = raisedSumOf(term);
    if (sum === null) return 0;
    // Die Summanden werden erst beim Schreiben umgestellt.
    const written = sum.terms.flatMap((part) => factorsOf(gatherHighPowers(part, standard)));
    const [, exponent] = splitPower(term);
    const height = isNumber(exponent) ? toNumber(exponent.value) : 1;
    return (
        INSIDE * sumOf(written.map((part) => costOf(part, standard))) +
        spreadCost(height * distanceOf(sum))
    );
}

const withBase = (base: Term, sum: SumTerm): Term =>
    isFunction(base, 'abs') ? callFrom(base, sum) : sum;

/** Umgestellte Faktoren; `null`, wenn sie bleiben sollen, wie sie sind */
function gather(source: readonly Term[], standard: Standard): Term | null {
    // Neben einer Summe mit x steht eine Zahl nie für sich.
    const inside = standard.isRounded ? standard : IN_FORMULA;
    const usual = rearrange(source, new Map(), standard);
    const isForced = sizeOf(coefficientOf(source)) > MAX_FACTOR_BITS;
    const candidates = source.flatMap((part, index) => {
        const sum = raisedSumOf(part);
        return sum !== null && isScalable(sum, isForced, standard) ? [{ index, sum }] : [];
    });
    if (candidates.length === 0) return usual;
    const costOfAll = (term: Term | null): number =>
        sumOf((term === null ? source : factorsOf(term)).map((part) => costOf(part, inside)));
    let best = { term: usual, scaled: new Map<number, Scaled>(), cost: costOfAll(usual) };
    for (const { index, sum } of candidates) {
        const { scaled: others } = best;
        for (const form of scaledFormsOf(sum, inside)) {
            const scaled = new Map(others).set(index, form);
            const term = rearrange(source, scaled, standard);
            const cost = costOfAll(term);
            if (cost < best.cost) best = { term, scaled, cost };
        }
    }
    return best.term;
}

/** `scaled` nennt zu manchen Faktoren die geteilte Summe, die dort steht. */
function rearrange(
    source: readonly Term[],
    scaled: ReadonlyMap<number, Scaled>,
    standard: Standard,
): Term | null {
    const coefficient = coefficientOf(source);
    const longPowers = source.filter(isLongPower);
    const kept = source.flatMap((part, index) =>
        isNumber(part) || isNumericPower(part) ? [] : [{ part, form: scaled.get(index) }],
    );
    const others = kept.map(({ part, form }) => {
        const [base, exponent] = splitPower(part);
        return form === undefined ? part : finish(powerFrom(withBase(base, form.sum), exponent));
    });
    const powers = powersAmong(others, standard)
        .filter(({ sum }) => !isFinished(sum))
        .sort((a, b) => Math.abs(b.height) - Math.abs(a.height));
    const isShort = sizeOf(coefficient) <= (powers.length > 0 ? MAX_FACTOR_BITS : standard.limit);
    if (scaled.size === 0 && longPowers.length === 0 && isShort) return null;
    const likely = basesOf(powers);
    let value = factor(coefficient, likely);
    for (const { base, exponent } of source.filter(isNumericRoot)) {
        value = timesPower(value, factor(base.value, likely), exponent.value);
    }
    for (const { part, form } of kept) {
        const [, exponent] = splitPower(part);
        if (form !== undefined && isNumber(exponent)) {
            value = timesPower(value, form.scale, exponent.value);
        }
    }
    const found = distribute(value, powers, standard);
    const constant = writeConstant(found.written);
    const isChanged = found.divisors.size > 0 || constant.factors.some(isLongPower);
    if (scaled.size === 0 && longPowers.length === 0 && !isChanged) return null;
    const rest = others.map((part, index) => {
        const power = powers.find((candidate) => candidate.index === index);
        const divisor = power === undefined ? undefined : found.divisors.get(power);
        if (power === undefined || divisor === undefined) return part;
        const sum = scaleSum(
            power.sum,
            inverse(divisor),
            standard.isRounded ? standard : IN_FORMULA,
        );
        return finish(powerFrom(withBase(power.base, sum), power.exponent));
    });
    // Das Vorzeichen steht wie im Kern in einer Zahl am Anfang.
    const { n, d } = constant.value;
    const lead = number({ n: coefficient.n < 0n ? -n : n, d });
    const factors = [
        ...constant.factors,
        ...longPowers.map(({ base, exponent }) => uprightPower(base.value, exponent.value.n)),
        ...rest,
    ];
    return finishProduct(isOne(lead) && factors.length > 0 ? factors : [lead, ...factors]);
}

/** Eine lange Stammfunktion hat Hunderte von Summanden und wird mehrmals geschrieben. */
const gathered = new Memo<Term>(2000);

/**
 * Derselbe Term zum Schreiben; lange Zahlen stecken wieder in den Potenzen, aus denen sie stammen.
 * In einer Formel wird auch aus einer Zahl eher eine Potenz als für sich.
 */
export function gatherHighPowers(
    term: Term,
    standard: Standard = term.isConstant ? ALONE : IN_FORMULA,
): Term {
    const { type } = term;
    if (type !== 'number' && type !== 'product' && type !== 'power') return term;
    if (isFinished(term)) return term;
    const size = sizeOf(splitCoefficient(term)[0]);
    const isLong =
        size > MAX_FACTOR_BITS ||
        factorsOf(term).some((part) => {
            const sum = raisedSumOf(part);
            return isLongPower(part) || (sum !== null && isLongSum(sum, MAX_FACTOR_BITS));
        });
    if (!isLong) return term;
    const key = `${standard.name} ${term.key}`;
    let result = gathered.get(key);
    if (result === undefined) {
        // Lange Fakultäten im Rechenweg werden zu Hunderten geschrieben, und jede wird erst zerlegt.
        spend(Math.ceil(size / BITS_PER_STEP));
        result = gather(factorsOf(term), standard) ?? term;
        gathered.set(key, result);
    }
    return result;
}

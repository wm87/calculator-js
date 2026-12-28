import { number, ZERO } from '../calculus/term.ts';
import type { Value } from '../calculus/value.ts';
import { fromNumber } from '../exact/rational.ts';
import { compareValues, provenOrder, type Anatomy, type Cell, type Place } from './anatomy.ts';
import {
    approximation,
    finite,
    isApproximate,
    isBeyond,
    isDisguised,
    sourceOf,
    type Edge,
} from './edges.ts';
import { measured } from './numeric-probe.ts';
import type { Sign } from './signs.ts';

/** Ende eines Wertebereichs; `value` ist `null` für ±∞. */
export interface RangeEnd {
    readonly value: Value | null;
    readonly isAttained: boolean;
}
/** Zusammenhängender Teil des Wertebereichs; ein einzelner Wert hat zwei gleiche Enden. */
export interface RangePart {
    readonly low: RangeEnd;
    readonly high: RangeEnd;
}
export interface ValueSet {
    /** Von unten nach oben, durch Lücken getrennt; leer, wenn kein Wert bekannt ist */
    readonly parts: readonly RangePart[];
    /** `false`, wenn auf einem Abschnitt noch weitere Werte vorkommen können */
    readonly isComplete: boolean;
}

const pointPart = (value: Value): RangePart => {
    const end = { value, isAttained: true };
    return { low: end, high: end };
};

const isSingle = ({ low, high }: RangePart): boolean => low === high;

/**
 * Vergleicht zwei Werte so, wie sie gezeigt werden. 10¹⁶ − 1 und 10¹⁶ haben dieselbe Gleitkommazahl,
 * stehen aber beide genau da und sind verschieden. Eine 0, die nicht als gerundet gilt, ist wirklich
 * null und damit kleiner als e^(−1000).
 */
function compareHeights(a: Value, b: Value): number {
    const shown = (height: Value): Value =>
        isApproximate(height)
            ? height
            : {
                  value: height.value,
                  exact: sourceOf(height) ?? (height.value === 0 ? ZERO : null),
              };
    return compareValues(shown(a), shown(b));
}

/** Ordnung zweier gerundet gleicher Werte; ohne genauen Term gelten sie als gleich. */
function orderOf(a: Value, b: Value): Sign | null {
    const [first, second] = [sourceOf(a), sourceOf(b)];
    return first === null || second === null ? 0 : provenOrder(first, second);
}

/** Vergleicht zwei Enden derselben Art; `sign` −1 steht für untere Enden, 1 für obere. */
function compareEnds(a: RangeEnd, b: RangeEnd, sign: -1 | 1): number {
    if (a.value === null || b.value === null) {
        return sign * (Number(a.value === null) - Number(b.value === null));
    }
    const order = compareHeights(a.value, b.value);
    return order === 0 ? sign * (Number(a.isAttained) - Number(b.isAttained)) : order;
}

/** Ob der nächste Teil an den vorigen anschließt oder ihn überlappt */
function isConnected(high: RangeEnd, low: RangeEnd): boolean {
    if (high.value === null || low.value === null) return true;
    const order = compareHeights(low.value, high.value);
    return order < 0 || (order === 0 && (low.isAttained || high.isAttained));
}

/**
 * Von zwei gleichen Enden das genommene, möglichst mit exaktem Wert. Ist eines nur gerundet gleich,
 * wie 5 + 10⁻¹⁶ neben 5, gilt das für beide. erf(50) und erf(100) sind zu nah an 1, um sie zu
 * unterscheiden; dann steht dort nur die gerundete Zahl. Ein Wert irgendwo über 10³⁰⁸ kann auch
 * größer sein als 10⁴⁰⁰.
 */
function joinValues(a: Value, b: Value): Value {
    const heights = [a, b];
    const beyond = heights.find(isBeyond);
    if (beyond !== undefined) return beyond;
    const order = orderOf(a, b);
    if (order === null) return heights.find(isApproximate) ?? approximation(a.value);
    const inexact = heights.find(order === 0 ? isDisguised : isApproximate);
    return inexact ?? (a.exact === null ? b : a);
}

/** Das äußere von zwei Enden */
function joinEnds(a: RangeEnd, b: RangeEnd, sign: -1 | 1): RangeEnd {
    if (a.value === null || b.value === null) return a.value === null ? a : b;
    const order = compareHeights(a.value, b.value);
    if (order !== 0) return order === sign ? a : b;
    return { value: joinValues(a.value, b.value), isAttained: a.isAttained || b.isAttained };
}

/** Vereinigt überlappende und anschließende Teile. */
function unite(parts: readonly RangePart[]): RangePart[] {
    const united: RangePart[] = [];
    for (const part of parts.toSorted((a, b) => compareEnds(a.low, b.low, -1))) {
        const last = united.at(-1);
        if (last === undefined || !isConnected(last.high, part.low)) {
            united.push(part);
            continue;
        }
        const low = joinEnds(last.low, part.low, -1);
        const high = joinEnds(last.high, part.high, 1);
        const isPoint = isSingle(last) && isSingle(part);
        united[united.length - 1] = isPoint ? { low, high: low } : { low, high };
    }
    return united;
}

/** Ende, dem sich f auf einem offenen Abschnitt nur nähert */
const approached = (edge: Edge): RangeEnd | null => {
    if (edge.type === 'infinite') return { value: null, isAttained: false };
    return edge.type === 'finite' ? { value: edge.value, isAttained: false } : null;
};

/** Ob beide Ränder auf derselben Seite ins Unendliche laufen; dazwischen kehrt f um. */
const isTurning = (start: Edge, end: Edge): boolean =>
    start.type === 'infinite' && end.type === 'infinite' && start.sign === end.sign;

/**
 * Werte im Inneren einer Zelle, auf der f stetig ist: Jeder zwischen denen an beiden Rändern kommt
 * vor. Kennt man den Grenzwert an einem Rand nicht, zählt nur, was in der Mitte sicher vorkommt.
 */
function partOf(cell: Cell, start: Edge, end: Edge, middle: () => Value): RangePart | null {
    if (cell.sign === 0) return pointPart(start.type === 'finite' ? start.value : middle());
    const own = (): RangeEnd => ({ value: middle(), isAttained: true });
    const a = approached(start) ?? own();
    const b = isTurning(start, end) ? own() : (approached(end) ?? own());
    if (Number.isNaN(a.value?.value) || Number.isNaN(b.value?.value)) return null;
    const order = a.value === null || b.value === null ? 0 : compareHeights(a.value, b.value);
    const isAscending =
        a.value === null || b.value === null
            ? (start.type === 'infinite' && start.sign < 0) ||
              (start.type !== 'infinite' && end.type === 'infinite' && end.sign > 0)
            : order < 0 || (order === 0 && cell.sign !== -1);
    return isAscending ? { low: a, high: b } : { low: b, high: a };
}

/**
 * Vereinigung aller Werte im Intervall; `null`, wenn f dort nirgends erklärt ist. Ohne Teile hat f
 * Werte, aber keiner lässt sich angeben, wie bei 1/x^(10³⁰⁹) außerhalb von ±1.
 */
export function imageOf({ slopes, places, heightAt }: Anatomy): ValueSet | null {
    const placeAt = (x: Value): Place | undefined => places.find((place) => place.x === x);
    const nodes = [...slopes.slice(0, 1).map(({ from }) => from), ...slopes.map(({ to }) => to)];
    const heights = new Map(
        nodes.map((x) => {
            const place = placeAt(x);
            return [x, place === undefined ? heightAt(x) : place.own] as const;
        }),
    );
    const edgeAt = (x: Value, side: 'above' | 'below'): Edge => {
        const height = heights.get(x);
        const isKnown = height != null && !Number.isNaN(height.value);
        return placeAt(x)?.[side] ?? (isKnown ? finite(height) : { type: 'unknown' });
    };
    const parts: RangePart[] = [...heights.values()]
        .filter((height) => height !== null)
        .filter(({ value }) => !Number.isNaN(value))
        .map(pointPart);
    let isComplete = places.every(({ isUnsettled }) => !isUnsettled);
    for (const cell of slopes) {
        if (cell.sign === 'undefined') continue;
        const [start, end] = [edgeAt(cell.from, 'above'), edgeAt(cell.to, 'below')];
        const part = partOf(cell, start, end, () => {
            const middle = (cell.from.value + cell.to.value) / 2;
            // Als genaue Stelle verrät sie, ob der Wert wie bei 2^(x⁹) nur gerundet null ist.
            return measured(heightAt({ value: middle, exact: number(fromNumber(middle)) }));
        });
        if (part !== null) parts.push(part);
        const isKnown = start.type !== 'unknown' && end.type !== 'unknown';
        isComplete &&= part !== null && (isKnown || cell.sign === 0) && cell.sign !== 'open';
    }
    const isNowhere = parts.length === 0 && slopes.every(({ sign }) => sign === 'undefined');
    return isNowhere ? null : { parts: unite(parts), isComplete };
}

/** Über dem Zahlenbereich ist ohne exakten Term nur die Größenordnung bekannt. */
const isMeasured = ({ value, exact }: Value): boolean => exact !== null || Number.isFinite(value);

/** Ob der Teil nur aus einem einzelnen Wert besteht */
export const isPointPart = ({ low, high }: RangePart): boolean =>
    low.value !== null &&
    high.value !== null &&
    low.isAttained &&
    high.isAttained &&
    isMeasured(low.value) &&
    compareHeights(low.value, high.value) === 0;

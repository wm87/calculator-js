import type { CarefulEvaluator, Frame } from './careful.ts';
import {
    blurAt,
    COLUMNS,
    GOLDEN_RATIO,
    middleOf,
    pairsOf,
    type Curve,
    type Sample,
    type SamplePoint,
} from './curve.ts';
import { isDiverging } from './search.ts';

/** Schmaler wird kein Abschnitt zerlegt; das ist auch auf scharfen Bildschirmen unter 0,2 Pixel. */
const FINEST_CELLS = 5 * COLUMNS;
/** Kleinere Sprünge sind auf dem Bild nicht höher als die Linie breit ist. */
const SMALLEST_JUMP = 0.004;
/** Unregelmäßige Lage der Proben: An einem festen Raster sieht eine schnelle Schwingung glatt aus. */
const PROBES = [0.2887, 0.5257, 0.8119] as const;
/** Ohne Einschließungen finden nur viele Stichproben schmale Spitzen. */
const DENSE_PROBES = Array.from(
    { length: 12 },
    (_, index) => ((index + 1) * GOLDEN_RATIO) % 1,
).sort((a, b) => a - b);

/** Dieser Anteil eines Sprungs muss auch in beliebig kleinen Abschnitten bleiben. */
const REMAINING_JUMP = 0.3;
/** Weniger Halbierungen reichen nicht, um einen Sprung von einem steilen Stück zu trennen. */
const MIN_HALVINGS = 8;
const MAX_HALVINGS = 120;
/**
 * So viele Halbierungen kostet ein Bild höchstens, genug für über tausend Pole und Sprünge. Was so
 * oft springt oder schwingt, füllt ohnehin ein Band.
 */
const MAX_EXAMINATIONS = 60_000;
/** So viele genaue Werte zeigen, ob eine Kurve an einer Lücke ins Unendliche läuft. */
const TREND_STEPS = 12;
/** Abstände der Proben neben einem Sprung in Schritten */
const BANK_STEPS = [2, 3, 5] as const;

/** Abschnitt, auf den ein Höhenunterschied eingegrenzt ist */
interface Rise {
    readonly left: Sample;
    readonly right: Sample;
    readonly halvings: number;
    /** Stelle ohne Wert dazwischen, falls eine gefunden wurde */
    readonly gap: Sample | null;
}

/** Ob es an der Stelle einen Wert gibt; `null` steht für eine nicht mehr berechnete. */
const isDefined = (sample: Sample | null): sample is Sample =>
    sample !== null && !Number.isNaN(sample.y);

/**
 * Zieht den Linienzug von links nach rechts. Er ist dichter, wo die Kurve gekrümmt ist, reißt an
 * Polen, Sprüngen und Rändern des Definitionsbereichs ab und reicht bis dicht an sie heran.
 */
export class LineTracer {
    readonly #curve: Curve;
    readonly #evaluator: CarefulEvaluator;
    readonly #frame: Frame;
    readonly #breaks: ReadonlySet<number>;
    readonly #points: SamplePoint[] = [];
    /** Bis hierher reicht die Lücke nach dem letzten Abriss. */
    #resume = -Infinity;
    #remaining = MAX_EXAMINATIONS;

    constructor(
        curve: Curve,
        evaluator: CarefulEvaluator,
        frame: Frame,
        breaks: ReadonlySet<number>,
    ) {
        this.#curve = curve;
        this.#evaluator = evaluator;
        this.#frame = frame;
        this.#breaks = breaks;
    }

    /** Verbindet benachbarte Stützstellen, wie die Kurve zwischen ihnen verläuft. */
    trace(nodes: readonly Sample[]): readonly SamplePoint[] {
        const [first] = nodes;
        if (first !== undefined) this.#add(first);
        const probes = this.#curve.enclose === null ? DENSE_PROBES : PROBES;
        for (const [left, right] of pairsOf(nodes)) {
            this.#refine(left, right, probes);
            this.#add(right);
        }
        return this.#points;
    }

    /** `null`, wo der Rechenaufwand für dieses Bild nicht mehr reicht */
    sampleAt(x: number): Sample | null {
        const y = this.#breaks.has(x) ? NaN : this.#evaluator.decide(x);
        return y === null ? null : { x, y };
    }

    /** Einzelner Wert ohne Anschluss wie sgn(0) = 0; die Linie geht nicht durch ihn. */
    isStray({ x, y }: Sample): boolean {
        if (this.#curve.blur > 0 || Number.isNaN(y)) return false;
        const { value } = this.#evaluator;
        const step = Math.max(2 * Number.EPSILON * Math.abs(x), 1e-300);
        const [before, after] = [value(x - step), value(x + step)];
        if (this.#isSame(before, y) || this.#isSame(after, y)) return false;
        return [2, 3].every(
            (count) =>
                this.#isSame(value(x - count * step), before) &&
                this.#isSame(value(x + count * step), after),
        );
    }

    // --- Punkte ---

    #add({ x, y }: Sample): void {
        if (x < this.#resume) return;
        this.#points.push({ x, y: Number.isNaN(y) ? null : this.#frame.heightOf(y) });
    }

    /** Lässt die Linie in `last` enden; was dahinter schon gezeichnet ist, war verschmiert. */
    #endAt(last: Sample): void {
        for (;;) {
            const point = this.#points.at(-1);
            if (point === undefined || point.y === null || point.x < last.x) break;
            this.#points.pop();
        }
        this.#add(last);
    }

    #resumeAt(first: Sample): void {
        this.#add(first);
        this.#resume = Math.max(this.#resume, first.x);
    }

    // --- Verlauf zwischen zwei Punkten ---

    #refine(a: Sample, b: Sample, probes: readonly number[] = PROBES): void {
        if (b.x <= this.#resume) return;
        const { from, to } = this.#frame;
        if (b.x - a.x <= Math.max((to - from) / FINEST_CELLS, blurAt(this.#curve, b.x))) {
            this.#connect(a, b);
            return;
        }
        // Ohne Proben bleibt es bei der geraden Verbindung.
        const inner = probes
            .map((share) => this.sampleAt(a.x + share * (b.x - a.x)))
            .filter((sample) => sample !== null);
        if (this.#isStraight(a, inner, b)) return;
        pairsOf([a, ...inner, b]).forEach(([left, right], index) => {
            if (index > 0) this.#add(left);
            this.#refine(left, right);
        });
    }

    #isStraight(a: Sample, inner: readonly Sample[], b: Sample): boolean {
        if (!isDefined(a) && !isDefined(b)) return !inner.some(isDefined);
        const { heightOf, tolerance } = this.#frame;
        const start = heightOf(a.y);
        const slope = (heightOf(b.y) - start) / (b.x - a.x);
        // Mit NaN ist kein Vergleich wahr: Der Rand des Definitionsbereichs gilt als Krümmung.
        return inner.every(
            ({ x, y }) => Math.abs(heightOf(y) - start - slope * (x - a.x)) <= tolerance,
        );
    }

    /** Verbindet zwei dicht benachbarte Punkte, wenn kein Rand, Pol oder Sprung dazwischen liegt. */
    #connect(a: Sample, b: Sample): void {
        if (!isDefined(a) || !isDefined(b)) {
            if (isDefined(a)) this.#leave(a, b);
            if (isDefined(b)) this.#enter(a, b);
            return;
        }
        if (this.#isSame(a.y, b.y)) return;
        const rise = this.#narrow(a, b);
        if (rise === null) return;
        const { left, right, gap } = rise;
        const banks =
            gap === null
                ? this.#banksOf(rise)
                : ([this.#approach(left, gap), this.#approach(right, gap)] as const);
        if (banks === null) return;
        const [before, after] = banks;
        this.#endAt(before);
        this.#add({ x: gap?.x ?? after.x, y: NaN });
        this.#resumeAt(after);
    }

    /** Führt die Linie von `a` bis an die Lücke bei `gap`. */
    #leave(a: Sample, gap: Sample): void {
        const last = this.#approach(a, gap);
        // Eine nur gerundet bekannte Lücke kann dicht neben dem Sprung liegen, den sie meint.
        if (this.#curve.blur > 0 && last.x > a.x) this.#connect(a, last);
        this.#endAt(last);
    }

    /** Beginnt die Linie an der Lücke bei `gap` und führt sie bis `b`. */
    #enter(gap: Sample, b: Sample): void {
        const first = this.#approach(b, gap);
        this.#resumeAt(first);
        if (this.#curve.blur > 0 && first.x < b.x) this.#connect(first, b);
    }

    /** Grenzt den Höhenunterschied so weit wie möglich ein; `null`, wenn die Kurve nur steil ist. */
    #narrow(a: Sample, b: Sample): Rise | null {
        const change = this.#difference(a, b);
        let [left, right, halvings] = [a, b, 0];
        while (right.x - left.x > blurAt(this.#curve, right.x)) {
            const x = middleOf(left.x, right.x);
            if (x <= left.x || x >= right.x) break;
            // Auf welcher Seite des Pols x liegt, ist auf dem Bild nicht mehr zu sehen.
            const isFound = halvings >= MIN_HALVINGS && this.#isPole(left, right);
            if (isFound && this.#evaluator.isBlind(x)) break;
            if (!this.#examine()) return null;
            const middle = this.sampleAt(x);
            if (middle === null) return null;
            if (Number.isNaN(middle.y)) return { left, right, halvings, gap: middle };
            const [before, after] = [
                this.#difference(left, middle),
                this.#difference(middle, right),
            ];
            // Ein steiles, aber stetiges Stück verteilt seine Höhe irgendwann auf beide Hälften.
            if (Math.max(before, after) < REMAINING_JUMP * change) return null;
            if (before >= after) right = middle;
            else left = middle;
            halvings += 1;
        }
        return { left, right, halvings, gap: null };
    }

    /**
     * Die Ufer eines Sprungs. Dort stehen die Werte still; schwanken sie auch dicht daneben, sind es
     * Rundungsreste oder ein steiles Stück. Ein einzelner Wert dazwischen gehört zu keinem der beiden.
     */
    #banksOf({ left, right, halvings }: Rise): readonly [Sample, Sample] | null {
        const isBlurred = this.#curve.blur > 0;
        if (!isBlurred && this.#isPole(left, right)) return [left, right];
        const step = isBlurred ? blurAt(this.#curve, right.x) / 4 : right.x - left.x;
        const bankOf = (end: Sample, direction: -1 | 1): Sample | null => {
            const beside = BANK_STEPS.map((count) =>
                this.sampleAt(end.x + direction * count * step),
            ).filter(isDefined);
            const heights = beside.map(({ y }) => (isBlurred ? y : this.#frame.heightOf(y)));
            const change = isBlurred ? Math.abs(right.y - left.y) : this.#difference(left, right);
            if (Math.max(...heights) - Math.min(...heights) > REMAINING_JUMP * change) return null;
            const [nearest = end] = beside;
            return this.#isSame(nearest.y, end.y) ? end : nearest;
        };
        // Weit draußen liegen zu wenige Zahlen dazwischen; dann gilt nur ein Pol als erkannt.
        if (isBlurred || halvings >= MIN_HALVINGS) {
            const [before, after] = [bankOf(left, -1), bankOf(right, 1)];
            if (before !== null && after !== null) return [before, after];
        }
        return this.#isPole(left, right) ? [left, right] : null;
    }

    /** Letzter Punkt vor einer Stelle ohne Wert; vor einem Pol liegt er außerhalb des Bilds. */
    #approach(inside: Sample, outside: Sample): Sample {
        let [near, far] = [inside, outside];
        const path = [near];
        for (let count = 0; count < MAX_HALVINGS; count += 1) {
            const x = middleOf(near.x, far.x);
            // Einen Differenzenquotienten weiter zu verfolgen, als er selbst reicht, sagt nichts.
            const isBlurred = Math.abs(far.x - near.x) < blurAt(this.#curve, far.x) / 4;
            if (isBlurred || x === near.x || x === far.x || !this.#examine()) break;
            const middle = this.sampleAt(x);
            if (middle === null) break;
            if (!isDefined(middle)) {
                far = middle;
                continue;
            }
            const isLeaving = this.#isLeaving(near.y, middle.y);
            near = middle;
            path.push(near);
            if (isLeaving) break;
        }
        if (this.#curve.blur > 0) return this.#stepBack(far, inside);
        const { index, x, y } = this.#lastConfirmed(path);
        const settled = path.slice(0, index + 1);
        const isRight = settled.at(-1)?.y === y;
        const trend = isRight ? settled.map((sample) => sample.y) : this.#trendOf(settled);
        const [first = 0, last = 0] = [trend[0], trend.at(-1)];
        if (!isDiverging(trend) || Math.abs(last) === Infinity) return { x, y };
        return { x, y: last > first ? Infinity : -Infinity };
    }

    /**
     * Letzter Punkt des Wegs, dessen Wert feststeht. Dicht an einer Lücke hebt sich so viel auf,
     * dass auch die genaue Rechnung nichts mehr weiß; davor steht der Wert überall fest.
     */
    #lastConfirmed(path: readonly Sample[]): Sample & { readonly index: number } {
        const confirm = (index: number): (Sample & { readonly index: number }) | null => {
            const { x, y } = path[index] ?? { x: NaN, y: NaN };
            const known = this.#evaluator.confirm(x, y, SMALLEST_JUMP * this.#frame.height);
            return known === null ? null : { index, x, y: known };
        };
        const end = confirm(path.length - 1);
        if (end !== null) return end;
        let best = { index: 0, ...(path[0] ?? { x: NaN, y: NaN }) };
        for (let [low, high] = [0, path.length - 1]; high - low > 1;) {
            const middle = Math.floor((low + high) / 2);
            const found = confirm(middle);
            if (found === null) high = middle;
            else [low, best] = [middle, found];
        }
        return best;
    }

    /** Verlauf ohne Auslöschung; dafür genügen wenige Stellen in gleichen Abständen des Wegs. */
    #trendOf(path: readonly Sample[]): number[] {
        const step = Math.ceil(path.length / TREND_STEPS);
        return path
            .filter((_, index) => (path.length - 1 - index) % step === 0)
            .flatMap(({ x, y }) => this.#evaluator.confirm(x, y, 0) ?? []);
    }

    /** Dicht an einer Lücke reicht ein Differenzenquotient über sie hinweg und sagt nichts aus. */
    #stepBack(gap: Sample, inside: Sample): Sample {
        const direction = Math.sign(inside.x - gap.x);
        const clear = this.sampleAt(gap.x + (direction * blurAt(this.#curve, gap.x)) / 2);
        return isDefined(clear) ? clear : inside;
    }

    /** Ob der Weg vom ersten zum zweiten Wert weiter vom Bild wegführt; davor käme er noch hinein. */
    #isLeaving(previous: number, next: number): boolean {
        const excess = (y: number): number => Math.abs(y - this.#frame.heightOf(y));
        return excess(next) > excess(previous);
    }

    /** Ob die Linie von weit unter dem Bild bis weit darüber springt oder umgekehrt */
    #isPole(left: Sample, right: Sample): boolean {
        return this.#difference(left, right) >= 2 * this.#frame.height;
    }

    #difference(a: Sample, b: Sample): number {
        const { heightOf } = this.#frame;
        return Math.abs(heightOf(a.y) - heightOf(b.y));
    }

    #isSame(a: number, b: number): boolean {
        const { heightOf, height } = this.#frame;
        return Math.abs(heightOf(a) - heightOf(b)) <= SMALLEST_JUMP * height;
    }

    /** Zählt eine Halbierung; `false`, wenn der Aufwand für dieses Bild verbraucht ist. */
    #examine(): boolean {
        this.#remaining -= 1;
        return this.#remaining >= 0;
    }
}

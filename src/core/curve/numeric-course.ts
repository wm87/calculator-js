import type { Value } from '../calculus/value.ts';
import { TooManyZeros, type Interval } from '../calculus/zeros.ts';
import type { Cell, Range } from './anatomy.ts';
import { GOLDEN_RATIO } from './curve.ts';
import { slopeOf } from './difference.ts';
import { approximation } from './edges.ts';
import { rounded, type NumericProbe } from './numeric-probe.ts';
import {
    borderBetween,
    climb,
    MAX_BREAKS,
    narrow,
    noiseAt,
    placeError,
    PROVEN_BISECTIONS,
    roundingOf,
    sampleOf,
    SCAN_POINTS,
    tidy,
    type Sample,
} from './scan.ts';
import type { Sign } from './signs.ts';

/**
 * Verlauf einer Funktion zwischen zwei Sprüngen, nur aus ihren Werten: wo sie steigt, fällt oder
 * gleich bleibt und an welchen Stellen das wechselt.
 */

/** Auch in kurzen Abschnitten liegen so viele Stützstellen. */
const MIN_POINTS = 16;
/** Zusätzliche Stützstellen neben besonderen Stellen, als Zweierpotenzen des Rasters */
const EDGE_STEPS = [-1, -2, -3, -4, -6, -8, -10, -13, -16, -20, -24, -28] as const;
/** Lage der Proben zwischen zwei Stellen; an einem festen Raster sähe jede Schwingung glatt aus. */
const PROBE_SHARE = 0.381966;
/** So oft wird ein Abschnitt geteilt, in dem eine Probe aus der Reihe fällt. */
const MAX_DEPTH = 5;
const MAX_SAMPLES = 20_000;
/** An so vielen Stellen wird der Verlauf jedes Abschnitts nachgeprüft. */
const CHECKS = 24;
const MAX_NOISE = 2 ** -6;
/** So viele Rundungsfehler muss ein Unterschied mindestens betragen, um einer zu sein. */
const NOTICEABLE = 4;
/** Zwischen diesen Stellen eines flachen Stücks vergleicht die genaue Rechnung. */
const FLAT_SHARES = [0.04, 0.31, 0.69, 0.96] as const;
/** Kürzere flache Stücke sind der Scheitel eines Extremums und kein Plateau. */
const TINY_RUN = 4;

/** Umgebungen einer Extremstelle, in denen die Steigung ihr Vorzeichen wechseln soll */
const PEAK_REACHES = [2 ** -20, 2 ** -14, 2 ** -8, 2 ** -2, 1] as const;
/** So genau, relativ gerechnet, ist eine Extremstelle ohne und mit Knick bekannt. */
const PEAK_ERROR = 1e-9;
const KINK_ERROR = 2 ** -46;
/** So weit liegt die höchste gefundene Stelle höchstens neben einer Spitze. */
const TOP_ERROR = 2 ** -40;
const POLE_FACTOR = 1e6;
/** Ungenauer bekannte Extremstellen, relativ zu ihrer Größe, sucht die genaue Rechnung noch einmal. */
const COARSE = 2 ** -20;
/** So oft hintereinander muss der Unterschied beider Steigungen bleiben. */
const KINK_EVIDENCE = 3;
/**
 * Von Schritt zu Schritt bleibt der Unterschied an einem Knick gleich, an einer Spitze wie bei √|x|
 * wächst er. Kleiner wird er schon bei |x|^1,05; auf das Achtfache wächst er nur durch Rundung.
 */
const KINK_RATIOS = [0.9, 7.5] as const;
/** Neben einer Extremstelle wird hier der Fehler durch Auslöschung gemessen, relativ zum Platz. */
const KINK_LOSS_SHARES = [-0.0137, 0.0113, 0.131] as const;
/** Noch dichter an null verlieren Potenzen wie x⁵ schon ihre Ziffern. */
const SMALLEST_REACH = 2 ** -180;

const signOf = (value: number): Sign => (value > 0 ? 1 : value < 0 ? -1 : 0);

/** Ob f von links nach rechts steigt (`sign` 1) oder fällt (−1) oder gleich bleibt, auch bei ∞ */
const follows = (left: Sample, right: Sample, sign: number): boolean =>
    sign > 0 ? left.y <= right.y : left.y >= right.y;

/** Abschnitt mit gleichbleibendem Verlauf zwischen zwei Stützstellen */
interface Run {
    /** `open`, wenn sich in Gleitkomma nichts ändert und auch die genaue Rechnung nichts klärt */
    readonly sign: Sign | 'open';
    readonly first: number;
    readonly last: number;
}

/** Hängt einen Abschnitt an oder verlängert den letzten, wenn der Verlauf derselbe bleibt. */
function append(runs: Run[], run: Run): void {
    const last = runs.at(-1);
    if (last?.sign === run.sign) runs[runs.length - 1] = { ...last, last: run.last };
    else runs.push(run);
}

/** Ob auf Vergleiche ohne Änderung nur noch solche mit dem Verlauf des Nachbarn folgen */
function isPlateauFirst(
    changes: readonly (Run['sign'] | null | undefined)[],
    neighbour: Run['sign'] | undefined,
): neighbour is Sign {
    const end = changes.findIndex((change) => change !== 0);
    return end > 0 && changes.slice(end).every((change) => change === neighbour);
}

export class NumericCourse {
    /** Stellen, an denen f abknickt */
    readonly kinks = new Set<number>();
    /** Stellen mit einem einzelnen Wert, den kein Raster trifft, wie sin(x) − floor(sin x) bei π/2 */
    readonly hidden = new Set<number>();
    /** Werte an den gefundenen Stellen */
    readonly heights = new Map<number, Value>();
    /** Wie weit eine gefundene Stelle daneben liegen kann */
    readonly errors = new Map<number, number>();
    readonly #probe: NumericProbe;
    /** Stellen, an denen f abknicken kann; daneben liegen zusätzliche Stützstellen. */
    readonly #corners: readonly number[];
    #count = 0;

    constructor(probe: NumericProbe, corners: readonly number[]) {
        this.#probe = probe;
        this.#corners = corners;
    }

    /** Teilt einen Abschnitt ohne Lücken und Sprünge an Extremstellen und an Enden von Plateaus. */
    divide(range: Range, isOpenEnd: (x: Range['from']) => boolean): Cell[] {
        const samples = this.#sampleInside(range, isOpenEnd);
        if (samples.length < MIN_POINTS / 2) {
            const middle = (range.from.value + range.to.value) / 2;
            return [{ ...range, sign: this.#probe.isDefinedAt(middle) ? 'open' : 'undefined' }];
        }
        const runs = this.#runsOf(samples);
        this.#count += runs.length - 1;
        if (this.#count > MAX_BREAKS) throw new TooManyZeros();
        let start = range.from;
        return runs.map((run, index): Cell => {
            const next = runs[index + 1];
            const end =
                next === undefined
                    ? range.to
                    : rounded(this.#turnBetween(samples, run, next, start.value));
            const cell = { from: start, to: end, sign: run.sign };
            start = end;
            return this.#isConfirmed(cell) ? cell : { ...cell, sign: 'open' };
        });
    }

    // --- Stützstellen ---

    #sampleAt = (x: number): Sample => ({ x, y: this.#probe.value(x) });

    /** Stützstellen im Inneren; ein Ende, an dem f stetig ist, gehört selbst dazu. */
    #sampleInside({ from, to }: Range, isOpenEnd: (x: Range['from']) => boolean): Sample[] {
        const { value, interval } = this.#probe;
        const [low, high] = [from.value, to.value];
        const share = (high - low) / (interval.to - interval.from);
        const count = Math.max(MIN_POINTS, Math.ceil(share * SCAN_POINTS));
        const step = (high - low) / count;
        const beside = [low, high, ...this.#corners]
            .flatMap((x) =>
                EDGE_STEPS.flatMap((exponent) => [-1, 1].map((side) => side * step * 2 ** exponent))
                    .filter((shift) => Math.abs(shift) > this.#probe.clearanceAt(x))
                    .map((shift) => x + shift),
            )
            .filter((x) => x > low && x < high)
            .map(this.#sampleAt);
        const ends = [from, to]
            .filter((x) => !isOpenEnd(x))
            .map((x) => ({ x: x.value, y: this.#probe.heightAt(x.value).value }));
        const grid = sampleOf(value, { from: low, to: high }, count).slice(1, -1);
        const inner = [...grid, ...beside].toSorted((a, b) => a.x - b.x);
        const note = (left: Sample, right: Sample): void => {
            this.#noteBorder(left, right, [low, high]);
        };
        inner.slice(1).forEach((right, index) => {
            note(inner[index] ?? right, right);
        });
        const samples = [...inner, ...ends]
            .filter(({ y }) => !Number.isNaN(y))
            .toSorted((a, b) => a.x - b.x);
        return samples.length < 2 ? samples : this.#refine(samples, note);
    }

    /** Merkt den Rand einer Lücke, die der Suche nach Sprüngen entgangen ist. */
    #noteBorder(left: Sample, right: Sample, ends: readonly number[]): void {
        if (Number.isNaN(left.y) === Number.isNaN(right.y)) return;
        const probe = this.#probe;
        const [low, high] = borderBetween(probe.value, left.x, right.x);
        const middle = low + (high - low) / 2;
        const x = tidy(middle, placeError(middle, probe.interval));
        const isKnown = [...ends, ...this.hidden].some(
            (other) => Math.abs(other - x) <= 8 * probe.clearanceAt(other),
        );
        if (!isKnown) this.hidden.add(x);
    }

    /** Ergänzt Stützstellen, wo f zwischen zweien aus dem Rahmen fällt. */
    #refine(samples: readonly Sample[], note: (left: Sample, right: Sample) => void): Sample[] {
        const result: Sample[] = samples.slice(0, 1);
        const add = (left: Sample, right: Sample, depth: number): void => {
            const middle = this.#sampleAt(left.x + PROBE_SHARE * (right.x - left.x));
            const isInside = middle.x > left.x && middle.x < right.x;
            if (isInside && Number.isNaN(middle.y)) {
                note(left, middle);
                note(middle, right);
            } else if (isInside) {
                const isBetween = [1, -1].some(
                    (sign) => follows(left, middle, sign) && follows(middle, right, sign),
                );
                const isDeeper = !isBetween && depth < MAX_DEPTH;
                if (isDeeper) add(left, middle, depth + 1);
                else result.push(middle);
                if (isDeeper) {
                    add(middle, right, depth + 1);
                    return;
                }
            }
            result.push(right);
            if (result.length > MAX_SAMPLES) throw new TooManyZeros();
        };
        samples.slice(1).forEach((right, index) => {
            add(samples[index] ?? right, right, 0);
        });
        return result;
    }

    // --- Verlauf ---

    /** Rundungsfehler einschließlich dessen, was durch Auslöschung oder Überlauf verloren geht */
    #noiseAt = (sample: Sample): number =>
        this.#probe.isOverflowAt(sample.x)
            ? Infinity
            : noiseAt(this.#probe.value, sample) + this.#probe.lossAt(sample.x);

    #runsOf(samples: readonly Sample[]): Run[] {
        const noises = samples.map(this.#noiseAt);
        const raw: Run[] = [];
        samples.slice(1).forEach(({ y }, index) => {
            const change = y - (samples[index]?.y ?? NaN);
            const noise = NOTICEABLE * ((noises[index] ?? 0) + (noises[index + 1] ?? 0));
            const sign = Math.abs(change) <= noise ? 0 : signOf(change);
            append(raw, { sign, first: index, last: index + 1 });
        });
        const runs: Run[] = [];
        raw.forEach((run, index) => {
            const neighbours = [raw[index - 1]?.sign, raw[index + 1]?.sign];
            const parts = run.sign === 0 ? this.#divideFlat(samples, run, neighbours) : [run];
            for (const part of parts) append(runs, part);
        });
        return runs;
    }

    /** Verlauf eines Abschnitts, auf dem sich in Gleitkomma nichts ändert; leer an einem Scheitel */
    #divideFlat(
        samples: readonly Sample[],
        run: Run,
        [before, after]: readonly (Run['sign'] | undefined)[],
    ): Run[] {
        const { first, last } = run;
        const isAlone = before === undefined && after === undefined;
        const isTiny = last - first < TINY_RUN && !isAlone;
        const changes = isTiny ? [before, after] : this.#changesOver(samples, run);
        const isTurning = before !== undefined && after !== undefined && before !== after;
        // Die Extremstelle liegt irgendwo im flachen Stück; es gehört zu keinem der Nachbarn.
        if (isTurning && changes[0] === before && changes.at(-1) === after) return [];
        const known = changes.filter((change) => change !== undefined);
        const [sign = 0] = known;
        if (sign !== null && known.every((own) => own === sign)) return [{ ...run, sign }];
        if (isPlateauFirst(changes, after)) {
            const end = this.#plateauEnd(samples, first, last);
            return [
                { sign: 0, first, last: end },
                { sign: after, first: end, last },
            ];
        }
        if (isPlateauFirst(changes.toReversed(), before)) {
            const end = this.#plateauEnd(samples, last, first);
            return [
                { sign: before, first, last: end },
                { sign: 0, first: end, last },
            ];
        }
        return [{ ...run, sign: 'open' }];
    }

    /**
     * Letzte Stützstelle eines Plateaus, das bei `start` beginnt. Dahinter ändert sich f, aber noch
     * nicht in Gleitkomma: max(x; 0)³⁰⁰ + 1 steigt ab 0, die Gleitkommawerte erst ab 0,9.
     */
    #plateauEnd(samples: readonly Sample[], start: number, end: number): number {
        const xOf = (index: number): number => samples[index]?.x ?? NaN;
        const plateau = xOf(start) + FLAT_SHARES[0] * (xOf(end) - xOf(start));
        let [flat, other] = [start, end];
        while (Math.abs(other - flat) > 1) {
            const middle = Math.floor((flat + other) / 2);
            const [change] = this.#probe.changesBetween([plateau, xOf(middle)]);
            if (change === 0) flat = middle;
            else other = middle;
        }
        return flat;
    }

    /**
     * Prüft an anderen, unregelmäßig verteilten Stellen, ob f wirklich nur steigt oder fällt. Dicht
     * neben 2 schwingt cos(1/(x − 2)) schneller, als jedes Raster zeigt.
     */
    #isConfirmed({ from, to, sign }: Cell): boolean {
        const width = to.value - from.value;
        if (this.#probe.isMisleadingAt(from.value + 0.47 * width)) return false;
        if (sign !== 1 && sign !== -1) return true;
        const checks = Array.from({ length: CHECKS }, (_, index) => {
            const shift = 0.8 * (((index * GOLDEN_RATIO) % 1) - 0.5);
            return this.#sampleAt(from.value + ((index + 0.5 + shift) / CHECKS) * width);
        });
        return checks.slice(1).every((right, index) => {
            const left = checks[index] ?? right;
            if (follows(left, right, sign)) return true;
            const change = sign * (right.y - left.y);
            const noise = NOTICEABLE * (this.#noiseAt(left) + this.#noiseAt(right));
            // Rauscht f so stark, wie es selbst groß ist, schwingt es schneller, als x genau ist.
            return -change <= noise && noise <= MAX_NOISE * Math.abs(left.y);
        });
    }

    /** Wo sich in Gleitkomma nichts ändert, entscheidet die genaue Rechnung: 1 + e^(−x²) fällt. */
    #changesOver(samples: readonly Sample[], { first, last }: Run): (Sign | null)[] {
        const [start, end] = [samples[first]?.x ?? NaN, samples[last]?.x ?? NaN];
        return this.#probe.changesBetween(
            FLAT_SHARES.map((share) => start + share * (end - start)),
        );
    }

    /** Stelle, an der ein Verlauf in den nächsten übergeht; `start` ist die vorige dieser Art. */
    #turnBetween(samples: readonly Sample[], run: Run, next: Run, start: number): number {
        const border = samples[run.last] ?? { x: NaN, y: NaN };
        const low = Math.max(start, samples[run.last - 1]?.x ?? border.x);
        const high = samples[next.first + 1]?.x ?? border.x;
        const [isFlat, isNextFlat] = [run, next].map(({ sign }) => sign === 0 || sign === 'open');
        if (typeof run.sign === 'number' && isFlat !== true && isNextFlat !== true) {
            const [from, to] = [samples[run.first]?.x ?? low, samples[next.last]?.x ?? high];
            return this.#locatePeak(low, high, run.sign, { from, to, best: border.x });
        }
        const flat = isFlat === true ? run : next;
        const plateau = samples[Math.floor((flat.first + flat.last) / 2)] ?? border;
        return this.#locateBend(plateau, border.x, isFlat === true ? high : low, flat.sign === 0);
    }

    /** Ende eines Plateaus: Dahinter weicht f erstmals von seinem Wert ab. */
    #locateBend(plateau: Sample, inside: number, outside: number, isProven: boolean): number {
        const { value, interval } = this.#probe;
        const noise = NOTICEABLE * noiseAt(value, plateau);
        const [low, high] = [Math.min(inside, outside), Math.max(inside, outside)];
        const endAt = (tolerance: number): number =>
            narrow(
                low,
                high,
                (_, middle) => Math.abs(value(middle) - plateau.y) > tolerance === inside < outside,
            )[0];
        const x = endAt(noise);
        // Verlässt f das Plateau langsam, steht die Stelle entsprechend ungenau fest.
        const error = 4 * Math.abs(endAt(64 * noise + Number.MIN_VALUE) - x);
        const found = [x, error + placeError(x, interval)] as const;
        const place = this.#probe.settle(
            ...(isProven ? this.#provenEnd(plateau.x, ...found) : found),
        );
        // 1,1^(−900x) läuft in ein Plateau aus Nullen, das es nur als Gleitkommazahl gibt.
        const isLost = plateau.y === 0 && !this.#probe.isZeroAt(isProven ? plateau.x : place);
        this.heights.set(place, isLost ? approximation(0) : rounded(plateau.y));
        return place;
    }

    /** Ende eines Plateaus und sein Fehler; die genaue Rechnung zählt, wo es deutlich früher liegt. */
    #provenEnd(plateau: number, end: number, tolerance: number): readonly [number, number] {
        const hasLeft = (x: number): boolean =>
            (this.#probe.changesBetween([plateau, x])[0] ?? 0) !== 0;
        const inner = end - Math.sign(end - plateau) * tolerance;
        if (Math.abs(end - plateau) <= tolerance || !hasLeft(inner)) return [end, tolerance];
        const [low, high] = narrow(
            Math.min(plateau, inner),
            Math.max(plateau, inner),
            (_, x) => hasLeft(x) === plateau < end,
            PROVEN_BISECTIONS,
        );
        return [low, Math.max(tolerance, high - low)];
    }

    // --- Extremstellen ---

    /**
     * Extremstelle zwischen zwei Stützstellen. `sign` ist der Verlauf davor, `around` der ganze
     * Bereich, in dem f auf sie zu- und wieder von ihr wegläuft, und `best` die beste Stützstelle.
     */
    #locatePeak(
        from: number,
        to: number,
        sign: Sign,
        around: Interval & { readonly best: number },
    ): number {
        const probe = this.#probe;
        const f = probe.value;
        const highest = climb(f, from, to, sign);
        // Einen einzelnen Wert trifft die Suche nur, wenn er schon auf einer Stützstelle liegt.
        const peak = sign * f(around.best) > sign * f(highest) ? around.best : highest;
        const width = Math.min(peak - from, to - peak);
        const room = Math.min(peak - around.from, around.to - peak);
        const scale = probe.scaleAt(peak);
        // Neben der Spitze von √|x| sähe der Graph wieder glatt aus.
        const top = tidy(peak, TOP_ERROR * scale);
        const isKink = this.#isKink(sign * f(top) >= sign * f(peak) ? top : peak, room);
        const refined = isKink ? null : this.#refinePeak(peak, width, sign, { from, to });
        let x = refined ?? peak;
        let error = Math.max(
            (refined === null ? KINK_ERROR : PEAK_ERROR) * scale,
            this.#flatnessAt(peak, room),
        );
        if (!isKink && error > COARSE * scale) {
            [x, error] = this.#refinePrecisely(x, sign, around);
        }
        const place = probe.settle(x, error);
        const height = probe.exactHeight(place);
        const found = f(peak);
        this.#noteHidden(peak, width);
        // Eine geratene Stelle gilt nur, wenn f dort nicht schlechter ist als gefunden.
        const slack = 8 * Number.EPSILON * Math.abs(found);
        const isBetter = sign * (height?.value ?? f(place)) >= sign * found - slack;
        const chosen = isBetter ? place : x;
        if (isKink) this.kinks.add(chosen);
        const own = probe.isLostAt(chosen) ? probe.heightAt(chosen) : rounded(f(chosen));
        this.heights.set(chosen, (isBetter ? height : null) ?? own);
        this.errors.set(chosen, isBetter && height !== null ? 0 : error);
        return chosen;
    }

    /** Merkt einen einzelnen Wert oder einen schmalen Pol, der sich als Extremum zeigt. */
    #noteHidden(peak: number, width: number): void {
        const { value: f } = this.#probe;
        const beside = [-width / 8, width / 8].map((step) => Math.abs(f(peak + step)));
        const alone = this.#probe.hiddenNear(peak);
        if (alone !== null) this.hidden.add(alone);
        else if (Math.abs(f(peak)) > POLE_FACTOR * Math.max(...beside)) {
            // So steil steigt f nur zu einem Pol an, den kein Raster trifft.
            this.hidden.add(peak);
        }
    }

    /**
     * Ob der Unterschied der Steigungen beider Seiten bleibt oder wächst, so nah man der Stelle auch
     * kommt. Bei glattem f schrumpft er zuletzt immer, auch wenn es wie √(x² + 10⁻¹²) von weitem einen
     * Knick zu haben scheint.
     */
    #isKink(peak: number, room: number): boolean {
        const f = this.#probe.value;
        const own = f(peak);
        const losses = KINK_LOSS_SHARES.map((share) => this.#probe.lossAt(peak + share * room));
        const noise = noiseAt(f, { x: peak, y: own }) + Math.max(...losses);
        const bends: number[] = [];
        for (let reach = room / 8; reach > SMALLEST_REACH * room; reach /= 8) {
            const bend = Math.abs(2 * own - f(peak - reach) - f(peak + reach));
            if (!(bend > 16 * noise)) break;
            bends.push(bend / reach);
        }
        const ratios = bends.slice(1).map((next, index) => next / (bends[index] ?? NaN));
        const [least, most] = KINK_RATIOS;
        const rounding = ratios.findIndex((ratio) => ratio >= most);
        const reliable = rounding < 0 ? ratios : ratios.slice(0, rounding);
        // Ganz zuletzt stört schon, dass die Stelle selbst gerundet ist.
        const recent = reliable.slice(0, -2).slice(-KINK_EVIDENCE);
        return recent.length === KINK_EVIDENCE && recent.every((ratio) => ratio > least);
    }

    /**
     * Auf einem Scheitel wie dem von 10¹² + (x − c)² sind alle Gleitkommawerte gleich. Dann entscheidet
     * die genaue Rechnung, wo es noch weiter hinauf- oder hinabgeht. Schlechter als `x` wird die
     * Stelle dabei nie, auch wenn f daneben noch andere Extrema hat.
     */
    #refinePrecisely(x: number, sign: Sign, { from, to }: Interval): readonly [number, number] {
        let [low, best, high] = [from, x, to];
        while (high - low > 2 * PEAK_ERROR * this.#probe.scaleAt(best)) {
            const [left, right] = [best - low, high - best];
            const place = left > right ? best - PROBE_SHARE * left : best + PROBE_SHARE * right;
            const [change = null] = this.#probe.changesBetween([best, place]);
            if (change === null) break;
            const [better, worse] = sign * change > 0 ? [place, best] : [best, place];
            if (worse < better) low = worse;
            else high = worse;
            best = better;
        }
        return [best, Math.max(high - best, best - low)];
    }

    /** Breite, auf der sich f neben der Extremstelle nur um Rundungsfehler unterscheidet */
    #flatnessAt(peak: number, room: number): number {
        const f = this.#probe.value;
        const height = f(peak);
        const step = Math.abs(peak) * 2 ** -51 + Number.MIN_VALUE;
        // Neben einem Knick kann eine Seite viel steiler sein und stärker rauschen als die andere.
        const reaches = [-1, 1].map((side) => {
            const spread = Math.abs(f(peak + side * step) - f(peak + 2 * side * step));
            const noise = NOTICEABLE * ((spread || 0) + roundingOf(height));
            let reach = room;
            while (reach > 0 && Math.abs(f(peak + side * reach) - height) > noise) reach /= 2;
            return reach;
        });
        return 2 * Math.max(...reaches);
    }

    /**
     * Sucht den Vorzeichenwechsel der Steigung; er ist genauer zu finden als der höchste Wert.
     * `null`, wenn es keinen gibt oder Auslöschung die Steigung verfälscht
     */
    #refinePeak(peak: number, reach: number, sign: Sign, whole: Interval): number | null {
        const f = this.#probe.value;
        const slope = slopeOf(f, this.#probe.lossAt);
        const places = PEAK_REACHES.map(
            (share) => [peak - share * reach, peak + share * reach] as const,
        );
        // Auf einem flachen Scheitel ist der höchste Wert zufällig und kann ganz am Rand liegen.
        for (const [low, high] of [...places, [whole.from, whole.to] as const]) {
            if (!(sign * slope(low) > 0 && sign * slope(high) < 0)) continue;
            const [a, b] = narrow(low, high, (_, middle) => sign * slope(middle) <= 0, 40);
            const x = a + (b - a) / 2;
            const loss = sign * (f(peak) - f(x));
            return loss > NOTICEABLE * noiseAt(f, { x, y: f(x) }) ? null : x;
        }
        return null;
    }
}

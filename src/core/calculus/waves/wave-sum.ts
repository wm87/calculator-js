import type { RealFunction } from '../numeric.ts';
import { addEstimates, integrateAdaptively, restAfter, type Estimate } from '../quadrature.ts';
import { LevinTransform } from './levin.ts';
import { boundariesAround, EVALUATIONS_PER_SECTION, MIN_WAVES, PRECISE } from './sections.ts';
import { fade, FADE, NARROW_WINDOW, type Stretch } from './windows.ts';

/** So viele Abschnitte fasst die Kontrolle zusammen; eine ungerade Zahl erhält den Vorzeichenwechsel. */
const CONTROL_WIDTH = 5;
/** Ebenso, wo erst Paare von Abschnitten gleichmäßig abnehmen; eine gerade Zahl trennt keines. */
const PAIRED_CONTROL_WIDTH = 4;

/** Teilsumme über Abschnitte gleicher Länge ab null und der Grenzwert, auf den sie zuläuft */
export class WaveSum {
    /** Der Integrand, dessen Aufrufe gezählt werden */
    readonly g: RealFunction;
    readonly length: number;
    readonly #maxEvaluations: number;
    /** Bekannte Stellen, auf die Abschnitte Rücksicht nehmen, aufsteigend */
    readonly #places: readonly number[];
    /** Alle Funktionsaufrufe, auch die für Gegenproben und Vorschau */
    #evaluations = 0;
    /** Funktionsaufrufe für die Teilsumme allein */
    #summed = 0;
    #sections = 0;
    /** Beides am Anfang des letzten Laufs */
    #start = { summed: 0, sections: 0 };
    #sum: Estimate = { value: 0, error: 0, size: 0 };
    /** ∫ |g| über den letzten Abschnitt; mehr trägt eine abklingende Schwingung danach nicht bei. */
    height = 0;
    /** Teilsumme vor den letzten Abschnitten und die Nummer des nächsten Glieds */
    #middle = { sections: 0, value: 0, first: 1 };
    /** Ob im letzten Lauf erst Paare von Abschnitten gleichmäßig abnahmen, wie bei 1 + cos(t + 1) */
    #isPaired = false;
    /** Hier begann die letzte Transformation; seitdem fallen die Beträge. */
    origin = 0;
    /** Ob sie im letzten Lauf abgeklungen ist und ihr Rest unter der Rechengenauigkeit liegt */
    isOver = false;

    constructor(
        g: RealFunction,
        length: number,
        maxEvaluations: number,
        places: readonly number[],
    ) {
        this.g = (t) => {
            this.#evaluations += 1;
            return g(t);
        };
        this.length = length;
        this.#maxEvaluations = maxEvaluations;
        this.#places = places;
    }

    get size(): number {
        return this.#sum.size;
    }

    /** Ende des letzten Abschnitts */
    get reached(): number {
        return this.#sections * this.length;
    }

    /** Bis hierher ist in `control` jeder Abschnitt einzeln summiert. */
    get middle(): number {
        return this.#middle.sections * this.length;
    }

    /** Funktionsaufrufe, die ein Abschnitt im Mittel braucht, wenn sich dort nichts Besonderes ändert */
    get effort(): number {
        const { summed, sections } = this.#start;
        const recent = (this.#summed - summed) / (this.#sections - sections);
        return Math.min(recent, this.#summed / this.#sections);
    }

    /** So viele Abschnitte lassen sich mit dem übrigen Aufwand noch berechnen. */
    get affordable(): number {
        return Math.floor((2 * this.#maxEvaluations - this.#evaluations) / this.effort);
    }

    /** Ob er reicht, um bis hinter `t` zu summieren und dort neu zu beginnen */
    canPass(t: number): boolean {
        const count = t / this.length + MIN_WAVES;
        const isWithin = count * this.effort < this.#maxEvaluations;
        return t >= this.reached && isWithin && count - this.#sections + FADE < this.affordable;
    }

    /** Ränder von `count` Abschnitten ab `start`, die auf die bekannten Stellen Rücksicht nehmen */
    stopsFrom(start: number, count: number, length = this.length): readonly number[] {
        return boundariesAround(this.#places, start, length, count);
    }

    /** Das Rauschen nach einem Abriss, etwa von 1 − tanh t, soll keinen Aufwand kosten. */
    integrate(f: RealFunction, stops: readonly number[]): Estimate {
        const maxEvaluations = (stops.length - 1) * EVALUATIONS_PER_SECTION;
        return integrateAdaptively(f, stops, maxEvaluations, Number.EPSILON * this.size);
    }

    #add(count: number, stops: readonly number[]): Estimate {
        const before = this.#evaluations;
        const part = this.integrate(this.g, stops);
        const { value, error, size } = addEstimates([this.#sum, part]);
        this.#sum = { value, size, error: error + Number.EPSILON * Math.abs(value) };
        this.#summed += this.#evaluations - before;
        this.#sections += count;
        this.height = part.size;
        return part;
    }

    /** Summiert bis hinter einen Bereich, in dem sich der Abfall plötzlich ändert. */
    pass({ to }: Stretch): void {
        const count = Math.ceil(to / this.length) + 1 - this.#sections;
        this.#add(count, this.stopsFrom(this.reached, count));
    }

    /**
     * Grenzwert nach der Transformation der nächsten Abschnitte. Solange deren Beiträge noch wachsen,
     * sagen sie nichts über ihn: Bei cos(t)/(1 + (t − 300)²) folgt das meiste erst nach vielen
     * winzigen Gliedern. Deshalb beginnt die Transformation nach jedem Anstieg von neuem.
     */
    settle(): Estimate {
        this.origin = this.reached;
        this.isOver = false;
        this.#start = { summed: this.#summed, sections: this.#sections };
        let first = this.#sections + 1;
        const startAfter = (sum: number): Record<'paired' | 'single', LevinTransform> => ({
            single: new LevinTransform(sum, first),
            paired: new LevinTransform(sum, first, 2),
        });
        let transforms = startAfter(this.#sum.value);
        /** Ob ein Abschnitt größer war als der vorige, aber nicht größer als der davor */
        let isAlternating = false;
        /** Beträge ∫ |g| der Abschnitte seit dem letzten Anstieg und die Teilsummen davor */
        let heights: number[] = [];
        let sums: number[] = [];
        while (this.#summed < this.#maxEvaluations) {
            const before = this.#sum.value;
            const part = this.#add(1, this.stopsFrom(this.reached, 1));
            if (part.error === Infinity) return part;
            // Bei 1 + cos(t + 1) ist jeder zweite Abschnitt größer; ein Anstieg ist das nicht.
            const highest = Math.max(heights.at(-1) ?? Infinity, heights.at(-2) ?? 0);
            if (part.size > (1 + PRECISE) * highest) {
                [heights, sums, first] = [[], [], 1];
                this.origin = this.reached - this.length;
                transforms = startAfter(before);
                isAlternating = false;
            }
            heights.push(part.size);
            sums.push(before);
            const { value, error, size } = this.#sum;
            const rest = restAfter(heights.at(-2) ?? 0, part.size);
            if (size > 0 && rest <= Number.EPSILON * size) {
                this.isOver = true;
                return { value, error: error + rest, size };
            }
            isAlternating ||= part.size > (1 + PRECISE) * (heights.at(-2) ?? Infinity);
            const { single, paired } = transforms;
            const isPrecise = (isAlternating ? paired : single).best.error <= PRECISE * size;
            if (heights.length <= MIN_WAVES) {
                single.add(part.value, error);
                paired.add(part.value, error);
            } else if (this.#canStop(heights, value - (sums.at(-10) ?? value), isPrecise)) break;
        }
        const index = Math.max(0, sums.length - MIN_WAVES / 2);
        this.#middle = {
            sections: this.#sections - sums.length + index,
            value: sums[index] ?? this.#sum.value,
            first: first + index,
        };
        const { single, paired } = transforms;
        this.#isPaired = paired.best.error < 0.1 * single.best.error;
        return { ...(this.#isPaired ? paired : single).best, size: this.size };
    }

    /**
     * Ob es sich nicht lohnt, auf das Ende zu warten. Eine Potenz fällt immer langsamer; nur wenn die
     * Beträge mit gleichem Verhältnis fallen, klingen sie bald ab. Heben sich die letzten zehn Abschnitte
     * nicht auf, verkleinert dann jeder weitere den Rest, den niemand bestätigen kann. `latest` ist ihre
     * Summe.
     */
    #canStop(heights: readonly number[], latest: number, isPrecise: boolean): boolean {
        const lossAt = (index: number): number =>
            Math.log((heights[index - 10] ?? Infinity) / (heights[index] ?? 0));
        const [loss, last] = [lossAt(heights.length - 1), heights.at(-1) ?? 0];
        const isSteady = loss > 0.8 * lossAt(Math.floor(heights.length / 2));
        if (!isSteady) return true;
        const isBalanced = Math.abs(latest) < (heights.at(-11) ?? 0) - last;
        const missing = (10 * Math.log(last / (Number.EPSILON * this.size))) / loss;
        const isTooFar = missing * this.effort > this.#maxEvaluations - this.#summed;
        return isBalanced && (isPrecise || isTooFar);
    }

    /**
     * Teilsumme plus Rest in einem Fenster, das weich auf 0 fällt. Hebt sich die Schwingung auf, ist
     * das der Grenzwert, solange sie im Fenster glatt abklingt; ihre Periode spielt keine Rolle. Reicht
     * der Aufwand nur für ein schmaleres Fenster, hebt sich eine langsame Schwingung darin nicht ganz
     * auf, und die Bestätigung bleibt aus.
     */
    faded(): Estimate {
        const count = Math.min(FADE, this.affordable);
        const [start, width] = [this.reached, count * this.length];
        // Von einer Schwingung, deren weitere Werte fehlen, bleibt höchstens etwa ein Abschnitt.
        const missing = { value: 0, error: this.height, size: 0 };
        if (count < NARROW_WINDOW.count) return addEstimates([this.#sum, missing]);
        const rest = this.integrate(
            (t) => this.g(t) * fade((t - start) / width),
            this.stopsFrom(start, count),
        );
        return addEstimates([this.#sum, rest.error === Infinity ? missing : rest]);
    }

    /**
     * Derselbe Grenzwert aus breiten Abschnitten, die eine halbe Länge hinter `middle` beginnen. Die
     * Transformation findet ihren besten Wert oft schon nach zwölf Gliedern; was sich danach ändert,
     * geht nur hier ein. Und eine falsche Periode führt mit anderen Rändern zu einem anderen Wert.
     */
    control(): number {
        const { value, first } = this.#middle;
        const half = 0.5 * this.length;
        const start = this.middle + half;
        const gap = this.integrate(this.g, this.stopsFrom(this.middle, 1, half));
        const width = this.#isPaired ? PAIRED_CONTROL_WIDTH : CONTROL_WIDTH;
        const series = new LevinTransform(value + gap.value, first + 0.5, width);
        for (let count = 0; count < MIN_WAVES; count += 1) {
            // Knicke wie in |sin t| liegen am Rand oder in der Mitte eines Abschnitts.
            const stops = this.stopsFrom(start + count * this.length, 2, half);
            const part = this.integrate(this.g, stops);
            series.add(part.value, part.error);
        }
        return series.best.value;
    }
}

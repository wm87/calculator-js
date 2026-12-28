import { integrateSection, total } from '../quadrature.ts';
import {
    GRID,
    HORIZON,
    roughestOf,
    roughParts,
    SUDDEN,
    type Level,
    type Range,
    type Suspect,
} from './levels.ts';
import { boundaries, SMOOTH_SECTION } from './sections.ts';
import type { WaveSum } from './wave-sum.ts';
import { fade, FADE, NARROW_WINDOW, WIDE_WINDOW, type Stretch, type Window } from './windows.ts';

/** In so viele Teile zerlegt die Suche nach einem Abriss jeden Abstand. */
const PARTS = 4;
/** So viele Abschnitte genau ist die Stelle eines Abrisses bekannt. */
const NEARBY = 4;

/** Mittelwert der Abschnitte */
export interface Mean {
    readonly value: number;
    /** So ungenau ist er neben einer viel größeren Schwingung. */
    readonly doubt: number;
    /** Varianz des Fensters, über das er gebildet ist */
    readonly variance: number;
}

/** An diesen krummen Anteilen eines Abschnitts verschwindet keine Schwingung zugleich. */
const PROBES = [0.19, 0.47, 0.83];

/**
 * Um diesen Anteil eines Abschnitts verschoben, liegt keine Stützstelle für die Höhe auf einem Viertel
 * eines Abschnitts. Dort hat etwa 1 − cos t Nullstellen, an denen nur Rundungsfehler bleiben.
 */
const OFFSET = 0.275;

/** Abfall einer Schwingung, die sich nach einem oder nach zwei Abschnitten wiederholt */
export class Decay {
    readonly #waves: WaveSum;
    readonly #length: number;
    /** Was schon berechnet ist; nach einem Abriss wird vieles davon noch einmal gebraucht. */
    readonly #known = new Map<number, Pick<Level, 'height' | 'values'>>();

    constructor(waves: WaveSum) {
        this.#waves = waves;
        this.#length = waves.length;
    }

    /** Höhe des letzten summierten Abschnitts */
    get lastHeight(): number {
        return Math.log(this.#waves.height);
    }

    /** Kleinere Abschnitte liegen unter der Rechengenauigkeit. */
    get #lowest(): number {
        return Math.log(Number.EPSILON * this.#waves.size);
    }

    /** In so viele Teile zerlegt, ist ein Abschnitt so glatt, dass je 15 Stellen genügen. */
    get #pieces(): number {
        return Math.max(1, Math.round(this.#waves.effort / SMOOTH_SECTION));
    }

    /**
     * Logarithmus von ∫ |g| über einen Abschnitt ab `t`, im Mittel über zwei; `NaN`, wo Werte fehlen. Für
     * den Vergleich genügen 15 Stellen auch bei schnellen Schwingungen, denn sie treffen überall
     * dieselben Phasen.
     */
    heightAt(t: number): number {
        return this.levelAt(t).height;
    }

    /** Die Höhe zum Vergleich mit anderen seit `origin` */
    levelAt(t: number, origin = 0): Level {
        const { height, values } = this.#known.get(t) ?? this.#measure(t);
        this.#known.set(t, { height, values });
        // Bei null steht −∞. So tief unten zählt auch der Knick nicht, der durch die Grenze entsteht.
        const bounded = Math.max(2 * Math.log(Number.EPSILON) + this.#lowest, height);
        return { t, at: Math.log(t - origin), height: bounded, values };
    }

    #measure(t: number): Pick<Level, 'height' | 'values'> {
        const values: number[] = [];
        // Anders als |g| hat g² keine Knicke, und die Phase am Anfang spielt keine Rolle.
        const square = (x: number): number => {
            const value = this.#waves.g(x);
            values.push(value);
            return value ** 2;
        };
        const from = t + OFFSET * this.#length;
        const { value, error } = integrateSection(square, from, from + 2 * this.#length);
        const height = error === Infinity ? NaN : 0.5 * Math.log(0.5 * value * this.#length);
        return { height, values };
    }

    /** Dasselbe hinter einer Stelle, an der nichts mehr war; meistens bleibt es dabei. */
    quietLevelAt(t: number, origin: number): Level {
        const values = PROBES.map((share) => this.#waves.g(t + share * this.#length));
        const height = Math.log(Math.max(...values.map(Math.abs)) * this.#length);
        const isQuiet = Number.isNaN(height) || this.isOver(height);
        return isQuiet
            ? { t, at: Math.log(t - origin), height, values: [] }
            : this.levelAt(t, origin);
    }

    /**
     * Stellen der Vorschau: je Verdopplung des Abstands vom letzten Abriss gleich viele, weit hinter
     * ihm aber immer dieselben, damit die bekannten Höhen weiter gelten.
     */
    gridOver({ origin, start }: Range): readonly number[] {
        // Drei Verdopplungen vor `start` zeigen, wie rau der Abfall gewöhnlich ist.
        const first = origin + (start - origin) / 8;
        // Dort sind beide Raster fast gleich weit; ein Sprung der Weite sähe aus wie ein Abriss.
        const far = Math.max(first, 8 * origin);
        const steps = boundaries(0, 1 / GRID, GRID * Math.log2(HORIZON)).map(
            (power) => this.#length * 2 ** power,
        );
        const near = steps.map((step) => this.align(origin + step));
        return [
            // Die ersten Stellen fallen gerundet manchmal zusammen.
            ...new Set([
                ...near.filter((t) => t >= first && t < far),
                ...steps.map((step) => this.align(step)).filter((t) => t >= far),
            ]),
        ];
    }

    /** Ganze Paare von Abschnitten; in jedem anderen Abstand schwankten schon deshalb ihre Beträge. */
    align(t: number): number {
        const pair = 2 * this.#length;
        return pair * Math.max(1, Math.round(t / pair));
    }

    isOver(level: number): boolean {
        return level <= this.#lowest;
    }

    sectionsUntil(t: number): number {
        return t / this.#length;
    }

    /** Weit draußen ist auch `t` gerundet; so stark verschiebt das die Phase höchstens. */
    phaseNoiseAt(t: number): number {
        return 64 * Number.EPSILON * this.sectionsUntil(t) * this.#pieces;
    }

    /** Ob hinter `t` nichts mehr folgt, auch wenn die Schwingung dort nicht schlagartig endet */
    endsAt(t: number): boolean {
        return this.isOver(this.heightAt(this.align(t + 0.5 * FADE * this.#length)));
    }

    /**
     * Wo in einem Bereich sich der Abfall plötzlich ändert, auf wenige Abschnitte genau. Jeder
     * auffällige Teil wird für sich verfeinert: Neben einer großen, aber sanften Änderung bliebe eine
     * kleine steile sonst verdeckt.
     */
    locateBreaks({ grid, limit }: Suspect, range: Range): readonly Stretch[] {
        const { origin, negligible } = range;
        const finer = this.#refine(grid).filter((t) => t > origin);
        const isFinest = finer.length <= grid.length + 2;
        if (isFinest || finer.length > 3 * this.#waves.affordable) return [stretchOver(grid)];
        const levels = finer.map((t) => {
            const level = this.levelAt(t, origin);
            // Meist fehlen Werte, wo sie zu klein werden, wie bei 1 − erf t.
            return Number.isNaN(level.height) ? { ...level, height: this.#lowest } : level;
        });
        // Auf ein Viertel verkürzt, fällt die Rauheit eines glatten Abfalls auf ein 256stel.
        const limits = levels.map(({ t }) => Math.max(limit / SUDDEN, this.phaseNoiseAt(t)));
        const rough = roughParts(levels, limits, negligible);
        // Aus der Nähe ist der Abfall glatt; übrig bleibt höchstens an der rauesten Stelle etwas.
        if (rough.length === 0) {
            const { t, effect } = roughestOf(levels);
            return effect > negligible ? [stretchOver([t])] : [];
        }
        return rough.flatMap((part) => this.locateBreaks(part, range));
    }

    /** Dieselben Stellen und auf jeder Seite noch eine, jeder Abstand so weit unterteilt, wie es geht */
    #refine(grid: readonly number[]): readonly number[] {
        const [first = 0, second = 0] = grid;
        const [previous = 0, last = 0] = grid.slice(-2);
        const wide = [2 * first - second, ...grid, 2 * last - previous];
        const fine = wide.slice(1).flatMap((to, index) => {
            const from = wide[index] ?? to;
            return boundaries(from, (to - from) / PARTS, PARTS);
        });
        return [...new Set(fine.map((t) => this.align(t)))];
    }

    /**
     * Wie viel von der Schwingung um einen Bereich höchstens bleibt. Klingt sie gleichmäßig ab, hebt
     * sie sich im Fenster auf; der Rest entsteht, wo sich der Abfall plötzlich ändert. Ein Mittelwert
     * hebt sich nie auf; dann zählt der ganze Bereich.
     */
    restAround({ from, to }: Stretch, isBalanced: boolean): number {
        const width = FADE * this.#length;
        // Ist die Schwingung schon zu Ende, fehlt nur, was hinter der Teilsumme noch folgt.
        const earliest = this.#waves.isOver ? this.#waves.reached : 0;
        const start = Math.max(earliest, this.#length * Math.floor((from - width) / this.#length));
        const count = Math.ceil((to + width - start) / this.#length);
        // Auf der einen Seite eines Abrisses kann schon alles abgeklungen sein.
        const near = NEARBY * this.#length;
        const sides = [Math.max(earliest, from - near), to + near].map((t) => this.#sizeAt(t));
        const most = count * Math.max(...sides);
        if (!isBalanced || count > this.#waves.affordable) return most;
        const { value, error } = this.#waves.integrate(
            (t) => this.#waves.g(t) * fade((t - to) / width) * fade((from - t) / width),
            this.#waves.stopsFrom(start, count),
        );
        return error === Infinity ? most : 2 * Math.abs(value) + error;
    }

    /** ∫ |g| über einen Abschnitt bei `t`, oder was es dort höchstens ist, wenn Werte fehlen */
    #sizeAt(t: number): number {
        const height = this.heightAt(this.align(t));
        return Number.isNaN(height) ? this.#waves.height : Math.exp(height);
    }

    /** Was um `t` im Mittel von einem Abschnitt bleibt; 0, wenn sie sich gegenseitig aufheben */
    meanAt(t: number, { count, weightAt, mean, variance, resolution }: Window): Mean {
        const width = count * this.#length;
        const start = Math.max(0, t - 0.5 * width);
        const weighted = (x: number): number => this.#waves.g(x) * weightAt((x - start) / width);
        const pieces = this.#pieces;
        const stops = boundaries(start, this.#length / pieces, count * pieces);
        const parts = stops
            .slice(1)
            .map((stop, index) => integrateSection(weighted, stops[index] ?? stop, stop));
        const average = total(parts, 'value') / (mean * count);
        const doubt = (resolution + this.phaseNoiseAt(t)) * Math.exp(this.heightAt(t));
        // Fehlen Werte, ist nichts ausgeglichen.
        return { value: Math.abs(average) <= doubt ? 0 : average, doubt, variance };
    }

    /** Das schmale Fenster kostet wenig, aber für einen kleinen Mittelwert ist es zu ungenau. */
    preciseMeanAt(t: number): Mean {
        const quick = this.meanAt(t, NARROW_WINDOW);
        const isPrecise = quick.doubt < 1e-3 * Math.abs(quick.value);
        const hasRoom = this.sectionsUntil(t) >= 0.5 * WIDE_WINDOW.count;
        return isPrecise || !hasRoom ? quick : this.meanAt(t, WIDE_WINDOW);
    }

    /**
     * Ob sich die Abschnitte vor `from` oder hinter `to` aufheben. Ein Abriss täuscht nur auf einer
     * Seite einen Rest vor; wo nichts ist, lässt sich nichts ablesen.
     */
    isBalancedAround(from: number, to = from): boolean {
        const half = 0.5 * FADE * this.#length;
        return [to + half, from - half].some(
            (middle) =>
                FADE <= this.#waves.affordable &&
                !this.isOver(this.heightAt(middle)) &&
                this.meanAt(middle, WIDE_WINDOW).value === 0,
        );
    }
}

const stretchOver = (grid: readonly number[]): Stretch => ({
    from: grid[0] ?? NaN,
    to: grid.at(-1) ?? NaN,
});

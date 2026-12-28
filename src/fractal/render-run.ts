import type { RunReport } from '../core/fractal/image-facts.ts';
import { degreeOf, FRACTALS } from '../core/fractal/kinds.ts';
import { initialLimit, judge, type Choice, type Draft } from '../core/fractal/limit.ts';
import { createColorTable, type PaletteName } from '../core/fractal/palette.ts';
import type { Size } from '../core/fractal/region.ts';
import { needsReference, reachOf, type Scene, type Tile } from '../core/fractal/scene.ts';
import {
    measureScale,
    type ColorScale,
    type ShadeOptions,
    type Shading,
} from '../core/fractal/shading.ts';
import { createExposure, expose, shadeAlone, type Exposure } from './develop.ts';
import type { StoredReference, TileTask } from './messages.ts';
import type { ReferenceStore } from './reference-store.ts';
import type { Channel, Job, WorkerPool } from './worker-pool.ts';

export interface Style {
    readonly palette: PaletteName;
    readonly shading: Shading;
}

export interface RunOptions {
    readonly channel: Channel;
    readonly scene: Scene;
    readonly size: Size;
    readonly style: Style;
    /** Messpunkte je Bildpunkt */
    readonly samples: number;
    /** Farbzuordnung eines anderen Bildes übernehmen, damit beide gleich aussehen */
    readonly scale?: ColorScale;
    /** Ohne Werte lässt sich das Bild später nicht umfärben, es braucht aber viel weniger Speicher. */
    readonly keepsValues: boolean;
}

export interface RunHandlers {
    /** Grobe Vorschau, die auf die ganze Fläche vergrößert werden soll */
    readonly onPreview?: (image: ImageData) => void;
    readonly onPaint: (image: ImageData, x: number, y: number) => void;
    readonly onProgress?: (share: number) => void;
    readonly onDone: (report: RunReport) => void;
    readonly onFailure: (error: Error) => void;
}

const TILE_SIZE = 32;
const PREVIEW_REDUCTION = 8;
const NO_SHIFT = { x: 0, y: 0 } as const;
/** Lage der Messpunkte im Bildpunkt: in jeder Zeile und Spalte eines feinen Gitters genau einer */
function shiftsFor(samples: number): readonly { readonly x: number; readonly y: number }[] {
    if (samples === 1) return [NO_SHIFT];
    // Kronecker-Folge zur plastischen Zahl: für jede Anzahl gleichmäßig verteilt
    const plastic = 1.324717957244746;
    const place = (index: number, power: number): number =>
        ((0.5 + (index + 1) * plastic ** -power) % 1) - 0.5;
    return Array.from({ length: samples }, (_, index) => ({
        x: place(index, 1),
        y: place(index, 2),
    }));
}

/** Von der Bildmitte nach außen, denn dort schaut man zuerst hin. */
function createTiles({ width, height }: Size): Tile[] {
    const tiles: Tile[] = [];
    for (let y = 0; y < height; y += TILE_SIZE) {
        for (let x = 0; x < width; x += TILE_SIZE) {
            tiles.push({
                x,
                y,
                width: Math.min(TILE_SIZE, width - x),
                height: Math.min(TILE_SIZE, height - y),
            });
        }
    }
    const distance = (tile: Tile): number =>
        Math.hypot(tile.x + tile.width / 2 - width / 2, tile.y + tile.height / 2 - height / 2);
    return tiles.sort((a, b) => distance(a) - distance(b));
}

interface Measurement {
    readonly size: Size;
    readonly shift: TileTask['shift'];
    readonly limit: number;
    /** Hier landen die Werte, zeilenweise. */
    readonly values: Float64Array;
    readonly onTile?: (part: Float64Array, tile: Tile, share: number) => void;
    readonly onComplete: () => void;
}

/**
 * Berechnet ein Bild: erst grob, um Iterationsgrenze und Farben zu bestimmen, dann Kachel für
 * Kachel scharf und zuletzt mit weiteren Messpunkten geglättet.
 */
export class RenderRun {
    readonly #job: Job;
    readonly #options: RunOptions;
    readonly #handlers: RunHandlers;
    readonly #started = performance.now();
    readonly #leaveReference: () => void = () => undefined;
    #style: Style;
    #table: Float32Array;
    #passes: Float64Array[] = [];
    /** Das Bild in Arbeit; ein neues Objekt macht alle laufenden Färbungen hinfällig. */
    #exposure: Exposure | null = null;
    #scale: ColorScale;
    #stored: StoredReference | null = null;
    #isComputed = false;
    #isDone = false;
    #error: Error | null = null;

    constructor(
        pool: WorkerPool,
        references: ReferenceStore,
        options: RunOptions,
        handlers: RunHandlers,
    ) {
        this.#options = options;
        this.#handlers = handlers;
        this.#style = options.style;
        this.#table = createColorTable(options.style.palette);
        this.#scale = options.scale ?? { from: 0, spread: 1 };
        const { channel, scene, size } = options;
        this.#job = pool.open(channel, (error) => {
            this.#error = error;
            this.cancel();
            handlers.onFailure(error);
        });
        if (!needsReference(scene)) {
            this.#preview(initialLimit(scene, null));
            return;
        }
        this.#leaveReference = references.request(channel, scene, size, {
            onReady: (stored) => {
                this.#stored = stored;
                this.#preview(initialLimit(scene, stored.reference));
            },
            onFailure: this.#job.fail,
        });
    }

    /** Alle Werte liegen vor; eine andere Färbung braucht keine neue Rechnung. */
    get isComputed(): boolean {
        return this.#isComputed;
    }

    /** Das Bild ist vollständig gezeichnet. */
    get isDone(): boolean {
        return this.#isDone;
    }

    get error(): Error | null {
        return this.#error;
    }

    get scene(): Scene {
        return this.#options.scene;
    }

    get size(): Size {
        return this.#options.size;
    }

    get scale(): ColorScale {
        return this.#scale;
    }

    /** Werte des ersten Durchgangs, sobald er vollständig ist */
    get values(): Float64Array | null {
        return this.#passes[0] ?? null;
    }

    cancel(): void {
        this.#exposure = null;
        this.#leaveReference();
        this.#job.cancel();
    }

    /**
     * Färbt das berechnete Bild um. Gibt `false` zurück, wenn vorher etwas Neueres kommt; bis dahin
     * gilt das Bild als unfertig.
     */
    async restyle(style: Style): Promise<boolean> {
        this.#style = style;
        this.#table = createColorTable(style.palette);
        this.#isDone = false;
        const exposure = createExposure(this.#options.size);
        this.#exposure = exposure;
        for (const [index, values] of this.#passes.entries()) {
            const isPainted = index === 0 || index === this.#passes.length - 1;
            if (!(await this.#expose(exposure, values, isPainted))) return false;
        }
        this.#exposure = null;
        this.#isDone = true;
        return true;
    }

    /** Verteilt die Messung einer Fläche kachelweise auf die Worker. */
    #measure({ size, shift, limit, values, onTile, onComplete }: Measurement): void {
        const { scene } = this.#options;
        const stored = this.#stored;
        const reference =
            stored === null
                ? null
                : { key: stored.key, reach: reachOf(scene.region, size, stored.reference) };
        const tiles = createTiles(size);
        let pending = tiles.length;
        for (const tile of tiles) {
            const task = { scene, size, tile, shift, limit, reference };
            const store = (part: Float64Array): void => {
                for (let row = 0; row < tile.height; row += 1) {
                    const from = row * tile.width;
                    values.set(
                        part.subarray(from, from + tile.width),
                        (tile.y + row) * size.width + tile.x,
                    );
                }
                pending -= 1;
                onTile?.(part, tile, 1 - pending / tiles.length);
                if (pending === 0) onComplete();
            };
            this.#job.run('tile', task, store, stored);
        }
    }

    /** Rechnet die Vorschau mit der Grenze `limit` und, solange es sich lohnt, mit höheren. */
    #preview(limit: number, earlier: readonly Draft[] = []): void {
        const { width, height } = this.#options.size;
        const size = {
            width: Math.max(1, Math.ceil(width / PREVIEW_REDUCTION)),
            height: Math.max(1, Math.ceil(height / PREVIEW_REDUCTION)),
        };
        const values = new Float64Array(size.width * size.height);
        const onComplete = (): void => {
            const next = judge(earlier, { limit, values });
            if (typeof next === 'number') {
                this.#preview(next, [...earlier, { limit, values }]);
                return;
            }
            const { draft } = next;
            this.#scale = this.#options.scale ?? measureScale(draft.values);
            this.#handlers.onPreview?.(
                shadeAlone(draft.values, size, { ...this.#shadeOptions(), picture: size }),
            );
            this.#exposure = createExposure(this.#options.size);
            this.#pass(next, 0);
        };
        this.#measure({ size, shift: NO_SHIFT, limit, values, onComplete });
    }

    #pass(choice: Choice, index: number, buffer?: Float64Array): void {
        const { size, samples } = this.#options;
        const shift = shiftsFor(samples)[index];
        if (shift === undefined) {
            this.#finish(choice);
            return;
        }
        const values = buffer ?? new Float64Array(size.width * size.height);
        this.#measure({
            size,
            shift,
            limit: choice.draft.limit,
            values,
            onTile: (part, tile, share) => {
                if (index === 0) {
                    const image = shadeAlone(part, tile, this.#shadeOptions());
                    this.#handlers.onPaint(image, tile.x, tile.y);
                }
                this.#handlers.onProgress?.((index + share) / samples);
            },
            onComplete: () => {
                this.#completePass(choice, index, values).catch((error: unknown) => {
                    this.#job.fail(error instanceof Error ? error : new Error(String(error)));
                });
            },
        });
    }

    async #completePass(choice: Choice, index: number, values: Float64Array): Promise<void> {
        const { keepsValues, samples, scale } = this.#options;
        if (index === 0) this.#scale = scale ?? measureScale(values);
        if (keepsValues) this.#passes.push(values);
        const isPainted = keepsValues || index === samples - 1;
        const exposure = this.#exposure;
        if (exposure === null || !(await this.#expose(exposure, values, isPainted))) return;
        // Was niemand mehr braucht, wird überschrieben: Ein Durchgang in 4K belegt 80 MB.
        this.#pass(choice, index + 1, keepsValues ? undefined : values);
    }

    #expose(exposure: Exposure, values: Float64Array, isPainted: boolean): Promise<boolean> {
        const paint = (image: ImageData, y: number): void => {
            this.#handlers.onPaint(image, 0, y);
        };
        return expose(
            exposure,
            values,
            this.#options.size,
            this.#shadeOptions(),
            () => this.#exposure === exposure,
            isPainted ? paint : null,
        );
    }

    #shadeOptions(): ShadeOptions {
        const { scene, size: picture } = this.#options;
        const degree = degreeOf(FRACTALS[scene.fractal].family);
        const { shading } = this.#style;
        return { shading, scale: this.#scale, table: this.#table, degree, picture };
    }

    #finish({ draft, triedLimit, gain }: Choice): void {
        this.#exposure = null;
        this.#isComputed = true;
        this.#isDone = true;
        const main = this.#stored?.reference.main;
        this.#handlers.onDone({
            limit: draft.limit,
            triedLimit,
            gain,
            duration: performance.now() - this.#started,
            samples: this.#options.samples,
            reference:
                main === undefined
                    ? null
                    : { bits: this.#stored?.reference.bits ?? 0, length: main.last },
        });
    }
}

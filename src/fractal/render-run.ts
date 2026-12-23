import { degreeOf, FRACTALS } from '../core/fractal/kinds.ts';
import { createColorTable, writePixels, type PaletteName } from '../core/fractal/palette.ts';
import type { Size } from '../core/fractal/region.ts';
import {
    deeperLimit,
    initialLimit,
    needsReference,
    reachOf,
    type Scene,
    type Tile,
} from '../core/fractal/scene.ts';
import { measureScale, shade, type ColorScale, type Shading } from '../core/fractal/shading.ts';
import type { TileTask } from './messages.ts';
import type { ReferenceStore, StoredReference } from './reference-store.ts';
import type { Channel, WorkerPool } from './worker-pool.ts';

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

/** Was über die Berechnung eines fertigen Bildes zu sagen ist */
export interface RunReport {
    readonly limit: number;
    readonly duration: number;
    readonly samples: number;
    readonly reference: { readonly bits: number; readonly length: number } | null;
}

export interface RunHandlers {
    /** Grobe Vorschau, die auf die ganze Fläche vergrößert werden soll */
    readonly onPreview?: (image: ImageData) => void;
    readonly onPaint: (image: ImageData, x: number, y: number) => void;
    readonly onProgress?: (share: number) => void;
    readonly onDone: (report: RunReport) => void;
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

function toImage(light: Float32Array, samples: number, size: Size): ImageData {
    const image = new ImageData(size.width, size.height);
    writePixels(light, samples, new Uint32Array(image.data.buffer));
    return image;
}

/**
 * Berechnet ein Bild: erst grob, um Iterationsgrenze und Farben zu bestimmen, dann Kachel für
 * Kachel scharf und zuletzt mit weiteren Messpunkten geglättet.
 */
export class RenderRun {
    readonly #pool: WorkerPool;
    readonly #options: RunOptions;
    readonly #handlers: RunHandlers;
    readonly #started = performance.now();
    #style: Style;
    #table: Float32Array;
    #passes: Float64Array[] = [];
    #light: Float32Array | null = null;
    #scale: ColorScale;
    #limit = 0;
    #stored: StoredReference | null = null;
    #isCancelled = false;
    #isDone = false;

    constructor(
        pool: WorkerPool,
        references: ReferenceStore,
        options: RunOptions,
        handlers: RunHandlers,
    ) {
        this.#pool = pool;
        this.#options = options;
        this.#handlers = handlers;
        this.#style = options.style;
        this.#table = createColorTable(options.style.palette);
        this.#scale = options.scale ?? { from: 0, spread: 1 };
        const { channel, scene, size } = options;
        if (!needsReference(scene.region)) {
            this.#preview(initialLimit(scene, null));
            return;
        }
        references.get(channel, scene, size, (stored) => {
            if (this.#isCancelled) return;
            this.#stored = stored;
            this.#preview(initialLimit(scene, stored.reference));
        });
    }

    get isDone(): boolean {
        return this.#isDone;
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

    get limit(): number {
        return this.#limit;
    }

    /** Werte des ersten Durchgangs, sobald er vollständig ist */
    get values(): Float64Array | null {
        return this.#light === null ? null : (this.#passes[0] ?? null);
    }

    cancel(): void {
        this.#isCancelled = true;
        this.#pool.cancel(this.#options.channel);
    }

    /** Färbt das fertige Bild um, ohne neu zu rechnen. */
    restyle(style: Style): void {
        this.#style = style;
        this.#table = createColorTable(style.palette);
        this.#light = null;
        this.#passes.forEach((values, index) => {
            this.#addLight(values, index === this.#passes.length - 1);
        });
    }

    #task(size: Size, tile: Tile, shift: TileTask['shift'], limit: number): TileTask {
        const { scene } = this.#options;
        const stored = this.#stored;
        const reference =
            stored === null
                ? null
                : { key: stored.key, reach: reachOf(scene.region, size, stored.reference) };
        return { scene, size, tile, shift, limit, reference };
    }

    #preview(limit: number): void {
        const { channel, size } = this.#options;
        const small = {
            width: Math.max(1, Math.ceil(size.width / PREVIEW_REDUCTION)),
            height: Math.max(1, Math.ceil(size.height / PREVIEW_REDUCTION)),
        };
        const task = this.#task(small, { x: 0, y: 0, ...small }, NO_SHIFT, limit);
        this.#pool.run(channel, 'tile', task, (values) => {
            if (this.#isCancelled) return;
            const deeper = deeperLimit(values, limit);
            if (deeper !== null) {
                this.#preview(deeper);
                return;
            }
            this.#limit = limit;
            this.#scale = this.#options.scale ?? measureScale(values);
            this.#handlers.onPreview?.(this.#shade(values, small));
            this.#pass(0);
        });
    }

    #pass(index: number): void {
        const { channel, size, samples, keepsValues } = this.#options;
        const shift = shiftsFor(samples)[index];
        if (shift === undefined) {
            this.#finish();
            return;
        }
        const values = new Float64Array(size.width * size.height);
        const tiles = createTiles(size);
        let pending = tiles.length;
        for (const tile of tiles) {
            const task = this.#task(size, tile, shift, this.#limit);
            this.#pool.run(channel, 'tile', task, (part) => {
                if (this.#isCancelled) return;
                for (let row = 0; row < tile.height; row += 1) {
                    const from = row * tile.width;
                    values.set(
                        part.subarray(from, from + tile.width),
                        (tile.y + row) * size.width + tile.x,
                    );
                }
                if (index === 0) this.#handlers.onPaint(this.#shade(part, tile), tile.x, tile.y);
                pending -= 1;
                const share = (index + 1 - pending / tiles.length) / samples;
                this.#handlers.onProgress?.(share);
                if (pending > 0) return;
                if (index === 0) this.#scale = this.#options.scale ?? measureScale(values);
                if (keepsValues || index === 0) this.#passes.push(values);
                this.#addLight(values, keepsValues || index === samples - 1);
                this.#pass(index + 1);
            });
        }
    }

    #shade(values: Float64Array, size: Size): ImageData {
        const light = new Float32Array(3 * values.length);
        shade(values, size, this.#shadeOptions(), light);
        return toImage(light, 1, size);
    }

    #shadeOptions() {
        const degree = degreeOf(FRACTALS[this.#options.scene.fractal].family);
        return { shading: this.#style.shading, scale: this.#scale, table: this.#table, degree };
    }

    #lightSamples = 0;

    #addLight(values: Float64Array, isPainted: boolean): void {
        const { size } = this.#options;
        if (this.#light === null) {
            this.#light = new Float32Array(3 * values.length);
            this.#lightSamples = 0;
        }
        shade(values, size, this.#shadeOptions(), this.#light);
        this.#lightSamples += 1;
        if (isPainted) this.#handlers.onPaint(toImage(this.#light, this.#lightSamples, size), 0, 0);
    }

    #finish(): void {
        this.#isDone = true;
        const main = this.#stored?.reference.main;
        this.#handlers.onDone({
            limit: this.#limit,
            duration: performance.now() - this.#started,
            samples: this.#options.samples,
            reference:
                main === undefined
                    ? null
                    : { bits: this.#stored?.reference.bits ?? 0, length: main.last },
        });
    }
}

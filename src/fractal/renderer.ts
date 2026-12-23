import { colorize, createColorTable, type PaletteName } from '../core/fractal-palette.ts';
import {
    computeRows,
    pixelSize,
    pointAt,
    type FractalName,
    type Region,
    type Scene,
    type Size,
} from '../core/fractal.ts';
import type { RenderResult, RenderTask } from './messages.ts';
import { WorkerPool } from './worker-pool.ts';

const ROWS_PER_TASK = 12;
const MAX_PIXEL_RATIO = 2;
const MAX_PIXELS = 4_000_000;
const PREVIEW_REDUCTION = 8;
const PREVIEW_ITERATIONS = 400;
/** Stärker skalierte alte Bilder helfen der Orientierung nicht mehr. */
const MAX_SNAPSHOT_SCALE = 32;

interface Job {
    readonly id: number;
    readonly scene: Scene;
    readonly size: Size;
    readonly values: Float32Array;
    readonly image: ImageData;
    readonly pixels: Uint32Array;
    pendingRows: number;
}

interface Snapshot {
    readonly image: HTMLCanvasElement;
    readonly fractal: FractalName;
    readonly seedKey: string;
    readonly region: Region;
}

function seedKey({ fractal, seed }: Scene): string {
    return fractal === 'julia' ? `${seed.re},${seed.im}` : '';
}

function createImage(size: Size): { image: ImageData; pixels: Uint32Array } {
    const image = new ImageData(size.width, size.height);
    return { image, pixels: new Uint32Array(image.data.buffer) };
}

/** Von der Bildmitte nach außen, denn dort schaut man zuerst hin. */
function createTasks(job: number, scene: Scene, size: Size): RenderTask[] {
    const tasks: RenderTask[] = [];
    for (let rowStart = 0; rowStart < size.height; rowStart += ROWS_PER_TASK) {
        const rowEnd = Math.min(size.height, rowStart + ROWS_PER_TASK);
        tasks.push({ job, scene, size, rowStart, rowEnd });
    }
    const distance = ({ rowStart, rowEnd }: RenderTask): number =>
        Math.abs(rowStart + rowEnd - size.height);
    return tasks.sort((a, b) => distance(a) - distance(b));
}

/**
 * Zeichnet eine Szene in drei Stufen: sofort das passend verschobene letzte Bild, darunter eine
 * grobe Vorschau für neu sichtbare Bereiche und danach Block für Block das scharfe Bild.
 */
export class FractalRenderer {
    readonly #canvas: HTMLCanvasElement;
    readonly #context: CanvasRenderingContext2D;
    readonly #pool: WorkerPool;
    #colors: Uint32Array;
    #job: Job | null = null;
    #snapshot: Snapshot | null = null;
    #waiting: (() => void)[] = [];
    /** Eine Änderung ist angekündigt, ihre Berechnung beginnt aber erst mit dem nächsten Bild. */
    #isOutdated = false;

    constructor(
        canvas: HTMLCanvasElement,
        palette: PaletteName,
        onError: (error: ErrorEvent) => void,
    ) {
        const context = canvas.getContext('2d', { alpha: false });
        if (context === null) throw new Error('2D-Canvas wird nicht unterstützt');
        this.#canvas = canvas;
        this.#context = context;
        this.#colors = createColorTable(palette);
        this.#pool = new WorkerPool((result) => {
            this.#accept(result);
        }, onError);
    }

    /** Kündigt eine Änderung an; bis zum fertigen neuen Bild gilt die Zeichenfläche als beschäftigt. */
    invalidate(): void {
        this.#isOutdated = true;
        this.#setBusy(true);
    }

    render(scene: Scene): void {
        const size = this.#fitCanvas();
        if (size === null) return;

        const id = (this.#job?.id ?? 0) + 1;
        this.#drawPlaceholder(scene, size);
        this.#job = {
            id,
            scene,
            size,
            values: new Float32Array(size.width * size.height),
            ...createImage(size),
            pendingRows: size.height,
        };
        this.#isOutdated = false;
        this.#setBusy(true);
        this.#pool.run(createTasks(id, scene, size));
    }

    setPalette(palette: PaletteName): void {
        this.#colors = createColorTable(palette);
        this.#snapshot = null;
        const job = this.#job;
        if (job === null) return;
        if (job.pendingRows > 0) {
            this.render(job.scene);
            return;
        }
        // Fertige Fluchtzeiten müssen nur neu eingefärbt werden.
        colorize(job.values, this.#colors, job.pixels);
        this.#context.putImageData(job.image, 0, 0);
        this.#takeSnapshot(job);
    }

    /** Liefert das fertig berechnete Bild. */
    async toPng(): Promise<Blob> {
        while (this.#isOutdated || (this.#job !== null && this.#job.pendingRows > 0)) {
            await new Promise<void>((resolve) => this.#waiting.push(resolve));
        }
        return new Promise((resolve, reject) => {
            this.#canvas.toBlob((blob) => {
                if (blob === null) reject(new Error('PNG konnte nicht erzeugt werden'));
                else resolve(blob);
            }, 'image/png');
        });
    }

    /** Passt die Auflösung der Anzeigegröße an; `null`, solange die Ansicht verborgen ist. */
    #fitCanvas(): Size | null {
        const { clientWidth, clientHeight } = this.#canvas;
        if (clientWidth === 0 || clientHeight === 0) return null;
        const ratio = Math.min(
            devicePixelRatio,
            MAX_PIXEL_RATIO,
            Math.sqrt(MAX_PIXELS / (clientWidth * clientHeight)),
        );
        const width = Math.round(clientWidth * ratio);
        const height = Math.round(clientHeight * ratio);
        if (this.#canvas.width !== width) this.#canvas.width = width;
        if (this.#canvas.height !== height) this.#canvas.height = height;
        return { width, height };
    }

    #drawPlaceholder(scene: Scene, size: Size): void {
        const placement = this.#placeSnapshot(scene, size);
        const covers =
            placement !== null &&
            placement.x <= 0 &&
            placement.y <= 0 &&
            placement.x + placement.width >= size.width &&
            placement.y + placement.height >= size.height;
        if (!covers) this.#drawPreview(scene, size);
        if (placement !== null && this.#snapshot !== null) {
            const { x, y, width, height } = placement;
            this.#context.drawImage(this.#snapshot.image, x, y, width, height);
        }
    }

    /** Lage des letzten fertigen Bildes im neuen Ausschnitt. */
    #placeSnapshot(scene: Scene, size: Size): (Size & { x: number; y: number }) | null {
        const snapshot = this.#snapshot;
        if (snapshot?.fractal !== scene.fractal || snapshot.seedKey !== seedKey(scene)) return null;
        const target = pixelSize(scene.region, size);
        const scale = pixelSize(snapshot.region, snapshot.image) / target;
        if (scale > MAX_SNAPSHOT_SCALE || scale < 1 / MAX_SNAPSHOT_SCALE) return null;
        const from = pointAt(snapshot.region, snapshot.image, 0, 0);
        const to = pointAt(scene.region, size, 0, 0);
        return {
            x: (from.re - to.re) / target,
            y: (to.im - from.im) / target,
            width: snapshot.image.width * scale,
            height: snapshot.image.height * scale,
        };
    }

    #drawPreview(scene: Scene, size: Size): void {
        const small = {
            width: Math.ceil(size.width / PREVIEW_REDUCTION),
            height: Math.ceil(size.height / PREVIEW_REDUCTION),
        };
        const iterations = Math.min(scene.iterations, PREVIEW_ITERATIONS);
        const { image, pixels } = createImage(small);
        colorize(
            computeRows({ ...scene, iterations }, small, 0, small.height),
            this.#colors,
            pixels,
        );
        const buffer = document.createElement('canvas');
        buffer.width = small.width;
        buffer.height = small.height;
        buffer.getContext('2d')?.putImageData(image, 0, 0);
        this.#context.drawImage(buffer, 0, 0, size.width, size.height);
    }

    #accept({ job: id, rowStart, values }: RenderResult): void {
        const job = this.#job;
        if (job?.id !== id) return; // Ergebnis eines überholten Auftrags

        const { width } = job.size;
        const rows = values.length / width;
        const offset = rowStart * width;
        job.values.set(values, offset);
        colorize(values, this.#colors, job.pixels, offset);
        this.#context.putImageData(job.image, 0, 0, 0, rowStart, width, rows);

        job.pendingRows -= rows;
        if (job.pendingRows > 0) return;
        this.#takeSnapshot(job);
        if (this.#isOutdated) return;
        this.#setBusy(false);
        for (const resolve of this.#waiting.splice(0)) resolve();
    }

    #takeSnapshot({ scene, size }: Job): void {
        const image = document.createElement('canvas');
        image.width = size.width;
        image.height = size.height;
        image.getContext('2d', { alpha: false })?.drawImage(this.#canvas, 0, 0);
        this.#snapshot = {
            image,
            fractal: scene.fractal,
            seedKey: seedKey(scene),
            region: scene.region,
        };
    }

    #setBusy(isBusy: boolean): void {
        this.#canvas.setAttribute('aria-busy', String(isBusy));
    }
}

import type { RunReport } from '../core/fractal/image-facts.ts';
import { FRACTALS } from '../core/fractal/kinds.ts';
import { pixelSize, pointAt, positionOf, type Region, type Size } from '../core/fractal/region.ts';
import type { Scene } from '../core/fractal/scene.ts';
import type { ReferenceStore } from './reference-store.ts';
import { RenderRun, type Style } from './render-run.ts';
import type { Channel, WorkerPool } from './worker-pool.ts';

const MAX_PIXEL_RATIO = 2;
const MAX_PIXELS = 4_000_000;
/** Obergrenze für alle Messpunkte eines Bildes; sie belegen je acht Byte. */
const MAX_VALUES = 20_000_000;
/** Stärker skalierte alte Bilder helfen der Orientierung nicht mehr. */
const MAX_SNAPSHOT_SCALE = 64;
/** Längere Seite des großen Exports */
const EXPORT_SIDE = 3840;
const EXPORT_SAMPLES = 4;

export interface RendererHandlers {
    readonly onProgress: (share: number) => void;
    readonly onDone: (report: RunReport) => void;
    readonly onFailure: (error: Error) => void;
}

/** Datei mit der Szene, die sie zeigt; beim Warten kann eine andere gewählt worden sein. */
export interface ExportedImage {
    readonly blob: Blob;
    readonly scene: Scene;
}

function createCanvas({ width, height }: Size): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
}

function toBlob(canvas: HTMLCanvasElement): Promise<Blob> {
    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
            if (blob === null) reject(new Error('PNG konnte nicht erzeugt werden'));
            else resolve(blob);
        }, 'image/png');
    });
}

/**
 * Zeichnet Szenen auf eine Zeichenfläche. Bis das neue Bild fertig ist, steht das letzte passend
 * verschoben und vergrößert an seiner Stelle.
 */
export class FractalRenderer {
    readonly #canvas: HTMLCanvasElement;
    readonly #context: CanvasRenderingContext2D;
    readonly #pool: WorkerPool;
    readonly #references: ReferenceStore;
    readonly #channel: Channel;
    readonly #handlers: RendererHandlers;
    #run: RenderRun | null = null;
    #style: Style;
    #samples = 1;
    /** Ausschnitt, den die Zeichenfläche gerade zeigt; `null`, solange sie leer ist */
    #shown: { readonly key: string; readonly region: Region } | null = null;
    #waiting: (() => void)[] = [];
    /** Eine Änderung ist angekündigt, ihre Berechnung beginnt aber erst mit dem nächsten Bild. */
    #isOutdated = false;

    constructor(
        canvas: HTMLCanvasElement,
        pool: WorkerPool,
        references: ReferenceStore,
        channel: Channel,
        style: Style,
        handlers: RendererHandlers,
    ) {
        const context = canvas.getContext('2d', { alpha: false });
        if (context === null) throw new Error('2D-Canvas wird nicht unterstützt');
        this.#canvas = canvas;
        this.#context = context;
        this.#pool = pool;
        this.#references = references;
        this.#channel = channel;
        this.#style = style;
        this.#handlers = handlers;
    }

    /** Das zuletzt begonnene Bild */
    get run(): RenderRun | null {
        return this.#run;
    }

    set samples(samples: number) {
        this.#samples = samples;
    }

    /** Gilt ab dem nächsten Bild; `restyle` färbt auch das vorhandene um. */
    set style(style: Style) {
        this.#style = style;
    }

    /** Kündigt eine Änderung an; bis zum fertigen neuen Bild gilt die Zeichenfläche als beschäftigt. */
    invalidate(): void {
        this.#isOutdated = true;
        this.#canvas.setAttribute('aria-busy', 'true');
    }

    render(scene: Scene): void {
        const before = this.#shown === null ? null : createCanvas(this.#canvas);
        before?.getContext('2d', { alpha: false })?.drawImage(this.#canvas, 0, 0);
        const size = this.#fitCanvas();
        if (size === null) return;
        const previous = this.#run;
        this.invalidate();
        this.#isOutdated = false;

        const key = FractalRenderer.#keyOf(scene);
        const shown = this.#shown?.key === key ? this.#shown : null;
        const placement =
            shown === null || before === null
                ? null
                : this.#place(shown.region, before, scene.region, size);
        const drawPrevious = (): void => {
            if (placement === null || before === null) return;
            const { x, y, width, height } = placement;
            this.#context.drawImage(before, x, y, width, height);
        };
        drawPrevious();
        if (placement !== null) this.#shown = { key, region: scene.region };

        const samples = Math.max(
            1,
            Math.min(this.#samples, Math.floor(MAX_VALUES / (size.width * size.height))),
        );
        this.#run = new RenderRun(
            this.#pool,
            this.#references,
            { channel: this.#channel, scene, size, style: this.#style, samples, keepsValues: true },
            {
                onPreview: (image) => {
                    const small = createCanvas(image);
                    small.getContext('2d')?.putImageData(image, 0, 0);
                    this.#context.imageSmoothingQuality = 'high';
                    this.#context.drawImage(small, 0, 0, size.width, size.height);
                    drawPrevious();
                    this.#shown = { key, region: scene.region };
                },
                onPaint: (image, x, y) => {
                    this.#context.putImageData(image, x, y);
                },
                onProgress: this.#handlers.onProgress,
                onDone: (report) => {
                    if (this.#isOutdated) return;
                    this.#handlers.onDone(report);
                    this.#settle();
                },
                onFailure: (error) => {
                    if (this.#isOutdated) return;
                    this.#handlers.onFailure(error);
                    this.#settle();
                },
            },
        );
        // Erst jetzt: So übernimmt das neue Bild eine Referenz, an der für das alte gerechnet wird.
        previous?.cancel();
    }

    /** Berechnete Bilder werden nur umgefärbt, unfertige beginnen neu. */
    restyle(style: Style): void {
        this.#style = style;
        const run = this.#run;
        if (run === null || this.#isOutdated) return;
        if (!run.isComputed) {
            this.render(run.scene);
            return;
        }
        this.#canvas.setAttribute('aria-busy', 'true');
        run.restyle(style).then(
            (isFinished) => {
                if (isFinished) this.#settle();
            },
            (error: unknown) => {
                console.error('Umfärben fehlgeschlagen:', error);
                this.render(run.scene);
            },
        );
    }

    /** Wartet auf das neueste Bild; scheitert es, scheitert auch das Warten. */
    async whenDone(): Promise<RenderRun> {
        for (;;) {
            const run = this.#run;
            if (run !== null && !this.#isOutdated) {
                if (run.error !== null) throw run.error;
                if (run.isDone) return run;
            }
            await new Promise<void>((resolve) => this.#waiting.push(resolve));
        }
    }

    #settle(): void {
        if (this.#isOutdated) return;
        this.#canvas.setAttribute('aria-busy', 'false');
        for (const resolve of this.#waiting.splice(0)) resolve();
    }

    /** Liefert das fertig berechnete Bild, so groß wie auf dem Bildschirm. */
    async toPng(): Promise<ExportedImage> {
        const { scene } = await this.whenDone();
        return { blob: await toBlob(this.#canvas), scene };
    }

    /** Berechnet den Ausschnitt noch einmal in 4K; `signal` bricht auch die Rechnung ab. */
    async toLargePng(
        onProgress: (share: number) => void,
        signal: AbortSignal,
    ): Promise<ExportedImage> {
        const run = await this.whenDone();
        signal.throwIfAborted();
        const { width, height } = run.size;
        const factor = EXPORT_SIDE / Math.max(width, height);
        const size = { width: Math.round(factor * width), height: Math.round(factor * height) };
        const canvas = createCanvas(size);
        const context = canvas.getContext('2d', { alpha: false });
        if (context === null) throw new Error('2D-Canvas wird nicht unterstützt');
        let cancel = (): void => undefined;
        const finished = new Promise<void>((resolve, reject) => {
            const large = new RenderRun(
                this.#pool,
                this.#references,
                {
                    channel: 'export',
                    scene: run.scene,
                    size,
                    style: this.#style,
                    samples: EXPORT_SAMPLES,
                    scale: run.scale,
                    keepsValues: false,
                },
                {
                    onPaint: (image, x, y) => {
                        context.putImageData(image, x, y);
                    },
                    onProgress,
                    onDone: () => {
                        resolve();
                    },
                    onFailure: reject,
                },
            );
            cancel = () => {
                large.cancel();
                reject(new Error('Export abgebrochen'));
            };
        });
        signal.addEventListener('abort', cancel);
        try {
            await finished;
        } finally {
            // Sonst bliebe die Zeichenfläche von über 30 MB bis zum Ausschalten im Speicher.
            signal.removeEventListener('abort', cancel);
        }
        return { blob: await toBlob(canvas), scene: run.scene };
    }

    /** Nur Bilder derselben Menge lassen sich ineinander verschieben. */
    static #keyOf({ fractal, seed }: Scene): string {
        return FRACTALS[fractal].plane === 'dynamic' ? `${fractal}:${seed.re},${seed.im}` : fractal;
    }

    /** Zeigt die Zeichenfläche das Bild in der richtigen Auflösung? */
    get isCurrent(): boolean {
        const size = this.#targetSize();
        const { width, height } = this.#canvas;
        return this.#run !== null && size?.width === width && size.height === height;
    }

    /** Auflösung zur Anzeigegröße; hinter einem anderen Reiter gilt die letzte. */
    #targetSize(): Size | null {
        const { clientWidth, clientHeight } = this.#canvas;
        if (clientWidth === 0 || clientHeight === 0) return this.#run?.size ?? null;
        const ratio = Math.min(
            devicePixelRatio,
            MAX_PIXEL_RATIO,
            Math.sqrt(MAX_PIXELS / (clientWidth * clientHeight)),
        );
        return {
            width: Math.max(1, Math.round(clientWidth * ratio)),
            height: Math.max(1, Math.round(clientHeight * ratio)),
        };
    }

    #fitCanvas(): Size | null {
        const size = this.#targetSize();
        if (size === null) return null;
        const { width, height } = size;
        if (this.#canvas.width !== width) this.#canvas.width = width;
        if (this.#canvas.height !== height) this.#canvas.height = height;
        return size;
    }

    /** Lage eines alten Bildes im neuen Ausschnitt */
    #place(
        from: Region,
        image: Size,
        to: Region,
        size: Size,
    ): (Size & { readonly x: number; readonly y: number }) | null {
        const scale = pixelSize(from, image) / pixelSize(to, size);
        if (scale > MAX_SNAPSHOT_SCALE || scale < 1 / MAX_SNAPSHOT_SCALE) return null;
        const { x, y } = positionOf(to, size, pointAt(from, image, 0, 0));
        return { x, y, width: image.width * scale, height: image.height * scale };
    }
}

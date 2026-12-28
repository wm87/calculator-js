import { readFileSync } from 'node:fs';
import { vi } from 'vitest';
import type { Reply, Request, TaskRequest } from '../../src/fractal/messages.ts';
import { createTaskRunner } from '../../src/fractal/tasks.ts';

/** Stellt die Aufgabenschleife des Browsers nach: eine Runde für Nachrichten und Zeichnen. */
const nextRound = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

const MAX_ROUNDS = 50_000;

/** Wartet auf einen Zustand; gezählt werden Runden, nicht Sekunden. */
export async function until(isReached: () => boolean): Promise<void> {
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
        if (isReached()) return;
        browser.drawFrame();
        await nextRound();
    }
    throw new Error('Zustand nicht erreicht');
}

/** Lässt alles laufen, was ohne Zutun noch passiert. */
export async function settle(rounds = 50): Promise<void> {
    for (let round = 0; round < rounds; round += 1) {
        browser.drawFrame();
        await nextRound();
    }
}

/** Worker im selben Thread. Er rechnet wirklich, antwortet aber auf Wunsch erst auf Abruf. */
export class FakeWorker extends EventTarget {
    static all: FakeWorker[] = [];
    /** Sofort antworten oder auf `answer` warten */
    static isAutomatic = true;
    static canLoad = true;
    /** Alle Nachrichten an alle Worker, in ihrer Reihenfolge */
    static log: Request[] = [];

    readonly received: Request[] = [];
    readonly known = new Set<number>();
    task: TaskRequest | null = null;
    isTerminated = false;
    readonly #run = createTaskRunner();

    static get alive(): FakeWorker[] {
        return FakeWorker.all.filter(({ isTerminated }) => !isTerminated);
    }

    static get busy(): FakeWorker[] {
        return FakeWorker.alive.filter(({ task }) => task !== null);
    }

    static reset(): void {
        FakeWorker.all = [];
        FakeWorker.log = [];
        FakeWorker.isAutomatic = true;
        FakeWorker.canLoad = true;
    }

    constructor() {
        super();
        FakeWorker.all.push(this);
        const { canLoad } = FakeWorker;
        setImmediate(() => {
            if (canLoad) this.#reply({ type: 'ready' });
            else this.dispatchEvent(new Event('error'));
        });
    }

    postMessage(request: Request): void {
        this.received.push(request);
        FakeWorker.log.push(request);
        if (request.type === 'reference' || request.type === 'forget') {
            if (request.type === 'reference') this.known.add(request.key);
            else this.known.delete(request.key);
            this.#run(request);
            return;
        }
        this.task = request;
        if (FakeWorker.isAutomatic) {
            setImmediate(() => {
                this.answer();
            });
        }
    }

    terminate(): void {
        this.isTerminated = true;
    }

    /** Erledigt den Auftrag, mit echter Rechnung oder mit dem angegebenen Ergebnis. */
    answer(result?: unknown): void {
        if (this.task === null) return;
        const outcome = result ?? this.#run(this.task)?.result;
        this.task = null;
        this.#reply({ type: 'result', result: outcome });
    }

    /** Eine unbehandelte Ausnahme; wie im Browser lebt der Worker danach weiter. */
    crash(message = 'kaputt'): void {
        this.task = null;
        this.dispatchEvent(new ErrorEvent('error', { message }));
    }

    #reply(data: Reply): void {
        this.dispatchEvent(new MessageEvent('message', { data }));
    }
}

class FakeImageData {
    readonly data: Uint8ClampedArray<ArrayBuffer>;
    readonly width: number;
    readonly height: number;

    constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
        this.data = new Uint8ClampedArray(4 * width * height);
    }
}

export interface Paint {
    readonly canvas: HTMLCanvasElement;
    readonly image: ImageData;
    readonly x: number;
    readonly y: number;
}

interface Observer {
    readonly callback: () => void;
    /** Beobachtete Zeichenflächen mit der zuletzt gemeldeten Größe */
    readonly sizes: Map<HTMLCanvasElement, string>;
}

interface Query {
    readonly media: string;
    readonly listeners: (() => void)[];
}

/** Was jsdom fehlt, in Maßen, die der Test bestimmt */
export const browser = {
    size: { width: 48, height: 32 },
    previewSize: { width: 16, height: 16 },
    now: 0,
    prefersReducedMotion: true,
    paints: [] as Paint[],
    downloads: [] as string[],
    queries: [] as Query[],
    frames: [] as FrameRequestCallback[],
    observers: [] as Observer[],

    drawFrame(): void {
        for (const callback of browser.frames.splice(0)) callback(browser.now);
    },
    /** Meldet neue Größen, aber wie im Browser nur an den, der die Fläche auch beobachtet. */
    resize(): void {
        for (const { callback, sizes } of browser.observers) {
            const changed = [...sizes].filter(([canvas, size]) => writeSize(canvas) !== size);
            for (const [canvas] of changed) sizes.set(canvas, writeSize(canvas));
            if (changed.length > 0) callback();
        }
    },
    /** Ändert nur die Auflösung, wie der Zoom des Browsers bei gleicher Fenstergröße. */
    changeResolution(ratio: number): void {
        vi.stubGlobal('devicePixelRatio', ratio);
        for (const { media, listeners } of browser.queries.splice(0)) {
            if (media.includes('resolution')) for (const listener of listeners) listener();
        }
    },
};

function sizeOf(canvas: HTMLCanvasElement): { width: number; height: number } {
    if (!canvas.isConnected || canvas.closest('[hidden]') !== null) return { width: 0, height: 0 };
    return canvas.id === 'fractal-canvas' ? browser.size : browser.previewSize;
}

const writeSize = (canvas: HTMLCanvasElement): string => {
    const { width, height } = sizeOf(canvas);
    return `${width} × ${height}`;
};

const createContext = (canvas: HTMLCanvasElement): unknown => ({
    canvas,
    drawImage: () => undefined,
    putImageData: (image: ImageData, x: number, y: number) => {
        browser.paints.push({ canvas, image, x, y });
    },
});

export function installBrowser(): void {
    FakeWorker.reset();
    Object.assign(browser, {
        size: { width: 48, height: 32 },
        previewSize: { width: 16, height: 16 },
        now: 0,
        prefersReducedMotion: true,
        paints: [],
        downloads: [],
        queries: [],
        frames: [],
        observers: [],
    });
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('ImageData', FakeImageData);
    vi.stubGlobal('devicePixelRatio', 1);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
        browser.frames.push(callback),
    );
    vi.stubGlobal(
        'ResizeObserver',
        class {
            readonly #sizes: Observer['sizes'] = new Map();
            constructor(callback: () => void) {
                browser.observers.push({ callback, sizes: this.#sizes });
            }
            observe(canvas: HTMLCanvasElement): void {
                this.#sizes.set(canvas, writeSize(canvas));
            }
        },
    );
    vi.stubGlobal('matchMedia', (media: string) => {
        const query: Query = { media, listeners: [] };
        browser.queries.push(query);
        return {
            matches: media.includes('reduced-motion') && browser.prefersReducedMotion,
            addEventListener: (_: string, listener: () => void) => query.listeners.push(listener),
        };
    });
    vi.spyOn(performance, 'now').mockImplementation(() => browser.now);
    vi.spyOn(navigator, 'hardwareConcurrency', 'get').mockReturnValue(4);

    const prototype = HTMLCanvasElement.prototype;
    vi.spyOn(prototype, 'clientWidth', 'get').mockImplementation(function (
        this: HTMLCanvasElement,
    ) {
        return sizeOf(this).width;
    });
    vi.spyOn(prototype, 'clientHeight', 'get').mockImplementation(function (
        this: HTMLCanvasElement,
    ) {
        return sizeOf(this).height;
    });
    vi.spyOn(prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
        return createContext(this) as never;
    });
    vi.spyOn(prototype, 'toBlob').mockImplementation((callback) => {
        callback(new Blob(['PNG']));
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
    ) {
        browser.downloads.push(this.download);
    });
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => undefined;
}

export function removeBrowser(): void {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
}

/** Setzt die echte Seite ein und gibt das Untermenü zurück, in das der Modus seine Auswahl legt. */
export function loadPage(): {
    readonly submenu: HTMLElement;
    readonly display: HTMLTextAreaElement;
} {
    const parsed = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html');
    for (const script of parsed.querySelectorAll('script')) script.remove();
    document.body.replaceChildren(...parsed.body.childNodes);
    const submenu = document.querySelector<HTMLElement>('#submenu');
    const display = document.querySelector<HTMLTextAreaElement>('#display');
    if (submenu === null || display === null) throw new Error('Seite unvollständig');
    return { submenu, display };
}

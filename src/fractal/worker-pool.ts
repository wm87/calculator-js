import type { RenderResult, RenderTask } from './messages.ts';
import workerUrl from './worker.ts?worker&url';

/** Ausschnitt der Trusted-Types-API; TypeScript kennt sie noch nicht. */
interface TrustedTypes {
    createPolicy(
        name: string,
        rules: { createScriptURL: (url: string) => string },
    ): { createScriptURL(url: string): string };
}

const MAX_WORKERS = 8;

// Die Content-Security-Policy erlaubt Worker nur über diese Richtlinie und nur mit dieser Adresse.
const trustedTypes = (globalThis as { trustedTypes?: TrustedTypes }).trustedTypes;
const policy = trustedTypes?.createPolicy('fx-007-worker', {
    createScriptURL: (url) => {
        if (url !== workerUrl) throw new TypeError(`Unerlaubte Worker-Adresse: ${url}`);
        return url;
    },
});

/** Verteilt Aufträge auf Worker. Jeder rechnet höchstens einen, damit Abbrüche schnell greifen. */
export class WorkerPool {
    readonly #idle: Worker[];
    #queue: RenderTask[] = [];

    constructor(onResult: (result: RenderResult) => void, onError: (error: ErrorEvent) => void) {
        // Ein Kern bleibt für die Oberfläche frei.
        const count = Math.min(MAX_WORKERS, Math.max(1, navigator.hardwareConcurrency - 1));
        this.#idle = Array.from({ length: count }, () => {
            const worker = new Worker(policy?.createScriptURL(workerUrl) ?? workerUrl, {
                type: 'module',
            });
            worker.addEventListener('message', ({ data }: MessageEvent<RenderResult>) => {
                this.#idle.push(worker);
                this.#dispatch();
                onResult(data);
            });
            worker.addEventListener('error', onError);
            return worker;
        });
    }

    /** Ersetzt alle noch nicht begonnenen Aufträge. */
    run(tasks: readonly RenderTask[]): void {
        this.#queue = [...tasks];
        this.#dispatch();
    }

    #dispatch(): void {
        while (this.#queue.length > 0) {
            const worker = this.#idle.pop();
            if (worker === undefined) return;
            worker.postMessage(this.#queue.shift());
        }
    }
}

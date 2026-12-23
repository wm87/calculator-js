import type { Request, TaskName, Tasks } from './messages.ts';
import workerUrl from './worker.ts?worker&url';

/** Ausschnitt der Trusted-Types-API; TypeScript kennt sie noch nicht. */
interface TrustedTypes {
    createPolicy(
        name: string,
        rules: { createScriptURL: (url: string) => string },
    ): { createScriptURL(url: string): string };
}

const MAX_WORKERS = 12;

/** Wer Aufträge erteilt, der wichtigste zuerst */
const CHANNELS = ['view', 'point', 'preview', 'export'] as const;
export type Channel = (typeof CHANNELS)[number];

interface Entry {
    readonly request: Request;
    readonly onResult: (result: unknown) => void;
}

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
    readonly #workers: readonly Worker[];
    readonly #idle: Worker[];
    readonly #running = new Map<Worker, Entry>();
    readonly #queues = new Map<Channel, Entry[]>(CHANNELS.map((channel) => [channel, []]));

    constructor(onError: (error: ErrorEvent) => void) {
        // Ein Kern bleibt für die Oberfläche frei.
        const count = Math.min(MAX_WORKERS, Math.max(1, navigator.hardwareConcurrency - 1));
        this.#workers = Array.from({ length: count }, () => {
            const worker = new Worker(policy?.createScriptURL(workerUrl) ?? workerUrl, {
                type: 'module',
            });
            worker.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
                const entry = this.#running.get(worker);
                this.#running.delete(worker);
                this.#idle.push(worker);
                this.#dispatch();
                entry?.onResult(data);
            });
            worker.addEventListener('error', onError);
            return worker;
        });
        this.#idle = [...this.#workers];
    }

    /** Reiht einen Auftrag ein. Nach `cancel` bleibt `onResult` für wartende Aufträge aus. */
    run<Name extends TaskName>(
        channel: Channel,
        type: Name,
        input: Tasks[Name]['input'],
        onResult: (result: Tasks[Name]['output']) => void,
    ): void {
        this.#queues.get(channel)?.push({
            request: { type, input } as Request,
            onResult: onResult as (result: unknown) => void,
        });
        this.#dispatch();
    }

    cancel(channel: Channel): void {
        this.#queues.set(channel, []);
    }

    /** Erreicht jeden Worker vor allen Aufträgen, die danach vergeben werden. */
    broadcast(request: Request): void {
        for (const worker of this.#workers) worker.postMessage(request);
    }

    #next(): Entry | undefined {
        for (const channel of CHANNELS) {
            const entry = this.#queues.get(channel)?.shift();
            if (entry !== undefined) return entry;
        }
        return undefined;
    }

    #dispatch(): void {
        while (this.#idle.length > 0) {
            const entry = this.#next();
            if (entry === undefined) return;
            const worker = this.#idle.pop();
            if (worker === undefined) return;
            this.#running.set(worker, entry);
            worker.postMessage(entry.request);
        }
    }
}

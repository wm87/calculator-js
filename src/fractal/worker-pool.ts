import { startWorker } from '../workers.ts';
import type { Reply, Request, StoredReference, TaskName, TaskRequest, Tasks } from './messages.ts';

const MAX_WORKERS = 12;
/** So viele Referenzbahnen hält ein Worker vor; eine lange belegt mehrere Megabyte. */
const MAX_REFERENCES = 4;
/**
 * So lange darf ein Worker nach einem Abbruch weiterrechnen. Kacheln sind meist vorher fertig, und
 * einen Worker zu ersetzen kostet Zeit und seine Tabellen.
 */
export const GRACE_MS = 500;
/** So lange ruht das Nachladen, wenn ein Worker nicht zu laden war, etwa ohne Netz. */
export const RETRY_MS = 5000;

/** Wer Aufträge erteilt, der wichtigste zuerst */
const CHANNELS = ['view', 'point', 'search', 'preview', 'export'] as const;
export type Channel = (typeof CHANNELS)[number];

/**
 * Aufträge, die zusammengehören, etwa alle Kacheln eines Bildes. Scheitert einer, sind auch die
 * übrigen hinfällig; das wird genau einmal gemeldet.
 */
export interface Job {
    /** `reference` kennt der Worker, bevor er den Auftrag bekommt. */
    readonly run: <Name extends TaskName>(
        type: Name,
        input: Tasks[Name]['input'],
        onResult: (result: Tasks[Name]['output']) => void,
        reference?: StoredReference | null,
    ) => void;
    /**
     * Danach kommen weder Ergebnisse noch Fehler. Was dann noch läuft, endet nach einer Frist, sobald
     * ein neuer Worker geladen ist.
     */
    readonly cancel: () => void;
    readonly fail: (error: Error) => void;
}

interface Entry {
    readonly job: Job;
    readonly request: TaskRequest;
    readonly reference: StoredReference | null;
    readonly onResult: (result: unknown) => void;
}

interface Slot {
    readonly worker: Worker;
    /** Schlüssel der Referenzen, die der Worker kennt, die zuletzt benutzte am Ende */
    readonly known: Set<number>;
    entry: Entry | null;
    /**
     * Warum ein neuer Worker ihn ablösen soll: Er rechnet an etwas Abgebrochenem weiter, oder auf
     * seinen Auftrag kommt nach einer Ausnahme keine Antwort mehr.
     */
    defect: 'crashed' | 'stuck' | null;
}

const toError = (reason: unknown): Error =>
    reason instanceof Error ? reason : new Error(String(reason));

/**
 * Verteilt Aufträge auf Worker. Jeder rechnet höchstens einen, damit Wichtiges schnell an die Reihe
 * kommt. Wer abstürzt oder nach einem Abbruch nicht fertig wird, wird abgelöst, aber erst wenn der
 * neue geladen ist: Ohne Netz oder nach einer neuen Veröffentlichung gäbe es sonst bald keinen mehr.
 */
export class WorkerPool {
    // Ein Kern bleibt für die Oberfläche frei.
    readonly #size = Math.min(MAX_WORKERS, Math.max(1, navigator.hardwareConcurrency - 1));
    /** Geladene Worker */
    readonly #slots = new Set<Slot>();
    readonly #loading = new Set<Slot>();
    readonly #idle: Slot[] = [];
    readonly #queues = new Map<Channel, Entry[]>(CHANNELS.map((channel) => [channel, []]));
    #isResting = false;

    constructor() {
        this.#recruit();
    }

    open(channel: Channel, onFailure: (error: Error) => void): Job {
        let isActive = true;
        const cancel = (): void => {
            if (!isActive) return;
            isActive = false;
            this.#withdraw(channel, job);
        };
        const job: Job = {
            run: (type, input, onResult, reference = null) => {
                if (!isActive) return;
                this.#enqueue(channel, {
                    job,
                    request: { type, input } as TaskRequest,
                    reference,
                    onResult: (result) => {
                        if (isActive) onResult(result as Parameters<typeof onResult>[0]);
                    },
                });
            },
            cancel,
            fail: (error) => {
                if (!isActive) return;
                cancel();
                onFailure(error);
            },
        };
        return job;
    }

    get #defective(): Slot[] {
        return [...this.#slots].filter(({ defect }) => defect !== null);
    }

    /** Lädt so viele Worker, wie fehlen oder abzulösen sind. */
    #recruit(): void {
        if (this.#isResting) return;
        const needed = this.#size - this.#slots.size + this.#defective.length;
        while (this.#loading.size < needed) this.#load();
    }

    #load(): void {
        const worker = startWorker('fractal');
        const slot: Slot = { worker, known: new Set(), entry: null, defect: null };
        const fail = (error: Error): void => {
            if (this.#loading.delete(slot)) this.#abandon(slot, error);
            else this.#crash(slot, error);
        };
        this.#loading.add(slot);
        worker.addEventListener('message', ({ data }: MessageEvent<Reply>) => {
            if (data.type === 'ready') this.#admit(slot);
            else this.#receive(slot, data.result);
        });
        worker.addEventListener('error', ({ message }) => {
            fail(new Error(message || 'Worker nicht geladen'));
        });
        worker.addEventListener('messageerror', () => {
            fail(new Error('Ergebnis nicht lesbar'));
        });
    }

    #admit(slot: Slot): void {
        if (!this.#loading.delete(slot)) return;
        const [predecessor] = this.#defective;
        if (predecessor !== undefined) {
            predecessor.worker.terminate();
            this.#slots.delete(predecessor);
        } else if (this.#slots.size === this.#size) {
            // Der alte ist inzwischen doch fertig geworden und kennt seine Referenzen schon.
            slot.worker.terminate();
            return;
        }
        this.#slots.add(slot);
        this.#release(slot);
    }

    /** Dieser Worker war nicht zu laden. Gibt es gar keinen, scheitert alles, was wartet. */
    #abandon({ worker }: Slot, error: Error): void {
        worker.terminate();
        if (this.#slots.size > 0) {
            this.#reinstate();
            this.#rest();
        } else if (this.#loading.size === 0) {
            for (const { job } of [...this.#queues.values()].flat()) job.fail(error);
        }
    }

    #rest(): void {
        if (this.#isResting) return;
        this.#isResting = true;
        setTimeout(() => {
            this.#isResting = false;
            // Was nur fehlt, lädt der nächste Auftrag nach. Wer festhängt, hält auch wartende auf.
            if (this.#defective.length > 0) this.#recruit();
        }, RETRY_MS);
    }

    /** Eine Ausnahme beendet nur den Auftrag. Ohne Ersatz rechnet der Worker selbst weiter. */
    #reinstate(): void {
        for (const slot of this.#defective) if (slot.defect === 'crashed') this.#release(slot);
    }

    #crash(slot: Slot, error: Error): void {
        if (!this.#slots.has(slot) || slot.entry === null) return;
        slot.defect = 'crashed';
        slot.entry.job.fail(error);
        if (this.#isResting) this.#reinstate();
        else this.#recruit();
    }

    #receive(slot: Slot, result: unknown): void {
        const { entry } = slot;
        // Was ein abgelöster Worker noch abgeschickt hat, zählt nicht mehr.
        if (!this.#slots.has(slot) || entry === null) return;
        this.#release(slot);
        try {
            entry.onResult(result);
        } catch (error) {
            entry.job.fail(toError(error));
        }
    }

    #release(slot: Slot): void {
        slot.entry = null;
        slot.defect = null;
        this.#idle.push(slot);
        this.#dispatch();
    }

    #enqueue(channel: Channel, entry: Entry): void {
        this.#queues.get(channel)?.push(entry);
        this.#recruit();
        this.#dispatch();
    }

    #withdraw(channel: Channel, job: Job): void {
        const waiting = this.#queues.get(channel) ?? [];
        this.#queues.set(
            channel,
            waiting.filter((entry) => entry.job !== job),
        );
        const findBusy = (): Slot[] => [...this.#slots].filter(({ entry }) => entry?.job === job);
        if (findBusy().length === 0) return;
        setTimeout(() => {
            for (const slot of findBusy()) slot.defect ??= 'stuck';
            this.#recruit();
        }, GRACE_MS);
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
            const slot = this.#idle.pop();
            if (slot === undefined) return;
            slot.entry = entry;
            if (entry.reference !== null) this.#lend(slot, entry.reference);
            this.#send(slot, entry.request);
        }
    }

    /**
     * Referenzen reisen mit dem ersten Auftrag, der sie braucht. So fehlt nie eine, gleich wie lange
     * er gewartet hat, und ein neuer Worker braucht keine Vorbereitung.
     */
    #lend(slot: Slot, { key, reference }: StoredReference): void {
        const { known } = slot;
        const isKnown = known.delete(key);
        known.add(key);
        if (isKnown) return;
        const [oldest] = known;
        if (known.size > MAX_REFERENCES && oldest !== undefined) {
            known.delete(oldest);
            this.#send(slot, { type: 'forget', key: oldest });
        }
        this.#send(slot, { type: 'reference', key, reference });
    }

    #send({ worker }: Slot, request: Request): void {
        worker.postMessage(request);
    }
}

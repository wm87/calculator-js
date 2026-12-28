import { startWorker } from '../workers.ts';
import type { StudyReply } from './study-worker.ts';
import { study, type Study, type StudyRequest } from './study.ts';

/** Danach gilt die Kurvendiskussion als zu umfangreich. */
export const TIME_LIMIT_MS = 30_000;

export type StudyOutcome = Study | 'failed' | 'timeout';

/**
 * Führt Kurvendiskussionen nacheinander in einem Worker aus. Bei vielen Polstellen dauern sie
 * Sekunden; solange bleibt die Seite bedienbar, und ein neuer Auftrag bricht den alten wirklich ab.
 */
export class StudyRunner {
    /** Geladener Worker ohne Auftrag */
    #idle: Worker | null = null;
    #stop: () => void = () => undefined;

    /** Bricht den laufenden Auftrag ab; dessen Ergebnis kommt dann nicht mehr. */
    cancel(): void {
        this.#stop();
        this.#stop = () => undefined;
    }

    run(request: StudyRequest, onDone: (outcome: StudyOutcome) => void): void {
        this.cancel();
        if (typeof Worker === 'undefined') this.#runHere(request, onDone);
        else this.#runInWorker(request, onDone);
    }

    #runInWorker(request: StudyRequest, onDone: (outcome: StudyOutcome) => void): void {
        let isLoaded = this.#idle !== null;
        const worker = this.#idle ?? startWorker('study');
        this.#idle = null;
        const listeners = new AbortController();
        const { signal } = listeners;
        const discard = (): void => {
            clearTimeout(timer);
            listeners.abort();
            worker.terminate();
        };
        const timer = setTimeout(() => {
            this.cancel();
            onDone('timeout');
        }, TIME_LIMIT_MS);
        this.#stop = discard;

        worker.addEventListener(
            'message',
            ({ data }: MessageEvent<StudyReply>) => {
                if (data.type === 'ready') {
                    isLoaded = true;
                    return;
                }
                clearTimeout(timer);
                listeners.abort();
                this.#idle = worker;
                this.#stop = () => undefined;
                onDone(data.study);
            },
            { signal },
        );
        for (const type of ['error', 'messageerror'] as const) {
            worker.addEventListener(
                type,
                () => {
                    this.cancel();
                    // Ohne Netz lässt sich der Worker nicht laden; die Rechnung selbst ist schon da.
                    if (isLoaded) onDone('failed');
                    else this.#runHere(request, onDone);
                },
                { signal },
            );
        }
        worker.postMessage(request);
    }

    #runHere(request: StudyRequest, onDone: (outcome: StudyOutcome) => void): void {
        const timer = setTimeout(() => {
            let outcome: StudyOutcome = 'failed';
            try {
                outcome = study(request);
            } catch (error) {
                console.error('Kurvendiskussion gescheitert:', error);
            }
            onDone(outcome);
        });
        this.#stop = () => {
            clearTimeout(timer);
        };
    }
}

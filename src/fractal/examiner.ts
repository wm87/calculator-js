import { decimalsOf } from '../core/fractal/exact-orbit.ts';
import type { FractalName } from '../core/fractal/kinds.ts';
import type { PointReport } from '../core/fractal/point.ts';
import type { FixedPoint } from '../core/fractal/reference.ts';
import { decimalsFor, isSamePoint, roundPoint } from '../core/fractal/region.ts';
import type { PictureState } from './picture-state.ts';
import { summarize } from './point-panel.ts';
import type { Job, WorkerPool } from './worker-pool.ts';

export const UNEXAMINED = 'Der Punkt konnte nicht untersucht werden.';
const POINT_LIMIT = 50_000;

/** Markierter Punkt mit allem, wovon seine Untersuchung abhängt */
export interface Mark {
    readonly fractal: FractalName;
    readonly point: FixedPoint;
    /** So viele Nachkommastellen hat der Punkt, gleich welcher Ausschnitt gerade zu sehen ist. */
    readonly decimals: number;
    /** Konstante c; in der Parameterebene ohne Bedeutung */
    readonly seed: FixedPoint;
    /** `null`, solange gerechnet wird */
    readonly report: PointReport | 'failed' | null;
}

/** Ergebnis in einem Satz; leer, solange gerechnet wird */
export function describeMark({ report }: Mark): string {
    if (report === null) return '';
    return report === 'failed' ? UNEXAMINED : summarize(report);
}

export interface ExaminerHandlers {
    /** Größe eines Bildpunkts */
    readonly pixel: () => number;
    /** Meldung über den Ausschnitt, die gerade dasteht; sie verdeckt die zum Punkt. */
    readonly message: () => string;
    readonly showMessage: (text: string) => void;
    readonly onChange: (mark: Mark | null) => void;
}

/** Untersucht jeweils einen Punkt im Worker. */
export interface Examiner {
    readonly mark: () => Mark | null;
    /** Führt ein Tippen, das noch auf einen Doppelklick wartet, sofort aus. */
    readonly settleTap: () => void;
    /** Untersucht genau diesen Punkt; ein neuer Auftrag löst den vorigen ab. */
    readonly examine: (point: FixedPoint, decimals: number) => void;
    /** Ein Punkt aus dem Bild ist nur so genau, wie das Bild ihn zeigt. */
    readonly examineShown: (point: FixedPoint) => void;
    /** Untersucht den markierten Punkt noch einmal, etwa für eine neue Konstante. */
    readonly repeat: () => void;
    readonly unmark: () => void;
    /**
     * Wie `examineShown`, lässt sich aber zurücknehmen. Untersucht wird erst mit dem Aufruf des
     * Ergebnisses, und zwar der Punkt, der jetzt dort liegt; das Bild kann sich bis dahin bewegen.
     */
    readonly prepareTap: (point: FixedPoint) => () => void;
    /** Verwirft ein Tippen, das noch wartet: Es war der Anfang eines Doppelklicks. */
    readonly dropTap: () => void;
    /** Stellt her, was vor dem ersten Klick eines langsamen Doppelklicks galt. */
    readonly undoTap: () => void;
}

/** Gehört die Untersuchung auch zu dem, was jetzt gewählt ist? */
export function isStillValid(mark: Mark | null, state: PictureState): boolean {
    if (mark?.fractal !== state.fractal) return false;
    return !state.isDynamic || isSamePoint(mark.seed, state.seed);
}

export function createExaminer(
    state: PictureState,
    pool: WorkerPool,
    { pixel, message, showMessage, onChange }: ExaminerHandlers,
): Examiner {
    let marked: Mark | null = null;
    let job: Job | null = null;
    let waitingTap: (() => void) | null = null;
    let beforeTap: { readonly mark: Mark | null; readonly message: string } | null = null;

    const setMark = (next: Mark | null): void => {
        marked = next;
        onChange(next);
    };
    /** Genau genug für das Bild und für alle Stellen, mit denen Punkt und Konstante angegeben sind */
    const precisionFor = (decimals: number): number => {
        const digits = state.isDynamic ? Math.max(decimals, decimalsOf(state.seed)) : decimals;
        // Die Untersuchung rechnet 32 Bit feiner als hier angegeben.
        return Math.min(pixel(), 10 ** -digits * 2 ** 32);
    };
    const start = (point: FixedPoint, decimals: number): void => {
        const { fractal, seed } = state;
        const current = { fractal, point, decimals, seed };
        job?.cancel();
        // Erst die Marke: Sonst stünde kurz wieder der Satz zum vorigen Punkt da.
        setMark({ ...current, report: null });
        showMessage('');
        job = pool.open('point', (error) => {
            setMark({ ...current, report: 'failed' });
            console.error('Untersuchung fehlgeschlagen:', error);
        });
        job.run(
            'point',
            { fractal, point, seed, pixel: precisionFor(decimals), limit: POINT_LIMIT },
            (report) => {
                setMark({ ...current, report });
            },
        );
    };
    /** Nach einer anderen Wahl gibt es weder ein Tippen, das noch wartet, noch eines zum Zurücknehmen. */
    const forgetTaps = (): void => {
        [waitingTap, beforeTap] = [null, null];
    };
    /** Untersucht einen Punkt so genau, wie das Bild ihn beim Aufruf dieser Funktion zeigt. */
    const prepare = (point: FixedPoint): (() => void) => {
        const { span } = state.region;
        const [shown, decimals] = [roundPoint(point, span), decimalsFor(span)];
        return () => {
            start(shown, decimals);
        };
    };

    return {
        mark: () => marked,
        examine: (point, decimals) => {
            forgetTaps();
            start(point, decimals);
        },
        examineShown: (point) => {
            forgetTaps();
            prepare(point)();
        },
        // Ein Tippen, das noch wartet, gilt danach weiter.
        repeat: () => {
            if (marked !== null) start(marked.point, marked.decimals);
        },
        settleTap: () => waitingTap?.(),
        unmark: () => {
            job?.cancel();
            forgetTaps();
            setMark(null);
        },
        prepareTap: (point) => {
            const { fractal } = state;
            const examinePoint = prepare(point);
            const perform = (): void => {
                // Vielleicht ist er inzwischen ausgeführt, verworfen oder von einem anderen abgelöst.
                if (waitingTap !== perform) return;
                waitingTap = null;
                // Im inzwischen gewählten Fraktal hat niemand auf den Punkt getippt.
                if (state.fractal !== fractal) return;
                beforeTap = { mark: marked, message: message() };
                examinePoint();
            };
            waitingTap = perform;
            return perform;
        },
        dropTap: () => {
            waitingTap = null;
        },
        undoTap: () => {
            if (beforeTap === null) return;
            const { mark, message: earlier } = beforeTap;
            beforeTap = null;
            if (mark?.report === null) {
                start(mark.point, mark.decimals);
                return;
            }
            job?.cancel();
            setMark(mark);
            showMessage(earlier);
        },
    };
}

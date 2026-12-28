import type { RunReport } from '../core/fractal/image-facts.ts';
import {
    decimalsFor,
    positionOf,
    roundRegion,
    writePoint,
    writeZoom,
} from '../core/fractal/region.ts';
import type { ViewContext } from '../views/view.ts';
import { describeMark, type Mark } from './examiner.ts';
import type { PictureState } from './picture-state.ts';
import type { ProblemList } from './problems.ts';
import type { ReferenceStore } from './reference-store.ts';
import type { RenderRun, Style } from './render-run.ts';
import { FractalRenderer } from './renderer.ts';
import { createStage, type Stage, type StageActions } from './stage.ts';
import type { WorkerPool } from './worker-pool.ts';

/** In der Anzeige unter dem Bild; alle Stellen stehen unter „Daten“. */
const MAX_READOUT_DECIMALS = 12;
/** So lange steht das Bild still, bevor es in die Adresse kommt; Browser begrenzen, wie oft das geht. */
const ADDRESS_DELAY = 400;
const UNREADY = 'Bitte warten, bis das Bild fertig ist.';

export interface PictureHandlers {
    readonly actions: StageActions;
    /** Der verborgene Modus rechnet nicht und gehört nicht in die Adresse. */
    readonly isHidden: () => boolean;
    readonly mark: () => Mark | null;
    /** Ein neues Bild entsteht. */
    readonly onStart: () => void;
    /** Das Bild ist fertig oder gescheitert. */
    readonly onSettle: () => void;
    readonly writeDetails: ViewContext['writeDetails'];
}

/** Zeichnet den gewählten Ausschnitt und hält Koordinaten, Markierung und Adresse auf seinem Stand. */
export interface PictureView {
    readonly stage: Stage;
    readonly renderer: FractalRenderer;
    /** Bericht zum Bild, das gerade zu sehen ist; `null`, solange es entsteht oder wenn es scheitert */
    readonly report: () => RunReport | null;
    /** Zeigt den aktuellen Zustand; mehrere Änderungen je Einzelbild werden zusammengefasst. */
    readonly update: () => void;
    readonly updateMarker: () => void;
    /** Färbt um; ein fertiges Bild wird dafür nicht neu gerechnet. */
    readonly restyle: (change: Partial<Style>) => void;
    /** Die Adresse zeigt das Bild, sobald es stillsteht. */
    readonly reportAddress: (delay?: number) => void;
    /** Zeigt eine Meldung, die mit der nächsten Bewegung verschwindet. */
    readonly showMessage: (text: string) => void;
    /** Reicht das fertige Bild weiter; ist es noch nicht so weit, bittet eine Meldung um Geduld. */
    readonly withFinished: (use: (run: RenderRun) => void) => void;
}

export const styleOf = ({ palette, shading }: PictureState): Style => ({ palette, shading });

export function createPicture(
    panel: HTMLElement,
    state: PictureState,
    pool: WorkerPool,
    references: ReferenceStore,
    problems: ProblemList,
    { actions, isHidden, mark, onStart, onSettle, writeDetails }: PictureHandlers,
): PictureView {
    const stage = createStage(panel, actions);
    let finished: RunReport | null = null;
    let frame: number | null = null;
    let addressTimer: number | undefined;

    const startProgress = (): void => {
        problems.set('picture', '');
        stage.startProgress();
    };
    /** Niemand muss mehr auf das Bild warten. */
    const settle = (report: RunReport | null): void => {
        finished = report;
        stage.stopProgress();
        stage.dropPictureMessage(UNREADY);
        onSettle();
    };
    const renderer = new FractalRenderer(stage.canvas, pool, references, 'view', styleOf(state), {
        onProgress: stage.showProgress,
        onDone: (report) => {
            settle(report);
            updateReadout();
            stage.announceReadout();
        },
        onFailure: (error) => {
            problems.set(
                'picture',
                'Das Bild konnte nicht berechnet werden. Die Taste = versucht es noch einmal.',
            );
            console.error('Bild fehlgeschlagen:', error);
            settle(null);
        },
    });

    const updateReadout = (): void => {
        const { region, zoom } = state;
        const decimals = decimalsFor(region.span);
        const isLong = decimals > MAX_READOUT_DECIMALS;
        const point = writePoint(region, Math.min(decimals, MAX_READOUT_DECIMALS));
        const limit = finished === null ? '' : ` · ${finished.limit} It.`;
        stage.showReadout(`${isLong ? '≈ ' : ''}${point} · ${writeZoom(zoom)}${limit}`);
    };
    const updateMarker = (): void => {
        const marked = mark();
        stage.placeMarker(
            marked && {
                ...positionOf(state.region, stage.size(), marked.point),
                text: describeMark(marked),
            },
        );
    };
    const reportAddress = (delay = ADDRESS_DELAY): void => {
        window.clearTimeout(addressTimer);
        addressTimer = window.setTimeout(() => {
            // Den voreingestellten Ausschnitt muss niemand angeben.
            if (!isHidden()) writeDetails?.(state.isInitial ? '' : state.address);
        }, delay);
    };
    const { showMessage } = stage;

    return {
        stage,
        renderer,
        report: () => finished,
        update: () => {
            finished = null;
            updateReadout();
            updateMarker();
            // Beim Öffnen des Modus wird ohnehin neu gezeichnet.
            if (isHidden()) return;
            renderer.invalidate();
            startProgress();
            reportAddress();
            frame ??= requestAnimationFrame(() => {
                frame = null;
                const { fractal, region, seed } = state;
                renderer.render({ fractal, region: roundRegion(region), seed });
            });
            onStart();
        },
        updateMarker,
        restyle: (change) => {
            Object.assign(state, change);
            if (renderer.run?.isComputed !== true) startProgress();
            renderer.restyle(styleOf(state));
            reportAddress();
        },
        reportAddress,
        showMessage,
        withFinished: (use) => {
            const { run } = renderer;
            if (run === null || run.values === null) showMessage(UNREADY);
            else use(run);
        },
    };
}

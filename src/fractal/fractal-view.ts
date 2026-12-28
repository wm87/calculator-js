import { parseAddress } from '../core/fractal/address.ts';
import { regionAround } from '../core/fractal/point.ts';
import type { FixedPoint } from '../core/fractal/reference.ts';
import { createRegion, pixelSize, pointAt, type Region } from '../core/fractal/region.ts';
import { requireElement } from '../ui/dom.ts';
import { keepFocus } from '../ui/focus.ts';
import { createTabbedReport } from '../ui/report.ts';
import type { View, ViewContext } from '../views/view.ts';
import { createDataTab } from './data-tab.ts';
import { createExaminer } from './examiner.ts';
import { attachGestures } from './gestures.ts';
import { attachKeys, ZOOM_STEP } from './keys.ts';
import { createMinibrotSearch } from './minibrot-search.ts';
import { createMotion } from './motion.ts';
import { PictureState } from './picture-state.ts';
import { createPicture } from './picture.ts';
import { createPointTab } from './point-tab.ts';
import { createProblemList } from './problems.ts';
import { ReferenceStore } from './reference-store.ts';
import { watchSize } from './screen-size.ts';
import { createSelection } from './selection.ts';
import { WorkerPool } from './worker-pool.ts';

type TabName = 'data' | 'image' | 'point';

/** Zeichen, aus denen eine Dezimalzahl bestehen kann */
const NUMBER_KEY = /^[\d.e+−]$/;

/** Verbindet die Teile von FRAC: Auswahl, Bild, Bewegung, Untersuchung und die Reiter. */
export function createFractalView({ submenu, writeDetails }: ViewContext): View {
    const root = requireElement('#view6', HTMLElement);
    const loading = requireElement('#view6 > [role="status"]', HTMLElement);
    const state = new PictureState();
    const problems = createProblemList();
    const pool = new WorkerPool();
    const references = new ReferenceStore(pool);

    const tabs = createTabbedReport<TabName>(
        'fractal',
        'Bild, Punkt und Daten',
        [
            { name: 'image', label: 'Bild', className: 'fractal-stage' },
            { name: 'point', label: 'Punkt' },
            { name: 'data', label: 'Daten' },
        ],
        (name) => {
            openTab(name);
        },
    );
    const { panels } = tabs;
    const isOpen = (name: TabName): boolean => tabs.selected() === name;

    // --- Bild, Bewegung und Suche ---

    const picture = createPicture(panels.image, state, pool, references, problems, {
        actions: {
            onZoomIn: () => {
                motion.zoomCenter(ZOOM_STEP);
            },
            onZoomOut: () => {
                motion.zoomCenter(1 / ZOOM_STEP);
            },
            onHome: () => {
                motion.goHome();
            },
            onSave: () => void dataTab.save(),
        },
        isHidden: () => root.hidden !== false,
        mark: () => examiner.mark(),
        onStart: () => {
            if (!isOpen('data')) return;
            dataTab.refresh();
            dataTab.render(null);
        },
        onSettle: () => {
            if (isOpen('data')) dataTab.render(picture.report());
        },
        writeDetails,
    });
    const { renderer, stage } = picture;
    const { canvas } = stage;
    const motion = createMotion(state, {
        size: stage.size,
        // Eine Suche führte selbst zu einer Fahrt, und ein gescheiterter Export betraf das vorige Bild.
        onStart: () => {
            search.stop();
            stage.dropPictureMessage();
            problems.set('export', '');
        },
        onLeavePlace: () => {
            selection.leavePlace();
        },
        onChange: picture.update,
    });
    const visit = (region: Region): void => {
        selection.leavePlace();
        motion.flyTo(region);
    };
    const search = createMinibrotSearch(pool, {
        showMessage: picture.showMessage,
        dropMessage: stage.dropPictureMessage,
        onFound: visit,
    });
    const examiner = createExaminer(state, pool, {
        // Die verborgene Zeichenfläche hat keine Maße.
        pixel: () => pixelSize(state.region, renderer.run?.size ?? { width: 800, height: 500 }),
        message: stage.message,
        showMessage: stage.showMessage,
        onChange: () => {
            picture.updateMarker();
            pointTab.render();
        },
    });
    const selection = createSelection(state, problems, {
        picture,
        motion,
        search,
        examiner,
        onRestyle: () => {
            pointTab.renderPreview();
        },
    });

    // --- Reiter ---

    /** Tasten in „Punkt“ und „Daten“ führen zum Bild und verschwinden dabei selbst. */
    const showImage = (): void => {
        keepFocus(
            () => {
                tabs.select('image');
            },
            () => canvas,
        );
    };
    const examineCenter = (): void => {
        examiner.examineShown(state.region);
    };
    const pointTab = createPointTab(panels.point, state, pool, references, {
        mark: examiner.mark,
        isOpen: () => isOpen('point'),
        onExamineCenter: examineCenter,
        onOpenJulia: () => {
            showImage();
            selection.openPartner();
        },
        onVisitCenter: (component) => {
            const { span, ...center } = regionAround(state.fractal, component);
            showImage();
            visit(createRegion(center, span));
        },
    });
    const dataTab = createDataTab(panels.data, state, renderer, problems, (target) => {
        showImage();
        visit(target);
    });
    const openTab = (name: TabName): void => {
        // Über dem Bild liegen die Fehler bei den übrigen Meldungen, sonst unter den Reitern.
        if (name === 'image') stage.captions.prepend(problems.element);
        else {
            tabs.tablist.after(problems.element);
            motion.finish();
        }
        // Auch beim Verlassen: Mit den Zielfeldern verschwindet, was darin falsch war.
        dataTab.fill();
        if (name === 'point') pointTab.render();
        if (name === 'data') dataTab.render(picture.report());
        // Solange ein anderer Reiter offen war, hatte die Zeichenfläche keine Größe.
        if (name === 'image' && !root.hidden) picture.updateMarker();
    };

    // --- Eingaben im Bild ---

    const pointOnStage = (x: number, y: number): FixedPoint =>
        pointAt(state.region, stage.size(), x, y);
    attachGestures(canvas, {
        onPan: motion.move,
        onZoom: motion.zoom,
        prepareTap: (x, y) => examiner.prepareTap(pointOnStage(x, y)),
        onTapDrop: examiner.dropTap,
        onTapUndo: examiner.undoTap,
    });
    attachKeys(canvas, stage.size, motion, examineCenter);
    loading.before(tabs.tablist, ...Object.values(panels));
    watchSize([canvas, pointTab.previewCanvas], () => {
        if (root.hidden) return;
        pointTab.refit();
        if (canvas.clientWidth === 0) return;
        if (renderer.isCurrent) picture.updateMarker();
        else picture.update();
    });

    // --- Ansicht ---

    const reset = (): void => {
        dataTab.reset();
        selection.reset();
        tabs.select('image');
    };
    reset();

    const field = (): HTMLInputElement | null =>
        isOpen('data') ? dataTab.field() : selection.field();
    return {
        field,
        accepts: (value) => field() !== null && NUMBER_KEY.test(value),
        activate: () => {
            submenu.replaceChildren(...selection.rows);
            submenu.hidden = false;
            picture.update();
            // Im verborgenen Modus hatte die Vorschau noch keine Größe.
            pointTab.refit();
        },
        execute: () => {
            if (isOpen('data')) dataTab.submit();
            else picture.update();
        },
        // Leere Felder gibt es hier nicht: Sie zeigen wieder, was zum Bild gehört.
        clearFields: () => {
            selection.restoreSeed();
            if (isOpen('data')) dataTab.restore();
            return true;
        },
        clear: () => {
            examiner.unmark();
            motion.interrupt();
            selection.fillSeed();
            stage.showMessage('');
            if (isOpen('data')) dataTab.fill();
            else motion.goHome();
        },
        open: (query) => {
            const linked = parseAddress(query);
            if (linked === null) {
                writeDetails?.('');
                picture.showMessage('Der Link enthält keinen gültigen Bildausschnitt.');
                return;
            }
            selection.open(linked);
            // Gleich neu laden oder ein Lesezeichen setzen soll das Bild nicht verlieren.
            picture.reportAddress(0);
        },
        reset,
    };
}

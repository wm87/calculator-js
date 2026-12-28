import type { Picture } from '../core/fractal/address.ts';
import { decimalsOf } from '../core/fractal/exact-orbit.ts';
import { FRACTALS, type FractalName } from '../core/fractal/kinds.ts';
import type { Place } from '../core/fractal/places.ts';
import type { FixedPoint } from '../core/fractal/reference.ts';
import { homeOf, isSamePoint, roundPoint } from '../core/fractal/region.ts';
import { keepFocus } from '../ui/focus.ts';
import { createControls, DEFAULT_SAMPLES } from './controls.ts';
import { isStillValid, type Examiner } from './examiner.ts';
import type { MinibrotSearch } from './minibrot-search.ts';
import type { Motion } from './motion.ts';
import type { PictureState } from './picture-state.ts';
import { styleOf, type PictureView } from './picture.ts';
import type { ProblemList } from './problems.ts';
import type { Style } from './render-run.ts';
import { createSeedForm } from './seed-form.ts';

/** Was die Auswahl verändert */
export interface SelectionTargets {
    readonly picture: PictureView;
    readonly motion: Motion;
    readonly search: MinibrotSearch;
    readonly examiner: Examiner;
    /** Andere Farben betreffen auch die Vorschau. */
    readonly onRestyle: () => void;
}

/** Fraktal, Julia-Konstante, Farben, Glättung und Ort: alles im Untermenü */
export interface Selection {
    /** Inhalt des Untermenüs */
    readonly rows: readonly HTMLElement[];
    /** Feld der Julia-Konstante, sofern es eine gibt */
    readonly field: () => HTMLInputElement | null;
    /** Zeigt wieder die geltende Konstante und verwirft eigene Eingaben mit ihren Fehlern. */
    readonly fillSeed: () => void;
    /** Wie `fillSeed`, aber mit Strg+Z rückgängig zu machen. */
    readonly restoreSeed: () => void;
    /** Von c zur Julia-Menge und zurück; ohne markierten Punkt gilt die Bildmitte. */
    readonly openPartner: () => void;
    /** Zeigt ein Bild aus einem Link. */
    readonly open: (picture: Picture) => void;
    /** Nach eigenen Bewegungen zeigt das Bild den gewählten Ort nicht mehr. */
    readonly leavePlace: () => void;
    readonly reset: () => void;
}

export function createSelection(
    state: PictureState,
    problems: ProblemList,
    { picture, motion, search, examiner, onRestyle }: SelectionTargets,
): Selection {
    const { renderer, stage, update } = picture;

    const show = (fractal: FractalName): void => {
        motion.interrupt();
        state.fractal = fractal;
        controls.showKind(fractal);
        keepFocus(
            () => {
                seedForm.element.hidden = !state.isDynamic;
                // Ohne die Felder ließe sich ein Fehler darin nicht beheben; es gilt die letzte Konstante.
                if (!state.isDynamic) seedForm.fill(state.seed);
            },
            () => controls.kindSelect,
        );
        if (!isStillValid(examiner.mark(), state)) examiner.unmark();
        stage.showMessage('');
        update();
    };
    const setSeed = (seed: FixedPoint): void => {
        state.seed = seed;
        seedForm.fill(seed);
    };
    const showStyle = (style: Style): void => {
        Object.assign(state, style);
        controls.showStyle(style);
        renderer.style = style;
    };
    const openPlace = ({ fractal, region, seed }: Place): void => {
        if (seed !== undefined) setSeed(seed);
        if (fractal === state.fractal && seed === undefined) {
            motion.flyTo(region);
            return;
        }
        state.prepare(fractal, region);
        show(fractal);
    };
    const openPartner = (): void => {
        // „Julia“ meint den eben angetippten Punkt, auch wenn er noch auf einen Doppelklick wartet.
        examiner.settleTap();
        const { region, seed } = state;
        const { partner } = FRACTALS[state.fractal];
        if (state.isDynamic) {
            show(partner);
            // Ungerundet: Es geht um genau diese Konstante, nicht um eine Stelle im Bild.
            examiner.examine(seed, decimalsOf(seed));
        } else {
            setSeed(examiner.mark()?.point ?? roundPoint(region, region.span));
            state.prepare(partner, homeOf(partner));
            show(partner);
        }
        controls.leavePlace();
    };
    const controls = createControls({
        onKind: (fractal) => {
            show(fractal);
            controls.leavePlace();
        },
        onStyle: (change) => {
            picture.restyle(change);
            onRestyle();
        },
        onSamples: (samples) => {
            renderer.samples = samples;
            update();
        },
        onPlace: openPlace,
        onSearch: () => {
            picture.withFinished(search.start);
        },
        onPartner: openPartner,
    });
    const seedForm = createSeedForm(problems, (part) => {
        const seed = { ...state.seed, ...part };
        if (isSamePoint(seed, state.seed)) return;
        state.seed = seed;
        controls.leavePlace();
        update();
        // Zur neuen Konstante gehört ein anderes Ergebnis.
        examiner.repeat();
    });

    return {
        rows: [...controls.rows, seedForm.element],
        field: () => (state.isDynamic ? seedForm.field() : null),
        fillSeed: () => {
            seedForm.fill(state.seed);
        },
        restoreSeed: () => {
            seedForm.restore(state.seed);
        },
        openPartner,
        open: ({ fractal, region, seed, palette, shading }) => {
            showStyle({ palette, shading });
            if (FRACTALS[fractal].plane === 'dynamic') setSeed(seed);
            state.prepare(fractal, region);
            controls.leavePlace();
            show(fractal);
            // Bleibt der Punkt markiert, bekommt auch seine Vorschau die neuen Farben.
            onRestyle();
        },
        leavePlace: controls.leavePlace,
        reset: () => {
            state.reset();
            seedForm.fill(state.seed);
            showStyle(styleOf(state));
            controls.reset();
            controls.leavePlace();
            renderer.samples = DEFAULT_SAMPLES;
            examiner.unmark();
            show(state.fractal);
        },
    };
}

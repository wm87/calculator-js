import {
    FRACTAL_NAMES,
    FRACTALS,
    isFractalName,
    isHolomorphic,
    type FractalName,
    type Plane,
} from '../core/fractal/kinds.ts';
import { isPaletteName, PALETTE_NAMES, PALETTES } from '../core/fractal/palette.ts';
import { PLACES, placesOf, type Place } from '../core/fractal/places.ts';
import { isShading, SHADING_NAMES, SHADINGS } from '../core/fractal/shading.ts';
import { button, h } from '../ui/dom.ts';
import type { Style } from './render-run.ts';

const PLANES: readonly (readonly [plane: Plane, label: string])[] = [
    ['parameter', 'Parameterebene'],
    ['dynamic', 'Julia-Mengen'],
];
/** Messpunkte je Bildpunkt */
const QUALITIES = { 1: 'Schnell', 4: 'Fein', 16: 'Sehr fein' } as const;
export const DEFAULT_SAMPLES = 4;

export interface ControlHandlers {
    readonly onKind: (fractal: FractalName) => void;
    readonly onStyle: (change: Partial<Style>) => void;
    readonly onSamples: (samples: number) => void;
    readonly onPlace: (place: Place) => void;
    readonly onSearch: () => void;
    readonly onPartner: () => void;
}

/** Auswahl im Untermenü */
export interface Controls {
    readonly rows: readonly HTMLElement[];
    readonly kindSelect: HTMLSelectElement;
    readonly showKind: (fractal: FractalName) => void;
    readonly showStyle: (style: Style) => void;
    /** Nach eigenen Änderungen zeigt das Bild den gewählten Ort nicht mehr. */
    readonly leavePlace: () => void;
    readonly reset: () => void;
}

const option = (value: string, label: string): HTMLOptionElement => h('option', { value }, label);

function group(label: string, options: readonly HTMLOptionElement[]): HTMLOptGroupElement {
    const element = h('optgroup', { label });
    element.append(...options);
    return element;
}

function select(
    label: string,
    name: string,
    options: readonly (HTMLOptGroupElement | HTMLOptionElement)[],
    onChange: (value: string) => void,
): HTMLSelectElement {
    const element = h('select', { 'aria-label': label, [`data-fractal-${name}`]: true });
    element.append(...options);
    element.addEventListener('change', () => {
        onChange(element.value);
    });
    return element;
}

const kindOptions = (): HTMLOptGroupElement[] =>
    PLANES.map(([plane, label]) =>
        group(
            label,
            FRACTAL_NAMES.filter((name) => FRACTALS[name].plane === plane).map((name) =>
                option(name, FRACTALS[name].label),
            ),
        ),
    );

const placeOptions = (): (HTMLOptGroupElement | HTMLOptionElement)[] => [
    option('', 'Orte …'),
    ...FRACTAL_NAMES.flatMap((name) => {
        const places = placesOf(name);
        if (places.length === 0) return [];
        const options = places.map(({ label }) => option(label, label));
        return [group(FRACTALS[name].label, options)];
    }),
];

export function createControls(handlers: ControlHandlers): Controls {
    const kindSelect = select('Fraktal', 'kind', kindOptions(), (value) => {
        if (isFractalName(value)) handlers.onKind(value);
    });
    const paletteSelect = select(
        'Farben',
        'palette',
        PALETTE_NAMES.map((name) => option(name, PALETTES[name].label)),
        (value) => {
            if (isPaletteName(value)) handlers.onStyle({ palette: value });
        },
    );
    const shadingSelect = select(
        'Färbung',
        'shading',
        SHADING_NAMES.map((name) => option(name, SHADINGS[name])),
        (value) => {
            if (isShading(value)) handlers.onStyle({ shading: value });
        },
    );
    const qualitySelect = select(
        'Glättung',
        'quality',
        Object.entries(QUALITIES).map(([value, label]) => option(value, label)),
        (value) => {
            handlers.onSamples(Number(value));
        },
    );
    const placeSelect = select('Sehenswürdigkeiten', 'place', placeOptions(), (value) => {
        const place = PLACES.find(({ label }) => label === value);
        if (place === undefined) return;
        handlers.onPlace(place);
        // Die Fahrt dorthin ist keine eigene Bewegung.
        placeSelect.value = value;
    });
    const searchButton = button('Minibrot', handlers.onSearch, {
        'data-fractal-search': true,
        title: 'Sucht numerisch die größte verkleinerte Kopie der Menge in diesem Bild',
    });
    const partnerButton = button('Julia', handlers.onPartner, { 'data-fractal-partner': true });

    return {
        rows: [
            h('div', { class: 'fractal-row' }, kindSelect, paletteSelect, shadingSelect),
            h(
                'div',
                { class: 'fractal-row' },
                placeSelect,
                searchButton,
                partnerButton,
                qualitySelect,
            ),
        ],
        kindSelect,
        showKind: (fractal) => {
            const { plane, family, partner } = FRACTALS[fractal];
            const isParameter = plane === 'parameter';
            kindSelect.value = fractal;
            searchButton.hidden = !isParameter || !isHolomorphic(family);
            partnerButton.textContent = isParameter ? 'Julia' : 'Zurück';
            partnerButton.title = isParameter
                ? 'Julia-Menge zum markierten Punkt, sonst zur Bildmitte'
                : `Zur Parameterebene: ${FRACTALS[partner].label}`;
        },
        showStyle: ({ palette, shading }) => {
            paletteSelect.value = palette;
            shadingSelect.value = shading;
        },
        leavePlace: () => {
            placeSelect.value = '';
        },
        reset: () => {
            qualitySelect.value = String(DEFAULT_SAMPLES);
        },
    };
}

import {
    isPaletteName,
    PALETTE_NAMES,
    PALETTES,
    type PaletteName,
} from '../core/fractal-palette.ts';
import {
    FRACTAL_NAMES,
    FRACTALS,
    isFractalName,
    iterationsFor,
    magnification,
    pan,
    PLACES,
    pointAt,
    zoomAt,
    type Complex,
    type FractalName,
    type Region,
} from '../core/fractal.ts';
import { formatNumber, parseDecimal } from '../core/number-format.ts';
import { button, downloadFile, h, requireElement } from '../ui/dom.ts';
import type { View, ViewContext } from '../views/view.ts';
import { attachGestures } from './gestures.ts';
import { FractalRenderer } from './renderer.ts';

const DEFAULT_FRACTAL: FractalName = 'mandelbrot';
const DEFAULT_PALETTE: PaletteName = 'ocean';
const DEFAULT_SEED: Complex = { re: -0.8, im: 0.156 };
const DETAIL_LEVELS = { 1: 'Normal', 2: 'Fein', 4: 'Sehr fein' } as const;
const ZOOM_FORMAT = new Intl.NumberFormat('de', {
    notation: 'compact',
    maximumSignificantDigits: 3,
});
const ZOOM_STEP = 1.6;
const PAN_STEP = 0.1;
const PICK_HINT = 'Punkt antippen (Eingabetaste: Bildmitte)';

function homeRegions(): Record<FractalName, Region> {
    const entries = FRACTAL_NAMES.map((name) => [name, FRACTALS[name].home] as const);
    return Object.fromEntries(entries) as Record<FractalName, Region>;
}

/** So viele Stellen, wie nötig sind, um Punkte in diesem Ausschnitt zu unterscheiden. */
function describe({ re, im, span }: Region): string {
    const digits = Math.min(16, Math.max(4, Math.ceil(-Math.log10(span)) + 4));
    const format = (value: number) => formatNumber(value, digits).replace('-', '−');
    return `${format(re)} ${im < 0 ? '−' : '+'} ${format(Math.abs(im))}i`;
}

function option(value: string, label: string): HTMLOptionElement {
    return h('option', { value }, label);
}

export function createFractalView({ submenu }: ViewContext): View {
    const root = requireElement('#view6', HTMLElement);
    const status = requireElement('#view6 > [role="status"]', HTMLElement);

    let fractal: FractalName = DEFAULT_FRACTAL;
    let regions = homeRegions();
    let seed = DEFAULT_SEED;
    let isPicking = false;
    let frame: number | null = null;

    const canvas = h('canvas', {
        id: 'fractal-canvas',
        role: 'application',
        tabindex: 0,
        'aria-label':
            'Fraktal. Pfeiltasten verschieben, Plus und Minus zoomen, 0 zeigt die Übersicht.',
    });
    const readout = h('output', { class: 'fractal-readout', 'data-fractal-readout': true });

    const showStatus = (message: string): void => {
        status.textContent = message;
        status.hidden = message === '';
    };

    const renderer = new FractalRenderer(canvas, DEFAULT_PALETTE, (error) => {
        showStatus('Das Fraktal konnte nicht berechnet werden. Bitte die Seite neu laden.');
        console.error('Fraktal-Worker fehlgeschlagen:', error.message);
    });

    const select = (
        label: string,
        name: string,
        options: readonly (HTMLOptGroupElement | HTMLOptionElement)[],
        onChange: (value: string) => void,
    ): HTMLSelectElement => {
        const element = h('select', { 'aria-label': label, [`data-fractal-${name}`]: true });
        element.append(...options);
        element.addEventListener('change', () => {
            onChange(element.value);
        });
        return element;
    };

    const kindSelect = select(
        'Fraktal',
        'kind',
        FRACTAL_NAMES.map((name) => option(name, FRACTALS[name].label)),
        (value) => {
            if (isFractalName(value)) show(value);
            leavePlace();
        },
    );
    const paletteSelect = select(
        'Farben',
        'palette',
        PALETTE_NAMES.map((name) => option(name, PALETTES[name].label)),
        (value) => {
            if (isPaletteName(value)) renderer.setPalette(value);
        },
    );
    const detailSelect = select(
        'Detailgrad',
        'detail',
        Object.entries(DETAIL_LEVELS).map(([value, label]) => option(value, label)),
        () => {
            update();
        },
    );
    const placeSelect = select(
        'Sehenswürdigkeiten',
        'place',
        [
            option('', 'Orte …'),
            ...FRACTAL_NAMES.flatMap((name) => {
                const places = PLACES.filter((place) => place.fractal === name);
                if (places.length === 0) return [];
                const group = h('optgroup', { label: FRACTALS[name].label });
                group.append(...places.map(({ label }) => option(label, label)));
                return [group];
            }),
        ],
        (value) => {
            const place = PLACES.find(({ label }) => label === value);
            if (place === undefined) return;
            regions[place.fractal] = place.region;
            if (place.seed !== undefined) setSeed(place.seed);
            show(place.fractal);
        },
    );

    const seedInput = (part: keyof Complex, label: string): HTMLInputElement => {
        const input = h('input', {
            type: 'text',
            inputmode: 'decimal',
            autocomplete: 'off',
            'aria-label': label,
            [`data-fractal-seed-${part}`]: true,
        });
        input.addEventListener('input', () => {
            const value = parseDecimal(input.value);
            input.toggleAttribute('aria-invalid', value === null);
            if (value === null) return;
            seed = { ...seed, [part]: value };
            leavePlace();
            update();
        });
        input.addEventListener('focus', () => {
            activeSeedInput = input;
        });
        return input;
    };
    const seedRe = seedInput('re', 'Julia-Konstante, Realteil');
    const seedIm = seedInput('im', 'Julia-Konstante, Imaginärteil');
    let activeSeedInput = seedRe;
    const seedFields = h(
        'div',
        { class: 'fractal-seed' },
        h('span', {}, 'c ='),
        seedRe,
        h('span', {}, '+'),
        seedIm,
        h('span', {}, 'i'),
    );

    const pickButton = button(
        'Julia wählen',
        () => {
            setPicking(!isPicking);
            canvas.focus();
        },
        { 'data-fractal-pick': true, title: 'Einen Punkt als Konstante der Julia-Menge wählen' },
    );

    const setPicking = (next: boolean): void => {
        isPicking = next;
        pickButton.setAttribute('aria-pressed', String(next));
        canvas.classList.toggle('is-picking', next);
        showStatus(next ? PICK_HINT : '');
    };

    const setSeed = (next: Complex): void => {
        seed = next;
        for (const [input, value] of [
            [seedRe, seed.re],
            [seedIm, seed.im],
        ] as const) {
            input.value = formatNumber(value);
            input.removeAttribute('aria-invalid');
        }
    };

    /** Zeigt den aktuellen Zustand; mehrere Änderungen je Einzelbild werden zusammengefasst. */
    const update = (): void => {
        const region = regions[fractal];
        const iterations = iterationsFor(fractal, region, Number(detailSelect.value));
        const zoom = ZOOM_FORMAT.format(magnification(fractal, region)).replace(',', '.');
        readout.textContent = `${describe(region)} · ${zoom}× · ${iterations} It.`;
        renderer.invalidate();
        frame ??= requestAnimationFrame(() => {
            frame = null;
            renderer.render({
                fractal,
                region: regions[fractal],
                seed,
                iterations: iterationsFor(fractal, regions[fractal], Number(detailSelect.value)),
            });
        });
    };

    const show = (next: FractalName): void => {
        fractal = next;
        kindSelect.value = next;
        pickButton.hidden = next !== 'mandelbrot';
        seedFields.hidden = next !== 'julia';
        setPicking(false);
        update();
    };

    /** Nach eigenen Änderungen zeigt das Bild den gewählten Ort nicht mehr. */
    const leavePlace = (): void => {
        placeSelect.value = '';
    };

    const setRegion = (region: Region): void => {
        regions[fractal] = region;
        leavePlace();
        update();
    };
    const cssSize = () => ({ width: canvas.clientWidth, height: canvas.clientHeight });
    const zoom = (x: number, y: number, factor: number): void => {
        setRegion(zoomAt(regions[fractal], cssSize(), x, y, factor));
    };
    const zoomCenter = (factor: number): void => {
        const { width, height } = cssSize();
        zoom(width / 2, height / 2, factor);
    };
    const move = (dx: number, dy: number): void => {
        setRegion(pan(regions[fractal], cssSize(), dx, dy));
    };
    const goHome = (): void => {
        setRegion(FRACTALS[fractal].home);
    };
    const pick = (x: number, y: number): void => {
        const { re, im } = pointAt(regions.mandelbrot, cssSize(), x, y);
        setSeed({ re: Number(formatNumber(re, 6)), im: Number(formatNumber(im, 6)) });
        regions.julia = FRACTALS.julia.home;
        leavePlace();
        show('julia');
    };

    attachGestures(canvas, {
        onPan: move,
        onZoom: zoom,
        onTap: (x, y) => {
            if (isPicking) pick(x, y);
        },
    });

    canvas.addEventListener('keydown', (event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const { width, height } = cssSize();
        const step = Math.min(width, height) * PAN_STEP;
        const actions: Readonly<Record<string, () => void>> = {
            ArrowLeft: () => {
                move(step, 0);
            },
            ArrowRight: () => {
                move(-step, 0);
            },
            ArrowUp: () => {
                move(0, step);
            },
            ArrowDown: () => {
                move(0, -step);
            },
            '+': () => {
                zoomCenter(ZOOM_STEP);
            },
            '-': () => {
                zoomCenter(1 / ZOOM_STEP);
            },
            0: goHome,
            ...(isPicking && {
                Enter: () => {
                    pick(width / 2, height / 2);
                },
                Escape: () => {
                    setPicking(false);
                },
            }),
        };
        const action = Object.hasOwn(actions, event.key) ? actions[event.key] : undefined;
        if (action === undefined) return;
        event.preventDefault();
        action();
    });

    const exportPng = async (): Promise<void> => {
        const name = fractal;
        downloadFile(await renderer.toPng(), `fraktal-${name}.png`);
    };

    const tool = (
        symbol: string,
        label: string,
        name: string,
        onClick: () => void,
    ): HTMLButtonElement =>
        button(symbol, onClick, {
            'aria-label': label,
            title: label,
            [`data-fractal-${name}`]: true,
        });
    const fullscreenButton = tool('⛶', 'Vollbild', 'fullscreen', () => {
        void (document.fullscreenElement === null
            ? root.requestFullscreen()
            : document.exitFullscreen());
    });
    fullscreenButton.hidden = !document.fullscreenEnabled;
    root.addEventListener('fullscreenchange', () => {
        const isFullscreen = document.fullscreenElement === root;
        fullscreenButton.setAttribute('aria-pressed', String(isFullscreen));
    });

    status.before(
        canvas,
        h(
            'div',
            { class: 'fractal-tools', role: 'group', 'aria-label': 'Fraktalansicht' },
            tool('+', 'Vergrößern', 'zoom-in', () => {
                zoomCenter(ZOOM_STEP);
            }),
            tool('−', 'Verkleinern', 'zoom-out', () => {
                zoomCenter(1 / ZOOM_STEP);
            }),
            tool('⌂', 'Übersicht', 'home', goHome),
            tool('⤓', 'Als PNG speichern', 'export', () => void exportPng()),
            fullscreenButton,
        ),
        readout,
    );

    const controls = [
        h('div', { class: 'fractal-row' }, kindSelect, paletteSelect, detailSelect),
        h('div', { class: 'fractal-row' }, placeSelect, pickButton, seedFields),
    ];

    new ResizeObserver(() => {
        if (!root.hidden) update();
    }).observe(canvas);

    const reset = (): void => {
        regions = homeRegions();
        setSeed(DEFAULT_SEED);
        detailSelect.value = '1';
        paletteSelect.value = DEFAULT_PALETTE;
        renderer.setPalette(DEFAULT_PALETTE);
        leavePlace();
        show(DEFAULT_FRACTAL);
    };
    setSeed(DEFAULT_SEED);
    show(DEFAULT_FRACTAL);

    return {
        field: () => (fractal === 'julia' ? activeSeedInput : null),
        activate: () => {
            submenu.replaceChildren(...controls);
            submenu.hidden = false;
            update();
        },
        execute: update,
        clear: () => {
            setSeed(seed);
            goHome();
        },
        reset,
    };
}

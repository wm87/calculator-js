import { parseAddress, SEED_DECIMALS, toAddress } from '../core/fractal/address.ts';
import { parseFixed, toFixed, type Fixed } from '../core/fractal/fixed.ts';
import {
    degreeOf,
    FRACTAL_NAMES,
    FRACTALS,
    isFractalName,
    isHolomorphic,
    type FractalName,
    type Plane,
} from '../core/fractal/kinds.ts';
import {
    isPaletteName,
    PALETTE_NAMES,
    PALETTES,
    type PaletteName,
} from '../core/fractal/palette.ts';
import { PLACES, placesOf } from '../core/fractal/places.ts';
import { regionAround, type PointReport } from '../core/fractal/point.ts';
import type { FixedPoint } from '../core/fractal/reference.ts';
import {
    createRegion,
    decimalsFor,
    homeOf,
    interpolate,
    magnification,
    pan,
    pixelSize,
    pointAt,
    positionOf,
    roundPoint,
    writePoint,
    writeZoom,
    zoomAt,
    type Region,
    type Size,
} from '../core/fractal/region.ts';
import { isShading, SHADING_NAMES, SHADINGS, type Shading } from '../core/fractal/shading.ts';
import { measureImage, minibrotCandidates } from '../core/fractal/statistics.ts';
import { formatNumber } from '../core/number-format.ts';
import { createClipboard } from '../ui/clipboard.ts';
import { button, downloadFile, h, requireElement } from '../ui/dom.ts';
import { enableTabKeys, markSelectedTab } from '../ui/tabs.ts';
import type { View, ViewContext } from '../views/view.ts';
import { attachGestures } from './gestures.ts';
import { drawOrbit, factsOf, renderSteps, summarize, toInput, type Fact } from './point-panel.ts';
import { ReferenceStore } from './reference-store.ts';
import type { RunReport } from './render-run.ts';
import { FractalRenderer } from './renderer.ts';
import { WorkerPool } from './worker-pool.ts';

type TabName = 'data' | 'image' | 'point';

const DEFAULT_FRACTAL: FractalName = 'mandelbrot';
const DEFAULT_PALETTE: PaletteName = 'ocean';
const DEFAULT_SHADING: Shading = 'smooth';
const DEFAULT_SEED: FixedPoint = { re: toFixed(-0.8), im: toFixed(0.156) };
const QUALITIES = { 1: 'Schnell', 4: 'Fein', 16: 'Sehr fein' } as const;
const DEFAULT_QUALITY = '4';

const TABS: readonly (readonly [name: TabName, label: string])[] = [
    ['image', 'Bild'],
    ['point', 'Punkt'],
    ['data', 'Daten'],
];
const PLANES: readonly (readonly [plane: Plane, label: string])[] = [
    ['parameter', 'Parameterebene'],
    ['dynamic', 'Julia-Mengen'],
];

const ZOOM_STEP = 1.6;
const PAN_STEP = 0.1;
/** In der Anzeige unter dem Bild; alle Stellen stehen unter „Daten“. */
const MAX_READOUT_DECIMALS = 12;
const POINT_LIMIT = 50_000;
const SEARCH_LIMIT = 100_000;
/** Auf größeren Ausschnitten ist die Fläche der Menge eine sinnvolle Angabe. */
const MIN_AREA_SPAN = 1e-3;
const FLIGHT = { base: 700, perDecade: 160, longest: 5000 } as const;
const PROGRESS_DELAY = 500;

const percent = (share: number): string => `${formatNumber(100 * share, 3)} %`;
const write = (value: number, digits: number): string =>
    formatNumber(value, digits).replaceAll('-', '−');

function homeRegions(): Record<FractalName, Region> {
    const entries = FRACTAL_NAMES.map((name) => [name, homeOf(name)] as const);
    return Object.fromEntries(entries) as Record<FractalName, Region>;
}

const option = (value: string, label: string): HTMLOptionElement => h('option', { value }, label);

export function createFractalView({ submenu }: ViewContext): View {
    const root = requireElement('#view6', HTMLElement);
    const loading = requireElement('#view6 > [role="status"]', HTMLElement);

    let fractal: FractalName = DEFAULT_FRACTAL;
    let regions = homeRegions();
    let seed = DEFAULT_SEED;
    let palette: PaletteName = DEFAULT_PALETTE;
    let shading: Shading = DEFAULT_SHADING;
    let selected: TabName = 'image';
    /** Angetippter Punkt und, sobald sie da ist, seine Untersuchung */
    let marked: { readonly fractal: FractalName; readonly point: FixedPoint } | null = null;
    let report: PointReport | null = null;
    let finished: RunReport | null = null;
    let frame: number | null = null;
    let flight = 0;

    // --- Bild ---

    const canvas = h('canvas', {
        id: 'fractal-canvas',
        role: 'application',
        tabindex: 0,
        'aria-label':
            'Fraktal. Pfeiltasten verschieben, Plus und Minus zoomen, 0 zeigt die Übersicht, Eingabe untersucht die Bildmitte.',
    });
    const marker = h('div', { class: 'fractal-marker', hidden: true });
    const readout = h('output', { class: 'fractal-readout', 'data-fractal-readout': true });
    const message = h('p', { class: 'fractal-message', role: 'status', hidden: true });
    const progress = h('progress', {
        class: 'fractal-progress',
        max: 1,
        hidden: true,
        'aria-label': 'Berechnung',
    });

    const showMessage = (content: string): void => {
        message.textContent = content;
        message.hidden = content === '';
    };

    const pool = new WorkerPool((error) => {
        showMessage('Das Fraktal konnte nicht berechnet werden. Bitte die Seite neu laden.');
        console.error('Fraktal-Worker fehlgeschlagen:', error.message);
    });
    const references = new ReferenceStore(pool);
    let progressTimer: number | undefined;
    const showProgress = (share: number): void => {
        progress.value = share;
    };
    /** Nur wenn es länger dauert, sonst flackert der Balken bei jeder Bewegung. */
    const startProgress = (): void => {
        clearTimeout(progressTimer);
        progress.hidden = true;
        showProgress(0);
        progressTimer = window.setTimeout(() => {
            progress.hidden = false;
        }, PROGRESS_DELAY);
    };
    const stopProgress = (): void => {
        clearTimeout(progressTimer);
        progress.hidden = true;
    };
    const renderer = new FractalRenderer(
        canvas,
        pool,
        references,
        'view',
        { palette, shading },
        {
            onProgress: showProgress,
            onDone: (result) => {
                finished = result;
                stopProgress();
                updateReadout();
                if (selected === 'data') renderData();
            },
        },
    );

    const region = (): Region => regions[fractal];
    const cssSize = (): Size => ({ width: canvas.clientWidth, height: canvas.clientHeight });
    /** Größe eines Bildpunkts; die verborgene Zeichenfläche hat keine Maße. */
    const pixel = (): number => {
        const size = renderer.run?.size ?? { width: 800, height: 500 };
        return pixelSize(region(), size);
    };

    const updateReadout = (): void => {
        const { span } = region();
        const decimals = decimalsFor(span);
        const isLong = decimals > MAX_READOUT_DECIMALS;
        const point = writePoint(region(), Math.min(decimals, MAX_READOUT_DECIMALS));
        const zoom = writeZoom(magnification(fractal, region()));
        const limit = finished === null ? '' : ` · ${finished.limit} It.`;
        readout.textContent = `${isLong ? '≈ ' : ''}${point} · ${zoom}${limit}`;
    };

    const updateMarker = (): void => {
        const isShown = marked?.fractal === fractal;
        marker.hidden = true;
        if (!isShown || marked === null) return;
        const { width, height } = cssSize();
        const { x, y } = positionOf(region(), { width, height }, marked.point);
        if (!(x >= 0 && y >= 0 && x <= width && y <= height)) return;
        marker.style.left = `${x}px`;
        marker.style.top = `${y}px`;
        marker.hidden = false;
    };

    /** Zeigt den aktuellen Zustand; mehrere Änderungen je Einzelbild werden zusammengefasst. */
    const update = (): void => {
        finished = null;
        updateReadout();
        updateMarker();
        // Der verborgene Modus rechnet nicht; beim Öffnen wird ohnehin neu gezeichnet.
        if (root.hidden) return;
        renderer.invalidate();
        startProgress();
        frame ??= requestAnimationFrame(() => {
            frame = null;
            renderer.render({ fractal, region: region(), seed });
        });
        if (selected === 'data') renderData();
    };

    // --- Auswahl ---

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
    const group = (label: string, options: readonly HTMLOptionElement[]): HTMLOptGroupElement => {
        const element = h('optgroup', { label });
        element.append(...options);
        return element;
    };

    const kindSelect = select(
        'Fraktal',
        'kind',
        PLANES.map(([plane, label]) =>
            group(
                label,
                FRACTAL_NAMES.filter((name) => FRACTALS[name].plane === plane).map((name) =>
                    option(name, FRACTALS[name].label),
                ),
            ),
        ),
        (value) => {
            if (isFractalName(value)) show(value);
            leavePlace();
        },
    );
    const restyle = (): void => {
        const wasDone = renderer.run?.isDone === true;
        renderer.restyle(palette, shading);
        if (!wasDone) startProgress();
        renderPreview();
    };
    const paletteSelect = select(
        'Farben',
        'palette',
        PALETTE_NAMES.map((name) => option(name, PALETTES[name].label)),
        (value) => {
            if (isPaletteName(value)) palette = value;
            restyle();
        },
    );
    const shadingSelect = select(
        'Färbung',
        'shading',
        SHADING_NAMES.map((name) => option(name, SHADINGS[name])),
        (value) => {
            if (isShading(value)) shading = value;
            restyle();
        },
    );
    const qualitySelect = select(
        'Glättung',
        'quality',
        Object.entries(QUALITIES).map(([value, label]) => option(value, label)),
        (value) => {
            renderer.samples = Number(value);
            update();
        },
    );
    const placeSelect = select(
        'Sehenswürdigkeiten',
        'place',
        [
            option('', 'Orte …'),
            ...FRACTAL_NAMES.flatMap((name) => {
                const places = placesOf(name);
                if (places.length === 0) return [];
                const { label } = FRACTALS[name];
                return [
                    group(
                        label,
                        places.map((place) => option(place.label, place.label)),
                    ),
                ];
            }),
        ],
        (value) => {
            const place = PLACES.find(({ label }) => label === value);
            if (place === undefined) return;
            if (place.seed !== undefined) setSeed(place.seed);
            const isSame = place.fractal === fractal && place.seed === undefined;
            if (isSame) flyTo(place.region);
            else {
                regions[place.fractal] = place.region;
                show(place.fractal);
            }
            placeSelect.value = value;
        },
    );

    // --- Julia-Konstante ---

    const seedInput = (part: keyof FixedPoint, label: string): HTMLInputElement => {
        const input = numberInput(`seed-${part}`, label);
        input.addEventListener('input', () => {
            const value = parseFixed(input.value);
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
    const setSeed = (next: FixedPoint): void => {
        seed = next;
        for (const [input, value] of [
            [seedRe, seed.re],
            [seedIm, seed.im],
        ] as const) {
            input.value = toInput(value, SEED_DECIMALS);
            input.removeAttribute('aria-invalid');
        }
    };

    const partnerButton = button(
        'Julia',
        () => {
            openPartner();
        },
        { 'data-fractal-partner': true },
    );
    const searchButton = button(
        'Minibrot',
        () => {
            searchMinibrot();
        },
        {
            'data-fractal-search': true,
            title: 'Die größte verkleinerte Kopie der Menge in diesem Bild suchen',
        },
    );

    /** Von c zur Julia-Menge und zurück; ohne markierten Punkt gilt die Bildmitte. */
    const openPartner = (): void => {
        const { plane, partner } = FRACTALS[fractal];
        if (plane === 'parameter') {
            setSeed(
                marked?.fractal === fractal ? marked.point : roundPoint(region(), region().span),
            );
            regions[partner] = homeOf(partner);
            show(partner);
        } else {
            show(partner);
            mark(seed);
        }
        leavePlace();
    };

    const searchMinibrot = (): void => {
        const run = renderer.run;
        const values = run?.values;
        if (run === null || values == null) {
            showMessage('Bitte warten, bis das Bild fertig ist.');
            return;
        }
        const { scene, size } = run;
        const { points, radius } = minibrotCandidates(values, size);
        showMessage('Suche nach einem Minibrot …');
        pool.cancel('point');
        pool.run(
            'point',
            'search',
            {
                family: FRACTALS[scene.fractal].family,
                centers: points.slice(0, 16).map(({ x, y }) => pointAt(scene.region, size, x, y)),
                radius: radius * pixelSize(scene.region, size),
                limit: SEARCH_LIMIT,
            },
            (component) => {
                if (scene.fractal !== fractal) return;
                if (component === null) {
                    showMessage('Hier ist keines zu finden. Näher an den Rand gehen hilft.');
                    return;
                }
                const { span, ...center } = regionAround(fractal, component);
                const target = createRegion(center, span);
                const zoom = writeZoom(magnification(fractal, target));
                showMessage(`Minibrot der Periode ${component.period}, ${zoom}`);
                leavePlace();
                flyTo(target);
            },
        );
    };

    // --- Bewegung ---

    const show = (next: FractalName): void => {
        flight += 1;
        fractal = next;
        kindSelect.value = next;
        const { plane, family, partner } = FRACTALS[next];
        const isParameter = plane === 'parameter';
        seedFields.hidden = isParameter;
        searchButton.hidden = !isParameter || !isHolomorphic(family);
        partnerButton.textContent = isParameter ? 'Julia' : 'Zurück';
        partnerButton.title = isParameter
            ? 'Julia-Menge zum markierten Punkt, sonst zur Bildmitte'
            : `Zur Parameterebene: ${FRACTALS[partner].label}`;
        showMessage('');
        if (marked?.fractal !== next) {
            marked = null;
            report = null;
            renderPoint();
        }
        update();
    };

    /** Nach eigenen Änderungen zeigt das Bild den gewählten Ort nicht mehr. */
    const leavePlace = (): void => {
        placeSelect.value = '';
    };

    const setRegion = (next: Region): void => {
        regions[fractal] = next;
        update();
    };
    const moveTo = (next: Region): void => {
        flight += 1;
        leavePlace();
        setRegion(next);
    };

    /** Fährt zum Ziel; wer weniger Bewegung wünscht, ist sofort dort. */
    const flyTo = (target: Region): void => {
        flight += 1;
        const ticket = flight;
        const start = region();
        const decades = Math.abs(Math.log10(target.span / start.span));
        const isCalm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (isCalm || canvas.clientWidth === 0 || decades < 0.01) {
            setRegion(target);
            return;
        }
        const duration = Math.min(FLIGHT.longest, FLIGHT.base + FLIGHT.perDecade * decades);
        const started = performance.now();
        const step = (now: number): void => {
            if (ticket !== flight) return;
            const time = Math.min(1, Math.max(0, now - started) / duration);
            // Sanft anfahren und bremsen
            const eased = time * time * (3 - 2 * time);
            setRegion(interpolate(start, target, eased));
            if (time < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
    };

    const zoom = (x: number, y: number, factor: number): void => {
        moveTo(zoomAt(region(), cssSize(), x, y, factor));
    };
    const zoomCenter = (factor: number): void => {
        const { width, height } = cssSize();
        zoom(width / 2, height / 2, factor);
    };
    const move = (dx: number, dy: number): void => {
        moveTo(pan(region(), cssSize(), dx, dy));
    };
    const goHome = (): void => {
        leavePlace();
        flyTo(homeOf(fractal));
    };

    // --- Punkt ---

    const mark = (point: FixedPoint): void => {
        marked = { fractal, point: roundPoint(point, region().span) };
        report = null;
        updateMarker();
        renderPoint();
        const { point: current } = marked;
        pool.cancel('point');
        pool.run(
            'point',
            'point',
            { fractal, point: current, seed, pixel: pixel(), limit: POINT_LIMIT },
            (result) => {
                if (marked?.point !== current) return;
                report = result;
                showMessage(summarize(result));
                renderPoint();
            },
        );
    };
    const markAt = (x: number, y: number): void => {
        mark(pointAt(region(), cssSize(), x, y));
    };

    attachGestures(canvas, { onPan: move, onZoom: zoom, onTap: markAt });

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
            Enter: () => {
                markAt(width / 2, height / 2);
            },
        };
        const action = Object.hasOwn(actions, event.key) ? actions[event.key] : undefined;
        if (action === undefined) return;
        event.preventDefault();
        action();
    });

    // --- Reiter ---

    const createPanel = (name: TabName, className: string): HTMLElement =>
        h('div', {
            id: `fractal-panel-${name}`,
            class: className,
            role: 'tabpanel',
            'aria-labelledby': `fractal-tab-${name}`,
        });
    const panels: Readonly<Record<TabName, HTMLElement>> = {
        image: createPanel('image', 'fractal-stage'),
        point: createPanel('point', 'report-panel report-result'),
        data: createPanel('data', 'report-panel report-result'),
    };
    panels.point.tabIndex = 0;
    panels.data.tabIndex = 0;
    const tabs = TABS.map(([name, label]) =>
        button(
            label,
            () => {
                openTab(name);
            },
            { id: `fractal-tab-${name}`, role: 'tab', 'aria-controls': `fractal-panel-${name}` },
        ),
    );
    enableTabKeys(tabs);
    const openTab = (name: TabName): void => {
        selected = name;
        const tab = tabs[TABS.findIndex(([candidate]) => candidate === name)];
        if (tab !== undefined) markSelectedTab(tabs, tab);
        for (const [candidate] of TABS) panels[candidate].hidden = candidate !== name;
        if (name === 'point') renderPoint();
        if (name === 'data') {
            fillTarget();
            renderData();
        }
        // Solange ein anderer Reiter offen war, hatte die Zeichenfläche keine Größe.
        if (name === 'image' && !root.hidden) updateMarker();
    };

    const renderFacts = (facts: readonly Fact[]): HTMLElement =>
        h(
            'dl',
            { class: 'report-facts' },
            ...facts.flatMap(([label, value]) => [h('dt', {}, label), h('dd', {}, value)]),
        );

    // --- Reiter „Punkt“ ---

    const previewCanvas = h('canvas', { class: 'fractal-preview', 'aria-hidden': 'true' });
    const previewFrame = h('div', { class: 'fractal-preview-frame' }, previewCanvas);
    const previewRenderer = new FractalRenderer(
        previewCanvas,
        pool,
        references,
        'preview',
        { palette, shading: DEFAULT_SHADING },
        { onProgress: () => undefined, onDone: () => undefined },
    );
    previewRenderer.samples = 4;
    /** Julia-Menge zum Punkt; darin liegt auch seine Bahn. */
    const renderPreview = (): void => {
        if (report === null || selected !== 'point') return;
        const { plane, partner } = FRACTALS[report.fractal];
        const isParameter = plane === 'parameter';
        const shown = isParameter ? partner : report.fractal;
        previewRenderer.restyle(palette, DEFAULT_SHADING);
        previewRenderer.render({
            fractal: shown,
            region: homeOf(shown),
            seed: isParameter ? report.point : report.seed,
        });
        previewFrame.querySelector('svg')?.remove();
        previewFrame.append(drawOrbit(report, homeOf(shown).span));
    };

    const renderPoint = (): void => {
        if (selected !== 'point') return;
        const { point: panel } = panels;
        if (marked === null) {
            panel.replaceChildren(
                h(
                    'div',
                    { class: 'report-examples' },
                    h(
                        'p',
                        { class: 'report-empty' },
                        'Tippe im Bild auf einen Punkt. Hier stehen dann seine Bahn, seine Periode und der Beweis, ob er zur Menge gehört.',
                    ),
                    button('Bildmitte untersuchen', () => {
                        mark(region());
                    }),
                ),
            );
            return;
        }
        if (report === null) {
            panel.replaceChildren(h('p', { class: 'report-empty' }, 'Wird untersucht …'));
            return;
        }
        const { component } = report;
        const isParameter = FRACTALS[report.fractal].plane === 'parameter';
        const facts = factsOf(report, decimalsFor(region().span));
        const actions = h('div', { class: 'fractal-actions' });
        if (isParameter) {
            actions.append(
                button('Julia-Menge öffnen', () => {
                    openTab('image');
                    openPartner();
                }),
            );
        }
        if (component !== null) {
            actions.append(
                button('Zum Zentrum', () => {
                    const { span, ...center } = regionAround(fractal, component);
                    openTab('image');
                    leavePlace();
                    flyTo(createRegion(center, span));
                }),
            );
        }
        panel.replaceChildren(
            h('div', { class: 'fractal-point' }, previewFrame, renderFacts(facts)),
            ...(actions.childElementCount === 0 ? [] : [actions]),
            h('h3', {}, 'Rechenweg'),
            renderSteps(report),
        );
        renderPreview();
    };

    // --- Reiter „Daten“ ---

    function numberInput(name: string, label: string): HTMLInputElement {
        return h('input', {
            type: 'text',
            inputmode: 'decimal',
            autocomplete: 'off',
            spellcheck: 'false',
            'aria-label': label,
            [`data-fractal-${name}`]: true,
        });
    }
    const target = {
        re: numberInput('target-re', 'Mittelpunkt, Realteil'),
        im: numberInput('target-im', 'Mittelpunkt, Imaginärteil'),
        zoom: numberInput('target-zoom', 'Vergrößerung'),
    };
    let activeTarget = target.re;
    const fillTarget = (): void => {
        const { re, im, span } = region();
        const decimals = decimalsFor(span);
        target.re.value = toInput(re, decimals);
        target.im.value = toInput(im, decimals);
        target.zoom.value = String(Number(magnification(fractal, region()).toPrecision(4))).replace(
            'e+',
            'E',
        );
        for (const input of Object.values(target)) input.removeAttribute('aria-invalid');
    };
    const goToTarget = (): void => {
        const read = (input: HTMLInputElement): Fixed | null => {
            const value = parseFixed(input.value);
            input.toggleAttribute('aria-invalid', value === null);
            return value;
        };
        const [re, im] = [read(target.re), read(target.im)];
        const factor = Number(target.zoom.value.replace(',', '.'));
        const isZoomValid = factor > 0 && Number.isFinite(factor);
        target.zoom.toggleAttribute('aria-invalid', !isZoomValid);
        if (re === null || im === null || !isZoomValid) return;
        openTab('image');
        leavePlace();
        flyTo(createRegion({ re, im }, homeOf(fractal).span / factor));
    };
    for (const input of Object.values(target)) {
        input.addEventListener('focus', () => {
            activeTarget = input;
        });
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && !event.isComposing) goToTarget();
        });
    }

    const clipboard = createClipboard();
    const facts = h('div', {});
    const copyLink = (): void => {
        const address = toAddress({ fractal, region: region(), seed, palette, shading });
        void clipboard.copy(`${location.origin}${location.pathname}#frac?${address}`);
    };
    const exportLarge = async (): Promise<void> => {
        const name = fractal;
        largeButton.disabled = true;
        try {
            const image = await renderer.toLargePng((share) => {
                largeButton.textContent = `4K: ${percent(share)}`;
            });
            downloadFile(image, `fraktal-${name}-4k.png`);
        } finally {
            largeButton.disabled = false;
            largeButton.textContent = LARGE_LABEL;
        }
    };
    const LARGE_LABEL = 'Bild in 4K speichern';
    const largeButton = button(LARGE_LABEL, () => void exportLarge(), {
        'data-fractal-large': true,
    });
    panels.data.append(
        h(
            'div',
            { class: 'fractal-target' },
            h('label', {}, 'Re', target.re),
            h('label', {}, 'Im', target.im),
            h('label', {}, 'Zoom', target.zoom),
            button('Hinfahren', goToTarget, { 'data-fractal-go': true }),
        ),
        h(
            'div',
            { class: 'fractal-actions' },
            button('Link kopieren', copyLink, { 'data-fractal-link': true }),
            largeButton,
            clipboard.feedback,
        ),
        facts,
    );

    const renderData = (): void => {
        const run = renderer.run;
        const values = run?.values;
        if (run === null || values == null || finished === null) {
            facts.replaceChildren(h('p', { class: 'report-empty' }, 'Das Bild wird berechnet …'));
            return;
        }
        const { size, scene } = run;
        const { span } = scene.region;
        const { family, plane } = FRACTALS[scene.fractal];
        const statistics = measureImage(values, size, degreeOf(family));
        const { inside, open, escaped, minimum, maximum, periods, dimension } = statistics;
        const { reference, duration, samples, limit } = finished;
        const area =
            (inside + open) * size.width * size.height * pixelSize(scene.region, size) ** 2;
        const decided = periods.reduce((sum, [, count]) => sum + count, 0);
        const rows: Fact[] = [
            ['Bildhöhe', write((span * size.height) / Math.min(size.width, size.height), 4)],
            ['Entkommen', percent(escaped)],
            ['In der Menge', percent(inside)],
        ];
        if (open > 0) rows.push(['Unentschieden', percent(open)]);
        if (plane === 'parameter' && span > MIN_AREA_SPAN && inside > 0) {
            rows.push(['Fläche im Bild', `≈ ${write(area, 4)}`]);
        }
        if (periods.length > 0) {
            const most = periods
                .slice(0, 4)
                .map(([period, count]) => `${period} (${percent(count / decided)})`);
            const rest = periods.length > 4 ? ` und ${periods.length - 4} weitere` : '';
            rows.push(['Perioden', most.join(', ') + rest]);
        }
        if (dimension !== null) {
            rows.push(['Boxdimension', `≈ ${write(dimension, 3)} (Rand in diesem Bild)`]);
        }
        if (minimum !== null && maximum !== null) {
            rows.push(['Fluchtzeiten', `${write(minimum, 5)} bis ${write(maximum, 5)}`]);
        }
        rows.push(
            ['Iterationsgrenze', String(limit)],
            [
                'Verfahren',
                reference === null
                    ? '64-Bit-Gleitkommazahlen'
                    : `Störungsrechnung um eine Bahn mit ${reference.length} Schritten in ${reference.bits} Bit`,
            ],
            [
                'Aufwand',
                `${size.width} × ${size.height} Bildpunkte, je ${samples} Messpunkte, ${write(duration / 1000, 2)} s`,
            ],
        );
        facts.replaceChildren(renderFacts(rows));
    };

    // --- Aufbau ---

    const exportPng = async (): Promise<void> => {
        const name = fractal;
        downloadFile(await renderer.toPng(), `fraktal-${name}.png`);
    };
    const tool = (
        icon: string,
        label: string,
        name: string,
        onClick: () => void,
    ): HTMLButtonElement =>
        button(icon, onClick, {
            'aria-label': label,
            title: label,
            [`data-fractal-${name}`]: true,
        });
    const { image: stage } = panels;
    const fullscreenButton = tool('⛶', 'Vollbild', 'fullscreen', () => {
        void (document.fullscreenElement === null
            ? stage.requestFullscreen()
            : document.exitFullscreen());
    });
    fullscreenButton.hidden = !document.fullscreenEnabled;
    stage.addEventListener('fullscreenchange', () => {
        const isFullscreen = document.fullscreenElement === stage;
        fullscreenButton.setAttribute('aria-pressed', String(isFullscreen));
    });
    stage.append(
        canvas,
        marker,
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
        h('div', { class: 'fractal-captions' }, message, readout),
        progress,
    );
    loading.before(
        h(
            'div',
            { class: 'report-tabs', role: 'tablist', 'aria-label': 'Bild, Punkt und Daten' },
            ...tabs,
        ),
        stage,
        panels.point,
        panels.data,
    );

    const controls = [
        h('div', { class: 'fractal-row' }, kindSelect, paletteSelect, shadingSelect),
        h('div', { class: 'fractal-row' }, placeSelect, searchButton, partnerButton, qualitySelect),
        seedFields,
    ];

    new ResizeObserver(() => {
        if (root.hidden || canvas.clientWidth === 0) return;
        if (renderer.isCurrent) updateMarker();
        else update();
    }).observe(canvas);

    const reset = (): void => {
        regions = homeRegions();
        setSeed(DEFAULT_SEED);
        [palette, shading] = [DEFAULT_PALETTE, DEFAULT_SHADING];
        paletteSelect.value = palette;
        shadingSelect.value = shading;
        qualitySelect.value = DEFAULT_QUALITY;
        renderer.samples = Number(DEFAULT_QUALITY);
        renderer.restyle(palette, shading);
        marked = null;
        report = null;
        leavePlace();
        openTab('image');
        show(DEFAULT_FRACTAL);
    };
    reset();

    return {
        field: () => {
            if (selected === 'data') return activeTarget;
            return FRACTALS[fractal].plane === 'dynamic' ? activeSeedInput : null;
        },
        activate: () => {
            submenu.replaceChildren(...controls);
            submenu.hidden = false;
            update();
        },
        execute: () => {
            if (selected === 'data') goToTarget();
            else update();
        },
        clear: () => {
            setSeed(seed);
            if (selected === 'data') fillTarget();
            else goHome();
        },
        open: (query) => {
            const picture = parseAddress(query);
            if (picture === null) {
                showMessage('Der Link enthält keinen gültigen Bildausschnitt.');
                return;
            }
            ({ palette, shading } = picture);
            paletteSelect.value = palette;
            shadingSelect.value = shading;
            renderer.restyle(palette, shading);
            if (FRACTALS[picture.fractal].plane === 'dynamic') setSeed(picture.seed);
            regions[picture.fractal] = picture.region;
            leavePlace();
            show(picture.fractal);
        },
        reset,
    };
}

import type { Value } from '../core/calculus/value.ts';
import type { Viewport } from '../core/curve/sampling.ts';
import { button, downloadFile, h, setFlag } from '../ui/dom.ts';
import { createPlotChart, type PlotChart } from './chart.ts';
import { describeValues, inspectionAt } from './inspection.ts';
import { createPositionField, POSITION_NAME, type PositionField } from './position.ts';
import type { Drawing } from './reading.ts';
import type { PlotLayers, PlotScene } from './scene.ts';
import type { Heights, Place, Study } from './study.ts';
import type { Step } from './viewport.ts';

const PNG_NAME = 'graph.png';
const NO_LAYERS: PlotLayers = { first: false, second: false, tangent: false };

const LAYERS: readonly (readonly [name: keyof PlotLayers, label: string, title: string])[] = [
    ['first', 'f′', 'Erste Ableitung zeichnen'],
    ['second', 'f″', 'Zweite Ableitung zeichnen'],
    ['tangent', 'Tang.', 'Tangente an der Stelle x zeichnen'],
];

const STEPS: readonly (readonly [step: Step, icon: string, label: string])[] = [
    ['left', '←', 'Ausschnitt nach links'],
    ['up', '↑', 'Ausschnitt nach oben'],
    ['down', '↓', 'Ausschnitt nach unten'],
    ['right', '→', 'Ausschnitt nach rechts'],
    ['in', '+', 'Vergrößern'],
    ['out', '−', 'Verkleinern'],
];
/** Ein Klick zählt wie zwei Tastendrücke, denn halten lässt sich nur eine Taste. */
const STEPS_PER_CLICK = 2;

const group = (label: string, name: string, buttons: readonly HTMLElement[]): HTMLElement =>
    h('div', { class: `segmented ${name}`, role: 'group', 'aria-label': label }, ...buttons);

interface Tools {
    readonly toolbar: HTMLElement;
    /** Zeile mit den Werten und den Tasten für den Ausschnitt */
    readonly readout: HTMLElement;
    readonly output: HTMLElement;
    readonly showLayers: (layers: PlotLayers) => void;
}

function createTools(
    field: HTMLInputElement,
    onToggle: (name: keyof PlotLayers) => void,
    onStep: (step: Step) => void,
    onExport: () => void,
): Tools {
    const toggles = LAYERS.map(([name, label, title]) => {
        const toggle = (): void => {
            onToggle(name);
        };
        const attributes = { title, 'aria-label': `${title}: ${label}`, 'data-plot-layer': name };
        return button(label, toggle, attributes);
    });
    const steps = STEPS.map(([step, icon, label]) => {
        const take = (): void => {
            onStep(step);
        };
        return button(icon, take, { title: label, 'aria-label': label, 'data-plot-step': step });
    });
    // In einem `output` flösse der Text nicht um die Tasten herum.
    const output = h('div', {
        class: 'plot-inspect-values',
        role: 'status',
        'data-plot-inspect-out': true,
    });
    return {
        toolbar: h(
            'div',
            { class: 'plot-toolbar' },
            h('label', { class: 'plot-inspect-x' }, 'x =', field),
            group('Zusätzliche Kurven', 'plot-layers', toggles),
            button('PNG', onExport, {
                title: 'Graph als Bild speichern',
                'data-plot-export-png': true,
            }),
        ),
        readout: h(
            'div',
            { class: 'plot-readout' },
            group('Ausschnitt', 'plot-steps', steps),
            output,
        ),
        output,
        showLayers: (layers) => {
            LAYERS.forEach(([name], index) => {
                const toggle = toggles[index];
                if (toggle !== undefined) setFlag(toggle, 'aria-pressed', layers[name]);
            });
        },
    };
}

/** Was außerhalb des Bereichs feststeht und beim Lesen der Stelle x gilt */
interface Surroundings {
    /** ANS, das im Feld für x gilt */
    readonly ans: () => Value | null;
    /** Meldung zu einem erwarteten Fehler */
    readonly explain: (error: unknown) => string;
}

const labelOf = ({ functions }: Drawing): string =>
    `Graph von ${functions.map(({ source }) => source).join(', ')}. Pfeiltasten verschieben, Plus und Minus zoomen, 0 setzt zurück. Alle besonderen Punkte stehen unter „Diskussion“.`;

/** Ob beide Zeichnungen dieselben Funktionen zeigen; mit ANS bedeutet derselbe Text oft etwas anderes. */
const haveSameFunctions = (a: Drawing | null, b: Drawing | null): boolean =>
    a?.ans === b?.ans &&
    a?.functions.length === b?.functions.length &&
    a?.functions.every(({ source }, index) => source === b?.functions[index]?.source) === true;

/** Bereich „Graph“ mit der untersuchten Stelle, den Zusatzkurven und dem Ausschnitt */
export class GraphPanel {
    readonly canvas = h('canvas', { id: 'plot-canvas', role: 'application', tabindex: 0 });
    readonly #panel: HTMLElement;
    readonly #examples: HTMLElement;
    readonly #body = h('div', { class: 'plot-body', 'data-plot-graph-body': true }, this.canvas);
    readonly #position: PositionField;
    readonly #surroundings: Surroundings;
    readonly #tools: Tools;
    #drawing: Drawing | null = null;
    #study: Study | null = null;
    /** Werte, die an Stellen der Diskussion schon feststehen */
    #heights = new WeakMap<Value, Heights>();
    #layers = NO_LAYERS;
    #chart: PlotChart | null = null;
    /** Selbst gewählter Ausschnitt, solange es keinen Graphen dazu gibt */
    #keptView: Viewport | null = null;

    /** `examples` füllen den Bereich ohne Graphen. */
    constructor(
        panel: HTMLElement,
        examples: HTMLElement,
        initialPosition: string,
        surroundings: Surroundings,
    ) {
        this.#panel = panel;
        this.#examples = examples;
        this.#surroundings = surroundings;
        this.#position = createPositionField(initialPosition);
        this.#tools = createTools(
            this.field,
            (name) => {
                this.#setLayers({ ...this.#layers, [name]: !this.#layers[name] });
                this.#update();
            },
            (step) => this.#chart?.steer(step, STEPS_PER_CLICK),
            () => void this.#exportImage(),
        );
        panel.append(examples, this.#tools.toolbar, this.#tools.readout, this.#body);
        this.#listen();
    }

    /** Feld für die Stelle x; ohne Graphen ist es verborgen. */
    get field(): HTMLInputElement {
        return this.#position.field;
    }

    get isFieldVisible(): boolean {
        return !this.#panel.hidden && this.#drawing !== null;
    }

    revealField(): void {
        this.#tools.toolbar.hidden = false;
    }

    #listen(): void {
        this.field.addEventListener('input', () => {
            this.#position.read(this.#surroundings.ans(), true);
            this.#update();
        });
        // Mit Enter oder dem Verlassen des Felds ist die Eingabe fertig.
        const finish = (): void => {
            if (this.#position.value() === null) this.readPosition();
        };
        this.field.addEventListener('blur', ({ relatedTarget }) => {
            // Mit den Tasten des Rechners geht die Eingabe weiter; jeder Klick auf eine nimmt kurz den
            // Fokus.
            const isKey = relatedTarget instanceof HTMLButtonElement;
            if (!isKey || this.#panel.contains(relatedTarget)) finish();
        });
        this.field.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && !event.isComposing) finish();
        });
        this.canvas.addEventListener('dblclick', () => {
            // Der erste Klick des Doppelklicks hat schon eine Stelle gewählt.
            if (this.#position.undoPick()) this.#update();
            this.resetZoom();
        });
        document.addEventListener('themechange', () => {
            // Neue Farben brauchen einen neuen Graphen, der gewählte Ausschnitt bleibt.
            if (this.#chart !== null) this.#keptView = this.#chart.movedView();
            this.#discardChart();
            this.#show();
        });
    }

    // --- Inhalt ---

    /** Beginnt einen neuen Graphen; `null` zeigt wieder die Beispiele. */
    set(drawing: Drawing | null): void {
        this.#discardChart();
        this.#keptView = null;
        // Dieselbe Stelle kann bei anderen Funktionen andere Werte haben.
        if (!haveSameFunctions(this.#drawing, drawing)) this.#heights = new WeakMap();
        this.#drawing = drawing;
        this.#study = null;
        const isEmpty = drawing === null;
        const { toolbar, readout, output } = this.#tools;
        this.#examples.hidden = !isEmpty;
        this.#panel.classList.toggle('is-empty', isEmpty);
        for (const element of [toolbar, readout, this.#body]) element.hidden = isEmpty;
        this.canvas.setAttribute('aria-busy', String(!isEmpty));
        if (drawing !== null) this.canvas.setAttribute('aria-label', labelOf(drawing));
        // Bleiben die neuen Werte aus, sollen auch keine alten mehr dastehen.
        output.textContent = '–';
        this.#position.forgetPick();
        this.readPosition();
    }

    /** Ergänzt Punkte und Asymptoten; `null`, wenn die Diskussion gescheitert ist. */
    complete(study: Study | null): void {
        this.#study = study;
        this.canvas.setAttribute('aria-busy', 'false');
        this.#show();
    }

    /** Zeichnet, wenn der Bereich zu sehen ist, und passt sich seiner Größe an. */
    draw(): void {
        this.#chart?.resize();
        this.#show();
    }

    /** Nimmt die zusätzlichen Kurven weg. */
    resetLayers(): void {
        this.#setLayers(NO_LAYERS);
    }

    #setLayers(layers: PlotLayers): void {
        this.#layers = layers;
        this.#tools.showLayers(layers);
    }

    // --- Untersuchte Stelle ---

    /** Liest die Stelle x mit dem geltenden ANS neu. */
    readPosition(): void {
        this.#position.read(this.#surroundings.ans());
        this.#inspect();
    }

    /** Untersucht eine Stelle der Diskussion. */
    choose(place: Place): void {
        this.#heights.set(place.x, place.heights);
        this.#position.choose(place.x);
        this.#inspect();
    }

    /** Werte an der Stelle x oder der Grund, warum es keine gibt */
    #describe(): readonly string[] {
        const [drawing, x, problem] = [
            this.#drawing,
            this.#position.value(),
            this.#position.problem(),
        ];
        if (drawing === null) return ['–'];
        if (x !== null) return describeValues(drawing, this.#layers, x, this.#heights.get(x));
        if (problem === null) return ['–'];
        const message = this.#surroundings.explain(problem);
        return [message.startsWith(POSITION_NAME) ? message : `${POSITION_NAME}: ${message}`];
    }

    #inspect(): void {
        const values = this.#describe();
        this.#tools.output.replaceChildren(
            ...values.flatMap((value, index) =>
                index === values.length - 1
                    ? [h('span', {}, value)]
                    : [h('span', {}, `${value} ·`), ' '],
            ),
        );
    }

    readonly #pick = (x: number): void => {
        this.#position.pick(x);
        this.#update();
    };

    // --- Graph ---

    #update(): void {
        this.#inspect();
        this.#show();
    }

    #show(): void {
        if (this.#drawing === null || this.#panel.hidden) return;
        const scene = this.#sceneOf(this.#drawing);
        if (this.#chart !== null) this.#chart.show(scene);
        else this.#chart = createPlotChart(this.canvas, scene, this.#keptView, this.#pick);
    }

    #sceneOf(drawing: Drawing): PlotScene {
        const x = this.#position.value();
        return {
            functions: drawing.functions,
            discussions: this.#study?.discussions ?? null,
            intersections: this.#study?.intersections ?? [],
            interval: drawing.range,
            layers: this.#layers,
            inspection:
                x === null ? null : inspectionAt(drawing, this.#layers, x, this.#heights.get(x)),
        };
    }

    #discardChart(): void {
        this.#chart?.destroy();
        this.#chart = null;
    }

    /** Rückt einen Punkt in den gezeigten Ausschnitt. */
    reveal({ x, y }: Place): void {
        this.#chart?.reveal(x.value, y);
    }

    resetZoom(): void {
        this.#chart?.resetZoom();
    }

    async #exportImage(): Promise<void> {
        const image = await this.#chart?.toBlob();
        if (image !== null && image !== undefined) downloadFile(image, PNG_NAME);
    }
}

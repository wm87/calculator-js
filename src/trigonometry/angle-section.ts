import { toText } from '../core/calculus/notation.ts';
import type { Value } from '../core/calculus/value.ts';
import type { Environment } from '../core/standard/exact.ts';
import { analyse, type Analysis } from '../core/trigonometry/analysis.ts';
import { replaceArgument, writeWholeDegrees } from '../core/trigonometry/argument.ts';
import { createEntry, writeTitle, type Entry } from '../core/trigonometry/entry.ts';
import { writeLine } from '../core/trigonometry/line.ts';
import { h } from '../ui/dom.ts';
import { keepFocus } from '../ui/focus.ts';
import { createFormulaExport } from '../ui/formula-export.ts';
import { renderFormula } from '../ui/mathml.ts';
import { remember, renderExamples, renderHistory, toneOf } from '../ui/report.ts';
import { focusField, insertText } from '../ui/text-field.ts';
import type { Session } from '../views/session.ts';
import { createAngleField } from './angle-field.ts';
import { createCirclePanel } from './circle-panel.ts';
import { createFunctionKeys } from './keys.ts';
import type { Occasion, Output } from './output.ts';
import type { Section } from './section.ts';
import { renderValues } from './values.ts';

const START = '30';

const EXAMPLES: readonly (readonly [source: string, note: string])[] = [
    ['sin(210)', 'exakter Wert'],
    ['tan(x) = 1', 'alle Lösungen'],
    ['cos⁻¹(−1/2)', 'Umkehrfunktion'],
    ['30°15′20″', 'Grad umrechnen'],
];

const NO_VARIABLES: Environment['variables'] = new Map();

/**
 * ANS, mit dem die Eingabe rechnet, statt mit dem der Sitzung: nach `=`, denn dort steht dann schon
 * das eigene Ergebnis, und bei einer Zeile aus dem Verlauf.
 */
interface OwnAns {
    readonly ans: Value | null;
    /** Rechnet danach ein anderer Modus, gilt wieder das ANS der Sitzung. */
    readonly resultCount: number;
    /** Aus dem Verlauf geholt; `=` wiederholt dann diese Rechnung, statt weiterzurechnen. */
    readonly isRecalled: boolean;
}

/** Wie `analyse`, merkt sich aber die letzte Rechnung: `=` und ein Moduswechsel wiederholen sie nur. */
function createAnalyser(): typeof analyse {
    let latest: { readonly analysis: Analysis; readonly ans: Value | null } | null = null;
    return (source, environment) => {
        const { angleUnit, ans } = environment;
        const known = latest?.ans === ans ? latest.analysis : undefined;
        if (known?.source === source && known.unit === angleUnit) return known;
        const analysis = analyse(source, environment);
        latest = { analysis, ans };
        return analysis;
    };
}

export interface AngleSection extends Section {
    /** Taste `=`: hält das Ergebnis im Verlauf und als ANS fest. */
    readonly execute: () => void;
    /** Zeichen vom Tastenfeld, gleich bevor es eingesetzt wird */
    readonly prepareFor: (key: string) => void;
    readonly activate: () => void;
    readonly reset: () => void;
}

interface Surroundings {
    readonly session: Session;
    readonly output: Output;
    readonly panels: Readonly<Record<'circle' | 'values', HTMLElement>>;
    readonly unitKeys: readonly HTMLButtonElement[];
    /** Rechnet neu, auch was zum Winkelmaß und zum Rechenweg gehört. */
    readonly refresh: (occasion: Occasion) => void;
    /** Wohin der Fokus geht, wenn die gedrückte Taste verschwindet */
    readonly fallback: () => HTMLElement;
}

/** Winkel, Ausdrücke und Gleichungen mit Einheitskreis, Werten und Verlauf */
export function createAngleSection(surroundings: Surroundings): AngleSection {
    const { session, output, panels, unitKeys, refresh, fallback } = surroundings;
    const analyseOnce = createAnalyser();
    const renderExport = createFormulaExport();
    let analysis: Analysis | null = null;
    /** Werte zu `analysis`; der Verlauf steht im selben Bereich darunter. */
    let values: readonly HTMLElement[] = [];
    let history: readonly Entry[] = [];
    let own: OwnAns | null = null;

    const angleField = createAngleField();
    const { input } = angleField;
    // Auf kleinen Telefonen sind die Tasten für das Maß aus dem Bild gerollt.
    const unitLabel = h('span', { class: 'trig-unit', 'data-trig-angle': true });
    const environmentOf = (): Environment => ({
        angleUnit: session.angleUnit,
        ans: own === null ? session.ans : own.ans,
        variables: NO_VARIABLES,
    });

    /** Übernimmt eine fertige Eingabe; die gedrückte Taste kann dabei verschwinden. */
    const enter = (source: string, ans: OwnAns | null = null): void => {
        keepFocus(() => {
            angleField.write(source);
            own = ans;
            refresh('change');
            focusField(input);
        }, fallback);
    };
    /** Winkel aus dem Einheitskreis; eine eingegebene Winkelfunktion bleibt dabei stehen. */
    const turnTo = (degrees: number): void => {
        const angle = writeWholeDegrees(degrees, session.angleUnit);
        const hasFunction = analysis !== null && analysis.name !== null;
        const replaced = hasFunction ? replaceArgument(input.value, angle) : null;
        if (replaced === null) angleField.preset(angle);
        else angleField.preset(replaced.source, replaced.start, replaced.end);
        own = null;
        refresh('change');
    };

    const examples = renderExamples(
        'Gib einen Winkel, einen Ausdruck oder eine Gleichung ein:',
        EXAMPLES.map(([source, note]) => ({
            source,
            note,
            onChoose: () => {
                enter(source);
            },
        })),
    );
    const circle = createCirclePanel(examples, turnTo, (isFocused) => {
        // Am Zeiger liest das Vorleseprogramm schon den Winkel vor; das Ergebnis käme sonst dazu.
        if (isFocused) output.headline.setAttribute('aria-live', 'off');
        else output.headline.removeAttribute('aria-live');
    });
    panels.circle.append(...circle.elements);

    const recall = ({ source, unit, ans }: Entry): void => {
        session.angleUnit = unit;
        const { resultCount } = session;
        enter(source, ans === null ? null : { ans, resultCount, isRecalled: true });
    };
    const showHistory = (): void => {
        const items = history.map((entry) => ({
            title: writeTitle(entry),
            result: toText(entry.result),
            onChoose: () => {
                recall(entry);
            },
        }));
        panels.values.replaceChildren(...values, ...renderHistory(items));
    };

    const update = (occasion: Occasion): void => {
        const previous = analysis;
        analysis = null;
        unitLabel.textContent = session.angleUnit;
        const source = input.value.trim();
        try {
            if (source !== '') analysis = analyseOnce(source, environmentOf());
            const problem = analysis?.problem ?? null;
            const notice = problem === null ? null : ({ content: problem, tone: 'info' } as const);
            output.announce(notice, occasion);
        } catch (error) {
            const tone = toneOf(error, occasion !== 'execute');
            output.announce({ content: session.explain(error), tone, field: input }, occasion);
        }
        output.show(...(analysis?.headline ?? []).map((part) => renderFormula(part)));
        // Alle Ziffern sehr großer Winkel zu bestimmen dauert; `=` ändert an ihnen nichts.
        if (analysis === null || analysis !== previous) {
            circle.show(analysis, source === '');
            values = [
                ...renderValues(analysis),
                ...(analysis === null
                    ? []
                    : [renderExport(writeLine(analysis, environmentOf().ans))]),
            ];
        }
        showHistory();
    };

    input.addEventListener('input', () => {
        own = null;
        refresh('typing');
    });

    const keys = createFunctionKeys(unitKeys, (value) => {
        angleField.prepareFor(value);
        insertText(input, value);
    });

    const reset = (): void => {
        history = [];
        own = null;
        keys.reset();
        angleField.preset(START);
    };
    reset();

    return {
        controls: h(
            'div',
            { class: 'trig-controls' },
            h('div', { class: 'trig-entry' }, input, unitLabel),
            keys.element,
        ),
        field: () => input,
        update,
        steps: () => analysis?.steps ?? [],
        clear: () => {
            angleField.write('');
            own = null;
        },
        execute: () => {
            // Jedes weitere `=` rechnet mit dem letzten Ergebnis weiter.
            if (own?.isRecalled !== true) own = null;
            refresh('execute');
            if (analysis === null) return;
            const environment = environmentOf();
            history = remember(history, createEntry(analysis, environment));
            session.ans = analysis.value;
            own = {
                ans: environment.ans,
                resultCount: session.resultCount,
                isRecalled: false,
            };
            showHistory();
        },
        prepareFor: angleField.prepareFor,
        activate: () => {
            if (own !== null && own.resultCount !== session.resultCount) own = null;
            angleField.restoreSelection();
        },
        reset,
    };
}

import type { Value } from '../core/calculus/value.ts';
import type { Notation } from '../core/calculus/notation.ts';
import { writeAngleWithDecimal, writeWithDecimal } from '../core/trigonometry/angle.ts';
import { readTriangle } from '../core/trigonometry/given.ts';
import { writeTriangle } from '../core/trigonometry/line.ts';
import {
    ANGLES,
    PartError,
    SIDES,
    type Part,
    type Triangle,
    type TriangleResult,
} from '../core/trigonometry/triangle.ts';
import { button, h } from '../ui/dom.ts';
import { keepFocus } from '../ui/focus.ts';
import { createFormulaExport } from '../ui/formula-export.ts';
import { createExpressionField, renderEmpty, renderExamples, toneOf } from '../ui/report.ts';
import { focusField, replaceText, setTexts } from '../ui/text-field.ts';
import type { Session } from '../views/session.ts';
import type { Notice, Occasion, Output } from './output.ts';
import type { Section } from './section.ts';
import { drawTriangle } from './triangle-figure.ts';
import { renderFormulas } from './values.ts';

const EXAMPLES: readonly {
    readonly parts: Partial<Record<Part, string>>;
    readonly note: string;
}[] = [
    { parts: { a: '3', b: '4', c: '5' }, note: 'drei Seiten' },
    { parts: { a: '2', β: '45°', γ: '30°' }, note: 'Seite und zwei Winkel' },
    { parts: { a: '5', b: '8', α: '30°' }, note: 'zwei Lösungen' },
];

export interface TriangleSection extends Section {
    /** Leert die Felder so, dass Strg+Z sie zurückholt. */
    readonly clearFields: () => void;
    readonly reset: () => void;
}

interface Surroundings {
    readonly session: Session;
    readonly output: Output;
    readonly panel: HTMLElement;
    readonly unitKeys: readonly HTMLButtonElement[];
    /** Rechnet neu, auch was zum Winkelmaß und zum Rechenweg gehört. */
    readonly refresh: (occasion: Occasion) => void;
}

const createFields = (): ReadonlyMap<Part, HTMLInputElement> => {
    const create = (kind: string, part: Part): readonly [Part, HTMLInputElement] => [
        part,
        createExpressionField(`${kind} ${part}`, { 'data-trig-part': part }),
    ];
    return new Map([
        ...SIDES.map((side) => create('Seite', side)),
        ...ANGLES.map((angle) => create('Winkel', angle)),
    ]);
};

/** Zeichnung, Seiten und Winkel, darunter Fläche, Umfang, Höhen und Radien */
function renderTriangle(triangle: Triangle, unit: Session['angleUnit']): readonly HTMLElement[] {
    const { sides, angles, heights, area, perimeter, inradius, circumradius } = triangle;
    const rowOf = (label: string, value: Value): readonly [string, Notation] => [
        label,
        writeWithDecimal(value),
    ];
    return [
        h('div', { class: 'triangle-frame' }, drawTriangle(triangle, unit)),
        h(
            'div',
            { class: 'triangle-parts' },
            renderFormulas(SIDES.map((name) => rowOf(name, sides[name]))),
            renderFormulas(ANGLES.map((name) => [name, writeAngleWithDecimal(angles[name], unit)])),
        ),
        renderFormulas([
            rowOf('Fläche', area),
            rowOf('Umfang', perimeter),
            ...SIDES.map((name) => rowOf(`Höhe auf ${name}`, heights[name])),
            rowOf('Inkreisradius', inradius),
            rowOf('Umkreisradius', circumradius),
        ]),
    ];
}

/** Dreieck aus drei Angaben */
export function createTriangleSection(surroundings: Surroundings): TriangleSection {
    const { session, output, panel, unitKeys, refresh } = surroundings;
    const fields = createFields();
    const renderExport = createFormulaExport();
    const [firstField] = fields.values();
    if (firstField === undefined) throw new Error('Dreieck ohne Felder');
    let activeField = firstField;
    let result: TriangleResult | null = null;
    /** Bei zwei Lösungen die gewählte */
    let chosen = 0;

    const isEmpty = (): boolean => [...fields.values()].every(({ value }) => value.trim() === '');
    const shownTriangle = (): Triangle | undefined => result?.triangles[chosen];

    const enter = (parts: Partial<Record<Part, string>>): void => {
        keepFocus(
            () => {
                for (const [part, field] of fields) replaceText(field, parts[part] ?? '');
                chosen = 0;
                refresh('change');
                focusField(activeField);
            },
            () => panel,
        );
    };
    const renderStart = (): HTMLElement =>
        renderExamples(
            'Drei Angaben genügen, davon mindestens eine Seite:',
            EXAMPLES.map(({ parts, note }) => ({
                source: Object.entries(parts)
                    .map(([part, value]) => `${part} = ${value}`)
                    .join(', '),
                note,
                onChoose: () => {
                    enter(parts);
                },
            })),
        );

    const choose = (index: number): void => {
        chosen = index;
        refresh('change');
        // Die Tasten entstehen neu, der Fokus bleibt an seinem Platz.
        panel.querySelectorAll<HTMLElement>('.segmented button')[index]?.focus();
    };
    const renderChoice = (count: number): readonly HTMLElement[] => {
        if (count < 2) return [];
        const keys = Array.from({ length: count }, (_, index) =>
            button(
                `Lösung ${index + 1}`,
                () => {
                    choose(index);
                },
                { 'aria-pressed': String(index === chosen) },
            ),
        );
        const attributes = { class: 'segmented', role: 'group', 'aria-label': 'Lösung wählen' };
        return [h('div', attributes, ...keys)];
    };

    const noticeOf = (error: unknown, occasion: Occasion): Notice => {
        const tone = toneOf(error, occasion !== 'execute');
        if (!(error instanceof PartError)) return { content: session.explain(error), tone };
        const { part, reason } = error;
        const field = fields.get(part);
        const content = `${part}: ${session.explain(reason)}`;
        return field === undefined ? { content, tone } : { content, tone, field };
    };

    const update = (occasion: Occasion): void => {
        result = null;
        try {
            if (!isEmpty()) {
                const sources = Array.from(fields, ([part, { value }]) => [part, value] as const);
                const environment = {
                    angleUnit: session.angleUnit,
                    ans: session.ans,
                    variables: new Map<string, Value>(),
                };
                result = readTriangle(sources, environment);
            }
            output.announce(null, occasion);
        } catch (error) {
            output.announce(noticeOf(error, occasion), occasion);
        }
        const count = result?.triangles.length ?? 0;
        chosen = Math.min(chosen, Math.max(0, count - 1));
        const triangle = shownTriangle();
        if (result === null || triangle === undefined) {
            output.show();
            panel.replaceChildren(isEmpty() ? renderStart() : renderEmpty('Noch kein Dreieck.'));
            return;
        }
        const suffix = count > 1 ? `, ${count} Lösungen` : '';
        output.show(`${result.theorem}: ${triangle.kind}${suffix}`);
        panel.replaceChildren(
            ...renderChoice(count),
            ...renderTriangle(triangle, session.angleUnit),
            renderExport(writeTriangle(triangle, session.angleUnit)),
        );
    };

    for (const field of fields.values()) {
        field.addEventListener('focus', () => {
            activeField = field;
        });
        field.addEventListener('input', () => {
            chosen = 0;
            refresh('typing');
        });
    }

    const clear = (): void => {
        for (const field of fields.values()) replaceText(field, '');
        chosen = 0;
        activeField = firstField;
    };
    const clearKey = button(
        'Felder leeren',
        () => {
            clear();
            refresh('change');
        },
        { 'data-trig-clear': true },
    );

    return {
        controls: h(
            'div',
            { class: 'trig-controls' },
            h(
                'div',
                { class: 'trig-parts' },
                ...Array.from(fields, ([part, field]) => h('label', {}, part, field)),
            ),
            h('div', { class: 'trig-units' }, ...unitKeys, clearKey),
        ),
        field: () => activeField,
        update,
        steps: () => shownTriangle()?.steps ?? [],
        clear,
        clearFields: () => {
            setTexts([...fields.values()].reverse().map((field) => [field, '']));
        },
        reset: clear,
    };
}

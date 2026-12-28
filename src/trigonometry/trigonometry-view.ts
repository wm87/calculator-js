import { requireElement } from '../ui/dom.ts';
import { renderFormula } from '../ui/mathml.ts';
import { createTabbedReport, renderEmpty, renderSteps } from '../ui/report.ts';
import type { View, ViewContext } from '../views/view.ts';
import { createAngleSection } from './angle-section.ts';
import { createUnitKeys } from './keys.ts';
import { createOutput, type Occasion } from './output.ts';
import type { Section } from './section.ts';
import { createTriangleSection } from './triangle-section.ts';

type TabName = 'circle' | 'steps' | 'triangle' | 'values';

const TABS = [
    { name: 'circle', label: 'Kreis' },
    { name: 'values', label: 'Werte' },
    { name: 'triangle', label: 'Dreieck' },
    { name: 'steps', label: 'Rechenweg' },
] as const;

export function createTrigonometryView({ submenu, session }: ViewContext): View {
    const root = requireElement('#view4', HTMLElement);
    const output = createOutput();
    const { tablist, tabs, panels, selected, select } = createTabbedReport<TabName>(
        'trig',
        'Einheitskreis, Werte, Dreieck und Rechenweg',
        TABS,
        (name) => {
            // Der Rechenweg gehört zu dem, was davor offen war.
            if (name !== 'steps') open(name === 'triangle' ? triangle : angle);
        },
    );

    const createKeys = (): ReturnType<typeof createUnitKeys> =>
        createUnitKeys((unit) => {
            session.angleUnit = unit;
            refresh('change');
        });
    // Beide Aufgaben haben ihre eigene Reihe; das Winkelmaß gilt für beide.
    const unitKeys = { angle: createKeys(), triangle: createKeys() };

    const refresh = (occasion: Occasion): void => {
        unitKeys.angle.show(session.angleUnit);
        unitKeys.triangle.show(session.angleUnit);
        section.update(occasion);
        const steps = section.steps();
        panels.steps.replaceChildren(
            steps.length === 0
                ? renderEmpty('Noch kein Rechenweg.')
                : renderSteps(steps.map(({ rule, formula }) => [rule, renderFormula(formula)])),
        );
    };

    const angle = createAngleSection({
        session,
        output,
        panels,
        unitKeys: unitKeys.angle.keys,
        refresh,
        fallback: () => tabs[selected()],
    });
    const triangle = createTriangleSection({
        session,
        output,
        panel: panels.triangle,
        unitKeys: unitKeys.triangle.keys,
        refresh,
    });
    let section: Section = angle;
    const showControls = (): void => {
        angle.controls.hidden = section !== angle;
        triangle.controls.hidden = section !== triangle;
    };
    const open = (next: Section): void => {
        const isChanged = section !== next;
        section = next;
        showControls();
        if (isChanged) refresh('change');
    };

    const execute = (): void => {
        if (section === angle) angle.execute();
        else refresh('execute');
    };
    angle.field().addEventListener('keydown', (event) => {
        // Beim Bestätigen einer Eingabemethode ist die Eingabe noch nicht fertig.
        if (event.key === 'Enter' && !event.isComposing) execute();
    });

    requireElement('#view4 > [role="status"]', HTMLElement).before(
        tablist,
        output.message,
        output.headline,
        ...Object.values(panels),
    );
    showControls();
    refresh('change');

    return {
        field: () => section.field(),
        // Ein Dreieck hat keine Unbekannte x, nur die sechs Felder.
        accepts: (value) => section === angle || value !== 'x',
        handleKey: (value) => {
            if (section === angle) angle.prepareFor(value);
            return false;
        },
        activate: () => {
            submenu.replaceChildren(angle.controls, triangle.controls);
            submenu.classList.add('is-stacked');
            submenu.hidden = false;
            angle.activate();
            refresh('change');
        },
        execute,
        clearFields: () => {
            if (section !== triangle) return false;
            triangle.clearFields();
            return true;
        },
        clear: () => {
            angle.clear();
            triangle.clear();
            refresh('change');
        },
        reset: () => {
            angle.reset();
            triangle.reset();
            select('circle');
            refresh('change');
            root.scrollTop = 0;
        },
    };
}

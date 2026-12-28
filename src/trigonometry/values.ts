import { row, text, type Notation } from '../core/calculus/notation.ts';
import type { AngleUnit } from '../core/expression/evaluator.ts';
import {
    ANGLE_FUNCTIONS,
    convertAngle,
    presentFunction,
    withApproximation,
    writeAngleWithDecimal,
    writeDegrees,
    writeWithDecimal,
    type AngleReport,
} from '../core/trigonometry/angle.ts';
import type { Analysis } from '../core/trigonometry/analysis.ts';
import { writeSolutions } from '../core/trigonometry/solutions.ts';
import { h } from '../ui/dom.ts';
import { renderFormula } from '../ui/mathml.ts';
import { renderEmpty, renderFacts } from '../ui/report.ts';
import { describePlace } from './circle-panel.ts';

type Fact = readonly [label: string, content: Notation];

export const renderFormulas = (facts: readonly Fact[]): HTMLElement =>
    renderFacts(facts.map(([label, content]) => [label, renderFormula(content)]));

/** Der Winkel in allen Maßen und seine Lage */
function describeAngle(report: AngleReport, unit: AngleUnit): readonly Fact[] {
    const { angle, reference, principal, turns } = report;
    const degrees = convertAngle(angle, unit, 'DEG');
    const reduced: readonly Fact[] =
        turns === 0n ? [] : [['Zwischen 0 und voll', writeAngleWithDecimal(principal, unit)]];
    return [
        ['Grad', writeAngleWithDecimal(degrees, 'DEG')],
        ['Grad/Min./Sek.', writeDegrees(degrees)],
        ['Bogenmaß', writeWithDecimal(convertAngle(angle, unit, 'RAD'))],
        ['Gon', writeWithDecimal(convertAngle(angle, unit, 'GON'))],
        ...reduced,
        ['Lage', text(describePlace(report))],
        ['Bezugswinkel', writeAngleWithDecimal(reference, unit)],
    ];
}

const describeFunctions = ({ functions }: AngleReport): readonly Fact[] =>
    ANGLE_FUNCTIONS.map((name) => {
        const value = functions[name];
        if (value === null) return [name, text('nicht definiert')];
        const written = presentFunction(value);
        return [name, withApproximation(written.main, written)];
    });

/** Überschrift und Liste aller Lösungen; zu arcsin(0.5) gehören die von sin(x) = 0.5. */
function renderSolutions({ answer, equation }: Analysis): readonly HTMLElement[] {
    if (answer === null) return [];
    const title = text(answer.solution.isComplete ? 'Alle Lösungen' : 'Lösungen');
    const heading = equation === null ? title : row(title, text(' von '), equation);
    return [h('h2', {}, renderFormula(heading)), renderFormula(writeSolutions(answer))];
}

/** Inhalt des Reiters „Werte“ */
export function renderValues(analysis: Analysis | null): readonly HTMLElement[] {
    const solutions = analysis === null ? [] : renderSolutions(analysis);
    if (analysis?.report == null) {
        return solutions.length === 0 ? [renderEmpty('Noch kein Winkel.')] : solutions;
    }
    const { report, unit, shownName } = analysis;
    const title = text('Winkelmaße');
    const heading = shownName === null ? title : row(title, text(' von '), shownName);
    return [
        h('h2', {}, renderFormula(heading)),
        renderFormulas(describeAngle(report, unit)),
        h('h2', {}, 'Winkelfunktionen'),
        renderFormulas(describeFunctions(report)),
        ...solutions,
    ];
}

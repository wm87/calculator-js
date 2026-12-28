import { toText, type Notation } from '../core/calculus/notation.ts';
import type { PlotFunction } from '../core/curve/plot-function.ts';
import {
    rowToText,
    writeFunction,
    type ReportRow,
    type ReportSection,
} from '../core/curve/report.ts';
import { mentionsAns } from '../core/expression/ans.ts';
import { createClipboard } from '../ui/clipboard.ts';
import { button, h } from '../ui/dom.ts';
import { renderFormula } from '../ui/mathml.ts';
import { renderEmpty } from '../ui/report.ts';
import { describeRange } from './range.ts';
import type { Drawing } from './reading.ts';
import type { StudyOutcome } from './study-runner.ts';
import { crossingsOf, nameOf, placesOf, type Place, type Study } from './study.ts';
import { writeNumber } from './ticks.ts';

const PROGRESS = {
    running: 'Kurvendiskussion läuft …',
    failed: 'Die Kurvendiskussion ist an einem unerwarteten Fehler gescheitert.',
    timeout:
        'Die Kurvendiskussion dauert zu lange und wurde abgebrochen. Ein kleineres Intervall hilft oft.',
} as const;

type ShowPlace = (place: Place) => void;

function renderHead(
    { badge, label, tone }: ReportRow,
    place: Place | undefined,
    onShow: ShowPlace,
): HTMLElement {
    if (badge === null || place === undefined) {
        return h('span', { class: `plot-label is-${tone}` }, label);
    }
    const show = (): void => {
        onShow(place);
    };
    return button(badge, show, {
        class: 'plot-badge',
        title: `${label} im Graphen zeigen`,
        'aria-label': `${label} im Graphen zeigen: ${badge}`,
        'data-plot-badge': badge,
    });
}

function renderRow(row: ReportRow, places: readonly Place[], onShow: ShowPlace): HTMLElement {
    const { content, approximation, note, x, y } = row;
    const nearby = places.filter((candidate) => candidate.x.value === x);
    const place = nearby.find((candidate) => candidate.y === y) ?? nearby[0];
    const details = [
        ...(approximation === null
            ? []
            : [h('small', { class: 'plot-approximation' }, toText(approximation))]),
        ...(note === '' ? [] : [h('small', {}, note)]),
    ];
    return h(
        'li',
        {},
        renderHead(row, place, onShow),
        h('div', {}, renderFormula(content), ...details),
    );
}

const renderSection = (
    { title, rows, empty }: ReportSection,
    places: readonly Place[],
    onShow: ShowPlace,
): HTMLElement =>
    h(
        'section',
        { class: 'plot-section' },
        h('h3', {}, title),
        rows.length === 0
            ? h('p', {}, empty)
            : h('ul', {}, ...rows.map((row) => renderRow(row, places, onShow))),
    );

const sectionToLines = ({ title, rows, empty }: ReportSection): string[] => [
    title,
    ...(rows.length === 0 ? [empty] : rows.map(rowToText)),
    '',
];

/** Alles, was neben den Ergebnissen in der Diskussion steht */
interface Frame {
    readonly interval: string;
    readonly notes: readonly string[];
    /** Je Funktion eine Überschrift, als Formel und als Text */
    readonly headings: readonly { readonly formula: Notation; readonly text: string }[];
}

/** So viele Ziffern legen eine Gleitkommazahl fest; `formatNumber` kürzt sie auf die nötigen. */
const ANS_DIGITS = 17;

function frameOf({ functions, range, ans }: Drawing): Frame {
    const usesRoundedAns = ({ source }: PlotFunction): boolean =>
        ans?.exact === null && mentionsAns(source);
    return {
        interval: describeRange(range),
        notes:
            ans !== null && functions.some(usesRoundedAns)
                ? [`ANS ist gerundet, gerechnet wird mit ${writeNumber(ans.value, ANS_DIGITS)}.`]
                : [],
        headings: functions.map((plot, index) => {
            const name = nameOf(index, functions.length);
            const formula = writeFunction(plot, name, usesRoundedAns(plot));
            return { formula, text: toText(formula) };
        }),
    };
}

/** Die ganze Diskussion als Text zum Weitergeben */
function toLines({ interval, notes, headings }: Frame, { reports, shared }: Study): string {
    const lines = [
        ...[...notes, interval].flatMap((line) => [line, '']),
        ...headings.flatMap(({ text }, index) => [
            text,
            '',
            ...(reports[index] ?? []).flatMap(sectionToLines),
        ]),
        ...(shared === null ? [] : sectionToLines(shared)),
    ];
    return lines.join('\n').trim();
}

function renderStudy({ headings }: Frame, study: Study, onShow: ShowPlace): HTMLElement[] {
    const { reports, discussions, shared } = study;
    const articles = headings.map(({ formula, text }, index) => {
        // Aus Formelsatz bilden Browser keinen Namen.
        const heading = h('h2', { 'aria-label': text }, renderFormula(formula));
        heading.style.setProperty('--series', `var(--chart-${index + 1})`);
        const discussion = discussions[index];
        const places = discussion === undefined ? [] : placesOf(discussion, index);
        const sections = reports[index] ?? [];
        return h(
            'article',
            { class: 'plot-discussion' },
            heading,
            ...sections.map((section) => renderSection(section, places, onShow)),
        );
    });
    const crossings = shared === null ? null : renderSection(shared, crossingsOf(study), onShow);
    return crossings === null ? articles : [...articles, crossings];
}

/** Bereich „Diskussion“; `show` ersetzt seinen Inhalt, `null` heißt: noch nichts gezeichnet. */
export interface DiscussionPanel {
    readonly show: (drawing: Drawing | null, outcome: StudyOutcome | 'running') => void;
}

/** `onShow` zeigt einen Punkt der Diskussion im Graphen. */
export function createDiscussionPanel(panel: HTMLElement, onShow: ShowPlace): DiscussionPanel {
    const clipboard = createClipboard();
    return {
        show: (drawing, outcome) => {
            if (drawing === null) {
                panel.replaceChildren(renderEmpty('Noch keine Funktion.'));
                return;
            }
            if (typeof outcome === 'string') {
                const message = h('p', { class: 'report-empty', role: 'status' });
                message.textContent = PROGRESS[outcome];
                panel.replaceChildren(message);
                return;
            }
            const frame = frameOf(drawing);
            const copy = (): void => void clipboard.copy(toLines(frame, outcome));
            panel.replaceChildren(
                h(
                    'div',
                    { class: 'report-export' },
                    h('span', {}, frame.interval),
                    button('Text kopieren', copy, { title: 'Ganze Diskussion als Text kopieren' }),
                    clipboard.feedback,
                ),
                ...frame.notes.map((note) => h('p', { class: 'report-message is-warning' }, note)),
                ...renderStudy(frame, outcome, onShow),
            );
        },
    };
}

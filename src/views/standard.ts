import { toUserMessage } from '../core/errors.ts';
import { continueFromAns, describeWithAns } from '../core/expression/ans.ts';
import { evaluate } from '../core/expression/evaluator.ts';
import { formatNumber } from '../core/number-format.ts';
import { button, h } from '../ui/dom.ts';
import { setText } from '../ui/text-field.ts';
import type { View, ViewContext } from './view.ts';

interface TapeEntry {
    readonly expression: string;
    readonly result: string;
}

const MAX_ENTRIES = 50;
const EMPTY_HINT =
    'Noch keine Einträge. Ein führendes − startet eine negative Zahl; ANS ist nach der ersten Rechnung verfügbar.';

export function createStandardView({ display, session }: ViewContext): View {
    let entries: TapeEntry[] = [];
    let cursor: number | null = null;

    const ansBadge = h('span', { class: 'std-tape-ans', 'data-std-ans': true });
    const list = h('div', {
        class: 'std-tape-list',
        'data-std-tape-list': true,
        role: 'log',
        'aria-label': 'Rechenverlauf',
        tabindex: 0,
    });
    const status = h('p', { class: 'std-tape-status', role: 'alert', hidden: true });
    display.before(
        h(
            'div',
            { class: 'std-tape-shell' },
            h('div', { class: 'std-tape-header' }, h('span', {}, 'STD Verlauf'), ansBadge),
            list,
            status,
        ),
    );

    const showStatus = (message: string): void => {
        status.textContent = message;
        status.hidden = message === '';
    };

    const renderEntry = ({ expression, result }: TapeEntry, index: number): HTMLElement => {
        const isLatest = index === entries.length - 1;
        const item = button(
            '',
            () => {
                setText(display, result);
            },
            {
                class: `std-tape-item${isLatest ? ' is-latest' : ''}`,
                title: 'Klicken: Ergebnis ins Display übernehmen',
            },
        );
        item.append(
            h('span', { class: 'std-tape-expr' }, expression),
            h(
                'span',
                { class: 'std-tape-res' },
                h('span', {}, `= ${result}`),
                h('span', { class: 'std-tape-tag' }, isLatest ? 'ANS' : 'USE'),
            ),
        );
        return item;
    };

    const render = (): void => {
        ansBadge.textContent = `ANS: ${session.ans === null ? '–' : formatNumber(session.ans)}`;
        list.replaceChildren(
            ...(entries.length === 0
                ? [h('div', { class: 'std-tape-empty' }, EMPTY_HINT)]
                : entries.map(renderEntry)),
        );
        list.scrollTop = list.scrollHeight;
    };

    const reset = (): void => {
        entries = [];
        cursor = null;
        session.ans = null;
        showStatus('');
        render();
    };

    const recall = (next: number | null): void => {
        setText(display, next === null ? '' : (entries[next]?.expression ?? ''));
        cursor = next;
    };

    display.addEventListener('input', () => {
        cursor = null;
        showStatus('');
    });

    display.addEventListener('keydown', (event) => {
        if (!display.closest('[data-layout="tape"]') || entries.length === 0) return;
        if (event.key === 'ArrowUp') {
            event.preventDefault();
            recall(cursor === null ? entries.length - 1 : Math.max(0, cursor - 1));
        } else if (event.key === 'ArrowDown' && cursor !== null) {
            event.preventDefault();
            recall(cursor + 1 < entries.length ? cursor + 1 : null);
        }
    });

    return {
        field: () => display,
        activate: render,
        clear: reset,
        reset,
        execute: () => {
            const input = display.value.trim();
            if (input === '') return;
            try {
                const expression = continueFromAns(input, session.ans);
                const value = evaluate(expression, session);
                const result = formatNumber(value);
                entries = [
                    ...entries,
                    { expression: describeWithAns(expression, session.ans), result },
                ].slice(-MAX_ENTRIES);
                session.ans = value;
                setText(display, result);
                render();
            } catch (error) {
                // Die Eingabe bleibt stehen, damit sie korrigiert werden kann.
                showStatus(toUserMessage(error));
            }
        },
    };
}

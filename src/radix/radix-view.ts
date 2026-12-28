import { rational } from '../core/exact/rational.ts';
import { readAnswer, toValue, type Answer } from '../core/radix/answer.ts';
import type { InputBase } from '../core/radix/bases.ts';
import { createEntry, titleOf, type Entry, type Request } from '../core/radix/entry.ts';
import { evaluateRadix, roundedInWord, type RadixResult } from '../core/radix/evaluate.ts';
import {
    formatInBase,
    patternOf,
    toggleBit,
    writeSource,
    type BitPattern,
} from '../core/radix/inspect.ts';
import { describeResult, type Notice } from '../core/radix/notice.ts';
import { abbreviate } from '../core/radix/positional.ts';
import { toPattern, wrap, type WordFormat } from '../core/radix/word.ts';
import { requireElement, setFlag } from '../ui/dom.ts';
import { keepFocus } from '../ui/focus.ts';
import {
    createReportMessage,
    createTabbedReport,
    remember,
    renderExamples,
    toneOf,
    type MessageTone,
} from '../ui/report.ts';
import { focusField, insertText, replaceText } from '../ui/text-field.ts';
import type { View, ViewContext } from '../views/view.ts';
import { createFloatPanel } from './float-panel.ts';
import { createRadixKeys } from './keys.ts';
import { createNumberPanel, type Shown } from './number-panel.ts';
import { renderConversion } from './steps-panel.ts';

type TabName = 'float' | 'number' | 'steps';
type Word = Omit<BitPattern, 'bits'>;

/** Gerundetes Ergebnis im Eingabefeld; es ist genauer bekannt, als es dort steht. */
interface Settled {
    readonly source: string;
    readonly answer: Answer;
    /** Die Rechnung dazu, solange sie noch nicht mit `=` bestätigt ist */
    readonly entry: Entry | null;
}

/** ANS, das nur so lange gilt, bis ein Modus ein neues Ergebnis hat */
interface DatedAns {
    readonly ans: Answer;
    readonly resultCount: number;
}

const UNBOUNDED: WordFormat = { width: null, isSigned: true };

/** Zeichen des Tastenfelds, die es bei Ganzzahlen und Brüchen in keiner Basis gibt */
const UNREADABLE_KEYS: ReadonlySet<string> = new Set(['log(', 'ln(', 'π']);
const HEX_PREFIX = /(?:^|[^\da-z.])0x$/i;
/**
 * Buchstaben, die nur in einer Hexadezimalzahl vorkommen, und was dafür vor ihnen stehen muss. Gleich
 * nach dem Präfix bleibt `x` frei: Eine Taste, die sich selbst sperrt, verlöre den Fokus.
 */
const HEX_CONTEXTS: Readonly<Record<string, RegExp>> = {
    x: /(?:^|[^\da-z.])0x?$/i,
    e: /(?:^|[^\da-z.])0x[\da-f]*$/i,
};

/** Einstieg für den leeren Zustand: je ein typischer Fall */
const EXAMPLES: readonly (Request & { readonly note: string; readonly tab: TabName })[] = [
    {
        source: '0xF0 OR 0b1010',
        base: 'DEC',
        format: UNBOUNDED,
        note: 'Basen mischen',
        tab: 'number',
    },
    {
        source: '-42',
        base: 'DEC',
        format: { width: 8, isSigned: true },
        note: 'Zweierkomplement',
        tab: 'steps',
    },
    {
        source: '127 + 1',
        base: 'DEC',
        format: { width: 8, isSigned: true },
        note: 'Überlauf in 8 Bit',
        tab: 'number',
    },
    { source: '0.1', base: 'DEC', format: UNBOUNDED, note: 'als Gleitkommazahl', tab: 'float' },
];

export function createRadixView({ display, submenu, session }: ViewContext): View {
    const root = requireElement('#view2', HTMLElement);
    let base: InputBase = 'DEC';
    let format = UNBOUNDED;
    let history: readonly Entry[] = [];
    let current: RadixResult | null = null;
    /**
     * Wort, dessen Bits gerade umgeschaltet werden. Ohne feste Breite richtete es sich sonst nach
     * jedem neuen Wert: Das Bit verschwände samt Fokus, und zweimal Umschalten höbe sich nicht auf.
     */
    let editedWord: Word | null = null;
    let settled: Settled | null = null;
    /** ANS einer Zeile aus dem Verlauf; es gilt nur, bis sich die Eingabe ändert. */
    let recalled: DatedAns | null = null;
    /** Letztes eigenes Ergebnis; die anderen Modi kennen ein gerundetes nur als Gleitkommazahl oder gar nicht. */
    let latest: DatedAns | null = null;

    const message = createReportMessage('status', { 'data-base-status': true });
    const announce = (text: string, tone: MessageTone = 'info'): void => {
        message.show(text, tone);
        setFlag(display, 'aria-invalid', tone === 'error');
    };

    // --- Rechnen ---

    /** ANS für eine Eingabe. Es zu lesen kann dauern, deshalb nur, wo es vorkommt. */
    const ansFor = (source: string): Answer | null => {
        if (!/ans/i.test(source)) return null;
        const dated = recalled ?? latest;
        return dated?.resultCount === session.resultCount ? dated.ans : readAnswer(session.ans);
    };
    /** Das gerundete Ergebnis, falls es noch im Feld steht */
    const settledHere = (): Settled | null => (settled?.source === display.value ? settled : null);

    const compute = (source: string): RadixResult | null => {
        const answer = settledHere()?.answer;
        if (answer !== undefined) {
            if (format.width !== null) throw roundedInWord('Das Ergebnis', format.width);
            return { ...answer, text: source, overflow: null, notes: [] };
        }
        return evaluateRadix(source, { base, format, ans: ansFor(source) });
    };
    const describe = (result: RadixResult): Notice =>
        settledHere() !== null
            ? { text: 'Das Ergebnis ist gerundet.', tone: 'info', isLasting: true }
            : describeResult(result, format, recalled?.ans);

    /** Rechnet die Eingabezeile. Unfertiges ist beim Tippen noch kein Fehler. */
    const evaluate = (isTyping: boolean): Notice | null => {
        current = null;
        if (recalled?.resultCount !== session.resultCount) recalled = null;
        try {
            current = compute(display.value);
            const notice = current === null ? null : describe(current);
            announce(notice?.text ?? '', notice?.tone);
            return notice;
        } catch (error) {
            announce(session.explain(error), toneOf(error, isTyping));
            return null;
        }
    };

    // --- Ausgabe ---

    const patternFor = ({ value, error }: Answer): BitPattern | null => {
        // Von einer gerundeten Zahl stehen die letzten Bits nicht fest.
        if (error !== null) return null;
        if (editedWord === null || value.d !== 1n) return patternOf(value, format);
        return { ...editedWord, bits: toPattern(value.n, editedWord.width) };
    };
    const shown = (): Shown | null =>
        current === null ? null : { answer: current, format, pattern: patternFor(current) };

    const report = createTabbedReport<TabName>(
        'radix',
        'Zahl, Gleitkommadarstellung und Rechenweg',
        [
            { name: 'number', label: 'Zahl' },
            { name: 'float', label: 'IEEE 754' },
            { name: 'steps', label: 'Rechenweg' },
        ],
        () => {
            renderPanel();
        },
    );
    const { panels } = report;
    const floatPanel = createFloatPanel(panels.float);
    const examples = renderExamples(
        'Gib eine Zahl oder einen Ausdruck ein:',
        EXAMPLES.map(({ note, tab, ...request }) => ({
            source: request.source,
            note,
            onChoose: () => {
                keepFocus(
                    () => {
                        if (tab === 'float') floatPanel.chooseEncoding();
                        restore(request);
                        report.select(tab);
                        focusField(display);
                    },
                    () => report.tabs[tab],
                );
            },
        })),
    );
    const numberPanel = createNumberPanel(panels.number, examples, {
        onBase: (next) => {
            changeBase(next);
        },
        onToggle: (bit) => {
            const pattern = shown()?.pattern;
            if (pattern == null) return;
            const value = rational(wrap(toggleBit(pattern, bit), format));
            numberPanel.keepScroll(() => {
                writeField(formatInBase(value, base, format), pattern);
            });
        },
    });

    const renderers: Readonly<Record<TabName, () => void>> = {
        number: () => {
            numberPanel.show(shown(), base, display.value.trim() === '');
        },
        float: () => {
            floatPanel.show(current);
        },
        steps: () => {
            panels.steps.replaceChildren(...renderConversion(shown(), base));
        },
    };
    /** Baut nur den offenen Reiter auf; ein langer Rechenweg bremste sonst jeden Tastendruck. */
    const renderPanel = (): void => {
        renderers[report.selected()]();
    };

    const showHistory = (): void => {
        numberPanel.showHistory(
            history.map((entry) => ({
                title: titleOf(entry),
                result: abbreviate(entry.result),
                onChoose: () => {
                    restore(entry, entry.ans);
                },
            })),
        );
    };

    /** Rechnet live nach und zeigt das Ergebnis; `word` hält beim Umschalten das Bitfeld fest. */
    const update = (word: Word | null = null): void => {
        editedWord = word;
        evaluate(true);
        renderPanel();
        keys.show(base, format);
    };

    // --- Eingaben ---

    /** Schreibt ohne den Fokus zu versetzen; sonst öffnet sich auf Telefonen die Tastatur. */
    const writeField = (source: string, word: Word | null = null): void => {
        replaceText(display, source);
        update(word);
    };
    /** Übernimmt ein Ergebnis in das Feld, in dem ein gerundetes seine Genauigkeit behält. */
    const adopt = ({ value, error }: Answer, entry: Entry | null = null): void => {
        const answer = { value, error };
        const source = writeSource(answer, base, format);
        settled = error === null ? null : { source, answer, entry };
        recalled = null;
        writeField(source);
    };
    /** Zeile im Verlauf zum Ergebnis im Feld; ist es schon bestätigt, gibt es keine neue. */
    const openEntry = (result: Answer): Entry | null => {
        const kept = settledHere();
        if (kept !== null) return kept.entry;
        const source = display.value.trim();
        return createEntry({ source, base, format }, ansFor(source), result);
    };
    const restore = (request: Request, ans: Answer | null = null): void => {
        ({ base, format } = request);
        settled = null;
        recalled = ans === null ? null : { ans, resultCount: session.resultCount };
        writeField(request.source);
    };
    const changeBase = (next: InputBase): void => {
        // Ein gerundetes Ergebnis steht auch in einer Breite im Feld, in die es nicht passt.
        const result = settledHere()?.answer ?? current;
        const isRounded = result !== null && result.error !== null;
        const entry = isRounded ? openEntry(result) : null;
        base = next;
        if (result === null) update();
        else adopt(result, entry);
    };
    const changeFormat = (next: WordFormat): void => {
        format = next;
        update();
    };
    const keys = createRadixKeys({
        onWidth: (width) => {
            changeFormat({ ...format, width });
        },
        onSign: () => {
            changeFormat({ ...format, isSigned: !format.isSigned });
        },
        onInsert: (text) => {
            insertText(display, text);
        },
    });

    /** Taste `=`: hält das Ergebnis im Verlauf und als ANS fest. */
    const execute = (): void => {
        const notice = evaluate(false);
        if (current === null) return;
        const result = current;
        const entry = openEntry(result);
        if (entry !== null) history = remember(history, entry);
        session.storeNumber(toValue(result));
        latest = { ans: result, resultCount: session.resultCount };
        showHistory();
        adopt(result);
        if (notice?.isLasting === true) announce(notice.text, notice.tone);
    };

    requireElement('#view2 > [role="status"]', HTMLElement).before(
        report.tablist,
        ...Object.values(panels),
        // Über den Reitern schöbe jede Meldung das Bitfeld weg; hier steht sie an der Eingabezeile.
        message.element,
    );
    display.addEventListener('input', () => {
        if (root.hidden) return;
        settled = null;
        recalled = null;
        update();
    });
    renderPanel();

    return {
        field: () => display,
        // Die Eulersche Zahl und eine Variable gibt es hier nicht, wohl aber 1E zur Basis 16 und 0x1E.
        accepts: (value) => {
            const context = HEX_CONTEXTS[value];
            if (context === undefined) return !UNREADABLE_KEYS.has(value);
            const isDigit = value === 'e' && base === 'HEX';
            return isDigit || context.test(display.value.slice(0, display.selectionStart));
        },
        // Das Präfix steht schon da.
        handleKey: (value) =>
            value === 'x' && HEX_PREFIX.test(display.value.slice(0, display.selectionStart)),
        // Wie in Programmiersprachen steht `^` hier für XOR.
        translateKey: (value) => (value === '^' ? '**' : value),
        activate: () => {
            submenu.replaceChildren(...keys.elements);
            submenu.classList.add('is-stacked');
            submenu.hidden = false;
            update();
        },
        execute,
        clear: () => {
            update();
        },
        reset: () => {
            base = 'DEC';
            format = UNBOUNDED;
            history = [];
            settled = null;
            recalled = null;
            latest = null;
            floatPanel.reset();
            showHistory();
            report.select('number');
            update();
        },
    };
}

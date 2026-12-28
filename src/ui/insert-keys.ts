import { button } from './dom.ts';

/** Taste, die Text einfügt; hinter einem Doppelpunkt nennt ihr Hinweis nur noch die Schreibweise. */
export type Insertion = readonly [label: string, value: string, title: string];

/** Tasten für Zeichen und Funktionen, die auf dem Tastenfeld fehlen: `data-plot-insert="sin("` */
export const createInsertKeys = (
    prefix: string,
    insertions: readonly Insertion[],
    onInsert: (value: string) => void,
): HTMLButtonElement[] =>
    insertions.map(([label, value, title]) =>
        button(
            label,
            () => {
                onInsert(value);
            },
            {
                title,
                'aria-label': `${title.replace(/:.*/, '')}: ${label}`,
                [`data-${prefix}-insert`]: value.trim(),
            },
        ),
    );

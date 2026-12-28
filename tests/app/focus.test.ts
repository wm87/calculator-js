import { beforeEach, describe, expect, it, vi } from 'vitest';
import { button, h } from '../../src/ui/dom.ts';
import { keepFocus } from '../../src/ui/focus.ts';

const noop = (): void => undefined;

describe('keepFocus', () => {
    let list: HTMLElement;
    let outside: HTMLButtonElement;
    const fill = (): void => {
        list.replaceChildren(button('eins', noop), button('zwei', noop));
    };
    const entry = (index: number): HTMLElement => list.children[index] as HTMLElement;

    beforeEach(() => {
        list = h('div', {});
        outside = button('außen', noop);
        fill();
        document.body.replaceChildren(outside, list);
    });

    it('gibt den Fokus an den Nachfolger eines ersetzten Elements weiter', () => {
        entry(1).focus();
        keepFocus(fill, () => entry(1));
        expect(document.activeElement).toBe(entry(1));
    });

    it('gibt ihn einem Element zurück, das nur seinen Platz wechselt', () => {
        const moved = entry(0);
        moved.focus();
        keepFocus(
            () => {
                list.replaceChildren(entry(1), moved);
            },
            () => outside,
        );
        expect(document.activeElement).toBe(moved);
    });

    it('holt ihn auch aus einem verborgenen Bereich', () => {
        entry(0).focus();
        keepFocus(
            () => {
                list.hidden = true;
            },
            () => outside,
        );
        expect(document.activeElement).toBe(outside);
    });

    it.each([true, false])('zeigt den Ring nur, wenn er vorher zu sehen war: %s', (isRinged) => {
        const moved = entry(0);
        moved.focus();
        vi.spyOn(moved, 'matches').mockImplementation((selector) => {
            expect(selector).toBe(':focus-visible');
            return isRinged;
        });
        for (const [target, change] of [
            // Eine Taste, die nur neu eingefügt wird, und der Nachfolger einer verschwundenen
            [
                moved,
                () => {
                    list.replaceChildren(moved);
                },
            ],
            [
                outside,
                () => {
                    list.replaceChildren();
                },
            ],
        ] as const) {
            const focus = vi.spyOn(target, 'focus');
            keepFocus(change, () => outside);
            expect(focus).toHaveBeenCalledExactlyOnceWith({
                preventScroll: true,
                focusVisible: isRinged,
            });
        }
    });

    it('stiehlt ihn niemandem', () => {
        outside.focus();
        keepFocus(fill, () => entry(0));
        expect(document.activeElement).toBe(outside);
        outside.blur();
        keepFocus(fill, () => entry(0));
        expect(document.activeElement).toBe(document.body);
    });

    it('achtet ein Ziel, das die Änderung selbst gewählt hat', () => {
        entry(0).focus();
        const change = (): void => {
            fill();
            outside.focus();
        };
        keepFocus(change, () => entry(0));
        expect(document.activeElement).toBe(outside);
    });
});

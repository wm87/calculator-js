/** Ersetzte oder verborgene Elemente geben den Fokus an die Seite ab. */
const isGone = (element: Element): boolean =>
    !element.isConnected || element.closest('[hidden]') !== null;

/**
 * Ändert die Oberfläche und setzt den Fokus auf `next`, falls die Änderung ihn verschluckt hat.
 * Sonst finge die Tabulatortaste nach jedem neu aufgebauten Verlauf wieder am Seitenanfang an. Ein
 * Element, das nur seinen Platz gewechselt hat, bekommt ihn zurück. Lag er woanders, bleibt er dort.
 * Der Ring für die Bedienung mit der Tastatur erscheint nur, wenn er vorher schon zu sehen war.
 */
export function keepFocus(change: () => void, next: () => HTMLElement | null | undefined): void {
    // Den Fokus hat immer ein Element, das ihn auch annehmen kann.
    const focused = document.activeElement as (Element & HTMLOrSVGElement) | null;
    const focusVisible = focused?.matches(':focus-visible') ?? false;
    change();
    if (focused === null || focused === document.body) return;
    const { activeElement } = document;
    // `change` kann selbst schon ein passendes Ziel gewählt haben.
    const isPlaced = activeElement !== null && activeElement !== document.body;
    if (isPlaced && !isGone(activeElement)) return;
    (isGone(focused) ? next() : focused)?.focus({ preventScroll: true, focusVisible });
}

export type TextField = HTMLInputElement | HTMLTextAreaElement;

/** Auf Telefonen öffnete der Fokus die Bildschirmtastatur und verdeckte das Tastenfeld. */
export const hasTouchKeyboard = (): boolean => window.matchMedia('(pointer: coarse)').matches;

export function focusField(field: TextField, options?: FocusOptions): void {
    if (!hasTouchKeyboard()) field.focus(options);
}

/**
 * Schreibt wie die Tastatur, damit Strg+Z auch Eingaben vom Tastenfeld zurücknimmt. `setRangeText`
 * und `value` gehen am Verlauf des Browsers vorbei, dessen Schritte danach an falschen Stellen
 * eingriffen. Das `input`-Ereignis löst der Browser dabei selbst aus.
 */
function typeRange(field: TextField, text: string, start: number, end: number): boolean {
    // jsdom kennt den Befehl nicht, und ohne Fokus träfe er ein anderes Feld.
    if (document.activeElement !== field || !('execCommand' in document)) return false;
    if (text === '' && start === end) return false;
    field.setSelectionRange(start, end);
    // Für den Verlauf des Browsers gibt es keinen Ersatz; alle Browser unterstützen den Befehl.
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    return document.execCommand(text === '' ? 'delete' : 'insertText', false, text);
}

function replaceRange(field: TextField, text: string, start: number, end: number): void {
    focusField(field);
    if (typeRange(field, text, start, end)) return;
    field.setRangeText(text, start, end, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
}

export function setText(field: TextField, text: string): void {
    replaceRange(field, text, 0, field.value.length);
}

/**
 * Setzt mehrere Felder so zurück, dass Strg+Z jedes wiederherstellt. Felder, die schon stimmen,
 * bekommen keinen Schritt im Verlauf. Das letzte behält den Fokus.
 */
export function setTexts(texts: readonly (readonly [field: TextField, text: string])[]): void {
    for (const [field, text] of texts) {
        if (field.value !== text) setText(field, text);
    }
    const last = texts.at(-1);
    if (last !== undefined) focusField(last[0]);
}

/**
 * Beginnt in einem Feld von vorn: Strg+Z holt nichts zurück, was vorher darin stand, auch wenn der
 * Text gleich bleibt. Der Browser vergisst seine Schritte nur, wenn das Feld einmal aus dem Dokument
 * verschwindet.
 */
export function startAfresh(field: TextField, text: string): void {
    const hadFocus = document.activeElement === field;
    field.value = text;
    const place = document.createTextNode('');
    field.replaceWith(place);
    place.replaceWith(field);
    if (hadFocus) field.focus({ preventScroll: true });
}

/**
 * Ersetzt den Text ohne Schritt für Strg+Z, etwa durch ein Beispiel. Frühere Schritte des Browsers
 * gehören zum alten Text und griffen im neuen an falschen Stellen ein.
 */
export function replaceText(field: TextField, text: string): void {
    if (field.value !== text) startAfresh(field, text);
}

export function insertText(field: TextField, text: string): void {
    const end = field.value.length;
    replaceRange(field, text, field.selectionStart ?? end, field.selectionEnd ?? end);
}

export function deleteBackward(field: TextField): void {
    const end = field.selectionEnd ?? field.value.length;
    const start = field.selectionStart ?? end;
    replaceRange(field, '', start === end ? Math.max(0, start - 1) : start, end);
}

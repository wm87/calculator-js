export type TextField = HTMLInputElement | HTMLTextAreaElement;

function replaceRange(field: TextField, text: string, start: number, end: number): void {
    field.setRangeText(text, start, end, 'end');
    field.focus();
    field.dispatchEvent(new Event('input', { bubbles: true }));
}

export function setText(field: TextField, text: string): void {
    replaceRange(field, text, 0, field.value.length);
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

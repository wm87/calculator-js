import { readFileSync } from 'node:fs';
import { vi } from 'vitest';
import { startApp } from '../../src/app.ts';

const page = readFileSync('index.html', 'utf8');

export const environment = {
    prefersReducedMotion: false,
    downloads: [] as { readonly name: string; readonly blob: Blob }[],
};

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- wie querySelector
export function query<T extends HTMLElement = HTMLElement>(selector: string): T {
    const element = document.querySelector<T>(selector);
    if (element === null) throw new Error(`Nicht gefunden: ${selector}`);
    return element;
}

export const display = (): HTMLTextAreaElement => query('#display');
export const text = (selector: string): string => query(selector).textContent;

export function click(selector: string): void {
    query(selector).click();
}

export function openTab(label: string): void {
    [...document.querySelectorAll<HTMLElement>('.keypad [role=tab]')]
        .find((element) => element.textContent.trim() === label)
        ?.click();
}

export function type(value: string, selector = '#display'): void {
    const field = query<HTMLInputElement>(selector);
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Meldet, ob das Tastaturereignis verarbeitet und damit unterdrückt wurde. */
export function press(element: HTMLElement, key: string): boolean {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    return event.defaultPrevented;
}

export function pressKeys(...values: readonly string[]): void {
    for (const value of values) click(value === '=' ? '#execute' : `.btn[data-value="${value}"]`);
}

/** Lädt die echte Seite in jsdom und startet die App mit nachgebildeter Browserumgebung. */
export function mountApp(address = ''): void {
    vi.useFakeTimers();
    localStorage.clear();
    history.replaceState(null, '', '/');
    environment.prefersReducedMotion = false;
    environment.downloads.length = 0;
    vi.stubGlobal('matchMedia', () => ({
        get matches() {
            return environment.prefersReducedMotion;
        },
    }));

    let blob = new Blob();
    URL.createObjectURL = (source) => {
        blob = source as Blob;
        return 'blob:test';
    };
    URL.revokeObjectURL = () => undefined;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
    ) {
        environment.downloads.push({ name: this.download, blob });
    });

    const parsed = new DOMParser().parseFromString(page, 'text/html');
    parsed.querySelectorAll('script').forEach((script) => {
        script.remove();
    });
    document.head.replaceChildren(...parsed.head.childNodes);
    document.body.replaceChildren(...parsed.body.childNodes);
    if (address !== '') history.replaceState(null, '', address);
    startApp();
}

export function unmountApp(): void {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
}

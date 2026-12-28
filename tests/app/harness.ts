import { readFileSync } from 'node:fs';
import { vi } from 'vitest';
import { startApp } from '../../src/app.ts';

const page = readFileSync('index.html', 'utf8');

export const environment = {
    prefersReducedMotion: false,
    downloads: [] as { readonly name: string; readonly blob: Blob }[],
};

/** Lauscher am Fenster. Die App gibt sie nie ab, denn sie lebt so lange wie die Seite. */
const windowListeners: (readonly [string, EventListenerOrEventListenerObject])[] = [];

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
export function press(
    element: HTMLElement,
    key: string,
    modifiers: KeyboardEventInit = {},
): boolean {
    const init = { ...modifiers, key, bubbles: true };
    const event = new KeyboardEvent('keydown', { ...init, cancelable: true });
    element.dispatchEvent(event);
    element.dispatchEvent(new KeyboardEvent('keyup', init));
    return event.defaultPrevented;
}

/** Ändert den Zusatz der Adresse, als käme er aus dem Verlauf oder von einem Link. */
export function visit(hash: string): void {
    history.replaceState(null, '', `/${hash}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
}

export function pressKeys(...values: readonly string[]): void {
    for (const value of values) click(value === '=' ? '#execute' : `.btn[data-value="${value}"]`);
}

/**
 * Lädt die echte Seite in jsdom und startet die App mit nachgebildeter Browserumgebung. Ein
 * gespeichertes Theme trägt sonst das Skript im Kopf der Seite ein; hier geschieht das von Hand.
 */
export function mountApp(address = '', { theme = 'dark' } = {}): void {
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
    const listen = window.addEventListener.bind(window);
    vi.spyOn(window, 'addEventListener').mockImplementation(
        (type: string, listener: EventListenerOrEventListenerObject) => {
            windowListeners.push([type, listener]);
            listen(type, listener);
        },
    );
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
    ) {
        environment.downloads.push({ name: this.download, blob });
    });

    const parsed = new DOMParser().parseFromString(page, 'text/html');
    parsed.querySelectorAll('script').forEach((script) => {
        script.remove();
    });
    document.documentElement.dataset['theme'] = theme;
    document.head.replaceChildren(...parsed.head.childNodes);
    document.body.replaceChildren(...parsed.body.childNodes);
    if (address !== '') history.replaceState(null, '', address);
    startApp();
}

export function unmountApp(): void {
    for (const listener of windowListeners.splice(0)) window.removeEventListener(...listener);
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
}

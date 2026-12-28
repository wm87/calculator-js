import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { click, mountApp, query, unmountApp } from './harness.ts';

const parsePage = (): Document =>
    new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html');
const page = parsePage();
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

describe('Seite', () => {
    it('hat eine Überschrift, die auch nach dem Startbildschirm bleibt', () => {
        const headings = page.querySelectorAll('h1');
        expect(headings).toHaveLength(1);
        expect(headings[0]?.closest('header')).not.toBeNull();
    });

    it('ist deutsch betitelt und kennzeichnet englische Texte', () => {
        expect(page.documentElement.lang).toBe('de');
        const title = page.querySelector('meta[property="og:title"]')?.getAttribute('content');
        expect(page.title).toBe(title);
        for (const selector of ['.brand-model', '.boot-badge', '.boot-title']) {
            expect(page.querySelector(selector)?.getAttribute('lang'), selector).toBe('en');
        }
    });

    it('hat Symbole für Browser ohne SVG und für den Startbildschirm von iPhones', () => {
        const icons = page.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]');
        const sizes = Array.from(icons, (icon) => {
            const file = readFileSync(`public${icon.getAttribute('href') ?? ''}`);
            // Breite und Höhe stehen in einer PNG-Datei immer an derselben Stelle.
            const isPng = file.subarray(1, 4).toString() === 'PNG';
            return isPng ? `${file.readUInt32BE(16)}x${file.readUInt32BE(20)}` : 'any';
        });
        expect(sizes).toEqual(['32x32', 'any', '180x180']);
        expect(Array.from(icons, (icon) => icon.getAttribute('sizes'))).toEqual([
            '32x32',
            'any',
            null,
        ]);
    });

    it('sagt ohne JavaScript und nach einem Ladefehler, warum die Tasten nichts tun', () => {
        const [withoutScript, failure] = page.querySelectorAll('#view0 .boot-notice');
        expect(withoutScript?.parentElement?.tagName).toBe('NOSCRIPT');
        expect(withoutScript?.textContent).toContain('JavaScript');
        expect(failure?.textContent).toContain('Verbindung');
    });

    it('nennt überall dieselbe Version', () => {
        const { name, version } = readJson('package.json') as { name: string; version: string };
        const [major = '', minor = ''] = version.split('.');
        expect(page.querySelector('.boot-meta')?.textContent).toBe(
            `FX-007 // REV ${major}.${minor}`,
        );
        expect(readJson('package-lock.json')).toMatchObject({
            name,
            version,
            packages: { '': { name, version } },
        });
    });
});

describe('Gespeichertes Theme', () => {
    afterEach(unmountApp);

    /** Führt das Skript im Kopf der Seite aus, wie der Browser vor dem ersten Bild. */
    function startPage(storage: () => Storage): Document {
        const document = parsePage();
        const source = document.querySelector('head > script')?.textContent ?? '';
        const context = Object.defineProperty({ document }, 'localStorage', { get: storage });
        runInNewContext(source, context);
        return document;
    }
    const colorOf = (document: Document): string | undefined =>
        document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content;

    it('gilt schon vor dem Start der App, mit denselben Namen und Farben wie danach', () => {
        for (const expected of ['light', 'dark']) {
            mountApp();
            click('#theme-toggle');
            if (expected === 'dark') click('#theme-toggle');
            const started = startPage(() => localStorage);
            expect(started.documentElement.dataset['theme']).toBe(expected);
            expect(colorOf(started)).toBe(colorOf(document));
            unmountApp();
        }
    });

    it('bleibt dunkel, wenn der Speicher gesperrt ist', () => {
        const started = startPage(() => {
            throw new DOMException('gesperrt', 'SecurityError');
        });
        expect(started.documentElement.dataset['theme']).toBe('dark');
    });

    it('übernimmt die App vom Skript im Kopf der Seite', () => {
        mountApp('', { theme: 'light' });
        expect(query('#theme-toggle').getAttribute('aria-pressed')).toBe('true');
        click('#theme-toggle');
        expect(document.documentElement.dataset['theme']).toBe('dark');
    });
});

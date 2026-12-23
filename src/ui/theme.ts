import { requireElement } from './dom.ts';

type Theme = 'dark' | 'light';

const STORAGE_KEY = 'casio-fx-007-theme';
const BROWSER_COLORS: Readonly<Record<Theme, string>> = { dark: '#1d232d', light: '#eef2f7' };

function readStoredTheme(): Theme {
    try {
        return localStorage.getItem(STORAGE_KEY) === 'light' ? 'light' : 'dark';
    } catch {
        return 'dark'; // Speicher kann durch Datenschutzeinstellungen gesperrt sein.
    }
}

function storeTheme(theme: Theme): void {
    try {
        localStorage.setItem(STORAGE_KEY, theme);
    } catch {
        // Ohne Speicher gilt die Auswahl nur für diese Sitzung.
    }
}

export function setupTheme(): void {
    const toggle = requireElement('#theme-toggle', HTMLButtonElement);
    const browserColor = requireElement('meta[name="theme-color"]', HTMLMetaElement);
    let theme = readStoredTheme();

    const apply = (): void => {
        document.documentElement.dataset['theme'] = theme;
        toggle.setAttribute('aria-pressed', String(theme === 'light'));
        browserColor.content = BROWSER_COLORS[theme];
        // Graphen zeichnen auf ein Canvas und müssen ihre Farben selbst neu lesen.
        document.dispatchEvent(new Event('themechange'));
    };

    toggle.addEventListener('click', () => {
        theme = theme === 'dark' ? 'light' : 'dark';
        storeTheme(theme);
        apply();
    });
    apply();
}

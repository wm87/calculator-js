import { requireElement, setFlag } from './dom.ts';

type Theme = 'dark' | 'light';

const STORAGE_KEY = 'casio-fx-007-theme';
const BROWSER_COLORS: Readonly<Record<Theme, string>> = { dark: '#1d232d', light: '#eef2f7' };

function storeTheme(theme: Theme): void {
    try {
        localStorage.setItem(STORAGE_KEY, theme);
    } catch {
        // Datenschutzeinstellungen können den Speicher sperren; dann gilt sie nur für diese Sitzung.
    }
}

export function setupTheme(): void {
    const toggle = requireElement('#theme-toggle', HTMLButtonElement);
    const browserColor = requireElement('meta[name="theme-color"]', HTMLMetaElement);
    const { dataset } = document.documentElement;
    // Die gespeicherte Auswahl trägt schon das Skript im Kopf von index.html ein, vor dem ersten Bild.
    let theme: Theme = dataset['theme'] === 'light' ? 'light' : 'dark';

    const show = (shown: Theme): void => {
        dataset['theme'] = shown;
        browserColor.content = BROWSER_COLORS[shown];
        // Graphen zeichnen auf ein Canvas und müssen ihre Farben selbst neu lesen.
        document.dispatchEvent(new Event('themechange'));
    };
    const apply = (): void => {
        setFlag(toggle, 'aria-pressed', theme === 'light');
        show(theme);
    };

    toggle.addEventListener('click', () => {
        theme = theme === 'dark' ? 'light' : 'dark';
        storeTheme(theme);
        apply();
    });
    // Browser drucken keine Flächen; helle Linien und Graphen verschwänden auf dem Papier.
    window.addEventListener('beforeprint', () => {
        show('light');
    });
    window.addEventListener('afterprint', () => {
        show(theme);
    });
    apply();
}

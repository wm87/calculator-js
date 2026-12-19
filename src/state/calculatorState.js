const STORAGE_KEYS = {
    theme: 'casio_fx_007_theme',
    power: 'casio_fx_007_power',
};

function readStorage(key, fallback) {
    try {
        return window.localStorage.getItem(key) ?? fallback;
    } catch {
        return fallback;
    }
}

function writeStorage(key, value) {
    try {
        window.localStorage.setItem(key, value);
    } catch {
        // Storage kann im Privacy-Modus blockiert sein
    }
}

class CalculatorState extends EventTarget {
    constructor() {
        super();
        const prefersLight =
            typeof window !== 'undefined' &&
            window.matchMedia?.('(prefers-color-scheme: light)').matches;

        this.theme = readStorage(STORAGE_KEYS.theme, prefersLight ? 'light' : 'dark');
        this.isOn = readStorage(STORAGE_KEYS.power, '1') !== '0';
        this.activeView = 'view0';
    }

    setTheme(nextTheme, persist = true) {
        this.theme = nextTheme === 'light' ? 'light' : 'dark';
        if (persist) writeStorage(STORAGE_KEYS.theme, this.theme);
        this.dispatchEvent(new CustomEvent('themechange', { detail: { theme: this.theme } }));
    }

    toggleTheme() {
        this.setTheme(this.theme === 'dark' ? 'light' : 'dark', true);
    }

    setPower(nextPower, persist = true) {
        this.isOn = Boolean(nextPower);
        if (persist) writeStorage(STORAGE_KEYS.power, this.isOn ? '1' : '0');
        this.dispatchEvent(new CustomEvent('powerchange', { detail: { isOn: this.isOn } }));
    }

    togglePower() {
        this.setPower(!this.isOn, true);
    }

    setView(viewId) {
        if (!viewId || this.activeView === viewId) return;
        this.activeView = viewId;
        this.dispatchEvent(new CustomEvent('viewchange', { detail: { viewId } }));
    }
}

export const calculatorState = new CalculatorState();

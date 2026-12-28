import { defineConfig, devices } from '@playwright/test';

// Für einen belegten Port, z. B. E2E_PORT=4190. Zwei Läufe zugleich brauchen auch zwei Ordner: Vite
// startet je Projekt nur einen Server.
const PORT = Number(process.env['E2E_PORT'] ?? 4183);
const isCI = process.env['CI'] !== undefined;
// Erlaubt lokal einen installierten Browser, z. B. PLAYWRIGHT_CHANNEL=msedge.
const channel = process.env['PLAYWRIGHT_CHANNEL'];
const browser = channel === undefined ? {} : { channel };

export default defineConfig({
    testDir: 'e2e',
    fullyParallel: true,
    forbidOnly: isCI,
    retries: isCI ? 1 : 0,
    reporter: isCI ? [['github'], ['html', { open: 'never' }]] : 'list',
    use: {
        baseURL: `http://localhost:${PORT}`,
        contextOptions: { reducedMotion: 'reduce' },
        trace: 'retain-on-failure',
    },
    projects: [
        { name: 'desktop', use: { ...devices['Desktop Chrome'], ...browser } },
        { name: 'mobile', use: { ...devices['Pixel 7'], ...browser } },
    ],
    // Geprüft wird der Produktionsbuild einschließlich Content-Security-Policy. In der CI liegt er
    // schon in dist/: Alle Teile prüfen denselben, und genau der wird veröffentlicht.
    webServer: {
        command: `${isCI ? '' : 'npm run build && '}npm run preview -- --port ${PORT} --strictPort`,
        port: PORT,
        reuseExistingServer: false,
        // Bauen und Starten dauern auf ausgelasteten Rechnern länger als die üblichen 60 s.
        timeout: 300_000,
    },
});

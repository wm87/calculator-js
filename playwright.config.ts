import { defineConfig, devices } from '@playwright/test';

const PORT = 4183;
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
    // Geprüft wird der Produktionsbuild einschließlich Content-Security-Policy.
    webServer: {
        command: `npm run build && npm run preview -- --port ${PORT} --strictPort`,
        port: PORT,
        reuseExistingServer: false,
    },
});

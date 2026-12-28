/** Meldet, wenn sich Größe oder Auflösung einer Zeichenfläche geändert haben kann. */
export function watchSize(canvases: readonly HTMLCanvasElement[], onChange: () => void): void {
    const observer = new ResizeObserver(onChange);
    for (const canvas of canvases) observer.observe(canvas);
    /** Zoomt der Browser oder wechselt der Bildschirm, bleibt die Größe in CSS-Pixeln oft gleich. */
    const watchResolution = (): void => {
        const query = window.matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
        const onResolution = (): void => {
            onChange();
            watchResolution();
        };
        query.addEventListener('change', onResolution, { once: true });
    };
    watchResolution();
}

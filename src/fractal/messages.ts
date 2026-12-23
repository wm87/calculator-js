import type { Scene, Size } from '../core/fractal.ts';

/** Auftrag an einen Worker: ein Block aufeinanderfolgender Bildzeilen. */
export interface RenderTask {
    readonly job: number;
    readonly scene: Scene;
    readonly size: Size;
    readonly rowStart: number;
    readonly rowEnd: number;
}

export interface RenderResult {
    readonly job: number;
    readonly rowStart: number;
    readonly values: Float32Array<ArrayBuffer>;
}

import type { FractalName } from '../core/fractal/kinds.ts';
import type { Component } from '../core/fractal/nucleus.ts';
import type { PointReport } from '../core/fractal/point.ts';
import type { FixedPoint, Reference, ReferenceRequest } from '../core/fractal/reference.ts';
import type { Region, Size } from '../core/fractal/region.ts';
import type { Scene, Tile } from '../core/fractal/scene.ts';

/** Aufträge an die Worker, jeweils mit dem Typ ihrer Antwort */
export interface Tasks {
    readonly orbit: { readonly input: ReferenceRequest; readonly output: Reference };
    readonly tile: { readonly input: TileTask; readonly output: Float64Array<ArrayBuffer> };
    readonly search: { readonly input: SearchTask; readonly output: Component | null };
    readonly point: { readonly input: PointTask; readonly output: PointReport };
}

export interface TileTask {
    readonly scene: Scene;
    readonly size: Size;
    readonly tile: Tile;
    /** Lage der Messpunkte innerhalb der Bildpunkte */
    readonly shift: { readonly x: number; readonly y: number };
    readonly limit: number;
    /** Referenz, die der Worker vorher erhalten hat, und der Bereich, in dem sie gelten soll */
    readonly reference: { readonly key: number; readonly reach: number } | null;
}

export interface SearchTask {
    readonly fractal: FractalName;
    readonly region: Region;
    readonly size: Size;
    readonly limit: number;
}

export interface PointTask {
    readonly fractal: FractalName;
    readonly point: FixedPoint;
    readonly seed: FixedPoint;
    readonly pixel: number;
    readonly limit: number;
}

export type TaskName = keyof Tasks;

export type TaskRequest = {
    readonly [Name in TaskName]: { readonly type: Name; readonly input: Tasks[Name]['input'] };
}[TaskName];

/** Referenzbahn mit dem Schlüssel, unter dem Oberfläche und Worker sie kennen */
export interface StoredReference {
    readonly key: number;
    readonly reference: Reference;
}

export type Request =
    | TaskRequest
    | (StoredReference & { readonly type: 'reference' })
    | { readonly type: 'forget'; readonly key: number };

/** `ready` meldet einmal, dass der Worker geladen ist. */
export type Reply =
    { readonly type: 'ready' } | { readonly type: 'result'; readonly result: unknown };

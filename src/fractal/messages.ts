import type { FractalName, Family } from '../core/fractal/kinds.ts';
import type { Component } from '../core/fractal/nucleus.ts';
import type { PointReport } from '../core/fractal/point.ts';
import type { FixedPoint, Reference, ReferenceRequest } from '../core/fractal/reference.ts';
import type { Size } from '../core/fractal/region.ts';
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
    /** Referenz, die jeder Worker vorher erhalten hat, und der Bereich, in dem sie gelten soll */
    readonly reference: { readonly key: number; readonly reach: number } | null;
}

export interface SearchTask {
    readonly family: Family;
    readonly centers: readonly FixedPoint[];
    readonly radius: number;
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

export type Request =
    | { readonly type: 'reference'; readonly key: number; readonly reference: Reference }
    | {
          readonly [Name in TaskName]: {
              readonly type: Name;
              readonly input: Tasks[Name]['input'];
          };
      }[TaskName];

/** So viele Referenzen halten Oberfläche und Worker gleichzeitig vor. */
export const MAX_REFERENCES = 4;

/**
 * Strichmuster für durchgezogene Kurven. Ohne Muster fasst Chart.js alle Punkte einer Pixelspalte zu
 * einem senkrechten Strich zusammen; steile Stücke werden dadurch auf scharfen Bildschirmen und im
 * gespeicherten Bild zur Treppe. Ein Strich ist hier länger als jede Linie im Bild.
 */
export const SOLID: readonly number[] = [1e6, 1e-3];

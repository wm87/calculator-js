/** (x + iy)^n für kleine n */
export function power(x: number, y: number, exponent: number): readonly [number, number] {
    let [re, im] = [1, 0];
    for (let count = 0; count < exponent; count += 1) [re, im] = [re * x - im * y, re * y + im * x];
    return [re, im];
}

/** ((z + δ)^d − z^d) / δ, ohne dass sich große Zahlen aufheben */
export function quotient(
    zx: number,
    zy: number,
    dx: number,
    dy: number,
    degree: number,
): readonly [number, number] {
    if (degree === 2) return [2 * zx + dx, 2 * zy + dy];
    let [re, im] = [0, 0];
    // Σ (z + δ)^k · z^(d−1−k)
    for (let k = 0; k < degree; k += 1) {
        const [ax, ay] = power(zx + dx, zy + dy, k);
        const [bx, by] = power(zx, zy, degree - 1 - k);
        [re, im] = [re + ax * bx - ay * by, im + ax * by + ay * bx];
    }
    return [re, im];
}

/** ((s + r)^d − s^d) / r: So stark vergrößert z ↦ z^d höchstens einen Fehler r neben |z| = s. */
export function growthOf(size: number, radius: number, degree: number): number {
    const outer = size + radius;
    if (degree === 2) return outer + size;
    if (degree === 3) return outer * (outer + size) + size * size;
    return (outer + size) * (outer * outer + size * size);
}

/** |a + b| − |a| ohne Auslöschung */
export function differenceOfAbsolutes(a: number, b: number): number {
    if (a >= 0) return a + b >= 0 ? b : -b - 2 * a;
    return a + b > 0 ? b + 2 * a : -b;
}

import { MATRIX_NAMES, type MatrixName } from '../core/matrix/syntax.ts';
import { button, h } from '../ui/dom.ts';

interface Operation {
    readonly id: string;
    readonly title: string;
    readonly label: (name: MatrixName, next: MatrixName) => string;
    readonly source: (name: MatrixName, next: MatrixName) => string;
}

const OPERATIONS: readonly Operation[] = [
    { id: 'det', title: 'Determinante', label: (n) => `det ${n}`, source: (n) => `det(${n})` },
    { id: 'inverse', title: 'Inverse', label: (n) => `${n}⁻¹`, source: (n) => `${n}⁻¹` },
    { id: 'transpose', title: 'Transponierte', label: (n) => `${n}ᵀ`, source: (n) => `${n}ᵀ` },
    { id: 'rank', title: 'Rang', label: (n) => `rg ${n}`, source: (n) => `rg(${n})` },
    { id: 'trace', title: 'Spur', label: (n) => `sp ${n}`, source: (n) => `sp(${n})` },
    {
        id: 'solve',
        title: 'Gleichungssystem lösen',
        label: (n, next) => `${n}·x=${next}`,
        source: (n, next) => `solve(${n}, ${next})`,
    },
    {
        id: 'rref',
        title: 'Reduzierte Zeilenstufenform',
        label: () => 'RREF',
        source: (n) => `RREF(${n})`,
    },
    { id: 'kernel', title: 'Kern', label: () => 'Kern', source: (n) => `Kern(${n})` },
    { id: 'lu', title: 'LU-Zerlegung', label: () => 'LU', source: (n) => `LU(${n})` },
    { id: 'qr', title: 'QR-Zerlegung', label: () => 'QR', source: (n) => `QR(${n})` },
    {
        id: 'eigen',
        title: 'Eigenwerte und Eigenvektoren',
        label: () => 'λ, v',
        source: (n) => `eig(${n})`,
    },
    {
        id: 'condition',
        title: 'Konditionszahl',
        label: () => 'cond',
        source: (n) => `cond(${n})`,
    },
];

export interface OperationKeys {
    readonly element: HTMLElement;
    /** Beschriftet die Tasten für die Matrix, auf die sie wirken. */
    readonly label: (name: MatrixName) => void;
}

const nextName = (name: MatrixName): MatrixName =>
    MATRIX_NAMES[(MATRIX_NAMES.indexOf(name) + 1) % MATRIX_NAMES.length] ?? 'A';

/** Tasten für die üblichen Rechnungen; `onChoose` bekommt den passenden Ausdruck. */
export function createOperationKeys(onChoose: (source: string) => void): OperationKeys {
    let target: MatrixName = 'A';
    const keys = OPERATIONS.map(({ id, title, source }) =>
        button(
            '',
            () => {
                onChoose(source(target, nextName(target)));
            },
            { title, 'data-matrix-operation': id },
        ),
    );
    return {
        element: h(
            'div',
            { class: 'matrix-operations', role: 'group', 'aria-label': 'Operationen' },
            ...keys,
        ),
        label: (name) => {
            target = name;
            OPERATIONS.forEach(({ title, label }, index) => {
                const text = label(target, nextName(target));
                const key = keys[index];
                if (key === undefined) return;
                key.textContent = text;
                key.setAttribute('aria-label', `${title}: ${text} (${target})`);
            });
        },
    };
}

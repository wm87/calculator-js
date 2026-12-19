const EPSILON = 1e-12;
const MAX_HISTORY = 50;

export const historyStack = [];

function resolveContainer(target) {
    if (!target) return null;
    if (typeof target === 'string') return document.querySelector(target);
    if (target instanceof Element) return target;
    return null;
}

function clampDimension(value, fallback = 2) {
    const n = Number.parseInt(value, 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(20, Math.max(1, n));
}

function formatNumber(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return String(value);
    const cleaned = Math.abs(value) < EPSILON ? 0 : Number(value.toPrecision(10));
    return String(cleaned);
}

function isRectangularMatrix(matrix) {
    if (!Array.isArray(matrix) || matrix.length === 0) return false;
    const cols = matrix[0].length;
    if (!cols) return false;
    return matrix.every((row) => Array.isArray(row) && row.length === cols);
}

function cloneMatrix(matrix) {
    return matrix.map((row) => row.slice());
}

function buildMatrixTableElement(rows, cols, initialValues = null) {
    const table = document.createElement('table');
    table.className = 'matrix';
    const tbody = document.createElement('tbody');

    for (let i = 0; i < rows; i++) {
        const tr = document.createElement('tr');
        for (let j = 0; j < cols; j++) {
            const td = document.createElement('td');
            const input = document.createElement('input');
            input.type = 'number';
            input.step = 'any';
            const rawVal = initialValues?.[i]?.[j];
            const numVal = Number(rawVal);
            input.value = Number.isFinite(numVal) ? String(numVal) : '0';
            td.appendChild(input);
            tr.appendChild(td);
        }
        tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    return table;
}

function buildResultTableElement(matrix) {
    const table = document.createElement('table');
    table.className = 'result-table';
    const tbody = document.createElement('tbody');

    for (const row of matrix) {
        const tr = document.createElement('tr');
        for (const val of row) {
            const td = document.createElement('td');
            td.textContent = formatNumber(val);
            tr.appendChild(td);
        }
        tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    return table;
}

export function createMatrix(rows, cols, id) {
    const container = resolveContainer(id);
    if (!container) return;
    container.replaceChildren(
        buildMatrixTableElement(clampDimension(rows, 2), clampDimension(cols, 2)),
    );
}

export function readMatrix(id) {
    const container = resolveContainer(id);
    if (!container) return [];
    return Array.from(container.querySelectorAll('table tr')).map((tr) =>
        Array.from(tr.querySelectorAll('input')).map((input) => {
            const parsed = Number.parseFloat(input.value);
            return Number.isFinite(parsed) ? parsed : 0;
        }),
    );
}

function renderStepNode(operation, result) {
    const wrapper = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = String(operation);
    wrapper.appendChild(title);

    if (Array.isArray(result) && isRectangularMatrix(result)) {
        wrapper.appendChild(buildResultTableElement(result));
    } else {
        const text = document.createElement('div');
        text.textContent = formatNumber(result);
        wrapper.appendChild(text);
    }
    return wrapper;
}

export function displayResult(operation, result) {
    const resultEl = resolveContainer('#result');
    const stepNode = renderStepNode(operation, result);
    if (resultEl) resultEl.replaceChildren(stepNode.cloneNode(true));

    historyStack.unshift({
        operation: String(operation),
        result: Array.isArray(result) ? cloneMatrix(result) : result,
    });
    if (historyStack.length > MAX_HISTORY) historyStack.length = MAX_HISTORY;
    updateHistory();
}

export function updateHistory() {
    const historyEl = resolveContainer('#history');
    if (!historyEl) return;

    const fragment = document.createDocumentFragment();
    historyStack.forEach((entry, index) => {
        const item = document.createElement('div');
        item.className = index === 0 ? 'latest' : 'step';
        item.appendChild(renderStepNode(entry.operation, entry.result));
        fragment.appendChild(item);
        if (index < historyStack.length - 1) fragment.appendChild(document.createElement('hr'));
    });
    historyEl.replaceChildren(fragment);
}

export function addMatrices(a, b) {
    if (!isRectangularMatrix(a) || !isRectangularMatrix(b)) return 'Ungültige Matrix';
    if (a.length !== b.length || a[0].length !== b[0].length) return 'Dimensionen passen nicht';
    return a.map((row, i) => row.map((val, j) => val + b[i][j]));
}

export function subtractMatrices(a, b) {
    if (!isRectangularMatrix(a) || !isRectangularMatrix(b)) return 'Ungültige Matrix';
    if (a.length !== b.length || a[0].length !== b[0].length) return 'Dimensionen passen nicht';
    return a.map((row, i) => row.map((val, j) => val - b[i][j]));
}

export function multiplyMatrices(a, b) {
    if (!isRectangularMatrix(a) || !isRectangularMatrix(b)) return 'Ungültige Matrix';
    if (a[0].length !== b.length) return 'Dimensionen passen nicht';

    const result = Array.from({ length: a.length }, () => new Array(b[0].length).fill(0));
    for (let i = 0; i < a.length; i++) {
        for (let k = 0; k < a[0].length; k++) {
            const aik = a[i][k];
            if (aik === 0) continue;
            for (let j = 0; j < b[0].length; j++) result[i][j] += aik * b[k][j];
        }
    }
    return result;
}

export function transposeMatrix(m) {
    if (!isRectangularMatrix(m)) return 'Ungültige Matrix';
    return m[0].map((_, colIdx) => m.map((row) => row[colIdx]));
}

export function inverseMatrix(mat) {
    if (!isRectangularMatrix(mat)) return 'Ungültige Matrix';
    const n = mat.length;
    if (n !== mat[0].length) return 'Nicht quadratisch';

    const aug = cloneMatrix(mat);
    const inv = Array.from({ length: n }, (_, i) =>
        Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
    );

    for (let col = 0; col < n; col++) {
        let pivotRow = col;
        let maxAbs = Math.abs(aug[col][col]);
        for (let row = col + 1; row < n; row++) {
            const candidate = Math.abs(aug[row][col]);
            if (candidate > maxAbs) {
                maxAbs = candidate;
                pivotRow = row;
            }
        }
        if (maxAbs < EPSILON) return 'Nicht invertierbar';

        if (pivotRow !== col) {
            [aug[col], aug[pivotRow]] = [aug[pivotRow], aug[col]];
            [inv[col], inv[pivotRow]] = [inv[pivotRow], inv[col]];
        }

        const pivot = aug[col][col];
        for (let j = 0; j < n; j++) {
            aug[col][j] /= pivot;
            inv[col][j] /= pivot;
        }

        for (let row = 0; row < n; row++) {
            if (row === col) continue;
            const factor = aug[row][col];
            if (factor === 0) continue;
            for (let j = 0; j < n; j++) {
                aug[row][j] -= factor * aug[col][j];
                inv[row][j] -= factor * inv[col][j];
            }
        }
    }
    return inv;
}

export function determinant(m) {
    if (!isRectangularMatrix(m)) return 'Ungültige Matrix';
    const n = m.length;
    if (n !== m[0].length) return 'Nicht quadratisch';
    if (n === 1) return m[0][0];

    const work = cloneMatrix(m);
    let sign = 1;
    let det = 1;

    for (let col = 0; col < n; col++) {
        let pivotRow = col;
        let maxAbs = Math.abs(work[col][col]);
        for (let row = col + 1; row < n; row++) {
            const candidate = Math.abs(work[row][col]);
            if (candidate > maxAbs) {
                maxAbs = candidate;
                pivotRow = row;
            }
        }
        if (maxAbs < EPSILON) return 0;

        if (pivotRow !== col) {
            [work[col], work[pivotRow]] = [work[pivotRow], work[col]];
            sign *= -1;
        }

        const pivot = work[col][col];
        det *= pivot;
        for (let row = col + 1; row < n; row++) {
            const factor = work[row][col] / pivot;
            for (let j = col + 1; j < n; j++) work[row][j] -= factor * work[col][j];
        }
    }

    const total = sign * det;
    return Math.abs(total) < EPSILON ? 0 : Number(total.toPrecision(12));
}

export function downloadMatrix(matrix, filename = 'matrix.json') {
    const blob = new Blob([JSON.stringify(matrix, null, 2)], {
        type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function parseUploadedMatrix(text) {
    const trimmed = text.trim();
    if (!trimmed) throw new Error('Leere Datei');

    if (trimmed.startsWith('[')) {
        const parsed = JSON.parse(trimmed);
        if (!isRectangularMatrix(parsed)) throw new Error('Ungültiges JSON-Matrixformat');
        return parsed.map((row) =>
            row.map((val) => {
                const n = Number(val);
                if (!Number.isFinite(n)) throw new Error('Nicht-numerischer Wert');
                return n;
            }),
        );
    }

    const rows = trimmed
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) =>
            line.split(/[;,\s]+/).map((cell) => {
                const n = Number(cell);
                if (!Number.isFinite(n)) throw new Error('Ungültiger CSV-Wert');
                return n;
            }),
        );

    if (!isRectangularMatrix(rows)) throw new Error('Unregelmäßige Zeilenlängen');
    return rows;
}

export function uploadMatrix(input, id) {
    const file = input?.files?.[0];
    const container = resolveContainer(id);
    if (!file || !container) return;

    const reader = new FileReader();
    reader.onload = () => {
        try {
            const matrix = parseUploadedMatrix(String(reader.result ?? ''));
            container.replaceChildren(
                buildMatrixTableElement(matrix.length, matrix[0].length, matrix),
            );
        } catch (err) {
            const msg = document.createElement('p');
            msg.textContent = `Import fehlgeschlagen: ${err instanceof Error ? err.message : 'Ungültige Datei'}`;
            container.replaceChildren(msg);
        }
    };
    reader.readAsText(file);
}

export function clearHistory() {
    historyStack.length = 0;
    updateHistory();
}

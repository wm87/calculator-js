// ==========================================================================
// Einstiegspunkt – src/main.js
// ==========================================================================

import './styles/main.css';
import './styles/matrix.css';
import './styles/converter.css';
import './styles/plot.css';
import { evaluateTokens } from './core/evaluator.js';
import { prepareStdExpression, resolveAns } from './core/stdExpression.js';
import { tokenize } from './core/tokenizer.js';
import { convertTemperature } from './core/unitConverter.js';
import { applyPlotTheme } from './plotTheme.js';

const STORAGE_THEME_KEY = 'casio-fx-007-theme';
const INTRO_DURATION_MS = 4000;

const BASE_CONFIG = {
    DEC: { radix: 10, label: 'Dezimal (10)' },
    BIN: { radix: 2, label: 'Binär (2)' },
    OCT: { radix: 8, label: 'Oktal (8)' },
    HEX: { radix: 16, label: 'Hexadezimal (16)' },
};

const UNIT_CATEGORIES = {
    length: {
        label: 'Länge',
        units: {
            m: { label: 'Meter (m)', toBase: (v) => v, fromBase: (v) => v },
            km: { label: 'Kilometer (km)', toBase: (v) => v * 1000, fromBase: (v) => v / 1000 },
            cm: { label: 'Zentimeter (cm)', toBase: (v) => v / 100, fromBase: (v) => v * 100 },
            mm: { label: 'Millimeter (mm)', toBase: (v) => v / 1000, fromBase: (v) => v * 1000 },
            mi: {
                label: 'Meilen (mi)',
                toBase: (v) => v * 1609.344,
                fromBase: (v) => v / 1609.344,
            },
            ft: { label: 'Fuß (ft)', toBase: (v) => v * 0.3048, fromBase: (v) => v / 0.3048 },
            in: { label: 'Zoll (in)', toBase: (v) => v * 0.0254, fromBase: (v) => v / 0.0254 },
        },
    },
    mass: {
        label: 'Masse',
        units: {
            kg: { label: 'Kilogramm (kg)', toBase: (v) => v, fromBase: (v) => v },
            g: { label: 'Gramm (g)', toBase: (v) => v / 1000, fromBase: (v) => v * 1000 },
            mg: { label: 'Milligramm (mg)', toBase: (v) => v / 1e6, fromBase: (v) => v * 1e6 },
            t: { label: 'Tonnen (t)', toBase: (v) => v * 1000, fromBase: (v) => v / 1000 },
            lb: {
                label: 'Pfund (lb)',
                toBase: (v) => v * 0.45359237,
                fromBase: (v) => v / 0.45359237,
            },
            oz: {
                label: 'Unzen (oz)',
                toBase: (v) => v * 0.028349523125,
                fromBase: (v) => v / 0.028349523125,
            },
        },
    },
    temperature: {
        label: 'Temperatur',
        units: {
            C: { label: 'Celsius (°C)' },
            K: { label: 'Kelvin (K)' },
            F: { label: 'Fahrenheit (°F)' },
        },
    },
    speed: {
        label: 'Geschwindigkeit',
        units: {
            mps: { label: 'm/s', toBase: (v) => v, fromBase: (v) => v },
            kmh: { label: 'km/h', toBase: (v) => v / 3.6, fromBase: (v) => v * 3.6 },
            mph: { label: 'mph', toBase: (v) => v * 0.44704, fromBase: (v) => v / 0.44704 },
            kn: {
                label: 'Knoten (kn)',
                toBase: (v) => v * 0.514444,
                fromBase: (v) => v / 0.514444,
            },
        },
    },
    data: {
        label: 'Daten',
        units: {
            B: { label: 'Byte (B)', toBase: (v) => v, fromBase: (v) => v },
            KB: { label: 'KB (10³)', toBase: (v) => v * 1e3, fromBase: (v) => v / 1e3 },
            MB: { label: 'MB (10⁶)', toBase: (v) => v * 1e6, fromBase: (v) => v / 1e6 },
            GB: { label: 'GB (10⁹)', toBase: (v) => v * 1e9, fromBase: (v) => v / 1e9 },
            KiB: { label: 'KiB (2¹⁰)', toBase: (v) => v * 1024, fromBase: (v) => v / 1024 },
            MiB: {
                label: 'MiB (2²⁰)',
                toBase: (v) => v * 1024 ** 2,
                fromBase: (v) => v / 1024 ** 2,
            },
            GiB: {
                label: 'GiB (2³⁰)',
                toBase: (v) => v * 1024 ** 3,
                fromBase: (v) => v / 1024 ** 3,
            },
        },
    },
};

const state = {
    isOn: true,
    activeView: 'view0',
    baseMode: 'DEC',
    trigUnit: 'DEG',
    introDismissed: false,
    theme: 'dark',
    plotExpr: '',
    plotMin: -10,
    plotMax: 10,
    plotInspectX: 0,
    plotLastTable: null,
    stdHistory: [],
    stdAns: null,
    historyCursor: -1,
    matrixRowsA: 2,
    matrixColsA: 2,
    matrixRowsB: 2,
    matrixColsB: 2,
    matrixHistory: [],
    lastMatrixResult: null,
    convCategory: 'length',
    convFrom: 'm',
    convTo: 'km',
    convValue: '1',
    convHistory: [],
};

let introTimeoutId = null;
let introFadeTimeoutId = null;
let plotControllerPromise = null;

function loadPlotController() {
    if (!plotControllerPromise) {
        plotControllerPromise = import('./plot/plotController.js').catch((error) => {
            plotControllerPromise = null;
            throw error;
        });
    }
    return plotControllerPromise;
}

function reportPlotLoadError(error) {
    const status = document.querySelector('#view3 [data-plot-status]');
    const message = error instanceof Error ? error.message : String(error);
    if (status) {
        status.textContent = `Plot konnte nicht geladen werden: ${message}`;
        status.hidden = false;
    }
    console.error('Plot-Modul konnte nicht geladen werden:', error);
}

function clearIntroTimers() {
    if (introTimeoutId !== null) {
        clearTimeout(introTimeoutId);
        introTimeoutId = null;
    }
    if (introFadeTimeoutId !== null) {
        clearTimeout(introFadeTimeoutId);
        introFadeTimeoutId = null;
    }
}

function isStdTapeActive() {
    return state.isOn && state.activeView === 'view0' && state.introDismissed;
}

function syncContentWrapperClasses() {
    const wrapper = document.getElementById('content-wrapper');
    if (!wrapper) return;

    const isMatrix = state.activeView === 'view1';
    const isPlot = state.activeView === 'view3';
    const isConverter = state.activeView === 'view5';
    const isSubView = state.activeView !== 'view0';
    const stdTape = isStdTapeActive();

    wrapper.classList.toggle('matrix-active', isMatrix);
    wrapper.classList.toggle('plot-active', isPlot);
    wrapper.classList.toggle('converter-active', isConverter);
    wrapper.classList.toggle('has-active-view', isSubView);
    wrapper.classList.toggle('intro-dismissed', state.introDismissed);
    wrapper.classList.toggle('std-tape-active', stdTape);
    wrapper.dataset.introState = state.introDismissed ? 'dismissed' : 'showing';

    if (stdTape) {
        ensureStdTapeUI();
        renderStdTape();
    }
}

function resetStdSessionHistory() {
    state.stdHistory = [];
    state.stdAns = null;
    state.historyCursor = -1;
    renderStdTape();
}

function ensureStdTapeUI() {
    const wrapper = document.querySelector('#content-wrapper > .textarea-wrapper');
    const display = document.getElementById('display');
    if (!wrapper || !display) return null;

    let shell = wrapper.querySelector('.std-tape-shell');
    if (!shell) {
        shell = document.createElement('div');
        shell.className = 'std-tape-shell';
        shell.innerHTML = `
            <div class="std-tape-header">
                <span>STD Verlauf</span>
                <span class="std-tape-ans" data-std-ans>ANS: –</span>
            </div>
            <div class="std-tape-list" data-std-tape-list role="log" aria-live="polite"></div>
        `;
        wrapper.insertBefore(shell, display);
    }
    return shell;
}

function renderStdTape() {
    const shell = ensureStdTapeUI();
    if (!shell) return;

    const ansBadge = shell.querySelector('[data-std-ans]');
    const list = shell.querySelector('[data-std-tape-list]');
    if (!ansBadge || !list) return;

    ansBadge.textContent = state.stdAns !== null ? `ANS: ${state.stdAns}` : 'ANS: –';

    list.innerHTML = '';
    if (!state.stdHistory.length) {
        const empty = document.createElement('div');
        empty.className = 'std-tape-empty';
        empty.textContent =
            'Noch keine Einträge. Ein führendes − startet eine negative Zahl; ANS ist nach der ersten Rechnung verfügbar.';
        list.appendChild(empty);
        return;
    }

    state.stdHistory.forEach((entry, index) => {
        const isLatest = index === state.stdHistory.length - 1;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `std-tape-item${isLatest ? ' is-latest' : ''}`;
        btn.title = 'Klicken: Ergebnis ins Display übernehmen';

        const exprEl = document.createElement('div');
        exprEl.className = 'std-tape-expr';
        exprEl.textContent = entry.expr;

        const resEl = document.createElement('div');
        resEl.className = 'std-tape-res';

        const valSpan = document.createElement('span');
        valSpan.textContent = `= ${entry.result}`;

        const tagSpan = document.createElement('span');
        tagSpan.className = 'std-tape-tag';
        tagSpan.textContent = isLatest ? 'ANS' : 'USE';

        resEl.append(valSpan, tagSpan);
        btn.append(exprEl, resEl);

        btn.addEventListener('click', () => {
            const display = document.getElementById('display');
            if (!display || !state.isOn) return;
            display.value = entry.result;
            display.focus();
            display.setSelectionRange(display.value.length, display.value.length);
        });

        list.appendChild(btn);
    });

    list.scrollTop = list.scrollHeight;
}

/* ==========================================================================
   Matrix Pro Elite (#view1)
   ========================================================================== */
function clampDim(val) {
    const n = Number.parseInt(val, 10);
    if (!Number.isFinite(n)) return 2;
    return Math.max(1, Math.min(8, n));
}

function buildMatrixGrid(targetId, rows, cols, preset = null) {
    const container = document.getElementById(targetId);
    if (!container) return;

    const table = document.createElement('table');
    table.className = 'matrix';
    const tbody = document.createElement('tbody');

    for (let r = 0; r < rows; r += 1) {
        const tr = document.createElement('tr');
        for (let c = 0; c < cols; c += 1) {
            const td = document.createElement('td');
            const input = document.createElement('input');
            input.type = 'number';
            input.step = 'any';
            const fallback = r === c ? 1 : 0;
            const val = preset?.[r]?.[c] ?? fallback;
            input.value = String(Number(Number(val).toPrecision(8)));
            td.appendChild(input);
            tr.appendChild(td);
        }
        tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    container.innerHTML = '';
    container.appendChild(table);
}

function readMatrixGrid(targetId) {
    const container = document.getElementById(targetId);
    const rows = Array.from(container?.querySelectorAll('table.matrix tr') || []);
    return rows.map((tr) =>
        Array.from(tr.querySelectorAll('input')).map((inp) => {
            const v = Number(inp.value);
            return Number.isFinite(v) ? v : 0;
        }),
    );
}

function formatNum(n) {
    if (!Number.isFinite(n)) return 'NaN';
    const clean = Math.abs(n) < 1e-12 ? 0 : n;
    return Number(clean.toPrecision(8)).toString();
}

function matAdd(A, B) {
    if (A.length !== B.length || A[0].length !== B[0].length) {
        throw new Error('Dimensionen von A und B müssen für A + B übereinstimmen.');
    }
    return A.map((row, r) => row.map((v, c) => v + B[r][c]));
}

function matSub(A, B) {
    if (A.length !== B.length || A[0].length !== B[0].length) {
        throw new Error('Dimensionen von A und B müssen für A − B übereinstimmen.');
    }
    return A.map((row, r) => row.map((v, c) => v - B[r][c]));
}

function matMul(A, B) {
    const m = A.length;
    const kLen = A[0].length;
    if (kLen !== B.length) {
        throw new Error(`Spalten von A (${kLen}) müssen Zeilen von B (${B.length}) entsprechen.`);
    }
    const n = B[0].length;
    const out = Array.from({ length: m }, () => Array(n).fill(0));
    for (let i = 0; i < m; i += 1) {
        for (let k = 0; k < kLen; k += 1) {
            const a = A[i][k];
            for (let j = 0; j < n; j += 1) {
                out[i][j] += a * B[k][j];
            }
        }
    }
    return out;
}

function matTranspose(A) {
    return A[0].map((_, c) => A.map((row) => row[c]));
}

function matDetAndInverse(A) {
    const n = A.length;
    if (!n || A.some((row) => row.length !== n)) {
        throw new Error('Matrix muss quadratisch sein.');
    }
    const aug = A.map((row, i) => [
        ...row.slice(),
        ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
    ]);

    let det = 1;
    for (let col = 0; col < n; col += 1) {
        let pivot = col;
        for (let r = col + 1; r < n; r += 1) {
            if (Math.abs(aug[r][col]) > Math.abs(aug[pivot][col])) {
                pivot = r;
            }
        }
        if (Math.abs(aug[pivot][col]) < 1e-12) {
            return { det: 0, inverse: null };
        }
        if (pivot !== col) {
            [aug[col], aug[pivot]] = [aug[pivot], aug[col]];
            det *= -1;
        }
        const div = aug[col][col];
        det *= div;
        for (let j = 0; j < 2 * n; j += 1) {
            aug[col][j] /= div;
        }
        for (let r = 0; r < n; r += 1) {
            if (r === col) continue;
            const factor = aug[r][col];
            for (let j = 0; j < 2 * n; j += 1) {
                aug[r][j] -= factor * aug[col][j];
            }
        }
    }
    const inverse = aug.map((row) => row.slice(n));
    return { det, inverse };
}

function renderMatrixResult(title, matrixOrScalar, note = '') {
    const resEl = document.getElementById('result');
    if (!resEl) return;

    resEl.innerHTML = '';
    const heading = document.createElement('div');
    heading.style.cssText = 'font-weight:700;color:#1d4ed8;margin-bottom:4px;';
    heading.textContent = title;
    resEl.appendChild(heading);

    if (typeof matrixOrScalar === 'number') {
        const val = document.createElement('div');
        val.style.cssText = 'font-family:ui-monospace,monospace;font-size:1.05rem;font-weight:700;';
        val.textContent = formatNum(matrixOrScalar);
        resEl.appendChild(val);
    } else if (Array.isArray(matrixOrScalar)) {
        state.lastMatrixResult = matrixOrScalar;
        const table = document.createElement('table');
        table.className = 'result-table';
        matrixOrScalar.forEach((row) => {
            const tr = document.createElement('tr');
            row.forEach((v) => {
                const td = document.createElement('td');
                td.textContent = formatNum(v);
                tr.appendChild(td);
            });
            table.appendChild(tr);
        });
        resEl.appendChild(table);

        const actionRow = document.createElement('div');
        actionRow.style.cssText =
            'display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:6px;';
        const toABtn = document.createElement('button');
        toABtn.type = 'button';
        toABtn.textContent = 'Ergebnis → A';
        toABtn.addEventListener('click', () => {
            state.matrixRowsA = matrixOrScalar.length;
            state.matrixColsA = matrixOrScalar[0].length;
            syncMatrixDimInputs();
            buildMatrixGrid('matrixA', state.matrixRowsA, state.matrixColsA, matrixOrScalar);
        });
        const toBBtn = document.createElement('button');
        toBBtn.type = 'button';
        toBBtn.textContent = 'Ergebnis → B';
        toBBtn.addEventListener('click', () => {
            state.matrixRowsB = matrixOrScalar.length;
            state.matrixColsB = matrixOrScalar[0].length;
            syncMatrixDimInputs();
            buildMatrixGrid('matrixB', state.matrixRowsB, state.matrixColsB, matrixOrScalar);
        });
        actionRow.append(toABtn, toBBtn);
        resEl.appendChild(actionRow);
    }

    if (note) {
        const noteEl = document.createElement('div');
        noteEl.style.cssText = 'font-size:0.78rem;color:#475569;margin-top:4px;';
        noteEl.textContent = note;
        resEl.appendChild(noteEl);
    }
}

function renderMatrixHistory() {
    const histEl = document.getElementById('history');
    if (!histEl) return;

    if (!state.matrixHistory.length) {
        histEl.innerHTML =
            '<div style="color:#64748b;font-size:0.82rem;">Noch keine Matrix-Rechnungen.</div>';
        return;
    }

    histEl.innerHTML = state.matrixHistory
        .slice()
        .reverse()
        .map((item, idx) => {
            const cls = idx === 0 ? 'latest' : 'step';
            return `<div class="${cls}"><strong>${item.label}</strong><div>${item.summary}</div></div>`;
        })
        .join('');
}

function pushMatrixHistory(label, summary) {
    state.matrixHistory.push({ label, summary });
    if (state.matrixHistory.length > 30) state.matrixHistory.shift();
    renderMatrixHistory();
}

function exportMatrixCsv(matrix, filename) {
    const csv = matrix.map((row) => row.map(formatNum).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}

function syncMatrixDimInputs() {
    const rA = document.getElementById('rowsA');
    const cA = document.getElementById('colsA');
    const rB = document.getElementById('rowsB');
    const cB = document.getElementById('colsB');
    if (rA) rA.value = String(state.matrixRowsA);
    if (cA) cA.value = String(state.matrixColsA);
    if (rB) rB.value = String(state.matrixRowsB);
    if (cB) cB.value = String(state.matrixColsB);
}

function ensureMatrixEliteUI() {
    const view1 = document.getElementById('view1');
    if (!view1) return;

    if (!document.getElementById('matrixA') || !document.getElementById('matrixB')) {
        view1.innerHTML = `
            <h1>Matrix Pro Elite</h1>
            <div class="box-mat">
                <h2>Dimensionen & Schnellaktionen</h2>
                <div class="matrix-controls" style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;">
                    <label>Zeilen A <input id="rowsA" type="number" min="1" max="8" value="2"></label>
                    <label>Spalten A <input id="colsA" type="number" min="1" max="8" value="2"></label>
                    <label>Zeilen B <input id="rowsB" type="number" min="1" max="8" value="2"></label>
                    <label>Spalten B <input id="colsB" type="number" min="1" max="8" value="2"></label>
                </div>
                <div class="operations">
                    <button type="button" data-mat-action="resize">Größe anwenden</button>
                    <button type="button" data-mat-action="swap">A ↔ B tauschen</button>
                    <button type="button" data-mat-action="identity">Einheitsmatrix A</button>
                    <button type="button" data-mat-action="random">Zufall A & B</button>
                </div>
            </div>
            <div class="box-mat">
                <h2>Matrix A</h2>
                <div id="matrixA" class="matrix-grid"></div>
                <div class="operations">
                    <button type="button" id="downloadA">Export A (CSV)</button>
                    <button type="button" data-mat-action="transA">Aᵀ Transponieren</button>
                </div>
            </div>
            <div class="box-mat">
                <h2>Matrix B</h2>
                <div id="matrixB" class="matrix-grid"></div>
                <div class="operations">
                    <button type="button" id="downloadB">Export B (CSV)</button>
                    <button type="button" data-mat-action="transB">Bᵀ Transponieren</button>
                </div>
            </div>
            <div class="box-mat">
                <h2>Operationen</h2>
                <div class="operations">
                    <button type="button" data-mat-action="add">A + B</button>
                    <button type="button" data-mat-action="sub">A − B</button>
                    <button type="button" data-mat-action="mul">A × B</button>
                    <button type="button" data-mat-action="detA">det(A)</button>
                    <button type="button" data-mat-action="invA">A⁻¹ Inverse</button>
                    <button type="button" data-mat-action="invB">B⁻¹ Inverse</button>
                </div>
                <div id="result"></div>
            </div>
            <div class="box-mat">
                <h2>Verlauf</h2>
                <button type="button" id="clearHistory">Verlauf löschen</button>
                <div id="history"></div>
            </div>
        `;

        buildMatrixGrid('matrixA', state.matrixRowsA, state.matrixColsA);
        buildMatrixGrid('matrixB', state.matrixRowsB, state.matrixColsB);
        renderMatrixHistory();

        view1.querySelectorAll('[data-mat-action]').forEach((btn) => {
            btn.addEventListener('click', () => handleMatrixAction(btn.dataset.matAction));
        });

        document.getElementById('downloadA')?.addEventListener('click', () => {
            exportMatrixCsv(readMatrixGrid('matrixA'), 'matrix-A.csv');
        });
        document.getElementById('downloadB')?.addEventListener('click', () => {
            exportMatrixCsv(readMatrixGrid('matrixB'), 'matrix-B.csv');
        });
        document.getElementById('clearHistory')?.addEventListener('click', () => {
            state.matrixHistory = [];
            renderMatrixHistory();
        });
    }
}

function handleMatrixAction(action) {
    try {
        const A = readMatrixGrid('matrixA');
        const B = readMatrixGrid('matrixB');

        switch (action) {
            case 'resize': {
                state.matrixRowsA = clampDim(document.getElementById('rowsA')?.value);
                state.matrixColsA = clampDim(document.getElementById('colsA')?.value);
                state.matrixRowsB = clampDim(document.getElementById('rowsB')?.value);
                state.matrixColsB = clampDim(document.getElementById('colsB')?.value);
                syncMatrixDimInputs();
                buildMatrixGrid('matrixA', state.matrixRowsA, state.matrixColsA, A);
                buildMatrixGrid('matrixB', state.matrixRowsB, state.matrixColsB, B);
                break;
            }
            case 'swap': {
                const prevRowsA = state.matrixRowsA;
                const prevColsA = state.matrixColsA;
                state.matrixRowsA = state.matrixRowsB;
                state.matrixColsA = state.matrixColsB;
                state.matrixRowsB = prevRowsA;
                state.matrixColsB = prevColsA;
                syncMatrixDimInputs();
                buildMatrixGrid('matrixA', state.matrixRowsA, state.matrixColsA, B);
                buildMatrixGrid('matrixB', state.matrixRowsB, state.matrixColsB, A);
                pushMatrixHistory('A ↔ B', 'Matrizen getauscht');
                break;
            }
            case 'identity': {
                const n = state.matrixRowsA;
                const id = Array.from({ length: n }, (_, r) =>
                    Array.from({ length: state.matrixColsA }, (_, c) => (r === c ? 1 : 0)),
                );
                buildMatrixGrid('matrixA', state.matrixRowsA, state.matrixColsA, id);
                break;
            }
            case 'random': {
                const randA = A.map((row) => row.map(() => Math.floor(Math.random() * 19) - 9));
                const randB = B.map((row) => row.map(() => Math.floor(Math.random() * 19) - 9));
                buildMatrixGrid('matrixA', state.matrixRowsA, state.matrixColsA, randA);
                buildMatrixGrid('matrixB', state.matrixRowsB, state.matrixColsB, randB);
                break;
            }
            case 'add': {
                const res = matAdd(A, B);
                renderMatrixResult('A + B', res);
                pushMatrixHistory('A + B', `${res.length}×${res[0].length} Matrix`);
                break;
            }
            case 'sub': {
                const res = matSub(A, B);
                renderMatrixResult('A − B', res);
                pushMatrixHistory('A − B', `${res.length}×${res[0].length} Matrix`);
                break;
            }
            case 'mul': {
                const res = matMul(A, B);
                renderMatrixResult('A × B', res);
                pushMatrixHistory('A × B', `${res.length}×${res[0].length} Matrix`);
                break;
            }
            case 'transA': {
                const res = matTranspose(A);
                renderMatrixResult('Aᵀ', res);
                pushMatrixHistory('Aᵀ', `${res.length}×${res[0].length} Matrix`);
                break;
            }
            case 'transB': {
                const res = matTranspose(B);
                renderMatrixResult('Bᵀ', res);
                pushMatrixHistory('Bᵀ', `${res.length}×${res[0].length} Matrix`);
                break;
            }
            case 'detA': {
                const { det } = matDetAndInverse(A);
                renderMatrixResult('det(A)', det);
                pushMatrixHistory('det(A)', formatNum(det));
                break;
            }
            case 'invA': {
                const { det, inverse } = matDetAndInverse(A);
                if (!inverse) throw new Error('Matrix A ist singulär (det = 0), keine Inverse.');
                renderMatrixResult('A⁻¹', inverse, `det(A) = ${formatNum(det)}`);
                pushMatrixHistory('A⁻¹', `det = ${formatNum(det)}`);
                break;
            }
            case 'invB': {
                const { det, inverse } = matDetAndInverse(B);
                if (!inverse) throw new Error('Matrix B ist singulär (det = 0), keine Inverse.');
                renderMatrixResult('B⁻¹', inverse, `det(B) = ${formatNum(det)}`);
                pushMatrixHistory('B⁻¹', `det = ${formatNum(det)}`);
                break;
            }
            default:
                break;
        }
    } catch (err) {
        renderMatrixResult('Fehler', err instanceof Error ? err.message : 'Ungültige Operation');
    }
}

/* ==========================================================================
   Konverter Elite (#view5)
   ========================================================================== */
function convertUnitValue(value, categoryKey, fromKey, toKey) {
    const cat = UNIT_CATEGORIES[categoryKey];
    const fromUnit = cat?.units[fromKey];
    const toUnit = cat?.units[toKey];
    if (!fromUnit || !toUnit) throw new Error('Unbekannte Einheit');
    if (categoryKey === 'temperature') {
        const unitNames = { C: 'celsius', F: 'fahrenheit', K: 'kelvin' };
        const result = convertTemperature(value, unitNames[fromKey], unitNames[toKey]);
        if (!Number.isFinite(result)) {
            throw new Error('Temperatur unterhalb des absoluten Nullpunkts');
        }
        return result;
    }

    const baseVal = fromUnit.toBase(value);
    const outVal = toUnit.fromBase(baseVal);
    if (!Number.isFinite(outVal)) throw new Error('Ergebnis außerhalb des Bereichs');
    return outVal;
}

function renderConverterHistory() {
    const list = document.querySelector('[data-conv-history]');
    if (!list) return;
    if (!state.convHistory.length) {
        list.innerHTML =
            '<div style="font-size:0.78rem;color:#64748b;">Noch keine Umrechnungen.</div>';
        return;
    }
    list.innerHTML = state.convHistory
        .slice()
        .reverse()
        .map(
            (h) =>
                `<button type="button" data-conv-reuse="${h.rawResult}" style="display:flex;justify-content:space-between;width:100%;padding:5px 7px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;color:#0f172a;font-size:0.78rem;cursor:pointer;"><span>${h.label}</span><strong>${h.result}</strong></button>`,
        )
        .join('');

    list.querySelectorAll('[data-conv-reuse]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const inp = document.querySelector('[data-conv-input]');
            if (!inp) return;
            inp.value = btn.dataset.convReuse || '';
            runConverterCalculation(false);
        });
    });
}

function populateConverterUnits(categoryKey) {
    const fromSel = document.querySelector('[data-conv-from]');
    const toSel = document.querySelector('[data-conv-to]');
    if (!fromSel || !toSel) return;

    const units = UNIT_CATEGORIES[categoryKey]?.units || {};
    const keys = Object.keys(units);
    const optionsHtml = keys.map((k) => `<option value="${k}">${units[k].label}</option>`).join('');

    fromSel.innerHTML = optionsHtml;
    toSel.innerHTML = optionsHtml;

    state.convFrom = keys.includes(state.convFrom) ? state.convFrom : keys[0];
    state.convTo =
        keys.includes(state.convTo) && state.convTo !== state.convFrom
            ? state.convTo
            : keys[1] || keys[0];

    fromSel.value = state.convFrom;
    toSel.value = state.convTo;
}

function runConverterCalculation(recordHistory = false) {
    const catSel = document.querySelector('[data-conv-cat]');
    const fromSel = document.querySelector('[data-conv-from]');
    const toSel = document.querySelector('[data-conv-to]');
    const inp = document.querySelector('[data-conv-input]');
    const outEl = document.querySelector('[data-conv-output]');
    const statusEl = document.querySelector('[data-conv-status]');
    if (!catSel || !fromSel || !toSel || !inp || !outEl) return;

    state.convCategory = catSel.value;
    state.convFrom = fromSel.value;
    state.convTo = toSel.value;
    state.convValue = inp.value;

    const raw = inp.value.trim().replace(',', '.');
    if (!raw) {
        outEl.textContent = '–';
        if (statusEl) statusEl.textContent = 'Wert eingeben oder ANS übernehmen.';
        return;
    }

    const num = Number(raw);
    if (!Number.isFinite(num)) {
        outEl.textContent = 'Fehler';
        if (statusEl) statusEl.textContent = 'Ungültige Zahl.';
        return;
    }

    try {
        const res = convertUnitValue(num, state.convCategory, state.convFrom, state.convTo);
        const formatted = formatNum(res);
        outEl.textContent = `${formatted} ${state.convTo}`;
        if (statusEl) {
            statusEl.textContent = `${UNIT_CATEGORIES[state.convCategory].label} · Live`;
        }

        if (recordHistory) {
            state.convHistory.push({
                label: `${formatNum(num)} ${state.convFrom} → ${state.convTo}`,
                result: formatted,
                rawResult: formatted,
            });
            if (state.convHistory.length > 20) state.convHistory.shift();
            renderConverterHistory();
        }
    } catch (err) {
        outEl.textContent = 'Fehler';
        if (statusEl) statusEl.textContent = err instanceof Error ? err.message : 'Fehler';
    }
}

function ensureConverterEliteUI() {
    const view5 = document.getElementById('view5');
    if (!view5) return;

    if (!view5.querySelector('[data-conv-elite]')) {
        view5.innerHTML = `
            <div data-conv-elite class="rendered-html" style="padding:0.2rem;gap:0.5rem;">
                <h1>Konverter Elite</h1>
                <div class="box-mat" style="display:flex;flex-direction:column;gap:0.45rem;">
                    <label style="font-size:0.8rem;font-weight:700;color:#1d4ed8;">
                        Kategorie
                        <select data-conv-cat style="width:100%;margin-top:0.2rem;padding:0.35rem;border-radius:6px;border:1px solid #94a3b8;background:#f1f5f9;color:#0f172a;">
                            ${Object.entries(UNIT_CATEGORIES)
                                .map(([k, v]) => `<option value="${k}">${v.label}</option>`)
                                .join('')}
                        </select>
                    </label>
                    <div style="display:grid;grid-template-columns:1fr auto 1fr;gap:0.35rem;align-items:end;">
                        <label style="font-size:0.78rem;font-weight:600;color:#1d4ed8;">
                            Von
                            <select data-conv-from style="width:100%;margin-top:0.2rem;padding:0.35rem;border-radius:6px;border:1px solid #94a3b8;background:#f1f5f9;color:#0f172a;"></select>
                        </label>
                        <button type="button" data-conv-swap style="width:auto;padding:0.35rem 0.55rem;" title="Einheiten tauschen">⇄</button>
                        <label style="font-size:0.78rem;font-weight:600;color:#1d4ed8;">
                            Nach
                            <select data-conv-to style="width:100%;margin-top:0.2rem;padding:0.35rem;border-radius:6px;border:1px solid #94a3b8;background:#f1f5f9;color:#0f172a;"></select>
                        </label>
                    </div>
                    <div style="display:grid;grid-template-columns:1fr auto;gap:0.35rem;align-items:center;">
                        <input type="text" inputmode="decimal" data-conv-input value="${state.convValue}" placeholder="Wert eingeben" style="width:100%;padding:0.45rem 0.6rem;border-radius:6px;border:1px solid #94a3b8;background:#f8fafc;color:#0f172a;font-family:ui-monospace,monospace;">
                        <button type="button" data-conv-ans style="width:auto;padding:0.45rem 0.65rem;">ANS</button>
                    </div>
                    <div style="padding:0.55rem 0.7rem;border-radius:7px;background:#eff6ff;border:1px solid #93c5fd;display:flex;justify-content:space-between;align-items:center;">
                        <span data-conv-status style="font-size:0.76rem;color:#334155;">Bereit</span>
                        <strong data-conv-output style="font-family:ui-monospace,monospace;font-size:1.05rem;color:#1d4ed8;">–</strong>
                    </div>
                </div>
                <div class="box-mat">
                    <h2>Verlauf</h2>
                    <div data-conv-history style="display:flex;flex-direction:column;gap:0.35rem;max-height:110px;overflow-y:auto;"></div>
                </div>
            </div>
        `;

        const catSel = view5.querySelector('[data-conv-cat]');
        catSel.value = state.convCategory;
        populateConverterUnits(state.convCategory);

        catSel.addEventListener('change', () => {
            populateConverterUnits(catSel.value);
            runConverterCalculation(false);
        });
        view5
            .querySelector('[data-conv-from]')
            ?.addEventListener('change', () => runConverterCalculation(false));
        view5
            .querySelector('[data-conv-to]')
            ?.addEventListener('change', () => runConverterCalculation(false));
        view5
            .querySelector('[data-conv-input]')
            ?.addEventListener('input', () => runConverterCalculation(false));
        view5.querySelector('[data-conv-swap]')?.addEventListener('click', () => {
            const fromSel = view5.querySelector('[data-conv-from]');
            const toSel = view5.querySelector('[data-conv-to]');
            if (!fromSel || !toSel) return;
            const tmp = fromSel.value;
            fromSel.value = toSel.value;
            toSel.value = tmp;
            runConverterCalculation(true);
        });
        view5.querySelector('[data-conv-ans]')?.addEventListener('click', () => {
            const inp = view5.querySelector('[data-conv-input]');
            if (!inp) return;
            if (state.stdAns === null) {
                const status = view5.querySelector('[data-conv-status]');
                if (status) status.textContent = 'Noch kein ANS-Ergebnis vorhanden.';
                return;
            }
            inp.value = state.stdAns;
            runConverterCalculation(true);
        });
    }

    renderConverterHistory();
    runConverterCalculation(false);
}

function dismissIntro(immediate = false) {
    clearIntroTimers();
    const view0 = document.getElementById('view0');

    const finish = () => {
        state.introDismissed = true;
        if (view0) {
            view0.classList.remove('intro-fading', 'is-booting');
            view0.hidden = true;
            view0.style.display = 'none';
        }
        syncContentWrapperClasses();
    };

    if (immediate || !view0 || view0.hidden) {
        finish();
        return;
    }

    view0.classList.add('intro-fading');
    introFadeTimeoutId = setTimeout(finish, 250);
}

function scheduleIntroDismiss() {
    clearIntroTimers();
    state.introDismissed = false;

    const view0 = document.getElementById('view0');
    if (view0 && state.activeView === 'view0') {
        view0.classList.remove('intro-fading', 'is-booting');
        view0.style.display = '';
        view0.hidden = false;
        void view0.offsetWidth;
        view0.classList.add('is-booting');
    }
    syncContentWrapperClasses();

    introTimeoutId = setTimeout(() => {
        if (state.isOn && state.activeView === 'view0') {
            dismissIntro(false);
        }
    }, INTRO_DURATION_MS);
}

function ensureBaseConverterBox() {
    const view2 = document.getElementById('view2');
    if (!view2) return null;

    let box = view2.querySelector('[data-base-converter]');
    if (!box) {
        box = document.createElement('div');
        box.dataset.baseConverter = 'true';
        box.style.cssText =
            'margin-top:8px;display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:0.84rem;';
        box.innerHTML = `
            <div style="padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#0f172a;">
                <strong>DEC</strong><div data-base-out="DEC">–</div>
            </div>
            <div style="padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#0f172a;">
                <strong>BIN</strong><div data-base-out="BIN">–</div>
            </div>
            <div style="padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#0f172a;">
                <strong>OCT</strong><div data-base-out="OCT">–</div>
            </div>
            <div style="padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#0f172a;">
                <strong>HEX</strong><div data-base-out="HEX">–</div>
            </div>
            <div data-base-status style="grid-column:1 / -1;font-size:0.78rem;color:#334155;"></div>
        `;
        view2.appendChild(box);
    }
    return box;
}

function parseBaseValue(raw, mode) {
    const clean = String(raw || '')
        .trim()
        .toUpperCase()
        .replace(/\s+/g, '');
    if (!clean) return null;

    const sign = clean.startsWith('-') ? -1 : 1;
    const digits = sign < 0 ? clean.slice(1) : clean;
    if (!digits) return null;

    const patterns = {
        DEC: /^[0-9]+$/,
        BIN: /^[01]+$/,
        OCT: /^[0-7]+$/,
        HEX: /^[0-9A-F]+$/,
    };
    if (!patterns[mode]?.test(digits)) {
        throw new Error(`Ungültige Ziffern für ${mode}`);
    }

    const parsed = parseInt(digits, BASE_CONFIG[mode].radix);
    if (!Number.isSafeInteger(parsed)) {
        throw new Error('Zahl zu groß');
    }
    return sign * parsed;
}

function updateBaseActiveButton() {
    const submenu = document.getElementById('submenu');
    if (!submenu || state.activeView !== 'view2') return;

    submenu.querySelectorAll('[data-base-mode]').forEach((btn) => {
        const active = btn.dataset.baseMode === state.baseMode;
        btn.setAttribute('aria-pressed', String(active));
        btn.style.outline = active ? '2px solid #facc15' : '';
    });
}

function convertBaseDisplay({ updateInput = false } = {}) {
    const box = ensureBaseConverterBox();
    const display = document.getElementById('display');
    if (!box || !display) return false;

    const statusEl = box.querySelector('[data-base-status]');
    const setOutputs = (values, statusText = '') => {
        ['DEC', 'BIN', 'OCT', 'HEX'].forEach((key) => {
            const el = box.querySelector(`[data-base-out="${key}"]`);
            if (el) el.textContent = values?.[key] ?? '–';
        });
        if (statusEl) statusEl.textContent = statusText;
    };

    const raw = display.value.trim();
    if (!raw) {
        setOutputs(null, `Aktive Basis: ${BASE_CONFIG[state.baseMode].label}`);
        return false;
    }

    try {
        const value = parseBaseValue(raw, state.baseMode);
        if (value === null) return false;

        const neg = value < 0 ? '-' : '';
        const abs = Math.abs(value);
        const outputs = {
            DEC: String(value),
            BIN: neg + abs.toString(2),
            OCT: neg + abs.toString(8),
            HEX: (neg + abs.toString(16)).toUpperCase(),
        };

        setOutputs(outputs, `Eingabe (${state.baseMode}) umgerechnet.`);
        if (updateInput) {
            display.value = outputs[state.baseMode];
        }
        return true;
    } catch (err) {
        setOutputs(null, err instanceof Error ? err.message : 'Ungültige Eingabe');
        return false;
    }
}

function ensureTrigPanel() {
    const view4 = document.getElementById('view4');
    if (!view4) return null;

    let panel = view4.querySelector('[data-trig-panel]');
    if (!panel) {
        panel = document.createElement('div');
        panel.dataset.trigPanel = 'true';
        panel.className = 'trig-panel';
        panel.innerHTML = `
            <div class="trig-panel-header">
                <span>Winkelmodus</span>
                <strong data-trig-unit-badge>${state.trigUnit}</strong>
            </div>
            <div class="trig-expression" data-trig-expr>–</div>
            <div class="trig-result" data-trig-result>Bereit für Eingabe</div>
        `;
        view4.appendChild(panel);
    }
    return panel;
}

function updateTrigUnitButtons() {
    const submenu = document.getElementById('submenu');
    if (!submenu || state.activeView !== 'view4') return;

    submenu.querySelectorAll('[data-trig-unit]').forEach((btn) => {
        const active = btn.dataset.trigUnit === state.trigUnit;
        btn.setAttribute('aria-pressed', String(active));
        btn.style.background = active ? '#1d4ed8' : '#334155';
        btn.style.outline = active ? '2px solid #facc15' : '';
    });

    const panel = ensureTrigPanel();
    const badge = panel?.querySelector('[data-trig-unit-badge]');
    if (badge) badge.textContent = state.trigUnit;
}

function refreshTrigPanel(resultText = null, isError = false) {
    const panel = ensureTrigPanel();
    const display = document.getElementById('display');
    if (!panel || !display) return;

    updateTrigUnitButtons();

    const exprEl = panel.querySelector('[data-trig-expr]');
    const resEl = panel.querySelector('[data-trig-result]');
    const raw = display.value.trim();

    if (exprEl) {
        exprEl.textContent = raw ? `${raw} (${state.trigUnit})` : `Modus: ${state.trigUnit}`;
    }

    if (!resEl) return;

    if (resultText !== null) {
        resEl.textContent = resultText;
        resEl.classList.toggle('is-error', isError);
        return;
    }

    if (!raw) {
        resEl.textContent = 'Bereit für Eingabe';
        resEl.classList.remove('is-error');
        return;
    }

    try {
        const preview = evaluateExpression(raw, { ansValue: state.stdAns });
        if (preview !== '') {
            resEl.textContent = `= ${preview}`;
            resEl.classList.remove('is-error');
        }
    } catch (err) {
        resEl.textContent =
            err instanceof SyntaxError
                ? 'Ausdruck unvollständig'
                : err instanceof Error
                  ? err.message
                  : 'Ungültiger Ausdruck';
        resEl.classList.remove('is-error');
    }
}

function setTheme(theme) {
    const normalized = theme === 'light' ? 'light' : 'dark';
    state.theme = normalized;
    document.documentElement.dataset.theme = normalized;

    const toggleBtn = document.getElementById('theme-toggle');
    if (toggleBtn) {
        toggleBtn.setAttribute('aria-pressed', String(normalized === 'light'));
    }

    try {
        localStorage.setItem(STORAGE_THEME_KEY, normalized);
    } catch {
        // Storage kann im eingeschränkten Kontext blockiert sein
    }

    const view3 = document.getElementById('view3');
    if (view3 && !view3.dataset.plotTheme) {
        view3.dataset.plotTheme = 'light';
    }

    const chart = window.plotChart ?? window.chartInstance ?? window.plot?.chart ?? null;
    if (chart) {
        applyPlotTheme(chart);
    }
}

function renderSubmenu(targetId) {
    const submenu = document.getElementById('submenu');
    if (!submenu) return;

    submenu.classList.remove('plot-submenu');

    const presets = {
        view2: [
            { label: 'DEC', baseMode: 'DEC' },
            { label: 'BIN', baseMode: 'BIN' },
            { label: 'OCT', baseMode: 'OCT' },
            { label: 'HEX', baseMode: 'HEX' },
        ],
        view4: [
            { label: 'DEG', trigUnit: 'DEG' },
            { label: 'RAD', trigUnit: 'RAD' },
            { label: 'sin(', value: 'sin(' },
            { label: 'cos(', value: 'cos(' },
            { label: 'tan(', value: 'tan(' },
            { label: 'asin(', value: 'asin(' },
            { label: 'acos(', value: 'acos(' },
            { label: 'atan(', value: 'atan(' },
            { label: 'sinh(', value: 'sinh(' },
            { label: 'cosh(', value: 'cosh(' },
            { label: 'tanh(', value: 'tanh(' },
        ],
    };

    const items = presets[targetId];
    if (!items || items.length === 0) {
        submenu.hidden = true;
        submenu.innerHTML = '';
        return;
    }

    submenu.innerHTML = '';
    items.forEach((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sub-btn';
        btn.textContent = item.label;

        if (item.baseMode) {
            btn.dataset.baseMode = item.baseMode;
            btn.addEventListener('click', () => {
                const prevMode = state.baseMode;
                const display = document.getElementById('display');
                let numericValue = null;
                if (display?.value.trim()) {
                    try {
                        numericValue = parseBaseValue(display.value, prevMode);
                    } catch {
                        numericValue = null;
                    }
                }
                state.baseMode = item.baseMode;
                updateBaseActiveButton();
                if (display && numericValue !== null) {
                    const neg = numericValue < 0 ? '-' : '';
                    const abs = Math.abs(numericValue);
                    display.value = (
                        neg + abs.toString(BASE_CONFIG[item.baseMode].radix)
                    ).toUpperCase();
                }
                convertBaseDisplay();
                display?.focus();
            });
        } else if (item.trigUnit) {
            btn.dataset.trigUnit = item.trigUnit;
            btn.addEventListener('click', () => {
                state.trigUnit = item.trigUnit;
                refreshTrigPanel();
                document.getElementById('display')?.focus();
            });
        } else if (item.value) {
            btn.dataset.value = item.value;
            btn.addEventListener('click', () => insertAtCursor(item.value));
        }

        submenu.appendChild(btn);
    });
    submenu.hidden = false;

    if (targetId === 'view2') {
        ensureBaseConverterBox();
        updateBaseActiveButton();
        convertBaseDisplay();
    } else if (targetId === 'view4') {
        refreshTrigPanel();
    }
}

function showView(targetId) {
    const views = document.querySelectorAll('#content-wrapper .view-content');
    const exists = Array.from(views).some((section) => section.id === targetId);
    const nextId = exists ? targetId : 'view0';
    state.activeView = nextId;

    if (nextId !== 'view0') {
        dismissIntro(true);
    }

    views.forEach((section) => {
        if (section.id === 'view0') {
            const shouldHide = nextId !== 'view0' || state.introDismissed;
            section.hidden = shouldHide;
            section.style.display = shouldHide ? 'none' : '';
        } else {
            const shouldHide = section.id !== nextId;
            section.hidden = shouldHide;
            section.style.display = shouldHide ? 'none' : '';
        }
    });

    syncContentWrapperClasses();

    const tabs = document.querySelectorAll('.keypad .switchView');
    tabs.forEach((tab) => {
        const isActive = tab.dataset.target === nextId;
        tab.setAttribute('aria-selected', String(isActive));
        tab.classList.toggle('active', isActive);
    });

    if (nextId === 'view1') {
        ensureMatrixEliteUI();
        renderSubmenu(nextId);
    } else if (nextId === 'view3') {
        const status = document.querySelector('#view3 [data-plot-status]');
        if (status) status.hidden = true;
        loadPlotController()
            .then((plot) => {
                if (state.activeView !== 'view3') return;
                plot.ensurePlotSubmenu(state);
                plot.ensurePlotInspectorBox(state);
                plot.updatePlotInspector(state);
                plot.syncPlotTheme(4);
            })
            .catch(reportPlotLoadError);
    } else if (nextId === 'view5') {
        ensureConverterEliteUI();
        renderSubmenu(nextId);
    } else {
        renderSubmenu(nextId);
    }
}

function setPowerState(isOn) {
    state.isOn = Boolean(isOn);

    const led = document.getElementById('status-led');
    const powerBtn = document.getElementById('power');
    const offLayer = document.getElementById('off');

    if (led) {
        led.classList.toggle('off', !state.isOn);
        led.classList.toggle('on', state.isOn);
        led.setAttribute('aria-label', state.isOn ? 'Gerätestatus: An' : 'Gerätestatus: Aus');
    }

    if (powerBtn) {
        powerBtn.textContent = state.isOn ? 'OFF' : 'ON';
        powerBtn.setAttribute('aria-pressed', String(state.isOn));
    }

    if (offLayer) {
        offLayer.hidden = state.isOn;
        offLayer.setAttribute('aria-hidden', String(state.isOn));
    }

    if (state.isOn) {
        resetStdSessionHistory();
        state.convHistory = [];
        state.activeView = 'view0';
        scheduleIntroDismiss();
        showView('view0');
    } else {
        clearIntroTimers();
        resetStdSessionHistory();
        state.convHistory = [];
        state.introDismissed = false;
    }
}

function insertAtCursor(value) {
    const display = document.getElementById('display');
    if (!display || !state.isOn) return;

    dismissIntro(true);
    state.historyCursor = -1;

    const start = display.selectionStart ?? display.value.length;
    const end = display.selectionEnd ?? display.value.length;
    display.value = display.value.slice(0, start) + value + display.value.slice(end);
    display.focus();
    const nextPos = start + value.length;
    display.setSelectionRange(nextPos, nextPos);

    if (state.activeView === 'view2') {
        convertBaseDisplay();
    } else if (state.activeView === 'view4') {
        refreshTrigPanel();
    }
}

function evaluateExpression(raw, { ansValue = null } = {}) {
    let expr = String(raw || '').trim();
    if (!expr) return '';

    expr = resolveAns(expr, ansValue);
    const result = evaluateTokens(tokenize(expr), { angleUnit: state.trigUnit });

    if (typeof result !== 'number' || !Number.isFinite(result)) {
        throw new Error('Nicht definiert');
    }

    return Number(result.toPrecision(12)).toString();
}

function observePlotView() {
    const view3 = document.getElementById('view3');
    if (!view3) return;

    const observer = new MutationObserver(() => {
        if (!view3.hidden) {
            loadPlotController()
                .then((plot) => {
                    if (view3.hidden) return;
                    plot.removePlotZoomHint();
                    plot.syncPlotTheme();
                })
                .catch(reportPlotLoadError);
        }
    });

    observer.observe(view3, {
        attributes: true,
        attributeFilter: ['hidden', 'data-plot-theme'],
    });
}

function bindEvents() {
    const themeToggle = document.getElementById('theme-toggle');
    themeToggle?.addEventListener('click', () => {
        const current = document.documentElement.dataset.theme || state.theme || 'dark';
        setTheme(current === 'dark' ? 'light' : 'dark');
    });

    document.querySelectorAll('.keypad .switchView').forEach((btn) => {
        btn.addEventListener('click', () => {
            const targetId = btn.dataset.target;
            if (targetId) {
                if (targetId !== 'view0') {
                    dismissIntro(true);
                }
                showView(targetId);
            }
        });
    });

    const powerBtn = document.getElementById('power');
    powerBtn?.addEventListener('click', () => {
        setPowerState(!state.isOn);
    });

    const clearBtn = document.getElementById('clear');
    clearBtn?.addEventListener('click', () => {
        const display = document.getElementById('display');
        if (display && state.isOn) {
            dismissIntro(true);
            display.value = '';
            display.focus();
            if (state.activeView === 'view0') {
                resetStdSessionHistory();
            } else if (state.activeView === 'view2') {
                convertBaseDisplay();
            } else if (state.activeView === 'view3') {
                loadPlotController()
                    .then((plot) => plot.clearPlot(state))
                    .catch(reportPlotLoadError);
            } else if (state.activeView === 'view4') {
                refreshTrigPanel();
            } else if (state.activeView === 'view5') {
                state.convHistory = [];
                renderConverterHistory();
            }
        }
    });

    const backspaceBtn = document.getElementById('backspace');
    backspaceBtn?.addEventListener('click', () => {
        const display = document.getElementById('display');
        if (!display || !state.isOn || display.value.length === 0) return;

        dismissIntro(true);
        const start = display.selectionStart ?? display.value.length;
        const end = display.selectionEnd ?? display.value.length;
        if (start !== end) {
            display.value = display.value.slice(0, start) + display.value.slice(end);
            display.setSelectionRange(start, start);
        } else if (start > 0) {
            display.value = display.value.slice(0, start - 1) + display.value.slice(end);
            display.setSelectionRange(start - 1, start - 1);
        }
        display.focus();
        if (state.activeView === 'view2') {
            convertBaseDisplay();
        } else if (state.activeView === 'view4') {
            refreshTrigPanel();
        }
    });

    document.querySelectorAll('.keypad .btn[data-value]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const value = btn.dataset.value;
            if (value) {
                insertAtCursor(value);
            }
        });
    });

    const displayEl = document.getElementById('display');
    displayEl?.addEventListener('input', () => {
        state.historyCursor = -1;
        if (state.activeView === 'view2') {
            convertBaseDisplay();
        } else if (state.activeView === 'view4') {
            refreshTrigPanel();
        }
    });

    displayEl?.addEventListener('keydown', (event) => {
        if (!state.isOn) return;

        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            document.getElementById('execute')?.click();
            return;
        }

        if (state.activeView === 'view0' && state.stdHistory.length > 0) {
            if (event.key === 'ArrowUp') {
                event.preventDefault();
                state.historyCursor =
                    state.historyCursor === -1
                        ? state.stdHistory.length - 1
                        : Math.max(0, state.historyCursor - 1);
                displayEl.value = state.stdHistory[state.historyCursor].expr;
            } else if (event.key === 'ArrowDown') {
                event.preventDefault();
                if (state.historyCursor === -1) return;
                if (state.historyCursor >= state.stdHistory.length - 1) {
                    state.historyCursor = -1;
                    displayEl.value = '';
                } else {
                    state.historyCursor += 1;
                    displayEl.value = state.stdHistory[state.historyCursor].expr;
                }
            }
        }
    });

    const executeBtn = document.getElementById('execute');
    executeBtn?.addEventListener('click', () => {
        const display = document.getElementById('display');
        if (!display || !state.isOn) return;

        dismissIntro(true);
        if (state.activeView === 'view2') {
            convertBaseDisplay({ updateInput: true });
            return;
        }
        if (state.activeView === 'view3') {
            const exprInput = document.querySelector('#submenu [data-plot-expr]');
            if (exprInput && display.value.trim()) {
                exprInput.value = display.value.trim();
            }
            loadPlotController()
                .then((plot) => plot.triggerPlotAction(state, 'show'))
                .catch(reportPlotLoadError);
            return;
        }
        if (state.activeView === 'view5') {
            runConverterCalculation(true);
            return;
        }

        const rawInput = display.value.trim();
        if (!rawInput) return;

        const isStd = state.activeView === 'view0';
        const preparedExpr = isStd ? prepareStdExpression(rawInput, state.stdAns) : rawInput;

        try {
            const value = evaluateExpression(preparedExpr, { ansValue: state.stdAns });
            if (value !== '') {
                display.value = value;
                state.historyCursor = -1;

                if (isStd) {
                    state.stdAns = value;
                    state.stdHistory.push({ expr: preparedExpr, result: value });
                    if (state.stdHistory.length > 50) {
                        state.stdHistory.shift();
                    }
                    renderStdTape();
                } else if (state.activeView === 'view4') {
                    refreshTrigPanel(`= ${value}`, false);
                }
            }
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Fehler';
            display.value = message === 'ANS ist noch nicht verfügbar' ? message : 'Fehler';
            if (state.activeView === 'view4') {
                refreshTrigPanel(message, true);
            }
        }
    });

    window.addEventListener('resize', () => {
        const view3 = document.getElementById('view3');
        if (view3 && !view3.hidden) {
            loadPlotController()
                .then((plot) => plot.syncPlotTheme(2))
                .catch(reportPlotLoadError);
        }
    });
}

function resolveSavedTheme() {
    const fallback = document.documentElement.dataset.theme || 'dark';
    try {
        return localStorage.getItem(STORAGE_THEME_KEY) || fallback;
    } catch {
        return fallback;
    }
}

document.addEventListener('DOMContentLoaded', () => {
    observePlotView();
    setTheme(resolveSavedTheme());
    setPowerState(true);
    bindEvents();
});

# Changelog

## Unveröffentlicht

### Neu

- Modus ANA für Differential- und Integralrechnung: exakte Ableitungen, Tangenten und Stammfunktionen mit Rechenweg, bestimmte und uneigentliche Integrale mit bewiesener Einschließung oder begründeter Divergenz, Formelsatz, Graph und LaTeX.
- Live-Demo unter <https://wm87.github.io/calculator-js/>, veröffentlicht nach jedem erfolgreichen Prüflauf auf `main`.
- Direktlinks öffnen einen Modus sofort, zum Beispiel `#mat` oder `#frac`.
- MAT ist komplett neu: exakte Bruchrechnung, vier Matrizen, Ausdrücke wie `2A·B⁻¹ − 3E`, Rang, Zeilenstufenform, Kern, LU, QR, Eigenwerte und -vektoren, Gleichungssysteme, Rechenweg, Einfügen aus Tabellenkalkulationen sowie Kopieren als Tabelle oder LaTeX.
- Modus FRAC: Fractal-Viewer für Mandelbrot, Julia, Burning Ship und Tricorn mit Zoom, Farbpaletten, ausgewählten Orten, Vollbild und PNG-Export.

### Behoben

- ANS und weiterverwendete Ergebnisse mit Exponent wurden falsch gelesen: `Ans+1` ergab nach `1e+21` rund 24,7.
- `mod` an beliebiger Stelle stellte der Rechnung ungefragt ANS voran.
- `--5`, `3×--2` und `.5` wurden abgelehnt; `1 000` ergab still 0 und wird nun gemeldet.
- Trigonometrie in DEG ist für Vielfache von 30° exakt; `tan(3690)` ist undefiniert statt 1,3·10¹⁴.
- PLOT: `log` ist wie auf dem Tastenfeld dekadisch, `ln` funktioniert, Kurven behalten ihre Farbe, Nullstellen sind sichtbar, Polstellen sitzen an der richtigen Stelle, Zoomen und Verschieben funktionieren.
- Die Modus-Kürzel auf dem Startbildschirm sind auch im hellen Theme lesbar.
- MAT zeigt Ergebnisse sofort sichtbar statt außerhalb des Bildausschnitts, nennt den Grund eines Fehlers und deutet ungültige Zellen nicht mehr als 0.
- TRIG zeigt auf dem Handy alle Tasten; `sinh`, `cosh` und `tanh` waren abgeschnitten.
- PLOT schneidet die Funktionswerte an der Stelle x nicht mehr ab; die Tasten darüber sind auch mit dem Finger gut zu treffen.
- Im dunklen Theme ist der aktive Modus auf dem Handy wie überall sonst gelb statt blau markiert.
- Das Tastenfeld schreibt in PLOT, MAT und CONV in das sichtbare Feld statt in ein verborgenes.

### Geändert

- PLOT berechnet Ableitungen exakt statt über Differenzenquotienten: An Extremstellen steht nun `f' = 0` statt eines kleinen Rests, an Knicken kein erfundener Wert.
- `·` gilt in allen Modi als Malzeichen, Ergebnisse aus ANA lassen sich damit überall weiterverwenden.
- Codebasis auf striktes TypeScript umgestellt und nach Rechenlogik, Modi und Oberfläche getrennt.
- `main.css` in Design-Tokens, Komponenten und Ansichten zerlegt; Cascade Layers ersetzen `!important` und Selektorketten.
- STD zeigt Fehler unter dem Verlauf an und behält die Eingabe zur Korrektur.
- BIN rechnet mit beliebig großen Ganzzahlen; CONV kennt sieben weitere Kategorien.
- Ausgeschaltet reagiert nur noch der Einschalter.
- Ergebnisse schreiben den Zehnerexponenten als großes `E`.

import * as fc from 'fast-check';

// Jeder Lauf prüft dieselben zufälligen Fälle. So hält kein Zufall eine Veröffentlichung auf, und ein
// Fehlschlag lässt sich wiederholen. Neue Fälle sucht `npm run test:fuzz`.
fc.configureGlobal({ seed: 20_260_101 });

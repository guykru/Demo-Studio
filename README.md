# Demo Studio

Demo Studio macht aus einem Produktvideo eine interaktive Klick-Demo. Du fügst einen YouTube-Link ein oder ziehst eine Videodatei ins Fenster. Daraus entsteht eine präsentierbare HTML-Demo, deren Fakten gegen die offizielle Dokumentation des Herstellers geprüft sind.

Die App läuft auf **macOS** (Apple-Chip und Intel) und **Windows**. Die eigentliche Arbeit macht dein eigenes [Claude Code](https://code.claude.com/docs/en/setup) mit dem eingebauten Skill *demo-from-video*.

![Bibliothek](docs/images/bibliothek.png)

## So funktioniert es

### 1. Video einwerfen
Füge einen Link ein oder ziehe eine Datei hinein. Dann wählst du die Sprache der Demo (Deutsch, English, Français, Italiano) und die Zielgruppe (Kunde, Intern oder Schulung). Optional kannst du eine Notiz mitgeben.

Der Bau startet sofort. Es läuft immer nur ein Bau, weitere Aufträge warten in der Warteschlange. Der Fortschritt zeigt fünf Stufen: Video gelesen, Fakten geprüft, Bauen, Testen, Fertig.

![Warteschlange](docs/images/warteschlange.png)

### 2. Demo ansehen, präsentieren, teilen
Jede fertige Demo landet in der Bibliothek. Die Detailseite zeigt:
- eine Vorschau der Demo,
- den Prüfbericht mit Quellen und Testergebnissen,
- den Verlauf aller Änderungen.

Mit **Präsentieren** öffnest du die Demo im Vollbild. **Als HTML exportieren** erzeugt eine einzelne Datei, die du weitergeben kannst.

Mit **Nachbessern** beschreibst du in einem Satz, was sich ändern soll, zum Beispiel «Kapitel 3 kürzen». Die Demo wird dann überarbeitet.

![Demo-Detail](docs/images/detail.png)

### 3. Einrichtung beim ersten Start
Beim ersten Start prüft die App vier Dinge:
1. Ist Claude Code installiert?
2. Bist du in Claude Code angemeldet?
3. Ist die Browser-Komponente für die Tests geladen?
4. Wo soll die Bibliothek liegen?

Fehlt etwas, führt dich die App durch die Einrichtung. Du erreichst sie später jederzeit über «Einrichtung».

![Einrichtung](docs/images/einrichtung.png)

## Voraussetzungen
- [Claude Code](https://code.claude.com/docs/en/setup), installiert und angemeldet mit deinem Claude-Abo oder API-Schlüssel. Zum Anmelden öffnest du das Terminal, gibst `claude` ein und meldest dich an. **Demo Studio sieht deine Zugangsdaten nie.**
- Internetzugang, damit die App das Video lesen und die Herstellerquellen prüfen kann.

Python, ffmpeg und die Browser-Komponente bringt die App selbst mit.

## Installation
Die erste Version ist nicht signiert, macOS und Windows warnen deshalb beim ersten Öffnen. Die Schritte dazu stehen in [docs/INSTALL.de.md](docs/INSTALL.de.md).

## Regeln, die immer gelten
- Alle Daten in den Demos sind fiktiv.
- Fakten stammen nur aus offiziellen Herstellerquellen.
- Logos von Drittanbietern werden nicht verwendet.
- Jede Demo zeigt einen sichtbaren Hinweis darauf.
- Videos werden angesehen, aber nicht heruntergeladen. Eine Anmeldung bei YouTube ist nicht nötig.
- Eine Demo gilt erst dann als **fertig**, wenn der Validator und der Durchklick-Test bestanden sind und kein Schritt widersprüchlich ist.

## Für Entwickler
```bash
npm ci
npm run dev          # App im Entwicklungsmodus
npm test             # Unit-Tests (Vitest)
npx playwright test  # E2E-Tests (Electron)
npm run dist:mac     # Pakete bauen (macOS); dist:win für Windows
```

Technik: Electron, React und TypeScript. Der Skill wird beim Build aus dem privaten Repository `guykru/demo-from-video` eingepackt, zur Laufzeit greift die App nie auf GitHub zu.

Die Release-Pakete baut GitHub Actions bei einem Tag `v*`. Dafür braucht das Repository das Secret `SKILL_DEPLOY_KEY`.

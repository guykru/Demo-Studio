# Demo Studio installieren

Demo Studio macht aus einem Produktvideo eine Klick-Demo. Die App ist für das Team gedacht und ist nicht signiert. Das Betriebssystem warnt deshalb beim ersten Start. Das ist erwartet und lässt sich einmalig bestätigen.

## Voraussetzung: Claude Code

Demo Studio nutzt Claude Code auf Ihrem Rechner. Bitte vorher installieren und anmelden:

1. Claude Code installieren: <https://code.claude.com/docs/en/setup>
2. Einmal im Terminal `claude` starten und die Anmeldung im Browser abschliessen.

Danach ist keine weitere Anmeldung nötig. Demo Studio selbst fragt nie nach Zugangsdaten.

## Herunterladen

Die Installationsdateien liegen im Release des Teams (GitHub, privates Repository):

- macOS mit Apple-Chip (M1 und neuer): `Demo Studio-<Version>-arm64.dmg`
- macOS mit Intel-Prozessor: `Demo Studio-<Version>-x64.dmg`
- Windows: `Demo Studio Setup <Version>.exe`

Welchen Chip Ihr Mac hat, zeigt das Apple-Menü unter "Über diesen Mac".

## macOS

1. Die `.dmg`-Datei öffnen und **Demo Studio** in den Ordner **Programme** ziehen.
2. Beim ersten Start **nicht** doppelklicken: Im Ordner Programme mit **Rechtsklick auf Demo Studio** das Menü öffnen und **Öffnen** wählen. Im Dialog nochmals **Öffnen** bestätigen.
3. Neuere macOS-Versionen zeigen bei Rechtsklick → Öffnen keine Schaltfläche mehr. Dann so vorgehen:
   1. Demo Studio einmal normal starten. Die Meldung mit **Fertig** schliessen.
   2. **Systemeinstellungen → Datenschutz & Sicherheit** öffnen und nach unten scrollen.
   3. Beim Hinweis zu "Demo Studio" auf **Trotzdem öffnen** klicken und mit Ihrem Mac-Passwort bestätigen.
4. Ab dem zweiten Start öffnet sich die App ganz normal.
5. Meldet macOS **"Demo Studio" ist beschädigt und kann nicht geöffnet werden** und bietet in Datenschutz & Sicherheit kein **Trotzdem öffnen** an, das Download-Kennzeichen entfernen. Dazu das Programm **Terminal** öffnen, diese Zeile einfügen und mit Enter bestätigen:

   ```
   xattr -cr "/Applications/Demo Studio.app"
   ```

   Danach Demo Studio normal starten.

## Windows

1. `Demo Studio Setup <Version>.exe` ausführen.
2. Erscheint die blaue Meldung "Der Computer wurde durch Windows geschützt" (SmartScreen), auf **Weitere Informationen** klicken und dann auf **Trotzdem ausführen**.
3. Dem Installationsassistenten folgen. Demo Studio startet anschliessend und erscheint im Startmenü.

## Erster Start: Einrichtung

Beim ersten Start prüft Demo Studio Ihre Umgebung und führt Sie durch die Einrichtung:

1. **Claude Code**: ist es installiert? Wenn nicht, zeigt die App den Link zur Anleitung oben.
2. **Anmeldung**: ist Claude Code angemeldet? Wenn nicht, im Terminal `claude` starten und anmelden, dann in der App erneut prüfen.
3. **Browser**: Demo Studio lädt einmalig einen eigenen Chromium-Browser für die Aufnahme herunter. Das dauert einige Minuten und braucht Internet.
4. **Bibliothek**: Ordner wählen, in dem die fertigen Demos gespeichert werden.

Sind alle Schritte grün, zeigt die App die Bibliothek und Sie können den ersten Videolink einfügen.

## Probleme

- Die App öffnet sich nicht (macOS): Schritt 3 oben (Datenschutz & Sicherheit) durchgehen.
- "Demo Studio ist beschädigt" (macOS): Schritt 5 oben (`xattr -cr "/Applications/Demo Studio.app"` im Terminal).
- Einrichtung bleibt bei Claude Code hängen: Terminal öffnen, `claude --version` ausführen. Kommt eine Fehlermeldung, Claude Code neu installieren.

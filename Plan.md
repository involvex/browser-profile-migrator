# Browser Profile Migrator

## Ziel

Entwickle ein Open-Source CLI-Tool zur Migration von Chromium-basierten Browser-Profilen.

Unterstützte Browser:

- Microsoft Edge
- Google Chrome
- Brave
- Brave Nightly
- Vivaldi
- Opera GX

Das Tool soll möglichst viele Login-Sessions und Benutzerdaten von einem Browser-Profil in ein anderes übertragen.

Primäres Ziel:

Benutzer sollen nach der Migration in möglichst vielen Webseiten weiterhin eingeloggt sein, ohne sich erneut anmelden zu müssen.

---

# Technologie

- Bun
- TypeScript
- Commander.js
- better-sqlite3
- fs-extra
- Windows DPAPI Support
- zod für Validierung

---

# CLI Befehle

## Browser erkennen

```bash
profile-migrator detect
```

Ausgabe:

```text
Found:

[1] Edge
    Profile: Default

[2] Brave Nightly
    Profile: Default

[3] Chrome
    Profile: Profile 1
```

---

## Profil analysieren

```bash
profile-migrator inspect edge
```

Zeigt:

- Profile
- Cookies Anzahl
- History Einträge
- Erweiterungen
- Login-Daten
- LocalStorage Dateien
- IndexedDB Datenbanken

---

## Backup erstellen

```bash
profile-migrator backup edge
```

Erstellt:

```text
backups/
 └── edge-default-2026-12-14.zip
```

---

## Migration

```bash
profile-migrator migrate edge brave
```

oder

```bash
profile-migrator migrate \
  --source edge \
  --target brave \
  --profile Default
```

---

## Dry Run

```bash
profile-migrator migrate edge brave --dry-run
```

Zeigt alle geplanten Änderungen ohne diese auszuführen.

---

# Browser Erkennung

Standardpfade unter Windows:

## Edge

```text
%LOCALAPPDATA%\Microsoft\Edge\User Data
```

## Chrome

```text
%LOCALAPPDATA%\Google\Chrome\User Data
```

## Brave

```text
%LOCALAPPDATA%\BraveSoftware\Brave-Browser\User Data
```

## Brave Nightly

```text
%LOCALAPPDATA%\BraveSoftware\Brave-Browser-Nightly\User Data
```

## Vivaldi

```text
%LOCALAPPDATA%\Vivaldi\User Data
```

---

# Migrationsmodule

## Modul 1: Bookmarks

Datei:

```text
Bookmarks
```

Aktionen:

- Lesen
- Validieren
- Kopieren

---

## Modul 2: Extensions

Verzeichnisse:

```text
Extensions
Extension State
Local Extension Settings
```

Aktionen:

- Erweiterungen erkennen
- Kompatibilität prüfen
- Warnungen ausgeben

---

## Modul 3: History

SQLite:

```text
History
```

Tabellen:

- urls
- visits

Migration:

- Datensätze importieren

---

## Modul 4: Cookies

Wichtigstes Modul.

Dateien:

```text
Network\Cookies
Local State
```

Workflow:

1. Edge Master Key laden
2. Cookies DB öffnen
3. Cookies entschlüsseln
4. Brave Master Key laden
5. Neu verschlüsseln
6. In Brave Cookies DB schreiben

Zu migrierende Felder:

- host_key
- name
- value
- encrypted_value
- expires_utc
- path
- secure
- httponly
- same_site

---

## Modul 5: Login Data

SQLite:

```text
Login Data
```

Workflow:

- Passwörter entschlüsseln
- Mit Zielbrowser-Key verschlüsseln
- Importieren

Optional über:

```bash
--include-passwords
```

---

## Modul 6: Local Storage

Ordner:

```text
Local Storage
```

Migration:

- Rekursiv kopieren
- Konflikte behandeln

---

## Modul 7: IndexedDB

Ordner:

```text
IndexedDB
```

Migration:

- Datenbanken kopieren
- Versionen prüfen

---

## Modul 8: Session Storage

Ordner:

```text
Session Storage
```

---

## Modul 9: Preferences

Dateien:

```text
Preferences
Secure Preferences
```

Nur ausgewählte Einstellungen übernehmen.

Nicht komplette Datei überschreiben.

Whitelist-System:

```json
{
  "homepage": true,
  "theme": true,
  "search_engine": true
}
```

---

# Sicherheitsfunktionen

Vor jeder Migration:

- Browserprozess prüfen
- Browser schließen lassen
- Automatisches Backup

Wenn Browser läuft:

```text
Edge is running.

Please close Edge before migration.
```

---

# Konfliktmanagement

Bei bestehenden Cookies:

Optionen:

```text
[1] Skip
[2] Replace
[3] Merge
```

---

# Architektur

src/

```text
src/
 ├── cli/
 ├── browser/
 ├── crypto/
 ├── storage/
 ├── migrators/
 ├── backup/
 ├── profiles/
 ├── utils/
 └── types/
```

---

# Plugin-System

Jeder Browser implementiert:

```ts
interface BrowserProvider {
  name: string;
  getProfiles(): Promise<Profile[]>;
  getMasterKey(): Promise<Buffer>;
  getProfilePath(profile: string): string;
}
```

---

# Zukunft

- Linux Support
- macOS Support
- GUI mit Tauri
- Export als portable Migration Package
- Profil-Synchronisierung
- Geplante automatische Backups

---

# Erfolgskriterien

Nach erfolgreicher Migration:

- Cookies übernommen
- History übernommen
- Bookmarks übernommen
- Erweiterungen übernommen
- LocalStorage übernommen
- IndexedDB übernommen
- Benutzer muss sich möglichst selten erneut anmelden
- Funktioniert zwischen allen Chromium-Browsern

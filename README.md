<img src="assets/icon.svg" width="64" height="64" alt="">

# Skinwatch

Vergleicht CS2-Skin-Preise auf vielen Marktplätzen nach allen Gebühren und rechnet aus: „Ich verkaufe X und kaufe Z. Wo mache ich was, damit ich am wenigsten zahle?“ Skinwatch handelt nie selbst.

## Aufbau

| Teil | Ordner | Aufgabe |
|---|---|---|
| Dienst | `crates/` | holt Preise, speichert sie in SQLite, rechnet den Plan |
| Mac- und Windows-App | `src-tauri/` | Fenster, Menüleiste, Mitteilungen, macOS-Widget (`widget/`) |
| iPhone-App | `mobile/` | zeigt dieselbe Oberfläche, holt alles vom Server |
| Oberfläche | `src/` | einmal für alle Geräte (React, TypeScript) |
| Server einrichten | `deploy/` | ein Skript für einen gemieteten Linux-Server |

Getestet ist nur auf dem Mac, das iPhone im Simulator. Windows und Linux sind vorbereitet, aber ungeprüft.

## Auf dem Mac starten

1. `bun install`
2. Entwickeln: `npx tauri dev`
3. App mit Widget bauen: `APPLE_SIGNING_IDENTITY="Apple Development" npx tauri build --bundles app`

Die App liegt danach in `target/release/bundle/macos/Skinwatch.app`. Ohne Server läuft der Dienst in der Mac-App selbst.

## Server einrichten

Voraussetzung: Ubuntu oder Debian, mindestens 2 GB RAM, Anmeldung per SSH-Schlüssel als `root`, Ports 80 und 443 offen.

1. `deploy/deploy.sh root@SERVER-IP`, mit eigener Domain `deploy/deploy.sh root@SERVER-IP skins.example.org`
2. Den Kopplungslink am Ende in der Mac-App unter Einstellungen, Server einfügen.
3. Weitere Geräte fügst du in der App unter Einstellungen, Geräte per QR-Code hinzu.

Ohne Domain nutzt das Skript `1-2-3-4.sslip.io`, einen fremden DNS-Dienst. Dasselbe Skript spielt auch Updates ein, die Daten bleiben.

| Aufgabe auf dem Server | Befehl in `/opt/skinwatch` |
|---|---|
| neuer Kopplungslink | `docker compose exec server skinwatch-server pair` |
| Meldungen ansehen | `docker compose logs --tail 50 server` |
| alte Images löschen | `docker image prune` |

Jeden Tag entsteht eine Kopie der Datenbank im Volume `backup`, sieben Tage lang. Sie liegt auf derselben Festplatte und enthält weder API-Schlüssel noch Geräte.

## API-Schlüssel

Die meisten Seiten brauchen keinen Schlüssel. Für echte Preise von CS.Money, BUFF Market, SkinLand und SkinFlow braucht es einen kostenlosen Schlüssel von CSMarketAPI, einzutragen unter Marktplätze. Der Schlüssel liegt im Schlüsselbund des Macs oder auf deinem Server.

## Grenzen

- Preise beim Verkaufen sind Schätzungen: eigener Angebotspreis, gedeckelt durch echte Verkäufe oder das billigste Angebot.
- Steam wird nur abgefragt, wenn du einen Skin öffnest oder selbst aktualisierst. Automatische Abfragen verbieten die Steam-Regeln.
- Steam-Guthaben zählt nicht als Geld.
- Gebühren ohne offizielle Quelle sind in der App markiert und lassen sich dort ändern.
- Die Preisdaten mancher Seiten sind nur für private Nutzung gedacht. Vor einer Veröffentlichung der App die Nutzungsbedingungen klären.

## Tests

- `cargo nextest run --workspace` und `cargo clippy --workspace --all-targets -- -D warnings`
- `npx tsc --noEmit` und `npx vitest run`
- `widget/test.sh`

Oberfläche mit Beispieldaten: `npx vite`, dann `http://localhost:1420`. Schalter: `?ios`, `?remote`, `?offline`, `?empty`, `?onboarding`.

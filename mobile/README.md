# Skinwatch für iPhone

Tauri-App ohne eigene Preis-Engine. Sie zeigt dieselbe Oberfläche wie die Desktop-App und spricht mit deinem `skinwatch-server`.

## Auf dein iPhone bringen

1. Xcode, Einstellungen, Accounts: mit deinem Apple-Account anmelden. Ein kostenloser Account reicht zum Testen.
2. Team-ID ablesen, das ist der Wert hinter `OU=`:
   `security find-certificate -c "Apple Development" -p | openssl x509 -noout -subject`
3. iPhone per Kabel anschließen, entsperren und „Vertrauen“ tippen. Danach auf dem iPhone unter Einstellungen, Datenschutz & Sicherheit den Entwicklermodus einschalten und neu starten.
4. Installieren und starten. Dabei legt Xcode in deinem Account App-ID, Gerät und Profil an:
   `cd mobile && VITE_SKINWATCH_SERVER=https://skins.example.org APPLE_DEVELOPMENT_TEAM=<Team-ID> bunx tauri ios run --release --no-watch "<Name des iPhones>"`
5. Meldet das iPhone „Nicht vertrauenswürdiger Entwickler“: Einstellungen, Allgemein, VPN & Geräteverwaltung, deinen Namen antippen und vertrauen.
6. In der App mit E-Mail und Passwort anmelden.

Mit kostenlosem Account läuft die App 7 Tage, dann Schritt 4 wiederholen. Mit dem Apple Developer Program (99 US-Dollar im Jahr) fällt das weg, und TestFlight geht auch.

Sagt Apple, dass `dev.skinwatch.app` schon vergeben ist: `identifier` in `mobile/tauri.conf.json` und `PRODUCT_BUNDLE_IDENTIFIER` in `mobile/gen/apple/project.yml` ändern, dann in `mobile/gen/apple` einmal `xcodegen` ausführen.

## Im Simulator

`cd mobile && VITE_SKINWATCH_SERVER=https://skins.example.org bunx tauri ios run "iPhone 17 Pro"`

Xcode braucht dafür die Simulator-Version, die zu ihm passt: `xcodebuild -downloadPlatform iOS`.

## Gut zu wissen

- Der Zugangsschlüssel liegt im iOS-Schlüsselbund, nur auf diesem Gerät.
- `UIApplicationSceneManifest` in `Info.ios.plist` muss bleiben. Apple verlangt den Eintrag ab iOS 27, und ohne ihn ist das Querformat kaputt.
- `TAURI_APP_PATH` in `gen/apple/project.yml` muss bleiben, sonst baut Xcode die Desktop-App. Deshalb `tauri ios init` nicht noch einmal ausführen.

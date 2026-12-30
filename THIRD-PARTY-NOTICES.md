# Fremde Bestandteile

## csgo-fade-percentage-calculator

Die Fade-Tabellen und die Formel in `crates/planner/src/fade.rs` stammen aus https://github.com/chescos/csgo-fade-percentage-calculator.

```text
MIT License

Copyright (c) 2022 chescos

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

```

## cs2-demoviewer und demoparser

`demo/` liest Demos mit dem Parser aus https://github.com/dannycake/cs2-demoviewer (Copyright (c) 2026 dannycake), der auf https://github.com/LaihoE/demoparser aufbaut. Beide stehen unter der MIT-Lizenz mit dem Text oben.

## Fadenkreuz-Codes

`src/features/matches/replay/crosshair.ts` liest die Fadenkreuz-Codes aus der Demo mit eigenem Code. Das Format beschreiben https://github.com/akiver/csgo-sharecode (Copyright (c) 2017-present AkiVer) und https://github.com/JDD310/CS2-Crosshair-Converter (Copyright (c) 2026 John Dennis), beide MIT-Lizenz.

## steam-vent

Der Server spricht mit Steam über https://codeberg.org/steam-vent/steam-vent (Copyright (c) Robin Appelman), MIT-Lizenz mit dem Text oben.

## three.js

Die 3D-Ansicht der Matches nutzt https://github.com/mrdoob/three.js, Copyright © 2010-2026 three.js authors, MIT-Lizenz mit dem Text oben.

## cs2-combo-viewer

Skins, Handschuhe und Modelle zeichnet die 3D-Ansicht der Matches mit Code aus `viewer3d/viewer`. Er baut auf https://github.com/shb327/cs2-combo-viewer (Copyright (c) 2026 shb327) auf, über den Fork https://github.com/Misteurttv/cs2-skins-3d, MIT-Lizenz mit dem Text oben.

## Profi-Spiele

Die Durchschnittswerte in `crates/matches/src/pros.json` sind aus 35 Demos des Datensatzes „OpenCS2“ berechnet: https://huggingface.co/datasets/blanchon/opencs2_dataset_demo von blanchon, Lizenz CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Die Demos stammen von HLTV.org. Skinwatch hat sie ausgewertet und zusammengefasst, keine Demo und kein Spielername ist enthalten.

## Karten

`viewer3d/pipeline/maps.mjs` lädt Wände und Übersichtsbilder aus https://github.com/pnxenopoulos/awpy-data. Sie stammen aus Counter-Strike 2, © Valve Corporation, und liegen nicht im Repo.

## Waffen, Figuren und Bewegungen

Die Modelle, Texturen, Bewegungen und Flammen in der 3D-Ansicht stammen aus Counter-Strike 2, © Valve Corporation. Sie liegen nicht im Repo und stehen nicht unter der MIT-Lizenz dieses Projekts. `viewer3d/` holt sie beim Bauen, siehe `viewer3d/README.md`.

## Skin-Bilder

Die Skin-Bilder in `public/landing` und auf `public/og.png` stammen aus Counter-Strike 2, © Valve Corporation. Sie stehen nicht unter der MIT-Lizenz dieses Projekts. Skinwatch gehört nicht zu Valve.

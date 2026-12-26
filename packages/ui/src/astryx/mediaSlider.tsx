// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Regler des BasedMediaPlayer als eigener Teil: der Astryx-Slider (~32 kB samt Touch-Steuerung) gehört sonst zum
// Startskript, obwohl ihn nur Video- und Audio-Blöcke brauchen (media.tsx lädt ihn in der ersten Ruhepause vor).
export { Slider } from "@astryxdesign/core/Slider";

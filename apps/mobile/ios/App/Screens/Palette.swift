// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// The colours of Based on iPhone. The values come from packages/design-tokens/tokens.json, and a test compares them
/// (apps/web/src/mobile/nativePalette.test.ts). Text is `.primary`: ink of iOS and of Based are the same.
enum Palette {
    static let groundColor = pair(0xF7F7F6, 0x141517) // phone-ground
    static let ground = Color(uiColor: groundColor)
    static let card = Color(uiColor: pair(0xFFFFFF, 0x1C1D20)) // phone-card
    static let panel = Color(uiColor: pair(0xFFFFFF, 0x202125)) // phone-panel
    static let well = Color(uiColor: pair(0xF1F1EF, 0x2B2D31)) // phone-panel-well
    static let raised = Color(uiColor: pair(0xE9E9E6, 0x383A40)) // phone-panel-raised
    static let quiet = Color(uiColor: pair(0x66666A, 0x9B9CA3)) // phone-quiet
    static let action = Color(uiColor: pair(0x0A66F0, 0x1470F5)) // button
    static let danger = Color(uiColor: pair(0xB3261E, 0xF2867E)) // danger
    /// Behind white text on the leading swipe.
    static let swipeQuiet = Color(uiColor: .systemGray)

    private static func pair(_ light: UInt32, _ dark: UInt32) -> UIColor {
        UIColor { $0.userInterfaceStyle == .dark ? color(dark) : color(light) }
    }

    private static func color(_ hex: UInt32) -> UIColor {
        UIColor(red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

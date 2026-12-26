// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI

/// The colours of Based on iPhone. The values come from packages/design-tokens/tokens.json, and a test compares them
/// (apps/web/src/mobile/nativePalette.test.ts). Text is `.primary`: ink of iOS and of Based are the same.
enum Palette {
    static let groundColor = pair(0xF7F7F6, 0x141517) // phone-ground
    static let ground = Color(uiColor: groundColor)
    static let paperColor = pair(0xFFFFFF, 0x141517) // phone-paper
    static let card = Color(uiColor: pair(0xFFFFFF, 0x1C1D20)) // phone-card
    static let panel = Color(uiColor: pair(0xFFFFFF, 0x202125)) // phone-panel
    static let wellColor = pair(0xF1F1EF, 0x2B2D31) // phone-panel-well
    static let well = Color(uiColor: wellColor)
    static let raised = Color(uiColor: raisedColor)
    static let quietColor = pair(0x66666A, 0x9B9CA3) // phone-quiet
    static let quiet = Color(uiColor: quietColor)
    static let action = Color(uiColor: pair(0x0A66F0, 0x1470F5)) // button
    /// Blue words and marks on the ground. `action` is for what stands behind white text, too dark for words at night.
    static let accent = Color(uiColor: pair(0x0A66F0, 0x5CA3FF)) // accent: blue words, `action` is for blue areas with white on them
    static let dangerColor = pair(0xB3261E, 0xF2867E) // danger
    static let danger = Color(uiColor: dangerColor)
    static let synced = Color(uiColor: pair(0x3F8A5C, 0x5DB07E)) // synced: green in charts
    /// Behind white text on the leading swipe.
    static let swipeQuiet = Color(uiColor: .systemGray)

    /// The colours of blocks and words in a page.
    static let inks: [String: UIColor] = [
        "brown": pair(0x9F6B53, 0xBA856F), // block-brown-text
        "orange": pair(0xD9730D, 0xC77D48), // block-orange-text
        "yellow": pair(0xCB912F, 0xCA9849), // block-yellow-text
        "green": pair(0x448361, 0x529E72), // block-green-text
        "blue": pair(0x337EA9, 0x379AD3), // block-blue-text
        "purple": pair(0x9065B0, 0x9D68D3), // block-purple-text
        "pink": pair(0xC14C8A, 0xD15796), // block-pink-text
        "red": pair(0xD44C47, 0xDF5452), // block-red-text
        "gray": quietColor
    ]
    static let grounds: [String: UIColor] = [
        "brown": pair(0xF4EEEE, 0x4A3228), // block-brown
        "orange": pair(0xFBECDD, 0x5C3B23), // block-orange
        "yellow": pair(0xFBF3DB, 0x564328), // block-yellow
        "green": pair(0xEDF3EC, 0x243D30), // block-green
        "blue": pair(0xE7F3F8, 0x143A4E), // block-blue
        "purple": pair(0xF6F3F9, 0x3C2D49), // block-purple
        "pink": pair(0xFAF1F5, 0x4E2C3C), // block-pink
        "red": pair(0xFDEBEC, 0x522E2A), // block-red
        "gray": wellColor
    ]

    /// The tables of the first start. On Home they give the cards their colour, in empty places the figures stand on them.
    static let desks: [String: UIColor] = [
        "sun": pair(0xFFDF7E, 0xF3CD62), // desk-sun
        "mint": pair(0xC4EBD0, 0xABDDBB), // desk-mint
        "sky": pair(0xCBE2FF, 0xB4D2FA), // desk-sky
        "peach": pair(0xFFD9BC, 0xF8C5A0), // desk-peach
        "lilac": pair(0xDDD3FF, 0xCCBEFA) // desk-lilac
    ]
    static func desk(_ tone: String?) -> Color { Color(uiColor: tone.flatMap { desks[$0] ?? grounds[$0] } ?? wellColor) }
    /// Text on a table: ink in the dark too.
    static let inkColor = UIColor(red: 0x1D / 255, green: 0x1D / 255, blue: 0x1F / 255, alpha: 1)

    /// The open one among capsules: paper in the light, a step brighter in the dark.
    static let chosenColor = UIColor { $0.userInterfaceStyle == .dark ? color(0x383A40) : color(0xFFFFFF) }
    static let raisedColor = pair(0xE9E9E6, 0x383A40) // phone-panel-raised

    private static func pair(_ light: UInt32, _ dark: UInt32) -> UIColor {
        UIColor { $0.userInterfaceStyle == .dark ? color(dark) : color(light) }
    }

    private static func color(_ hex: UInt32) -> UIColor {
        UIColor(red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

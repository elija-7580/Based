// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import SwiftUI
import UIKit

/// "Turn into" in place of the keyboard, as high as it. A menu would cover the line it is about.
final class TurnPanel: UIInputView {
    private static let rows: CGFloat = 6, gap: CGFloat = 8
    private let content: UIView & UIContentView
    private let pick: (String) -> Void

    /// `kind` is what the block at the caret is now.
    init(kind: String, window: UIWindow?, pick: @escaping (String) -> Void) {
        self.pick = pick
        let bottom = window?.safeAreaInsets.bottom ?? 0, whole = Self.rows * TurnList.row + Self.gap * 2 + bottom
        // On its side the iPhone is lower than all kinds together. Then they roll, and the line keeps its room.
        let height = min(whole, (window?.bounds.height ?? .infinity) * 0.45)
        content = UIHostingConfiguration { TurnList(kind: kind, pick: pick) }.margins(.all, 0).makeContentView()
        super.init(frame: CGRect(x: 0, y: 0, width: 320, height: height), inputViewStyle: .keyboard)
        content.backgroundColor = .clear
        content.frame = CGRect(x: 0, y: Self.gap, width: bounds.width, height: bounds.height - Self.gap - bottom)
        content.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(content)
    }
    required init?(coder: NSCoder) { nil }

    func show(kind: String) { content.configuration = UIHostingConfiguration { TurnList(kind: kind, pick: pick) }.margins(.all, 0) }
}

private struct TurnList: View {
    static let row: CGFloat = 48
    let kind: String
    let pick: (String) -> Void
    @Environment(\.dynamicTypeSize) private var type
    @ScaledMetric(relativeTo: .body) private var sign: CGFloat = 28

    /// How the page names the kinds that are called otherwise in a command.
    private static let names = ["heading1": "h1", "heading2": "h2", "heading3": "h3", "bulletedList": "bullet", "numberedList": "number"]

    /// In half the width “Heading 1” lost its number before the accessibility sizes begin (Astra F143).
    private var single: Bool { type >= .xxLarge }

    var body: some View {
        ScrollView {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: single ? 1 : 2), spacing: 0) {
                ForEach(PageBar.kinds, id: \.id) { item in
                    let on = (Self.names[item.id] ?? item.id) == kind
                    Button { Haptics.shared.play(.selection); pick(item.id) } label: {
                        HStack(spacing: 10) {
                            Image(sign: item.symbol).foregroundStyle(Palette.quiet).frame(width: sign)
                            Text(item.title).lineLimit(single ? 2 : 1).multilineTextAlignment(.leading)
                            Spacer(minLength: 0)
                            if on { Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(Palette.action) }
                        }
                        .font(.body).foregroundStyle(.primary)
                        .padding(.horizontal, 12).frame(minHeight: Self.row).contentShape(Rectangle())
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityAddTraits(on ? .isSelected : [])
                    .accessibilityIdentifier("turn-" + item.id)
                }
            }
            .padding(.horizontal, 12)
        }
        .scrollBounceBehavior(.basedOnSize)
    }
}

// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import UIKit

/// The places of the workspace beside each other at the top: its own sign, then one capsule each. Only the open one says
/// its name (docs/design/elements.md, "Telefon").
final class CapsuleRow: UIView {
    var choose: ((String) -> Void)?
    let workspace: UIButton = PlacesButton(type: .system)
    private let stack = CapsuleStack()
    private var capsules: [CapsuleButton] = []

    override init(frame: CGRect) {
        super.init(frame: frame)
        var look = UIButton.Configuration.filled()
        look.cornerStyle = .capsule
        look.baseBackgroundColor = Palette.desks["sun"]
        look.baseForegroundColor = Palette.inkColor
        look.contentInsets = .zero
        look.titleTextAttributesTransformer = CapsuleButton.font(.bold)
        workspace.configuration = look
        workspace.showsMenuAsPrimaryAction = true
        workspace.accessibilityIdentifier = "native-places"
        workspace.showsLargeContentViewer = true
        workspace.addInteraction(UILargeContentViewerInteraction())
        stack.spacing = 6
        stack.alignment = .center
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.addArrangedSubview(workspace)
        stack.setCustomSpacing(10, after: workspace)
        addSubview(stack)
        let trailing = stack.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor)
        trailing.priority = .defaultHigh
        NSLayoutConstraint.activate([
            workspace.widthAnchor.constraint(equalToConstant: 38), workspace.heightAnchor.constraint(equalToConstant: 38),
            stack.leadingAnchor.constraint(equalTo: leadingAnchor), stack.centerYAnchor.constraint(equalTo: centerYAnchor), trailing
        ])
    }

    required init?(coder: NSCoder) { nil }

    /// The first sign reaches a little over the edge, as every other one does over its own.
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool { bounds.insetBy(dx: -4, dy: 0).contains(point) }

    /// Takes all the room the bar has. Bars of iOS centre a title that is smaller.
    override var intrinsicContentSize: CGSize { CGSize(width: UIView.layoutFittingExpandedSize.width, height: 44) }

    func show(_ tabs: [BarsState.Tab], open: String, workspace name: String?) {
        let name = name ?? "Workspace"
        let letter = name.first.map { String($0).uppercased() } ?? "B"
        if workspace.configuration?.title != letter { workspace.configuration?.title = letter }
        workspace.accessibilityLabel = "\(name), all places"
        workspace.largeContentTitle = name
        let same = capsules.map(\.id) == tabs.map(\.id)
        if !same {
            capsules.forEach { $0.removeFromSuperview() }
            capsules = tabs.map { tab in
                let made = CapsuleButton(id: tab.id)
                made.addAction(UIAction { [weak self] _ in self?.choose?(tab.id) }, for: .touchUpInside)
                stack.addArrangedSubview(made)
                return made
            }
        }
        let fill = { for (tab, capsule) in zip(tabs, self.capsules) { capsule.show(tab, open: tab.id == open) } }
        guard same, window != nil, !UIAccessibility.isReduceMotionEnabled else { fill(); return }
        UIView.animate(withDuration: 0.32, delay: 0, usingSpringWithDamping: 1, initialSpringVelocity: 0, options: [.allowUserInteraction, .beginFromCurrentState]) { fill(); self.layoutIfNeeded() }
    }
}

final class CapsuleButton: UIButton {
    let id: String
    private let dot = UIView()
    private var tab: BarsState.Tab?
    private var open = false

    init(id: String) {
        self.id = id
        super.init(frame: .zero)
        accessibilityIdentifier = "tab-" + id
        // On a narrow phone the closed signs move together, so that the open place keeps its whole name.
        let wide = widthAnchor.constraint(greaterThanOrEqualToConstant: 44)
        wide.priority = UILayoutPriority(740)
        showsLargeContentViewer = true
        addInteraction(UILargeContentViewerInteraction())
        layer.shadowColor = UIColor.black.cgColor
        layer.shadowRadius = 6
        layer.shadowOffset = CGSize(width: 0, height: 2)
        dot.backgroundColor = UIColor(Palette.action)
        dot.layer.cornerRadius = 4.5
        dot.isUserInteractionEnabled = false
        dot.translatesAutoresizingMaskIntoConstraints = false
        addSubview(dot)
        NSLayoutConstraint.activate([
            heightAnchor.constraint(equalToConstant: 38), widthAnchor.constraint(greaterThanOrEqualToConstant: 36), wide,
            dot.widthAnchor.constraint(equalToConstant: 9), dot.heightAnchor.constraint(equalToConstant: 9),
            dot.topAnchor.constraint(equalTo: topAnchor, constant: 6), dot.centerXAnchor.constraint(equalTo: centerXAnchor, constant: 11)
        ])
    }

    required init?(coder: NSCoder) { nil }

    static func font(_ weight: UIFont.Weight) -> UIConfigurationTextAttributesTransformer {
        UIConfigurationTextAttributesTransformer { old in var new = old; new.font = .systemFont(ofSize: 16, weight: weight); return new }
    }

    func show(_ next: BarsState.Tab, open: Bool) {
        guard next != tab || open != self.open else { return }
        tab = next
        self.open = open
        var look = UIButton.Configuration.filled()
        look.cornerStyle = .capsule
        look.image = Sign.image(next.symbol, 22)
        look.imagePadding = 7
        look.baseForegroundColor = open ? .label : Palette.quietColor
        look.baseBackgroundColor = open ? Palette.chosenColor : .clear
        look.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: open ? 13 : 7, bottom: 0, trailing: open ? 15 : 7)
        look.titleTextAttributesTransformer = Self.font(.semibold)
        look.titleLineBreakMode = .byTruncatingTail
        if open { look.title = next.label }
        configuration = look
        setContentCompressionResistancePriority(UILayoutPriority(open ? 745 : 740), for: .horizontal)
        layer.shadowOpacity = open ? 0.08 : 0
        dot.isHidden = open || next.badge == nil
        largeContentTitle = next.label
        largeContentImage = look.image
        accessibilityLabel = next.label
        accessibilityValue = next.badge.map { "\($0) new" }
        bringSubviewToFront(dot)
    }

    override var accessibilityTraits: UIAccessibilityTraits {
        get { open ? [.button, .selected] : .button }
        set { super.accessibilityTraits = newValue }
    }

    /// 44 points for the finger, the drawing is a little lower. The row around it has to let the finger through as well.
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool { bounds.insetBy(dx: min(-3, (bounds.width - 44) / 2), dy: -4).contains(point) }
}

/// As high as its capsules, but a finger just above or below still reaches them.
private final class CapsuleStack: UIStackView {
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool { bounds.insetBy(dx: -4, dy: -4).contains(point) }
}

private final class PlacesButton: UIButton {
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool { bounds.insetBy(dx: min(-3, (bounds.width - 44) / 2), dy: -4).contains(point) }
}

/// Floats over what scrolls: glass since iOS 26, before that the material of the bars with a soft shadow.
final class FloatingView: UIView {
    private let plate: UIVisualEffectView
    /// Very large letters stay readable through glass and mix with what stands on it (#681). Then the button is solid.
    private let solid = UIView()

    init(_ content: UIView) {
        if #available(iOS 26, *) {
            let glass = UIGlassEffect()
            glass.isInteractive = true
            plate = UIVisualEffectView(effect: glass)
            plate.cornerConfiguration = .capsule()
        } else {
            plate = UIVisualEffectView(effect: UIBlurEffect(style: .systemThickMaterial))
            plate.clipsToBounds = true
        }
        super.init(frame: .zero)
        solid.backgroundColor = Palette.chosenColor
        solid.isUserInteractionEnabled = false
        solid.isHidden = !traitCollection.preferredContentSizeCategory.isAccessibilityCategory
        addSubview(solid)
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (view: FloatingView, _: UITraitCollection) in
            view.solid.isHidden = !view.traitCollection.preferredContentSizeCategory.isAccessibilityCategory
        }
        if #unavailable(iOS 26) {
            layer.shadowColor = UIColor.black.cgColor
            layer.shadowOpacity = 0.12
            layer.shadowRadius = 12
            layer.shadowOffset = CGSize(width: 0, height: 4)
        }
        for (view, parent) in [(plate as UIView, self as UIView), (content, plate.contentView)] {
            view.translatesAutoresizingMaskIntoConstraints = false
            parent.addSubview(view)
            NSLayoutConstraint.activate([
                view.topAnchor.constraint(equalTo: parent.topAnchor), view.bottomAnchor.constraint(equalTo: parent.bottomAnchor),
                view.leadingAnchor.constraint(equalTo: parent.leadingAnchor), view.trailingAnchor.constraint(equalTo: parent.trailingAnchor)
            ])
        }
    }

    required init?(coder: NSCoder) { nil }

    override func layoutSubviews() {
        super.layoutSubviews()
        solid.frame = bounds
        solid.layer.cornerRadius = bounds.height / 2
        if #available(iOS 26, *) { return }
        plate.layer.cornerRadius = bounds.height / 2
        layer.shadowPath = UIBezierPath(roundedRect: bounds, cornerRadius: bounds.height / 2).cgPath
    }
}

/// The one row at the bottom: search, ask, something new.
final class BottomRow: UIStackView {
    static let height: CGFloat = 52
    let search = UIButton(type: .system)
    let create = UIButton(type: .system)
    let accessory = AskAccessory()
    private lazy var left = FloatingView(search)
    private lazy var middle = FloatingView(accessory)
    private lazy var right = FloatingView(create)
    private let gap = UIView()
    /// What a tap on the button for something new presses. Without it the tap opens the menu.
    private(set) var makes: String?

    init() {
        super.init(frame: .zero)
        spacing = 10
        for (button, symbol, name, id) in [(search, "magnifyingglass", "Search", "native-search"), (create, "square.and.pencil", "New", "native-create")] {
            var look = UIButton.Configuration.plain()
            look.image = Sign.image(symbol, 24)
            look.baseForegroundColor = .label
            look.contentInsets = .zero
            button.configuration = look
            button.accessibilityLabel = name
            button.accessibilityIdentifier = id
            button.showsLargeContentViewer = true
            button.largeContentTitle = name
            button.addInteraction(UILargeContentViewerInteraction())
        }
        for part in [left, middle, gap, right] { addArrangedSubview(part) }
        gap.setContentHuggingPriority(.fittingSizeLevel, for: .horizontal)
        NSLayoutConstraint.activate([
            heightAnchor.constraint(equalToConstant: Self.height),
            left.widthAnchor.constraint(equalToConstant: Self.height), right.widthAnchor.constraint(equalToConstant: Self.height)
        ])
    }

    required init(coder: NSCoder) { fatalError() }

    /// Between the buttons the finger belongs to what lies behind.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let hit = super.hitTest(point, with: event)
        return hit === self || hit === gap ? nil : hit
    }

    func show(_ state: BarsState) {
        // A chat has its own field, a mail its own answers: there is one row at the bottom, never two. Only a recording that
        // runs stays in sight there.
        let chat = ScreenStage.isChat(state.screen) || ScreenStage.isThread(state.screen)
        let asks = state.recording != nil || !chat && (state.ask != nil || state.speak != nil)
        left.isHidden = chat
        middle.isHidden = !asks
        gap.isHidden = asks
        let made = state.actions.first { $0.create == true && $0.disabled != true }
        makes = made?.menu == true ? nil : made?.id
        right.isHidden = chat || state.creates != true && made == nil
        create.accessibilityLabel = made?.menu == true ? "New" : made?.label ?? "New"
        create.showsMenuAsPrimaryAction = makes == nil
        accessory.show(state)
        isHidden = state.covered || state.plain == true || state.screen == "search" || state.picks == true && state.recording == nil || chat && !asks
    }
}

// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import UIKit
import XCTest

/// Taps through the installed app and checks that the elements of iOS do what the workspace says. Every step leaves a
/// picture in $BASED_PHOTOS, so a change can be looked at in light and dark (ios/ui-test.sh).
final class BasedUITests: XCTestCase {
    private var app: XCUIApplication!
    /// ui-test.sh runs the test once per appearance.
    private let look = ProcessInfo.processInfo.environment["BASED_LOOK"] ?? "light"

    override func setUp() { continueAfterFailure = true }

    /// What stood there when a test failed, up to three times, as a picture and in words: on another machine nobody sees it.
    private var told = 0
    override func record(_ issue: XCTIssue) {
        // Xcode also reports things here that fail nothing.
        if told < 3, [.assertionFailure, .thrownError, .uncaughtException].contains(issue.type) {
            told += 1
            let name = "FAIL-" + (self.name.split(separator: " ").last.map { String($0.dropLast()) } ?? "test") + (told > 1 ? "-\(told)" : "")
            photo(name)
            if let app, let folder = ProcessInfo.processInfo.environment["BASED_PHOTOS"] {
                let words = app.state == .runningForeground ? app.debugDescription : "The app is not running (\(app.state.rawValue))."
                try? (issue.compactDescription + "\n" + words).write(toFile: folder + "/\(look)-\(name).txt", atomically: true, encoding: .utf8)
            }
        }
        super.record(issue)
    }

    /// `mail`: with a mail server that only lives in the app. `asks`: with a conversation in which an agent asks for permission.
    /// `models`: with a server whose Claude subscription is signed in, also only inside the app.
    /// `pad`: on an iPad, with nothing but a table. `decisions`: made-up requests in the inbox that exist on the screen only.
    private func launch(mail: Bool = false, asks: Bool = false, decisions: Bool = false, models: Bool = false, peers: Bool = false, pad: Bool = false, slow: Int? = nil, speech: String? = nil, scan: String? = nil, arguments: [String] = []) throws {
        app = XCUIApplication()
        app.launchArguments = arguments
        let seed = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "seed", withExtension: "js"))
        let server = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "mail", withExtension: "js"))
        let accounts = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "models", withExtension: "js"))
        app.launchEnvironment["BASED_UI_TEST_SCRIPT"] = try (models ? String(contentsOf: accounts, encoding: .utf8) + "\n" : "") + (asks ? "window.basedAsks = true;\n" : "") + (decisions ? "window.basedDecisions = true;\n" : "") + (peers ? "window.basedPeers = true;\n" : "") + (pad ? "window.basedPad = true;\n" : "") + (slow.map { "window.basedSlowDays = \($0);\n" } ?? "") + (mail ? String(contentsOf: server, encoding: .utf8) + "\n" : "") + String(contentsOf: seed, encoding: .utf8)
        app.launchEnvironment["BASED_SPEECH"] = speech
        app.launchEnvironment["BASED_SCAN"] = scan
        app.launch()
        XCTAssertTrue(app.images["Examples ready"].waitForExistence(timeout: 120), "The examples did not load")
        if !pad { XCTAssertTrue(app.buttons["tab-home"].waitForExistence(timeout: 8), "No places at the top") }
        pause(1.5)
    }

    private func pause(_ seconds: TimeInterval) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }

    /// One finger from here to there. A slow simulator hands over a drag in one piece now and then, and then nothing moves.
    /// What the app got stands in NOTES ("Touch … after n moves"). A second try has to do; its picture says that one got lost.
    private func drag(_ from: XCUICoordinate, to end: XCUICoordinate, _ name: String, velocity: XCUIGestureVelocity = .default, until done: () -> Bool) -> Bool {
        var tries = 0
        for turn in 1...4 {
            let lost = XCTDarwinNotificationExpectation(notificationName: "com.friedrich-ulrich.based.next.finger-lost")
            from.press(forDuration: 0.05, thenDragTo: end, withVelocity: velocity, thenHoldForDuration: 0.1)
            if done() { return true }
            photo("LOST-\(name)-\(turn)")
            // A finger that Xcode took away doesn't count (`tap`).
            if XCTWaiter().wait(for: [lost], timeout: 0.1) != .completed { tries += 1 }
            if tries == 2 { return false }
        }
        return false
    }
    private func spot(_ x: CGFloat, _ y: CGFloat, of element: XCUIElement? = nil) -> XCUICoordinate {
        (element ?? app).coordinate(withNormalizedOffset: CGVector(dx: x, dy: y))
    }

    private func photo(_ name: String) {
        guard let folder = ProcessInfo.processInfo.environment["BASED_PHOTOS"],
              let data = XCUIScreen.main.screenshot().image.jpegData(compressionQuality: 0.82) else { return }
        try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
        XCTAssertNoThrow(try data.write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(look)-\(name).jpg")))
    }

    /// Xcode now and then takes its artificial finger away in the middle of a tap ("digitizer did disappear" in the log of the
    /// simulator), and iOS cancels the touch. A person's finger can't do that. The app says so (`TouchWitness`), and only when
    /// nothing of its own took the tap: then, and never otherwise, the finger comes down once more.
    private func tap(_ finger: () -> Void) {
        for turn in 1...3 {
            let lost = XCTDarwinNotificationExpectation(notificationName: "com.friedrich-ulrich.based.next.finger-lost")
            finger()
            guard turn < 3, XCTWaiter().wait(for: [lost], timeout: 0.1) == .completed else { return }
            print("Xcode lost its finger, tap \(turn) again")
        }
    }

    private func press(_ element: XCUIElement, _ what: String, line: UInt = #line) {
        guard element.waitForExistence(timeout: 8) else { XCTFail("Missing: \(what)", line: line); return }
        tap { element.tap() }
        pause(1.2)
    }

    /// The capsules stand at the start of a place. From deeper down the way there leads back first, as for a person.
    private func tab(_ name: String, line: UInt = #line) {
        if name == "Search" {
            press(app.buttons["native-search"].firstMatch, "the search", line: line)
            // A cold simulator takes its time until the field is there.
            XCTAssertTrue(app.searchFields.firstMatch.waitForExistence(timeout: 15), "The search does not open", line: line)
            return
        }
        let wanted = capsule(name)
        // On a busy Mac the way back takes seconds, and the button of the screen being left is still there to be asked for.
        // Whoever looks at the screen waits until it stands before going back once more.
        for turn in 0..<5 {
            if turn == 0 ? wanted.exists : wanted.waitForExistence(timeout: 5) { break }
            bar("native-back", line: line)
        }
        press(wanted, "capsule \(name)", line: line)
    }
    private func capsule(_ name: String) -> XCUIElement {
        app.buttons[["Home": "tab-home", "Inbox": "tab-notifications", "Tasks": "tab-tasks", "Chat": "tab-chat"][name] ?? name].firstMatch
    }
    /// The button at the bottom right makes what fits the screen.
    private func create(line: UInt = #line) { press(app.buttons["native-create"].firstMatch, "the button for something new", line: line) }
    private var top: XCUIElement { app.staticTexts["home-date"].firstMatch }
    /// Home shows its beginning. Asked whether it can be tapped while the list still runs, XCTest ends the test by itself.
    private func atTop() -> Bool {
        for _ in 0..<12 {
            if top.exists, top.frame.minY >= app.navigationBars.firstMatch.frame.maxY - 8 { return true }
            pause(0.4)
        }
        return false
    }
    /// From the darkest to the brightest point of an element, 0 to 1.
    private func contrast(_ element: XCUIElement, in part: CGRect? = nil) -> CGFloat {
        let shot = element.screenshot().image, scale = shot.scale
        let whole = shot.cgImage
        guard let image = part.map({ whole?.cropping(to: CGRect(x: $0.minX * scale, y: $0.minY * scale, width: $0.width * scale, height: $0.height * scale)) }) ?? whole else { return 0 }
        let width = image.width, height = image.height
        var points = [UInt8](repeating: 0, count: width * height)
        guard let paper = CGContext(data: &points, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return 0 }
        paper.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        return CGFloat((points.max() ?? 0) - (points.min() ?? 0)) / 255
    }

    private func bar(_ id: String, line: UInt = #line) { press(app.navigationBars.buttons[id].firstMatch, id, line: line) }
    private func row(_ words: String, line: UInt = #line) {
        var wanted = find(words)
        if !wanted.exists {
            // Home only knows the rows near the screen. Like a person, the finger rolls on until it is there.
            wanted = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", words)).firstMatch
            free(wanted)
        }
        shelf(to: wanted)
        press(wanted, words, line: line)
    }

    /// A card of "Jump back in" beside the screen can't be tapped. The finger pushes the shelf until it is there.
    private func shelf(to card: XCUIElement) {
        let width = app.frame.width
        // With large text the shelf lies below the screen, and there no finger reaches it.
        if card.exists, !(0..<width).contains(card.frame.midX) { free(card) }
        for _ in 0..<3 {
            guard card.exists, !(0..<width).contains(card.frame.midX) else { return }
            let left = card.frame.midX >= width, middle = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: width / 2, dy: card.frame.midY))
            middle.press(forDuration: 0.05, thenDragTo: middle.withOffset(CGVector(dx: left ? -width * 0.45 : width * 0.45, dy: 0)), withVelocity: .default, thenHoldForDuration: 0.1)
            pause(0.8)
        }
    }

    /// In a list of SwiftUI or inside the workspace, wherever the words are.
    private func find(_ words: String) -> XCUIElement {
        let said = NSPredicate(format: "label CONTAINS %@ AND NOT (label MATCHES %@)", words, "(?s).{260,}")
        // First the row of that name: an answer further down may mention it too.
        let named = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", words)).firstMatch
        if named.waitForExistence(timeout: 4) { return named }
        let native = app.buttons.matching(said).firstMatch
        return native.waitForExistence(timeout: 4) ? native : app.webViews.descendants(matching: .any).matching(said).firstMatch
    }

    /// Opens what the search finds under this name, once it is sure that there is only one.
    private func openOnly(_ words: String, line: UInt = #line) {
        tab("Home", line: line)
        tab("Search", line: line)
        app.searchFields.firstMatch.typeText(words)
        let found = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", words))
        XCTAssertTrue(found.firstMatch.waitForExistence(timeout: 8), "The search does not find “\(words)”", line: line)
        pause(1)
        XCTAssertEqual(found.count, 1, "“\(words)” is not there exactly once", line: line)
        press(found.firstMatch, words, line: line)
    }

    /// XCTest also calls a button tappable that lies below the field of a chat. The finger rolls until it stands free.
    private func free(_ element: XCUIElement) {
        let height = app.frame.height
        for _ in 0..<8 where !element.exists || !(height * 0.18..<height * 0.78).contains(element.frame.midY) {
            // A long list draws only what is near: what is not there yet lies further down.
            let up = !element.exists || element.frame.midY > height / 2, from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: up ? 0.65 : 0.3))
            from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: up ? -height * 0.25 : height * 0.25)), withVelocity: .slow, thenHoldForDuration: 0.1)
            pause(0.6)
        }
    }

    private var list: XCUIElement { app.collectionViews.firstMatch }

    /// A list of SwiftUI only knows the rows near the screen, so one further down has to be looked for.
    private func scroll(to words: String, line: UInt = #line) -> XCUIElement {
        let wanted = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", words)).firstMatch
        // Asked whether a row can be tapped while the list still runs out, XCTest ends the test by itself. Its place says the same:
        // drawn, and above the row at the bottom or the keyboard.
        let keyboard = app.keyboards.firstMatch, row = app.frame.height * 0.87
        let stands = { wanted.exists && !wanted.frame.isEmpty && wanted.frame.maxY < (keyboard.exists ? min(row, keyboard.frame.minY - 50) : row + 20) }
        for _ in 0..<6 where !stands() {
            list.swipeUp(velocity: .slow)
            pause(0.6)
        }
        if !wanted.exists { XCTFail("Missing after scrolling: \(words)", line: line) }
        return wanted
    }

    /// The first start on a fresh device: the figures on their tables, and no bars before there is a place to go.
    /// Its name puts it first; afterwards the device holds the examples.
    func testAFirstStart() throws {
        app = XCUIApplication()
        app.launch()
        let begin = app.buttons["Start on this device"].firstMatch
        XCTAssertTrue(begin.waitForExistence(timeout: 90), "The first question did not come")
        pause(1.5)
        photo("00-start")
        XCTAssertFalse(app.buttons["native-create"].firstMatch.exists, "There are bars before the workspace exists")
        press(begin, "Start on this device")
        // The first step says "Continue tour".
        for step in 1...4 {
            let next = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Continue")).firstMatch
            guard next.waitForExistence(timeout: 8) else { break }
            photo("00-tour-\(step)")
            XCTAssertFalse(app.buttons["tab-home"].exists, "The tour has bars above it")
            XCTAssertTrue(next.isHittable, "The way on is cut off in step \(step)")
            press(next, "Continue")
        }
        photo("00-tour-end")
    }

    private static let largest = ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]

    /// The first start with the largest text. Made for the smallest phone, where the words need most of the room.
    func testAFirstStartLargest() throws {
        app = XCUIApplication()
        app.launchArguments = Self.largest
        app.launch()
        let begin = app.buttons["Start on this device"].firstMatch
        XCTAssertTrue(begin.waitForExistence(timeout: 90), "The first question did not come")
        pause(1.5)
        photo("00-largest-start")
        // Wherever the words stand, they have almost faded out 20 pt above the button. Cut off, they would be as dark there as above.
        let edge = begin.frame.minY
        var words: CGFloat = 0
        for turn in 0..<5 {
            words = max(words, contrast(app, in: CGRect(x: 24, y: edge - 110, width: app.frame.width - 60, height: 60)))
            XCTAssertLessThan(contrast(app, in: CGRect(x: 24, y: edge - 22, width: app.frame.width - 60, height: 5)), 0.2, "The words end at the button (\(turn))")
            let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: -27)), withVelocity: .slow, thenHoldForDuration: 0.2)
            pause(0.8)
        }
        XCTAssertGreaterThan(words, 0.3, "There were no words to fade out")
        app.swipeUp(velocity: .slow)
        pause(0.8)
        photo("00-largest-start-below")
        press(begin, "Start on this device")
        for step in 1...4 {
            let next = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Continue")).firstMatch
            guard next.waitForExistence(timeout: 8) else { break }
            pause(0.8)
            photo("00-largest-tour-\(step)")
            app.swipeUp(velocity: .slow)
            pause(0.8)
            photo("00-largest-tour-\(step)-below")
            press(next, "Continue")
        }
        photo("00-largest-tour-end")
    }

    /// The largest text on the smallest phone: what was cut off or hidden there (#681).
    func testLargest() throws {
        try XCTSkipIf(XCUIScreen.main.screenshot().image.size.height > 700, "Only on an iPhone SE: a taller screen shows more of the menu")
        try launch(arguments: Self.largest)
        photo("120-largest-home")
        // What rolls behind the buttons does not show through them. The strips lie beside their signs and words.
        let ask = app.buttons["native-ask"].firstMatch.frame, find = app.buttons["native-search"].firstMatch.frame
        for turn in 0..<5 {
            for (name, part) in [("ask", CGRect(x: ask.minX + 24, y: ask.minY + 3, width: ask.width - 40, height: 4)), ("search", CGRect(x: find.minX + 5, y: find.midY - 9, width: 5, height: 18))] {
                XCTAssertLessThan(contrast(app, in: part), 0.05, "What lies behind \(name) shows through (\(turn))")
            }
            let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6))
            from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: -37)), withVelocity: .slow, thenHoldForDuration: 0.2)
            pause(0.8)
        }
        photo("120-largest-home-rolled")
        press(app.buttons["native-create"].firstMatch, "the button for something new")
        pause(1)
        photo("121-largest-new")
        func entry(_ name: String) -> XCUIElement { app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch }
        // The menu is as high as four entries. The quick note is in sight, and the entry at the upper edge is cut: there is more.
        let bar = app.buttons["native-create"].firstMatch.frame, top = app.windows.firstMatch.frame.minY + 139
        XCTAssertTrue(entry("Quick note").isHittable && entry("Quick note").frame.minY > top, "Quick note lies out of sight: \(entry("Quick note").frame)")
        XCTAssertLessThan(entry("New event").frame.minY, top, "Nothing says that the menu goes on")
        XCTAssertGreaterThan(entry("New event").frame.maxY, top + 40)
        XCTAssertLessThanOrEqual(entry("New page").frame.minY, bar.maxY)
        app.swipeDown(velocity: .slow)
        pause(0.8)
        photo("121-largest-new-above")
        press(entry("New project"), "New project, above the others")
        pause(1)
        photo("121-largest-project")
        try launch(arguments: Self.largest)
        tab("Search")
        app.typeText("Calendar")
        pause(1.5)
        row("Calendar")
        let view = app.descendants(matching: .any)["calendar-view"].firstMatch
        XCTAssertTrue(view.waitForExistence(timeout: 15), "The calendar is not drawn by SwiftUI")
        pause(1)
        photo("122-largest-calendar")
        let options = app.descendants(matching: .any)["calendar-options"].firstMatch
        XCTAssertEqual(options.label, "View options")
        XCTAssertGreaterThanOrEqual(min(options.frame.width, options.frame.height), 44, "Too small for a finger: \(options.frame)")
        otherMonth()
        photo("122-largest-month")
        XCTAssertLessThanOrEqual(month.frame.maxY, options.frame.minY + 1, "The month shares its line with the signs")
    }

    /// The name of the month over the calendar: with its year, unless it is this year.
    private var month: XCUIElement {
        let names = DateFormatter().monthSymbols ?? []
        return app.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "(\(names.joined(separator: "|")))( \\d{4})?")).firstMatch
    }

    /// Goes back to a December in the month view: a long name, with its year beside it, and "Today" too.
    private func otherMonth() {
        press(app.descendants(matching: .any)["calendar-view"].firstMatch, "the view")
        press(app.buttons["Month"].firstMatch, "Month")
        pause(1)
        for _ in 0..<12 {
            press(app.buttons["Previous Month"].firstMatch, "Previous Month")
            pause(1)
            if month.label.hasPrefix("December ") { return }
        }
        XCTFail("No December within a year: \(month.label)")
    }

    /// The month with its year beside "Today" and the signs, on any phone in the usual size (#681).
    func testCalendarLongMonth() throws {
        try launch()
        tab("Search")
        app.typeText("Calendar")
        pause(1.5)
        row("Calendar")
        XCTAssertTrue(app.descendants(matching: .any)["calendar-view"].firstMatch.waitForExistence(timeout: 15), "The calendar is not drawn by SwiftUI")
        otherMonth()
        photo("125-long-month")
        XCTAssertTrue(month.label.hasPrefix("December 2"), "The month is not named in full for VoiceOver: \(month.label)")
        // What is drawn must fit, at most a fifth smaller: cut off it would be narrower than its words.
        let words = month.identifier == "name-short" ? month.label.replacingOccurrences(of: "December", with: "Dec") : month.label
        let style = UIFont.preferredFont(forTextStyle: .title1)
        let whole = (words as NSString).size(withAttributes: [.font: UIFont.boldSystemFont(ofSize: style.pointSize)]).width
        XCTAssertGreaterThanOrEqual(month.frame.width, whole * 0.79, "The month is cut off")
    }

    /// Holds the finger on a text and chooses "Paste" there, as a person does.
    private func paste(_ words: String, into element: XCUIElement, line: UInt = #line) {
        UIPasteboard.general.string = words
        let item = app.menuItems["Paste"].firstMatch, other = app.buttons["Paste"].firstMatch
        for _ in 0..<3 {
            element.press(forDuration: 1.2)
            if item.waitForExistence(timeout: 3) { item.tap(); pause(1); return }
            if other.exists { other.tap(); pause(1); return }
        }
        XCTFail("No Paste in the menu", line: line)
    }

    /// Text from elsewhere in a page: lines become one title, and blocks in the text (#681).
    func testPaste() throws {
        try launch()
        press(app.buttons["native-create"].firstMatch, "the button for something new")
        press(app.buttons["New page"].firstMatch, "New page")
        let title = app.textViews["page-title"].firstMatch, text = app.textViews["page-text"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 15), "The page is not drawn by iOS")
        // The keyboard of a new simulator explains itself first.
        if app.buttons["Continue"].firstMatch.waitForExistence(timeout: 2) { app.buttons["Continue"].firstMatch.tap(); pause(1) }
        paste("Trip to\r\nthe sea", into: title)
        XCTAssertEqual(title.value as? String, "Trip to the sea", "The title keeps its breaks")
        title.typeText("\n")
        pause(1)
        paste("Pack the tent\nBook the ferry", into: text)
        photo("123-pasted")
        let value = text.value as? String ?? ""
        XCTAssertTrue(value.contains("Pack the tent") && value.contains("Book the ferry"), "The text did not arrive: \(value)")
    }

    /// Lines pasted into a title: the cursor stands behind them, and undo and redo lead through every step without an end of the app (#681).
    func testPasteInTitle() throws {
        try launch()
        press(app.buttons["native-create"].firstMatch, "the button for something new")
        press(app.buttons["New page"].firstMatch, "New page")
        let title = app.textViews["page-title"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 15), "The page is not drawn by iOS")
        if app.buttons["Continue"].firstMatch.waitForExistence(timeout: 2) { app.buttons["Continue"].firstMatch.tap(); pause(1) }
        title.tap()
        func words() -> String { title.value as? String ?? "" }
        func key(_ key: String, _ flags: XCUIElement.KeyModifierFlags, times: Int = 1) { for _ in 0..<times { title.typeKey(key, modifierFlags: flags) }; pause(0.5) }
        func move(_ steps: Int, _ flags: XCUIElement.KeyModifierFlags = []) { for _ in 0..<steps { title.typeKey(.leftArrow, modifierFlags: flags) } }
        func put(_ text: String, _ flags: XCUIElement.KeyModifierFlags = .command) { UIPasteboard.general.string = text; key("v", flags) }
        /// Further back than there are steps, and forward again.
        func backAndForth(_ now: String, line: UInt = #line) {
            XCTAssertEqual(words(), now, line: line)
            key("z", .command, times: 12)
            XCTAssertEqual(app.state, .runningForeground, "Undo ended the app", line: line)
            key("z", [.command, .shift], times: 12)
            XCTAssertEqual(words(), now, "Undo and redo lead somewhere else", line: line)
        }
        func clear() { key("a", .command); title.typeKey(.delete, modifierFlags: []) }

        // In the middle. One step back takes back what was pasted, the next ones what was typed.
        title.typeText("Trip home")
        move(4)
        put("to\r\nthe sea and ")
        XCTAssertEqual(words(), "Trip to the sea and home")
        key("z", .command)
        XCTAssertEqual(words(), "Trip home", "Undo took back something else")
        key("z", .command, times: 14)
        XCTAssertEqual(app.state, .runningForeground, "Undo ended the app")
        XCTAssertTrue(["", "Untitled"].contains(words()), "Undo does not lead to the empty title: \(words())")
        key("z", [.command, .shift], times: 15)
        XCTAssertEqual(words(), "Trip to the sea and home", "Redo leads somewhere else")
        title.typeText("then ")
        XCTAssertEqual(words(), "Trip to the sea and then home", "The cursor is not behind what was pasted")
        photo("123-pasted-title")

        // Over chosen words, twice in a row, after an emoji, without the style, and into the empty title.
        move(5); move(5, .shift)
        put("or\nnot ")
        backAndForth(words())
        clear()
        put("One\r\nTwo")
        put("\nThree\n\nFour")
        // The space before "Three" comes from iOS, as with every word that is pasted right behind another one.
        backAndForth("One Two Three Four")
        clear()
        title.typeText("👨‍👩‍👧 Trip")
        put(" to\r\nthe sea", [.command, .option, .shift])
        backAndForth("👨‍👩‍👧 Trip to the sea")
        // Nothing but breaks: there is nothing to paste, and what is chosen stays.
        for lines in ["\r\n", "\n"] {
            put(lines)
            backAndForth("👨‍👩‍👧 Trip to the sea")
            move(3, .shift)
            put(lines)
            backAndForth("👨‍👩‍👧 Trip to the sea")
            title.typeKey(.rightArrow, modifierFlags: [])
        }
        // Return sends the rest into the text. Back in the title, undo finds nothing that is no longer there.
        move(4)
        title.typeText("\n")
        pause(1)
        title.tap()
        key("z", .command, times: 4)
        XCTAssertEqual(app.state, .runningForeground, "Undo after Return ended the app")
    }

    /// The same on a wide iPad, where the workspace draws the page.
    func testPadPaste() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "Only on an iPad")
        try launch(pad: true)
        press(app.webViews.buttons["Create"].firstMatch, "the button for something new")
        pause(1)
        photo("124-pad-new")
        press(app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'New page'")).firstMatch, "New page")
        let title = app.webViews.textViews["Page title"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 15), "The page does not open")
        pause(1.5)
        paste("Trip to\r\nthe sea", into: title)
        photo("124-pad-title")
        // Inside a heading WebKit gives its level as the value. The words stand in the text.
        XCTAssertTrue(title.staticTexts["Trip to the sea"].firstMatch.waitForExistence(timeout: 5), "The title keeps its breaks")
        app.typeText("\n")
        pause(1)
        let body = app.webViews.textViews.matching(NSPredicate(format: "label != 'Page title'")).firstMatch
        paste("Pack the tent\nBook the ferry", into: body)
        photo("124-pad-pasted")
        XCTAssertTrue(app.webViews.staticTexts["Pack the tent"].exists && app.webViews.staticTexts["Book the ferry"].exists, "The text did not arrive")
    }

    /// Areas without a screen of their own: agents, projects, connections and the settings, reached from the workspace sign.
    func testPanel() throws {
        try launch()
        let open = { (name: String) in
            if !self.app.buttons["native-places"].firstMatch.exists { self.tab("Home") }
            self.press(self.app.buttons["native-places"].firstMatch, "the sign of the workspace")
            self.press(self.app.buttons[name].firstMatch, name)
        }
        for (name, page) in [("Agents", "team"), ("Projects", "projects"), ("Connections", "connections"), ("People", "customers"), ("Settings", "settings")] {
            open(name)
            let shown = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "panel-")).firstMatch
            XCTAssertTrue(shown.waitForExistence(timeout: 12), "\(name) is not drawn by SwiftUI")
            pause(1)
            photo("80-\(page)")
            app.swipeUp(velocity: .slow)
            pause(0.8)
            photo("80b-\(page)-below")
        }
        app.swipeDown(velocity: .fast)
        row("Appearance")
        pause(0.8)
        photo("81-appearance")
        bar("native-back")
        XCTAssertTrue(find("Appearance").waitForExistence(timeout: 8), "Back does not lead to the settings")
        // Nothing here yet: a figure says so.
        open("Trash")
        pause(1)
        photo("82-trash")
        // A project says what it is for, how far it is and what comes next. Its budget turns into a field where it stands.
        open("Projects")
        row("Newsletter")
        XCTAssertTrue(find("Status").waitForExistence(timeout: 12), "The project does not say its state")
        pause(1)
        photo("83-project")
        press(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Budget,")).firstMatch, "the budget")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 8), "The budget does not become a field to write in")
        pause(0.6)
        photo("83b-project-budget")
        // A wrong amount says so below. Correcting it keeps the keyboard, and the row says the new limit.
        let amount = app.textFields["Monthly budget in euro"].firstMatch
        amount.typeText("abc\n")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Enter an amount")).firstMatch.waitForExistence(timeout: 5), "A wrong amount is not explained")
        pause(0.6)
        photo("83c-project-budget-wrong")
        // At its end, so that the hand deletes what stands there.
        tap { amount.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap() }
        pause(0.8)
        amount.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 3))
        pause(0.6)
        XCTAssertTrue(app.keyboards.firstMatch.exists, "The keyboard leaves while the amount is corrected")
        amount.typeText("20\n")
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@ AND label CONTAINS %@", "Budget,", "20")).firstMatch.waitForExistence(timeout: 8), "The new limit is not kept")
        pause(0.6)
        photo("83d-project-budget-kept")
    }

    /// Home with large text and lying on its side: nothing is lost and the bars stay in reach.
    func testLooks() throws {
        try launch(arguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"])
        XCTAssertTrue(top.waitForExistence(timeout: 10), "Home does not begin with the day")
        photo("90-home-large-text")
        XCTAssertTrue(capsule("Chat").isHittable, "Large text pushes the last place out of the bar")
        // The list follows the finger wherever it lands: on the title of a request, and on a field whose text can be marked.
        for (name, words) in [("title", "Book the studio"), ("field", "Thu 14 Jan 2027")] {
            let start = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", words)).firstMatch
            XCTAssertTrue(start.waitForExistence(timeout: 5), "No \(name) to begin on")
            let from = start.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.5))
            // Right after a cold start the simulator hands over the first swipe in one piece, and the list only gets its end.
            // What counts is that it moves from here, so the finger may push again, on a slow machine more than once.
            for _ in 0..<4 where top.exists && top.isHittable {
                from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: -260)), withVelocity: .slow, thenHoldForDuration: 0)
                pause(0.4)
            }
            photo("90b-home-large-text-\(name)-lifted")
            pause(0.8)
            photo("90b-home-large-text-\(name)")
            XCTAssertFalse(top.exists && top.isHittable, "Home does not scroll with large text, the finger on the \(name)")
            if name == "title" { list.swipeDown(velocity: .fast); pause(1.2) }
        }
        // What "@" offers: every row keeps its own height, and the field stays in reach (F047).
        press(app.buttons["native-ask"].firstMatch, "Ask Based…")
        let field = app.descendants(matching: .any)["native-ask-field"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5), "No field to ask")
        field.typeText("What about @a")
        let offered = app.descendants(matching: .any)["ask-suggestions"].firstMatch
        // This is about the rows, not about speed: right after the start one look at the screen takes a slow machine two seconds.
        XCTAssertTrue(offered.waitForExistence(timeout: 15), "Nothing to mention")
        pause(0.8)
        photo("90c-ask-large-text")
        let rows = offered.buttons.allElementsBoundByIndex.map(\.frame)
        for (above, below) in zip(rows, rows.dropFirst()) {
            XCTAssertLessThanOrEqual(above.maxY, below.minY + 1, "Two rows lie on each other")
        }
        XCTAssertTrue(field.isHittable && app.buttons["Send"].firstMatch.isHittable, "The rows push the field away")
        app.terminate()

        // The largest size there is: signs beside words stop growing, or they lie over each other.
        try launch(arguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        XCTAssertTrue(top.waitForExistence(timeout: 10), "Home does not begin with the day")
        photo("90d-home-largest-text")
        press(capsule("Tasks"), "Tasks")
        photo("90d-tasks-largest-text")
        press(capsule("Chat"), "Chat")
        photo("90d-chat-largest-text")
        press(capsule("Home"), "Home")
        row("Studio move")
        XCTAssertTrue(app.textViews["page-text"].firstMatch.waitForExistence(timeout: 15), "The page does not open")
        pause(1.5)
        photo("90d-page-largest-text")
        app.terminate()

        try launch()
        XCUIDevice.shared.orientation = .landscapeLeft
        defer { XCUIDevice.shared.orientation = .portrait }
        pause(2)
        photo("91-home-landscape")
        XCTAssertTrue(capsule("Chat").isHittable, "A place is missing in landscape")
        XCTAssertTrue(app.buttons["native-create"].firstMatch.isHittable, "The bottom row is missing in landscape")
        list.swipeUp(velocity: .slow)
        pause(0.8)
        photo("91b-home-landscape-below")
    }

    /// A wide iPad shows the workspace itself. One tap has to be enough there too, and it follows the text size of the system.
    /// ui-test.sh runs this on an iPad only (BASED_SIMULATOR="iPad Air 11-inch (M3)").
    func testPad() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "Only on an iPad")
        try launch(pad: true)
        func word(_ text: String) -> XCUIElement { app.webViews.staticTexts[text].firstMatch }
        // The name of a column is a button: it opens the menu of the column.
        func column(_ name: String) -> CGRect { app.webViews.buttons[name].firstMatch.frame }
        func cell(_ row: String, _ name: String) -> XCUICoordinate {
            app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: column(name).midX, dy: word(row).frame.midY))
        }
        XCTAssertTrue(word("Hammer").waitForExistence(timeout: 15), "The table does not open")
        photo("95-pad-table")
        let plain = word("Hammer").frame.height
        tap { cell("Hammer", "Price").tap() }
        pause(0.8)
        photo("95-pad-cell")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "One tap does not open the cell")
        app.typeText("125\n")
        XCTAssertTrue(word("125").waitForExistence(timeout: 5), "The number is not in its cell")

        press(app.webViews.buttons["Sort"].firstMatch, "Sort")
        // The menu calls the field as the column does, so what stands elsewhere is meant.
        pause(1)
        let head = column("Name")
        let field = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Name")).allElementsBoundByIndex.last { abs($0.frame.midY - head.midY) > 20 && $0.isHittable }
        photo("95-pad-sort-menu")
        press(try XCTUnwrap(field, "No field to sort by"), "the field to sort by")
        pause(1)
        photo("95-pad-sort")
        XCTAssertFalse(app.buttons["Descending"].exists, "The direction opens by itself")
        app.terminate()

        try launch(pad: true, arguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        XCTAssertTrue(word("Hammer").waitForExistence(timeout: 15), "The table is gone with large text")
        photo("95-pad-large-text")
        XCTAssertGreaterThan(word("Hammer").frame.height, plain * 1.15, "The text does not grow")
        XCTAssertFalse(app.buttons["tab-home"].exists, "Large text turns the iPad into a phone")
        let menu = app.webViews.descendants(matching: .any)["Page menu"].firstMatch
        XCTAssertLessThanOrEqual(menu.frame.maxX, app.frame.maxX, "With large text the page is wider than the screen")
        tap { cell("Drill", "Price").tap() }
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "One tap does not open the cell with large text")
        photo("95-pad-large-cell")
        app.typeText("80\n")
        XCTAssertTrue(word("80").waitForExistence(timeout: 5), "The number is not in its cell with large text")
        XCUIDevice.shared.orientation = .landscapeLeft
        defer { XCUIDevice.shared.orientation = .portrait }
        pause(2)
        photo("95-pad-large-landscape")
        XCTAssertFalse(app.buttons["tab-home"].exists, "Large text turns the iPad into a phone in landscape")
        XCTAssertLessThanOrEqual(menu.frame.maxX, app.frame.maxX, "With large text the page is wider than the screen in landscape")
    }

    /// What lies over the workspace on a wide iPad can be closed, also with large text and the keyboard up: the row at the
    /// side and the chat begin below the clock, and a choice opens once.
    func testPadOverlays() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "Only on an iPad")
        try launch(pad: true, arguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityM"])
        func button(_ name: String) -> XCUIElement { app.webViews.buttons[name].firstMatch }
        /// Every button of these names stands below the clock and takes a finger.
        func free(_ names: [String], _ where: String) {
            for name in names {
                let found = button(name)
                guard found.waitForExistence(timeout: 8) else { XCTFail("\(`where`): \(name) is missing"); continue }
                XCTAssertGreaterThanOrEqual(found.frame.minY, 24, "\(`where`): \(name) lies behind the clock")
                XCTAssertTrue(found.isHittable, "\(`where`): \(name) takes no finger")
            }
        }
        XCTAssertTrue(app.webViews.staticTexts["Hammer"].firstMatch.waitForExistence(timeout: 15), "The table does not open")

        tap { app.webViews.staticTexts["Hammer"].firstMatch.tap() }
        pause(2)
        photo("96-pad-row")
        free(["Close", "Open as full page"], "The row at the side")
        press(button("Close"), "Close")
        photo("96-pad-row-closed")

        press(button("Sort"), "Sort")
        let first = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Name")).allElementsBoundByIndex.last { abs($0.frame.midY - button("Name").frame.midY) > 20 && $0.isHittable }
        press(try XCTUnwrap(first, "No field to sort by"), "the field to sort by")
        photo("96-pad-sort")
        for (name, choice) in [("Sort property", "Tags"), ("Direction", "Descending")] {
            press(app.webViews.descendants(matching: .any)[name].firstMatch, name)
            photo("96-pad-sort-\(choice)")
            // The column of the table has the same name, so only what lies outside the workspace counts.
            let all = app.buttons.matching(NSPredicate(format: "label == %@", choice)).count, web = app.webViews.buttons.matching(NSPredicate(format: "label == %@", choice)).count
            XCTAssertEqual(all - web, 1, "\(name) does not open once")
            app.buttons.matching(NSPredicate(format: "label == %@", choice)).allElementsBoundByIndex.last { $0.isHittable }?.tap()
            pause(1)
        }
        photo("96-pad-sorted")
        app.terminate()

        try launch(pad: true, arguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityM"])
        press(button("Inbox"), "Inbox")
        photo("96-pad-inbox")
        press(button("Ask your main agent"), "the main agent")
        pause(2)
        photo("96-pad-chat")
        XCTAssertTrue(app.keyboards.firstMatch.exists, "The chat opens without the keyboard")
        free(["Close chat", "Open full size"], "The chat")
        press(button("Close chat"), "Close chat")
        XCTAssertTrue(button("Ask your main agent").waitForExistence(timeout: 5), "The chat stays open")

        press(button("Search"), "Search")
        app.typeText("Säge")
        let found = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Säge'")).firstMatch
        XCTAssertTrue(found.waitForExistence(timeout: 8), "The search does not find the row")
        pause(2)
        photo("96-pad-search")
        // A page that only has a similar word ("Pages") may follow, but never stands above the exact hit.
        let similar = app.webViews.staticTexts["Everything in Based"].firstMatch
        if similar.exists { XCTAssertLessThan(found.frame.minY, similar.frame.minY, "“Pages” stands above “Säge”") }
    }

    func testWalk() throws {
        try launch()
        XCTAssertTrue(list.waitForExistence(timeout: 10), "Home is not drawn by SwiftUI")
        XCTAssertTrue(top.waitForExistence(timeout: 10), "Home does not begin with the day")
        photo("01-home")
        XCTAssertTrue(capsule("Home").isSelected)
        list.swipeUp(velocity: .slow)
        pause(0.8)
        photo("02-home-scrolled")
        // Behind the bars lies nothing, no strip and no line: beside the cards the ground is the same all the way.
        for (name, top) in [("top", CGFloat(60)), ("bottom", app.frame.height - 130)] {
            XCTAssertLessThan(contrast(app, in: CGRect(x: 2, y: top, width: 5, height: 110)), 0.03, "Something lies behind the bar at the \(name)")
        }
        // A tap on the clock leads to the top, like in every app of iOS.
        tap { app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 60, dy: 20)).tap() }
        pause(1)
        XCTAssertTrue(atTop(), "The clock did not lead to the top")
        list.swipeUp(velocity: .slow)
        pause(0.8)
        // A second tap on the capsule leads back to the top.
        tab("Home")
        XCTAssertTrue(atTop(), "The capsule did not lead to the top")

        // The places lie beside each other: a swipe over the capsules, one from the right edge and one right across the screen.
        app.navigationBars.firstMatch.swipeLeft()
        pause(1.2)
        XCTAssertTrue(capsule("Inbox").isSelected, "The swipe over the capsules did not lead to the inbox")
        XCTAssertTrue(drag(spot(0.995, 0.5), to: spot(0.2, 0.5), "beside") { capsule("Tasks").wait(for: \.isSelected, toEqual: true, timeout: 5) }, "The swipe from the edge did not lead to the next place")
        // Across the screen, on the rows, there and back. The first place has none before it.
        for (from, to, place) in [(0.25, 0.8, "Inbox"), (0.25, 0.8, "Home"), (0.8, 0.25, "Inbox"), (0.8, 0.25, "Tasks"), (0.8, 0.25, "Chat"), (0.25, 0.8, "Tasks")] {
            pause(1.2)
            XCTAssertTrue(drag(spot(from, 0.5), to: spot(to, 0.5), "across-\(place)") { capsule(place).wait(for: \.isSelected, toEqual: true, timeout: 5) }, "The swipe across the screen did not lead to \(place)")
            XCTAssertFalse(app.navigationBars.buttons["native-back"].exists, "The swipe opened what lay under the finger")
        }
        pause(1)
        photo("02c-across")
        // Not far enough: the place comes back.
        spot(0.6, 0.5).press(forDuration: 0.05, thenDragTo: spot(0.42, 0.5), withVelocity: .slow, thenHoldForDuration: 0.4)
        pause(1.2)
        XCTAssertTrue(capsule("Tasks").isSelected, "A short pull already changed the place")
        tab("Home")
        press(app.buttons["native-places"].firstMatch, "the sign of the workspace")
        XCTAssertTrue(app.buttons["Settings"].waitForExistence(timeout: 5), "The other places are missing")
        photo("02b-places")
        dismissMenu("Settings")

        create()
        XCTAssertTrue(app.buttons["New project"].waitForExistence(timeout: 5), "The menu of iOS did not open")
        photo("03-new-menu")
        dismissMenu("New project")

        tab("Inbox")
        photo("04-inbox")
        let read = find("Book the studio for 14 January")
        if read.waitForExistence(timeout: 5) {
            // Sideways lies the next place, so what the row can do comes with a long press.
            read.press(forDuration: Self.long)
            XCTAssertTrue(app.buttons["Hide"].waitForExistence(timeout: 5), "The menu of the row has no Hide")
            photo("04b-inbox-menu")
            press(app.buttons["Hide"].firstMatch, "Hide")
            photo("04c-inbox-done")
        } else { XCTFail("Missing: the second request in the inbox") }
        row("Send the issue to 240 readers")
        XCTAssertTrue(app.buttons["Deny"].firstMatch.waitForExistence(timeout: 15), "The request does not open")
        pause(1)
        photo("05-request")
        // Without a mail account nobody can check who gets it, so the mail must not be allowed. What can be is on Home.
        XCTAssertTrue(app.buttons["Deny"].firstMatch.isHittable, "The decision is cut off")
        XCTAssertFalse(app.buttons["Allow"].firstMatch.isEnabled, "A mail nobody checked can be allowed")
        press(app.navigationBars.buttons["Close"].firstMatch, "Close")
        XCTAssertTrue(app.buttons["Allow"].waitForNonExistence(timeout: 5), "The sheet stays open")

        tab("Tasks")
        photo("06-tasks")
        tasks()

        tab("Home")
        row("Content plan")
        XCTAssertTrue(app.descendants(matching: .any)["list-view"].firstMatch.waitForExistence(timeout: 10), "The database is not drawn by SwiftUI")
        // The screen may still be sliding in, and until it stands the edge moves nothing.
        pause(1.5)
        photo("07-database")
        // From the edge, back to Home, which lies below. It may stand where one left it, its date rolled out of sight.
        XCTAssertTrue(drag(spot(0.005, 0.5), to: spot(0.85, 0.5), "home") { capsule("Home").waitForExistence(timeout: 8) }, "The swipe from the edge did not lead home")
        pause(1.2)
        photo("07b-home-after-swipe")
        press(scroll(to: "Library"), "Library")
        XCTAssertTrue(app.descendants(matching: .any)["list-options"].firstMatch.waitForExistence(timeout: 10), "The library is not drawn by SwiftUI")
        photo("07c-library")
        press(app.descendants(matching: .any)["list-options"].firstMatch, "the options")
        XCTAssertTrue(app.buttons["Favorites only"].firstMatch.waitForExistence(timeout: 5), "The library has no options")
        photo("07d-library-options")
        dismissMenu("Favorites only")
        // Last, because the options scroll away with the top of the list.
        _ = scroll(to: "Launch plan")
        tab("Home")
        row("Launch plan")
        // A cold simulator draws seconds behind. Swipe the page that is on the screen, not the one before.
        XCTAssertTrue(app.navigationBars.buttons["native-Page comments"].waitForExistence(timeout: 15), "The page did not open")
        photo("08-page")
        // From the edge, held halfway: the page follows the finger and Home lies below.
        XCTAssertTrue(drag(spot(0.01, 0.5), to: spot(0.85, 0.5), "page") { app.navigationBars.buttons["native-back"].waitForNonExistence(timeout: 8) }, "The swipe from the edge did not go back")
        photo("08b-swiped-back")
        // From a page of the workspace to a screen of SwiftUI and back: once an endless layout ended the app here.
        row("Launch plan")
        XCTAssertTrue(app.navigationBars.buttons["native-Page comments"].waitForExistence(timeout: 15), "The page did not open again")
        tab("Tasks")
        XCTAssertTrue(app.descendants(matching: .any)["list-view"].firstMatch.waitForExistence(timeout: 10), "Tasks did not open")
        tab("Home")
        XCTAssertTrue(capsule("Home").waitForExistence(timeout: 8), "Home did not come back")
        row("Launch plan")
        bar("native-Page menu")
        XCTAssertTrue(app.buttons["Version history"].waitForExistence(timeout: 5), "The page menu of iOS did not open")
        photo("11-page-menu")
        dismissMenu("Version history")
        bar("native-back")

        press(app.buttons["native-ask"].firstMatch, "Ask Based…")
        photo("09-ask")
        let field = app.descendants(matching: .any)["native-ask-field"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5), "No field to ask")
        field.typeText("What about @Lau")
        pause(1.5)
        photo("09b-ask-mention")
        press(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Launch plan")).firstMatch, "the page to mention")
        XCTAssertTrue((field.value as? String ?? "").contains("@Launch plan"), "The mention is not in the field: \(field.value ?? "")")
        press(app.navigationBars.buttons["Close"].firstMatch, "Close")

        row("When does the lease")
        photo("12-answer")
        press(app.navigationBars.buttons["Close"].firstMatch, "Close")
        // The answer lies further down.
        app.swipeDown(velocity: .fast)
        pause(1)

        // Allowed on Home: the next request takes its place.
        let allow = app.buttons["Allow"].firstMatch
        XCTAssertTrue(allow.waitForExistence(timeout: 5) && allow.isEnabled, "Nothing to allow on Home")

        tab("Search")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 8), "Search opened without the keyboard")
        photo("10-search")
        let words = app.searchFields.firstMatch
        words.typeText("lease")
        pause(1.5)
        photo("10b-search-results")
        words.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 5))
        pause(1)
        row("Calendar")
        XCTAssertFalse(app.navigationBars.staticTexts["Calendar"].exists, "The small title stands above the large one")
        photo("13-calendar")
        bar("native-back")
        XCTAssertTrue(capsule("Home").isSelected, "Search is no place of its own")
        photo("14-home-again")
    }

    /// A page with text: read it, write in it, and what iOS makes of a list, a heading, "/" and "@".
    func testPage() throws {
        try launch()
        tab("Home")
        row("Studio move")
        let text = app.textViews["page-text"].firstMatch
        XCTAssertTrue(text.waitForExistence(timeout: 15), "The page is not drawn by iOS")
        pause(1.5)
        photo("20-page")
        text.swipeUp(velocity: .slow)
        pause(0.8)
        photo("20b-page-below")
        text.swipeDown(velocity: .fast)
        pause(0.8)
        bar("native-back")

        // Home only shows the four pages opened last, and this one is older. Opened once from the library it is among them.
        press(scroll(to: "Library"), "Library")
        press(scroll(to: "Interview questions"), "Interview questions")
        XCTAssertTrue(text.waitForExistence(timeout: 10), "The library does not open the page")
        tab("Home")
        row("Interview questions")
        XCTAssertTrue(text.waitForExistence(timeout: 10), "The empty page is not drawn by iOS")
        photo("21-page-empty")
        tap { text.tap() }
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 8), "No keyboard for the page")
        text.typeText("Ask about the studio\n- Light\nHeating\n\n## Costs\nRent and van")
        pause(1)
        photo("21b-page-written")
        var said: String { (text.value as? String ?? "").replacingOccurrences(of: "\n", with: "|") }
        XCTAssertEqual(said, "Ask about the studio|Light|Heating|Costs|Rent and van|")
        text.typeText("\n/to-do")
        pause(1)
        photo("21c-page-slash")
        press(app.buttons.matching(identifier: "page-suggestion").firstMatch, "the first block offered")
        text.typeText("Call the owner")
        press(app.buttons["page-Bold"].firstMatch, "Bold")
        text.typeText(" today")
        text.typeText("\nSee @Launch")
        pause(1.2)
        photo("21d-page-mention")
        // The links below the text take room. Still the line being written stays in sight, not they.
        let below = app.staticTexts["1 backlink"].firstMatch
        XCTAssertTrue(!below.exists || below.frame.minY > app.frame.height * 0.24, "The line being written is out of sight")
        press(app.buttons.matching(identifier: "page-suggestion").firstMatch, "the page to mention")
        XCTAssertEqual(said, "Ask about the studio|Light|Heating|Costs|Rent and van|Call the owner today|See Launch plan |")
        press(app.buttons["page-Undo"].firstMatch, "Undo")
        photo("21e-page-undone")
        press(app.buttons["page-Turn into"].firstMatch, "Turn into")
        // In place of the keyboard: every kind is there, and the line stays in sight.
        let kinds = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "turn-"))
        XCTAssertEqual(kinds.count, 11, "Not every kind is offered")
        XCTAssertTrue(app.buttons["turn-code"].firstMatch.isHittable, "The last kind is cut off")
        XCTAssertTrue(app.buttons["turn-todo"].firstMatch.isSelected || app.buttons["turn-text"].firstMatch.isSelected, "The kind of the line has no mark")
        photo("21f-page-turn")
        press(app.buttons["turn-quote"].firstMatch, "Quote")
        XCTAssertTrue(app.buttons["turn-quote"].waitForNonExistence(timeout: 5), "The choice does not lead back to the keyboard")
        XCTAssertTrue(app.keyboards.firstMatch.exists, "The keyboard did not come back")
        photo("21h-page-turned")
        press(app.buttons["page-Hide keyboard"].firstMatch, "Hide keyboard")
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5), "The keyboard stays")
        photo("21g-page-read")
        let written = said
        bar("native-back")
        row("Interview questions")
        XCTAssertTrue(text.waitForExistence(timeout: 10))
        pause(1)
        XCTAssertEqual(said, written, "What was written is not what came back")
        let title = app.textViews["page-title"].firstMatch
        // At its end: in the middle iOS places the caret between the two words.
        tap { title.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap() }
        pause(0.8)
        title.typeText(" for Mia")
        photo("22-page-title")
        bar("native-back")
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5), "The keyboard of the title stays over Home")
        XCTAssertTrue(find("Interview questions for Mia").waitForExistence(timeout: 8), "The new title is not on Home")
    }

    /// Typed without a pause while lists and headings are made of it: every state of the workspace comes back in the middle
    /// of a word. A few letters were lost that way once. Whoever comes back finds every one of them.
    func testTyping() throws {
        try launch()
        press(scroll(to: "Library"), "Library")
        press(scroll(to: "Interview questions"), "Interview questions")
        let text = app.textViews["page-text"].firstMatch
        XCTAssertTrue(text.waitForExistence(timeout: 15), "The page is not drawn by iOS")
        tap { text.tap() }
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 8), "No keyboard for the page")
        var said: String { (text.value as? String ?? "").replacingOccurrences(of: "\n", with: "|") }
        var wanted = ""
        for turn in 1...6 {
            text.typeText("- Light\nHeating\n\n## Costs\nRent and van\n1. Keys\nBoxes\n\n")
            wanted += "Light|Heating|Costs|Rent and van|Keys|Boxes|"
            pause(1.5)
            // A busy Mac holds the app up for seconds while the keys wait in line. They all have to arrive, however late.
            for _ in 0..<16 where said != wanted + "|" { pause(0.5) }
            XCTAssertEqual(said, wanted + "|", "Round \(turn)")
            if said != wanted + "|" { photo("22b-typing-\(turn)"); break }
        }
        photo("22c-typed")
        let written = said
        bar("native-back")
        press(scroll(to: "Interview questions"), "Interview questions")
        XCTAssertTrue(text.waitForExistence(timeout: 10))
        pause(1)
        XCTAssertEqual(said, written, "What was written is not what came back")
    }

    /// A row of a database as a page: every kind of property, then a task with sub-tasks and comments.
    func testRow() throws {
        try launch()
        tab("Search")
        app.searchFields.firstMatch.typeText("Schmid")
        pause(1.5)
        row("Schmid Removals")
        let field = { (name: String) in self.app.descendants(matching: .any)["field-" + name].firstMatch }
        XCTAssertTrue(field("Status").waitForExistence(timeout: 15), "The properties are not drawn by iOS")
        pause(1)
        photo("30-row")
        press(field("Status"), "Status")
        photo("30b-row-status")
        press(app.buttons["Booked"].firstMatch, "Booked")
        XCTAssertEqual(field("Status").value as? String, "Booked")
        press(field("Date"), "Date")
        photo("30c-row-date")
        press(app.buttons["Done"].firstMatch, "Done")
        press(field("Offers"), "Offers")
        photo("30d-row-options")
        press(app.buttons["Storage"].firstMatch, "Storage")
        press(app.buttons["Done"].firstMatch, "Done")
        XCTAssertEqual(field("Offers").value as? String, "Van, Boxes, Storage")
        press(field("Price"), "Price")
        let write = app.descendants(matching: .any)["row-write"].firstMatch
        XCTAssertTrue(write.waitForExistence(timeout: 5), "No field for the price")
        photo("30e-row-number")
        write.typeText("x")
        press(app.buttons["Save"].firstMatch, "Save")
        XCTAssertTrue(app.staticTexts["Enter a number"].exists, "A word was taken for a number")
        press(app.buttons["Cancel"].firstMatch, "Cancel")
        press(field("Insured"), "Insured")
        XCTAssertEqual(field("Insured").value as? String, "Off")
        app.textViews["page-text"].firstMatch.swipeUp(velocity: .slow)
        pause(0.8)
        photo("30f-row-below")
        bar("native-back")

        tab("Tasks")
        create()
        let entry = app.textFields["list-entry"].firstMatch
        XCTAssertTrue(entry.waitForExistence(timeout: 8), "No field for a new task")
        // One after the other without a pause: the field keeps the keyboard and loses no letter.
        entry.typeText("Order the van\nPlan the moving day\n")
        pause(0.8)
        entry.typeText("\n")
        XCTAssertTrue(find("Order the van").waitForExistence(timeout: 8), "The first of two quick tasks is missing")
        row("Plan the moving day")
        let comment = app.descendants(matching: .any)["row-comment"].firstMatch, page = app.textViews["page-text"].firstMatch
        XCTAssertTrue(page.waitForExistence(timeout: 15), "The task is not a page of iOS")
        pause(1.5)
        photo("31-task")
        for _ in 0..<4 where !(comment.exists && comment.isHittable) { page.swipeUp(velocity: .slow); pause(0.6) }
        press(app.descendants(matching: .any)["row-add-subtask"].firstMatch, "Add a sub-task")
        // Without a pause: what is typed while the first one is on its way must stay whole.
        write.typeText("Label the boxes\nWrap the glasses\nEmpty the fridge\n")
        pause(0.8)
        press(app.buttons["Cancel"].firstMatch, "Cancel")
        for name in ["Label the boxes", "Wrap the glasses", "Empty the fridge"] { XCTAssertTrue(find(name).waitForExistence(timeout: 8), "The sub-task “\(name)” is missing") }
        for _ in 0..<4 where !comment.isHittable { page.swipeUp(velocity: .slow); pause(0.6) }
        press(comment, "Write a comment")
        write.typeText("The van comes at nine.")
        photo("31b-task-comment")
        press(app.buttons["Send"].firstMatch, "Send")
        XCTAssertTrue(app.staticTexts["The van comes at nine."].waitForExistence(timeout: 8), "The comment is missing")
        pause(0.5)
        photo("31c-task-below")
    }

    /// The other shapes of a database: a month, cards, and the days side by side.
    func testViews() throws {
        try launch()
        row("Content plan")
        let menu = app.descendants(matching: .any)["list-view"].firstMatch
        XCTAssertTrue(menu.waitForExistence(timeout: 10), "The database is not drawn by SwiftUI")
        let show = { (name: String) in
            self.press(menu, "the view")
            self.press(self.app.buttons[name].firstMatch, name)
            self.pause(1)
        }
        show("Month")
        XCTAssertTrue(app.descendants(matching: .any)["list-month"].firstMatch.waitForExistence(timeout: 8), "No month of iOS")
        photo("40-month")
        // The day after tomorrow, or the day before: whichever is in this month.
        let today = Calendar.current.component(.day, from: .now), other = today > 2 ? today - 2 : today + 2
        let day = app.descendants(matching: .any)["list-month"].firstMatch.staticTexts[String(other)].firstMatch
        press(day, "day \(other)")
        press(app.buttons["list-today"].firstMatch, "Today")
        XCTAssertTrue(app.buttons["list-today"].waitForNonExistence(timeout: 5), "Today is not chosen")
        create()
        let entry = app.textFields["list-entry"].firstMatch
        XCTAssertTrue(entry.waitForExistence(timeout: 8), "No field for a new row")
        entry.typeText("Proofread the issue\n")
        pause(0.8)
        photo("40a-month-entry")
        entry.typeText("\n")
        XCTAssertTrue(find("Proofread the issue").waitForExistence(timeout: 8), "The new row is not on today")
        photo("40b-month-new")
        // The new row pulled the list up, the choice of the view stands at its top.
        let top = app.navigationBars.firstMatch.frame.maxY
        for _ in 0..<4 where menu.frame.minY < top { app.swipeDown(velocity: .fast); pause(0.8) }
        XCTAssertGreaterThanOrEqual(menu.frame.minY, top, "The list does not come back to its top")
        show("Cards")
        photo("41-cards")
        app.swipeUp(velocity: .slow)
        pause(0.8)
        photo("41b-cards-below")
        XCTAssertTrue(app.navigationBars.staticTexts["Content plan"].waitForExistence(timeout: 5), "The name of the database is gone below the cards")
        app.swipeDown(velocity: .fast)
        pause(1)
        show("Plan")
        photo("42-plan")
        app.swipeRight(velocity: .slow)
        pause(0.8)
        photo("42b-plan-earlier")
        press(app.buttons["list-today"].firstMatch, "Today")
        pause(0.8)
        // The name follows the finger, so it must be there to tap wherever the days are.
        row("January issue")
        XCTAssertTrue(app.descendants(matching: .any)["field-Status"].firstMatch.waitForExistence(timeout: 15), "The row did not open as a page")
        bar("native-back")
    }

    /// The calendar: a day with its hours, holding, an event to read and to change, several days, month and list.
    func testCalendar() throws {
        try launch()
        // Home has no row for it, the search does.
        tab("Search")
        row("Calendar")
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        XCTAssertTrue(any("calendar-view").waitForExistence(timeout: 15), "The calendar is not drawn by SwiftUI")
        let show = { (name: String) in
            self.press(any("calendar-view"), "the view")
            self.press(self.app.buttons[name].firstMatch, name)
            self.pause(1)
        }
        show("Day")
        photo("50-day")
        let review = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Layout review")).firstMatch
        press(review, "Layout review")
        XCTAssertTrue(app.staticTexts["Bring the printed pages of the January issue."].waitForExistence(timeout: 8), "The event does not show its notes")
        photo("51-event")
        press(any("form-save"), "Edit")
        let title = any("form-title")
        XCTAssertTrue(title.waitForExistence(timeout: 8), "No form")
        photo("52-event-form")
        // From light to dark and back while the form is open: its title stays to be read.
        let look = XCUIDevice.shared.appearance, name = app.navigationBars.staticTexts["Edit event"].firstMatch
        for turn in [look == .dark ? .light : .dark, look] as [XCUIDevice.Appearance] {
            XCUIDevice.shared.appearance = turn
            pause(1.5)
            photo("52-event-form-\(turn == .dark ? "dark" : "light")")
            XCTAssertGreaterThan(contrast(name), 0.5, "The title of the form kept its old colour")
        }
        press(title, "the title")
        title.typeText(" with Ana")
        photo("52b-event-writing")
        press(any("form-save"), "Save")
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Layout review with Ana")).firstMatch.waitForExistence(timeout: 10), "The new title did not arrive")
        // Held and dragged: two hours later.
        let lunch = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Lunch with Mia")).firstMatch
        XCTAssertTrue(lunch.waitForExistence(timeout: 8), "No lunch")
        // To the middle of the hours, wherever the day has opened: at the edge the bar below would take the finger.
        // Held at the end, so nothing glides on.
        for _ in 0..<8 {
            let off = lunch.frame.midY - app.frame.height * 0.52
            if abs(off) <= 40 { break }
            let grip = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: off > 0 ? 0.76 : 0.52))
            grip.press(forDuration: 0.05, thenDragTo: grip.withOffset(CGVector(dx: 0, dy: -max(min(off, 220), -180))), withVelocity: .slow, thenHoldForDuration: 0.4)
            pause(0.8)
        }
        photo("52c-before-moving")
        let from = lunch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        from.press(forDuration: 0.7, thenDragTo: from.withOffset(CGVector(dx: 0, dy: 120)), withVelocity: .slow, thenHoldForDuration: 0.3)
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Lunch with Mia, 15:00")).firstMatch.waitForExistence(timeout: 8), "Dragging did not move the event")
        photo("53-moved")
        // Held still on an empty hour: a new event there. It has to start by itself, not only once the finger moves.
        // 35 points below the lunch, which now ends at 16:00: the half hour the finger lies in, not the one before.
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: app.frame.width * 0.6, dy: lunch.frame.maxY + 35)).press(forDuration: 1.2)
        XCTAssertTrue(title.waitForExistence(timeout: 8), "Holding an empty hour does nothing")
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", "16:30", "16:30")).firstMatch.waitForExistence(timeout: 4), "The new event starts at another time than the one held")
        photo("53b-held")
        press(app.buttons["Cancel"].firstMatch, "Cancel")
        XCTAssertTrue(title.waitForNonExistence(timeout: 8), "The form for the held hour stayed")
        app.swipeLeft(velocity: .fast)
        pause(1.5)
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Site visit")).firstMatch.waitForExistence(timeout: 8), "The next day did not come")
        photo("54-tomorrow")
        press(any("calendar-today"), "Today")
        // From the last day of a week into the next one it is one day as well. It once ran on for five weeks.
        let calendar = Calendar.current, left = 6 - (calendar.component(.weekday, from: .now) - calendar.firstWeekday + 7) % 7
        let names = DateFormatter()
        names.locale = Locale(identifier: "en_GB")
        names.dateFormat = "EEEE, d MMMM"
        let cell = { (days: Int) in self.app.buttons[names.string(from: calendar.date(byAdding: .day, value: days, to: .now)!)].firstMatch }
        press(cell(left), "the last day of the week")
        app.swipeLeft(velocity: .fast)
        XCTAssertTrue(cell(left + 1).waitForExistence(timeout: 8), "The next week did not come")
        pause(1.5)
        XCTAssertTrue(cell(left + 1).exists && cell(left + 1).isSelected, "The swipe went further than one day")
        photo("54b-next-week")
        press(any("calendar-today"), "Today")
        create()
        XCTAssertTrue(title.waitForExistence(timeout: 8), "No form for a new event")
        pause(0.8)
        photo("55-new-event")
        title.typeText("Pick up the proofs")
        press(any("form-save"), "Add")
        XCTAssertTrue(any("form-save").waitForNonExistence(timeout: 8), "The form stayed")
        show("3 days")
        photo("56-days")
        show("Month")
        photo("57-month")
        show("List")
        XCTAssertTrue(scroll(to: "Print deadline").exists, "The list ends too early")
        photo("58-list")
        for _ in 0..<6 where !any("calendar-view").exists { app.swipeDown(velocity: .fast); pause(0.6) }
        // The search from the grid of hours: the whole word arrives in one field, and nothing else takes its place meanwhile.
        show("Day")
        press(any("calendar-search"), "the search")
        let field = app.textFields["calendar-words"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 8), "No search field in the calendar")
        field.typeText("Layout")
        pause(1.5)
        photo("59-search")
        XCTAssertEqual(field.value as? String, "Layout", "The search lost letters")
        XCTAssertEqual(app.textFields.matching(identifier: "calendar-words").count, 1, "Two search fields")
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Layout review")).firstMatch.waitForExistence(timeout: 8), "The search finds nothing")
    }

    /// A swipe right after a tap on a day goes on from that day, also before the workspace has answered the tap (#609).
    func testCalendarTapThenSwipe() throws {
        try launch(slow: 1000)
        tab("Search")
        row("Calendar")
        let view = app.descendants(matching: .any)["calendar-view"].firstMatch
        XCTAssertTrue(view.waitForExistence(timeout: 15), "The calendar is not drawn by SwiftUI")
        press(view, "the view")
        press(app.buttons["Day"].firstMatch, "Day")
        pause(1)
        let names = DateFormatter()
        names.locale = Locale(identifier: "en_GB")
        names.dateFormat = "EEEE, d MMMM"
        let calendar = Calendar.current, gone = (calendar.component(.weekday, from: .now) - calendar.firstWeekday + 7) % 7
        let cell = { (at: Int) in self.app.buttons[names.string(from: calendar.date(byAdding: .day, value: at - gone, to: .now)!)].firstMatch }
        var lost: [String] = []
        // Near and far within the week, to both sides. The places are taken before: asking for them would take time in between.
        for (turn, step) in [(1, 1), (5, -1), (2, 1), (5, 1), (1, -1)].enumerated() {
            let (day, by) = step, spot = cell(day).coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            let from = app.coordinate(withNormalizedOffset: CGVector(dx: by > 0 ? 0.8 : 0.3, dy: 0.7)), to = app.coordinate(withNormalizedOffset: CGVector(dx: by > 0 ? 0.2 : 0.9, dy: 0.7))
            spot.tap()
            from.press(forDuration: 0, thenDragTo: to, withVelocity: .fast, thenHoldForDuration: 0)
            pause(3)
            if turn == 0 { photo("59c-tap-then-swipe") }
            if !cell(day + by).isSelected { lost.append("\(turn): \(day) then \(by)") }
        }
        XCTAssertEqual(lost, [], "Swipes that did not count from the day just tapped")
    }

    /// A workspace that answers only after many seconds: until then the hours stay at the tapped day, and do not go back and forth.
    func testCalendarLateAnswer() throws {
        try launch(slow: 7000)
        tab("Search")
        row("Calendar")
        let view = app.descendants(matching: .any)["calendar-view"].firstMatch
        XCTAssertTrue(view.waitForExistence(timeout: 15), "The calendar is not drawn by SwiftUI")
        press(view, "the view")
        press(app.buttons["Day"].firstMatch, "Day")
        pause(1)
        let names = DateFormatter()
        names.locale = Locale(identifier: "en_GB")
        names.dateFormat = "EEEE, d MMMM"
        let calendar = Calendar.current, gone = (calendar.component(.weekday, from: .now) - calendar.firstWeekday + 7) % 7
        // Another day of this week.
        let cell = app.buttons[names.string(from: calendar.date(byAdding: .day, value: (gone == 2 ? 3 : 2) - gone, to: .now)!)].firstMatch
        cell.tap()
        let end = Date().addingTimeInterval(11)
        var looks = 0
        while Date() < end {
            guard cell.isSelected else { photo("59d-late-answer"); return XCTFail("The hours went back before the workspace answered") }
            looks += 1
            pause(0.3)
        }
        XCTAssertGreaterThan(looks, 5)
    }

    /// Every tap on the search counts, also right after the start: once one was lost, and nobody knew where.
    func testSearchAgain() throws {
        try launch(mail: true)
        var lost: [Int] = []
        for turn in 1...10 {
            app.buttons["native-search"].firstMatch.tap()
            if app.searchFields.firstMatch.waitForExistence(timeout: 10) {
                app.buttons["search-cancel"].firstMatch.tap()
                XCTAssertTrue(app.buttons["native-search"].firstMatch.waitForExistence(timeout: 10), "The search does not close (\(turn))")
            } else { lost.append(turn); photo("59b-search-lost-\(turn)") }
        }
        XCTAssertEqual(lost, [], "Taps on the search that opened nothing")
    }

    /// Mail: the list, a swipe, a conversation with files and an invitation, a mail with its own look, answering and writing.
    func testMail() throws {
        try launch(mail: true)
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        let named = { (words: String) in self.app.buttons.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch }
        tab("Search")
        row("Mail")
        XCTAssertTrue(any("list-view").waitForExistence(timeout: 15), "Mail is not drawn by SwiftUI")
        XCTAssertTrue(named("Quarterly numbers are in").waitForExistence(timeout: 10), "The mails are missing")
        pause(0.8)
        photo("60-mail")
        let letter = named("Contract draft v3")
        XCTAssertTrue(drag(spot(0.9, 0.5, of: letter), to: spot(0.55, 0.5, of: letter), "mail", velocity: .slow) { app.buttons["Archive"].waitForExistence(timeout: 3) }, "The swipe shows no action")
        photo("60b-mail-swipe")
        press(app.buttons["Archive"].firstMatch, "Archive")
        XCTAssertTrue(letter.waitForNonExistence(timeout: 5), "The archived mail stays")
        press(any("list-view"), "the mailboxes")
        photo("60c-mailboxes")
        press(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Sent")).firstMatch, "Sent")
        pause(0.8)
        press(any("list-view"), "the mailboxes")
        press(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Inbox")).firstMatch, "Inbox")

        press(named("Floor plan and room list"), "the mail with files")
        XCTAssertTrue(any("message-head").waitForExistence(timeout: 10), "The conversation is not drawn by SwiftUI")
        pause(1.2)
        photo("61-thread")
        press(any("message-details"), "Details")
        photo("61b-thread-details")
        press(any("message-details"), "Details")
        let contract = app.buttons.matching(NSPredicate(format: "identifier == %@ AND label CONTAINS %@", "message-file", "House contract")).firstMatch
        app.swipeUp(velocity: .slow)
        pause(0.8)
        photo("61c-thread-files")
        press(contract, "the contract")
        // "Done" until iOS 18, a cross since iOS 26.
        let leave = app.buttons.matching(NSPredicate(format: "label ==[c] %@ OR label ==[c] %@", "Done", "Close")).firstMatch
        XCTAssertTrue(leave.waitForExistence(timeout: 8), "iOS does not show the file")
        photo("61d-file")
        press(leave, "Done")
        bar("native-back")

        press(named("Kick-off house project"), "the invitation")
        pause(1)
        photo("62-invitation")
        bar("native-back")
        press(scroll(to: "The Weekly Brief"), "the newsletter")
        XCTAssertTrue(app.webViews.staticTexts["Five ideas for calmer mornings"].waitForExistence(timeout: 10), "The mail does not show its own look")
        pause(1)
        photo("63-newsletter")
        // From the edge, over a mail that is a web view of its own.
        XCTAssertTrue(drag(spot(0.01, 0.5), to: spot(0.85, 0.5), "letter") { any("message-head").waitForNonExistence(timeout: 8) }, "The swipe from the edge did not leave the mail")
        // The list is where it was left: its head may have scrolled away, the mail just read is in sight.
        XCTAssertTrue(named("The Weekly Brief").waitForExistence(timeout: 5) && named("The Weekly Brief").isHittable, "The swipe from the edge did not lead back to the same place")
        pause(0.8)
        photo("63b-swiped-back")

        press(named("Offsite planning"), "the long conversation")
        pause(1)
        photo("64-conversation")
        press(any("message-quote"), "the quoted text")
        press(any("thread-reply"), "Reply")
        let text = any("compose-text")
        XCTAssertTrue(text.waitForExistence(timeout: 8), "No sheet to write in")
        pause(1)
        photo("65-reply")
        text.typeText("I bring the markers.")
        press(any("compose-send"), "Send")
        XCTAssertTrue(text.waitForNonExistence(timeout: 10), "The answer was not sent")
        photo("65b-sent")
        bar("native-back")

        create()
        let to = any("people-to")
        XCTAssertTrue(to.waitForExistence(timeout: 8), "No field for the addresses")
        pause(0.8)
        to.typeText("lena")
        pause(1)
        photo("66-people")
        press(any("people-suggestion"), "the person offered")
        to.typeText("nobody\n")
        pause(0.8)
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Not an email address")).firstMatch.exists, "A word was taken for an address")
        photo("66b-wrong-address")
        to.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 6))
        let chip = { (label: String) in self.app.buttons.matching(NSPredicate(format: "label == %@", label)).firstMatch }
        let lena = chip("Lena Hoffmann"), kim = chip("kim@home.example")
        XCTAssertTrue(lena.exists, "Deleting the word took the address before it")
        to.typeText("kim@home.example\n")
        XCTAssertTrue(kim.waitForExistence(timeout: 3), "The second address is missing")
        pause(0.5)
        to.typeText(XCUIKeyboardKey.delete.rawValue)
        XCTAssertTrue(kim.waitForNonExistence(timeout: 3), "Delete in the empty field keeps the last address")
        XCTAssertTrue(lena.exists, "One delete took two addresses")
        to.typeText(XCUIKeyboardKey.delete.rawValue)
        XCTAssertTrue(lena.waitForNonExistence(timeout: 3), "The second delete keeps the address")
        photo("66f-address-removed")
        to.typeText("lena")
        press(any("people-suggestion"), "the person offered again")
        press(any("compose-subject"), "Subject")
        any("compose-subject").typeText("Room list\n")
        text.typeText("Hi Lena,\nthe list is in the folder.")
        press(any("compose-delivery"), "Delivery")
        photo("66c-delivery")
        press(app.buttons["Send later"].firstMatch, "Send later")
        pause(0.8)
        photo("66d-later")
        press(app.navigationBars.buttons["Close"].firstMatch, "Close")
        XCTAssertTrue(app.buttons["Save draft"].firstMatch.waitForExistence(timeout: 5), "What was written goes without a question")
        photo("66e-keep")
        press(app.buttons["Save draft"].firstMatch, "Save draft")
        XCTAssertTrue(text.waitForNonExistence(timeout: 8), "The sheet stays after saving")
        // The list is still where the newsletter was read; rows far above it are not there to be touched.
        let held = named("Quarterly numbers are in")
        for _ in 0..<4 where !(held.exists && held.isHittable) { app.swipeDown(velocity: .slow); pause(0.6) }
        held.press(forDuration: Self.long)
        press(app.buttons["Remind me…"].firstMatch, "Remind me")
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Tomorrow")).firstMatch.waitForExistence(timeout: 5), "No times to choose")
        photo("67-remind")
    }

    /// iOS ends an app whenever it likes. What was begun stands there again: a comment, a new task, an event, an answer to a mail
    /// (Astra F161, F162).
    func testBegun() throws {
        try launch(mail: true)
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        let entry = app.textFields["list-entry"].firstMatch
        // Only tasks have comments.
        let open = {
            self.row("Order the van")
            let page = self.app.textViews["page-text"].firstMatch, comment = any("row-comment")
            XCTAssertTrue(page.waitForExistence(timeout: 15), "The task is not a page of iOS")
            self.pause(1.5)
            for _ in 0..<6 where !(comment.exists && comment.isHittable) { page.swipeUp(velocity: .slow); self.pause(0.6) }
            self.press(comment, "Write a comment")
        }
        tab("Tasks")
        create()
        XCTAssertTrue(entry.waitForExistence(timeout: 8), "No field for a new task")
        entry.typeText("Order the van\n")
        pause(0.8)
        entry.typeText("\n")
        open()
        let write = any("row-write")
        XCTAssertTrue(write.waitForExistence(timeout: 5), "No field for the comment")
        write.typeText("Ask about the piano")
        app.terminate()

        try launch(mail: true)
        tab("Tasks")
        open()
        XCTAssertTrue(write.waitForExistence(timeout: 5), "No field for the comment after a new start")
        XCTAssertEqual(write.value as? String, "Ask about the piano", "The comment is gone")
        photo("32-comment-again")
        press(app.buttons["Cancel"].firstMatch, "Cancel")
        tab("Tasks")
        create()
        XCTAssertTrue(entry.waitForExistence(timeout: 8), "No field for a new task")
        entry.typeText("Return the keys")
        app.terminate()

        try launch(mail: true)
        tab("Tasks")
        XCTAssertTrue(entry.waitForExistence(timeout: 10), "The task begun is gone")
        XCTAssertEqual(entry.value as? String, "Return the keys")
        photo("32b-task-again")
        press(entry, "the task begun")
        entry.typeText("\n")
        pause(0.8)
        entry.typeText("\n")
        XCTAssertTrue(find("Return the keys").waitForExistence(timeout: 8), "The task was not added")
        tab("Search")
        row("Calendar")
        XCTAssertTrue(any("calendar-view").waitForExistence(timeout: 15), "The calendar is not drawn by SwiftUI")
        create()
        let title = any("form-title"), place = any("form-location")
        XCTAssertTrue(title.waitForExistence(timeout: 8), "No form for a new event")
        pause(0.8)
        title.typeText("Flat viewing")
        press(place, "Location")
        place.typeText("Mill Street 4")
        // WebKit writes to the disk a moment after the page asked. The app ended here 0.4 s after the last key; no finger is that fast.
        pause(1.5)
        app.terminate()

        try launch(mail: true)
        tab("Search")
        row("Calendar")
        XCTAssertTrue(any("calendar-view").waitForExistence(timeout: 15), "The calendar is not drawn by SwiftUI")
        create()
        XCTAssertTrue(title.waitForExistence(timeout: 8), "No form for a new event after a new start")
        pause(1)
        photo("32c-event-again")
        XCTAssertEqual(title.value as? String, "Flat viewing", "The title is gone")
        XCTAssertEqual(place.value as? String, "Mill Street 4", "The place is gone")
        press(any("form-save"), "Add")
        XCTAssertTrue(any("form-save").waitForNonExistence(timeout: 8), "The form stayed")

        let named = { (words: String) in self.app.buttons.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch }
        tab("Search")
        row("Mail")
        press(named("Offsite planning"), "the conversation")
        press(any("thread-reply"), "Reply")
        let text = any("compose-text")
        XCTAssertTrue(text.waitForExistence(timeout: 8), "No sheet to write in")
        pause(1)
        text.typeText("Hi Mara, I bring the")
        pause(1)
        app.terminate()

        try launch(mail: true)
        tab("Search")
        row("Mail")
        press(named("Offsite planning"), "the conversation")
        // The answer opens by itself where it was left; on a slow simulator that takes a moment.
        if !text.waitForExistence(timeout: 5) { press(any("thread-reply"), "Reply") }
        XCTAssertTrue(text.waitForExistence(timeout: 8), "The answer does not open again")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 8), "No keyboard for the answer")
        pause(0.8)
        text.typeText(" markers.")
        photo("32d-answer-again")
        XCTAssertTrue((text.value as? String ?? "").hasPrefix("Hi Mara, I bring the markers."), "What is written on stands elsewhere: \(text.value as? String ?? "")")
    }

    /// Chats: the list, a conversation with steps and a table, a request, an answer that runs and is stopped.
    func testChat() throws {
        try launch()
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        tab("Chat")
        XCTAssertTrue(find("Moving the studio").waitForExistence(timeout: 15), "The chats are not drawn by SwiftUI")
        pause(0.8)
        photo("70-chats")
        row("Moving the studio")
        let field = any("chat-field")
        XCTAssertTrue(field.waitForExistence(timeout: 10), "The conversation is not drawn by SwiftUI")
        pause(1.2)
        photo("71-chat")
        // An embedded picture stands there, one from somewhere else waits for a tap.
        let picture = any("answer-picture"), foreign = any("answer-picture-load")
        for _ in 0..<4 where !(foreign.exists && foreign.isHittable) { app.swipeDown(velocity: .slow) }
        XCTAssertTrue(picture.waitForExistence(timeout: 8), "The picture in the answer is not drawn")
        XCTAssertEqual(foreign.label, "Load image from pictures.example")
        pause(0.8)
        photo("71g-chat-picture")
        press(picture, "the picture")
        // The preview of iOS draws in a process of its own and takes a moment on a slow machine.
        pause(4)
        photo("71h-chat-picture-large")
        // "Done" until iOS 18, a cross since iOS 26.
        let close = app.buttons.matching(NSPredicate(format: "label ==[c] %@ OR label ==[c] %@", "Done", "Close")).firstMatch
        press(close, "Done")
        XCTAssertTrue(foreign.waitForExistence(timeout: 8), "The conversation does not come back")
        press(foreign, "Load")
        XCTAssertTrue(app.staticTexts["This image could not be loaded."].firstMatch.waitForExistence(timeout: 40) || app.buttons["Open link"].firstMatch.exists, "A picture nobody has does not say so")
        photo("71i-chat-picture-missing")
        press(any("chat-activity"), "the steps")
        pause(0.8)
        photo("71b-chat-steps")
        app.swipeDown(velocity: .slow)
        pause(0.8)
        photo("71c-chat-top")
        press(any("chat-latest"), "Scroll to latest")
        pause(0.8)
        XCTAssertFalse(any("chat-latest").exists, "The way to the end is offered at the end")
        press(any("chat-options"), "the options of an answer")
        XCTAssertTrue(app.buttons["Regenerate"].waitForExistence(timeout: 5), "No options at an answer")
        photo("71d-chat-options")
        dismissMenu("Regenerate")
        press(any("chat-menu"), "the menu of the field")
        XCTAssertTrue(app.buttons["Commands"].waitForExistence(timeout: 5), "No menu at the field")
        photo("71e-chat-menu")
        press(app.buttons["Commands"].firstMatch, "Commands")
        XCTAssertTrue(any("chat-suggestions").waitForExistence(timeout: 5), "No commands to choose")
        pause(0.6)
        photo("71f-chat-commands")
        bar("native-back")

        create()
        XCTAssertTrue(field.waitForExistence(timeout: 10), "No field in a new chat")
        pause(0.8)
        photo("72-new-chat")
        press(field, "the field")
        field.typeText("Make a packing list")
        pause(0.5)
        photo("72b-typed")
        press(any("chat-send"), "Send")
        let allow = app.buttons["Allow"].firstMatch
        XCTAssertTrue(allow.waitForExistence(timeout: 10), "No request for the page")
        pause(1)
        photo("72c-request")
        press(allow, "Allow")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "The list is ready")).firstMatch.waitForExistence(timeout: 10), "No answer")
        pause(0.8)
        photo("72d-answer")
        press(field, "the field")
        field.typeText("How many boxes?")
        press(any("chat-send"), "Send")
        pause(2)
        photo("72e-running")
        press(any("chat-send"), "Stop")
        XCTAssertTrue(app.staticTexts["Stopped."].waitForExistence(timeout: 8), "The answer did not stop")
        photo("72f-stopped")
        press(any("chat-model"), "the model")
        pause(1)
        photo("73-model")
    }

    /// Speaking into both fields, and what "+" offers in Ask Based. The simulator hears nothing, so the app is told what was said.
    func testDictation() throws {
        try launch(speech: "and tell me what is still open")
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        let holds = { (field: XCUIElement, words: String) in
            XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "value CONTAINS %@", words), object: field)], timeout: 10), .completed, "Not in the field: \(field.value ?? "")")
        }
        press(app.buttons["native-ask"].firstMatch, "Ask Based…")
        let ask = any("native-ask-field")
        XCTAssertTrue(ask.waitForExistence(timeout: 5), "No field to ask")
        // The field takes the hand by itself. The first keyboard after the start can take a slow machine many seconds.
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 20), "Ask Based opens without the keyboard")
        ask.typeText("Look at the launch plan")
        press(any("dictate"), "the microphone")
        XCTAssertTrue(app.buttons["Stop dictating"].firstMatch.waitForExistence(timeout: 5), "It does not listen")
        photo("09c-ask-listening")
        holds(ask, "Look at the launch plan and tell me what is still open")
        press(app.buttons["Stop dictating"].firstMatch, "the microphone")
        XCTAssertTrue(app.buttons["Dictate"].firstMatch.waitForExistence(timeout: 5), "It goes on listening")
        ask.typeText(" now")
        holds(ask, "what is still open now")
        press(any("ask-menu"), "the menu of Ask Based")
        // Its label also says which project is chosen: "Project, None".
        let project = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Project")).firstMatch
        XCTAssertTrue(project.waitForExistence(timeout: 5), "No project to choose")
        photo("09d-ask-menu")
        press(project, "Project")
        // The projects open as a menu of their own, beginning with "None".
        XCTAssertTrue(app.buttons["Newsletter"].firstMatch.waitForExistence(timeout: 5), "No projects in the menu")
        photo("09e-ask-projects")
        press(app.buttons["Newsletter"].firstMatch, "the project")
        XCTAssertTrue(app.buttons["Remove Newsletter"].firstMatch.waitForExistence(timeout: 5), "The project doesn't stand above the text")
        photo("09f-ask-project")
        press(app.navigationBars.buttons["Close"].firstMatch, "Close")
        XCTAssertTrue(ask.waitForNonExistence(timeout: 5), "The sheet stays")

        tab("Chat")
        if !find("Moving the studio").waitForExistence(timeout: 10) { tab("Chat") }
        row("Moving the studio")
        let chat = any("chat-field")
        XCTAssertTrue(chat.waitForExistence(timeout: 10), "The conversation is not drawn by SwiftUI")
        press(any("dictate"), "the microphone")
        holds(chat, "tell me what is still open")
        photo("71g-chat-listening")
        // Sending ends it, and nothing comes after.
        press(any("chat-send"), "Send")
        XCTAssertTrue(app.buttons["Dictate"].firstMatch.waitForExistence(timeout: 5), "It goes on listening after Send")
        pause(1.5)
        XCTAssertFalse((chat.value as? String ?? "").contains("still open"), "Words came back into the empty field")
        photo("71h-chat-sent")
    }

    /// In the largest text the row below a field keeps its places, and the model can still be read.
    func testFieldsLargest() throws {
        try launch(arguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        let edge = app.windows.firstMatch.frame.maxX
        press(app.buttons["native-ask"].firstMatch, "Ask Based…")
        XCTAssertTrue(any("native-ask-field").waitForExistence(timeout: 5), "No field to ask")
        XCTAssertLessThanOrEqual(any("dictate").frame.maxX, edge, "The microphone of Ask Based is outside")
        photo("09g-ask-largest")
        press(app.navigationBars.buttons["Close"].firstMatch, "Close")
        XCTAssertTrue(any("native-ask-field").waitForNonExistence(timeout: 5), "The sheet stays")

        tab("Chat")
        if !find("Moving the studio").waitForExistence(timeout: 10) { tab("Chat") }
        row("Moving the studio")
        XCTAssertTrue(any("chat-field").waitForExistence(timeout: 10), "The conversation is not drawn by SwiftUI")
        XCTAssertLessThan(app.buttons["Mention"].firstMatch.frame.height, 50, "The @ grows out of its place")
        XCTAssertGreaterThan(any("chat-model").frame.width, 90, "Nothing is left of the model's name")
        XCTAssertLessThanOrEqual(any("chat-send").frame.maxX, edge, "Send is outside")
        photo("71i-chat-largest")
    }

    /// Up and back to the end, again and again: a conversation longer than the screen froze the app on the second way back.
    func testChatRolls() throws {
        try launch()
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        tab("Chat")
        if !find("Moving the studio").waitForExistence(timeout: 10) { tab("Chat") }
        row("Moving the studio")
        XCTAssertTrue(any("chat-field").waitForExistence(timeout: 10), "The conversation is not drawn by SwiftUI")
        for _ in 0..<4 where !(any("chat-activity").exists && any("chat-activity").isHittable) { app.swipeDown(velocity: .slow) }
        press(any("chat-activity"), "the steps")
        for way in 1...6 {
            app.swipeDown(velocity: .slow)
            let latest = any("chat-latest")
            XCTAssertTrue(latest.waitForExistence(timeout: 5), "No way to the end, round \(way)")
            let began = Date()
            tap { latest.tap() }
            XCTAssertTrue(latest.waitForNonExistence(timeout: 8), "The end is not reached, round \(way)")
            guard Date().timeIntervalSince(began) < 30 else { XCTFail("The conversation froze, round \(way)"); return }
        }
    }

    /// A tap in a page that already holds text writes there, also right after it was rolled.
    func testTapToWrite() throws {
        try launch()
        tab("Home")
        row("Studio move")
        let text = app.textViews["page-text"].firstMatch
        XCTAssertTrue(text.waitForExistence(timeout: 15), "The page is not drawn by iOS")
        pause(1)
        // Where a finger lands: on a word, between two lines of one paragraph, beside a short line.
        for (place, x, y) in [("on a word", 0.3, 0.555), ("between two lines", 0.5, 0.5), ("beside a line", 0.85, 0.668)] {
            tap { app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)).tap() }
            XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 8), "No keyboard after a tap \(place), the text is at \(text.frame)")
            guard app.keyboards.firstMatch.exists else { photo("23-page-tap-\(place.replacingOccurrences(of: " ", with: "-"))"); continue }
            press(app.buttons["page-Hide keyboard"].firstMatch, "Hide keyboard")
            // The page goes back to its start, so the next tap lands where it is meant to.
            text.swipeDown(velocity: .fast)
            pause(1)
        }
    }

    /// Others on the page: their carets and names stay at their lines, and one can write among them.
    func testPeers() throws {
        try launch(peers: true)
        tab("Home")
        row("Studio move")
        let text = app.textViews["page-text"].firstMatch
        XCTAssertTrue(text.waitForExistence(timeout: 15), "The page is not drawn by iOS")
        let named = { (name: String) in self.app.descendants(matching: .any).matching(NSPredicate(format: "identifier == %@ AND label == %@", "page-peer", "\(name) is here")).firstMatch }
        XCTAssertTrue(named("Grace Hopper").waitForExistence(timeout: 10), "Nobody else is on the page")
        XCTAssertTrue(named("Mac").exists)
        pause(0.5)
        photo("79-peers")
        let before = named("Grace Hopper").frame
        text.swipeUp(velocity: .slow)
        pause(0.5)
        photo("79b-peers-rolled")
        text.swipeDown(velocity: .fast)
        pause(1)
        XCTAssertEqual(named("Grace Hopper").frame.minY, before.minY, accuracy: 3, "The name does not stay at its line")
        // Nobody's caret is in the way of one's own.
        tap { text.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.555)).tap() }
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 8), "No keyboard for the page")
        pause(0.5)
        photo("79c-peers-writing")
    }

    /// An agent asks under its answer: several pages for the Trash together, what can't be taken back alone.
    func testRequests() throws {
        try launch(asks: true)
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        tab("Chat")
        row("Clearing out old notes")
        XCTAssertTrue(any("chat-requests").waitForExistence(timeout: 15), "The requests are not under the answer")
        pause(1.5)
        photo("74-requests")
        app.swipeDown(velocity: .slow)
        pause(0.8)
        photo("74b-requests-pages")
        let all = app.buttons["Show all 8 to decide"].firstMatch
        XCTAssertFalse(app.buttons["Allow all 8"].exists, "Pages out of sight could be allowed")
        free(all)
        press(all, "Show all 8 to decide")
        let garden = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Garden sketch")).firstMatch
        free(garden)
        press(garden, "the tick of one page")
        let allow = app.buttons["Allow 7"].firstMatch
        XCTAssertTrue(allow.waitForExistence(timeout: 5), "The button does not count")
        photo("74c-requests-ticks")
        free(allow)
        photo("74d-requests-buttons")
        press(allow, "Allow 7")
        let moved = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Move 7 pages to the Trash")).firstMatch
        XCTAssertTrue(moved.waitForExistence(timeout: 20), "No line for what was allowed")
        pause(1.5)
        photo("74e-requests-allowed")
        // The page left open and the one to delete forever, one card each. Nothing may stay for the other tests.
        for title in ["Move to Trash: “Garden sketch”", "Delete forever: “Old plan”"] {
            let card = app.descendants(matching: .any).matching(identifier: "native-approval").containing(NSPredicate(format: "label CONTAINS %@", title)).firstMatch
            let deny = card.buttons["Deny"].firstMatch
            free(deny)
            // What can't be taken back says so on its button, and isn't the blue one.
            let forever = title.hasPrefix("Delete forever")
            XCTAssertTrue(card.buttons[forever ? "Delete forever" : "Allow"].exists && !card.buttons[forever ? "Allow" : "Delete forever"].exists, "The wrong button under \(title)")
            press(deny, "Deny under \(title)")
            XCTAssertTrue(card.waitForNonExistence(timeout: 8), "Still open: \(title)")
        }
        XCTAssertFalse(app.buttons["Deny"].exists, "A request is still open")
        photo("74f-requests-done")

        // Exactly the ticked pages lie in the Trash, and what was denied is still there.
        tab("Home")
        press(app.buttons["native-places"].firstMatch, "the sign of the workspace")
        press(app.buttons["Trash"].firstMatch, "Trash")
        let page = { (name: String) in self.app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch }
        var missing = ["Packing list 2023", "Draft: bike route", "Reading list (old)", "Recipe tests", "Paint colours", "Museum tips", "Moving checklist"]
        XCTAssertTrue(any("panel-trash").waitForExistence(timeout: 12), "The Trash does not open")
        pause(1)
        for _ in 0..<4 {
            missing.removeAll { page($0).exists }
            for name in ["Garden sketch", "Old plan"] { XCTAssertFalse(page(name).exists, "“\(name)” was denied and lies in the Trash") }
            if missing.isEmpty { break }
            app.swipeUp(velocity: .slow)
            pause(0.8)
        }
        XCTAssertEqual(missing, [], "Allowed, but not in the Trash")
        photo("74g-requests-trash")
        tab("Home")
        tab("Search")
        let words = app.searchFields.firstMatch
        for name in ["Garden sketch", "Old plan"] {
            words.typeText(name)
            XCTAssertTrue(page(name).waitForExistence(timeout: 8), "“\(name)” was denied and is gone")
            words.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: name.count))
        }
    }

    /// Boards with lanes and without a group, a table, and a row that stands for an issue on GitHub.
    func testLanes() throws {
        try launch()
        tab("Search")
        app.searchFields.firstMatch.typeText("Release b")
        pause(1.5)
        row("Release board")
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        XCTAssertTrue(any("list-view").waitForExistence(timeout: 15), "The database is not drawn by SwiftUI")
        let show = { (name: String) in
            self.press(any("list-view"), "the view")
            self.press(self.app.buttons[name].firstMatch, name)
            self.pause(1)
        }
        let named = { (words: String) in self.app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", words)).firstMatch }
        show("Lanes")
        XCTAssertTrue(named("Design").waitForExistence(timeout: 8), "The board has no lanes")
        XCTAssertTrue(named("Draw the new icons").waitForExistence(timeout: 5), "The lane Design has no card")
        photo("80-lanes")
        press(named("Design"), "the lane Design")
        XCTAssertTrue(named("Draw the new icons").waitForNonExistence(timeout: 5), "The lane did not fold")
        photo("80b-lane-folded")
        press(named("Design"), "the lane Design")
        XCTAssertTrue(named("Draw the new icons").waitForExistence(timeout: 5), "The lane did not unfold")
        let add = app.buttons["New page in Drafting, Design"].firstMatch
        for _ in 0..<3 where !(add.exists && add.isHittable) { app.swipeLeft(velocity: .slow); pause(0.8) }
        press(add, "New in a column of a lane")
        let entry = app.textFields["list-entry"].firstMatch
        XCTAssertTrue(entry.waitForExistence(timeout: 5), "No field for a new card")
        entry.typeText("Choose the colours\n")
        pause(0.8)
        photo("80c-lane-entry")
        entry.typeText("\n")
        XCTAssertTrue(entry.waitForNonExistence(timeout: 5), "An empty Return did not close the field")
        press(named("Choose the colours"), "the new card")
        // It carries the column and the lane it was written in.
        XCTAssertTrue(any("field-Status").waitForExistence(timeout: 15), "The new card does not open")
        XCTAssertEqual(any("field-Status").value as? String, "Drafting")
        XCTAssertEqual(any("field-Team").value as? String, "Design")
        bar("native-back")
        XCTAssertTrue(any("list-view").waitForExistence(timeout: 8), "Back does not lead to the board")
        app.swipeLeft(velocity: .slow)
        pause(1)
        photo("80d-lanes-beside")

        show("Unsorted")
        photo("81-board-ungrouped")
        press(named("Status"), "Status")
        XCTAssertTrue(app.buttons["New page in Drafting"].waitForExistence(timeout: 8), "The board has no columns")
        photo("81b-board-grouped")

        show("Sheet")
        press(any("list-options"), "the options")
        press(app.buttons["Show as table"].firstMatch, "Show as table")
        let paid = app.buttons["Paid, Draw the new icons"].firstMatch
        XCTAssertTrue(named("Draw the new icons").waitForExistence(timeout: 8), "The table has no names")
        photo("82-table")
        for _ in 0..<4 where !(paid.exists && paid.isHittable) { app.swipeLeft(velocity: .slow); pause(0.6) }
        press(paid, "the box")
        XCTAssertEqual(paid.value as? String, "On")
        // The name follows the finger and stays there to tap.
        XCTAssertTrue(named("Draw the new icons").isHittable, "The names went away with the columns")
        photo("82b-table-beside")

        // Dragged into another group, the cell says the new one as well, not only the heading above it.
        show("Teams")
        press(any("list-options"), "the options")
        press(app.buttons["Show as table"].firstMatch, "Show as table")
        let moving = named("Choose the colours"), code = named("Faster first start"), group = app.buttons["Team, Choose the colours"].firstMatch
        XCTAssertTrue(moving.waitForExistence(timeout: 8) && code.waitForExistence(timeout: 5), "The table has no groups")
        XCTAssertEqual(group.value as? String, "Design")
        // As a hand does it: the way down is free. Too far up, the menu of the held row opens below it, and a finger that goes
        // down chooses in it instead of dragging the row. Too far down, the list rolls away below the finger at its end.
        let high = (moving.frame.midY - app.frame.minY) / app.frame.height, up = high - 0.59
        if up > 0.02 {
            spot(0.5, 0.7).press(forDuration: 0.05, thenDragTo: spot(0.5, 0.7 - up - 0.012), withVelocity: .slow, thenHoldForDuration: 0.3)
            pause(1)
        }
        let middle = CGVector(dx: 0.5, dy: 0.5)
        // The row is dragged once it has been lifted. On a busy Mac that came after a second, when the finger was already on its
        // way, and nothing was dragged. So it waits for the menu, and a second try starts sooner.
        for hold in [Self.long, 1] where group.value as? String != "Code" {
            moving.coordinate(withNormalizedOffset: middle).press(forDuration: hold, thenDragTo: code.coordinate(withNormalizedOffset: middle), withVelocity: .slow, thenHoldForDuration: 1.6)
            for _ in 0..<10 where group.value as? String != "Code" { pause(0.5) }
            dismissMenu("Duplicate")
        }
        // Below the heading of its new group, not only below the first row of the old one.
        XCTAssertGreaterThan(moving.frame.midY, named("Code").frame.midY, "The row did not move")
        photo("82c-table-moved")
        XCTAssertEqual(group.value as? String, "Code", "The cell still says the group it came from")
        show("Sheet")

        press(named("#131"), "the issue")
        XCTAssertTrue(any("field-Status").waitForExistence(timeout: 15), "The row with an issue is not a page of iOS")
        let page = app.textViews["page-text"].firstMatch, issue = any("github-issue")
        for _ in 0..<4 where !(issue.exists && issue.isHittable) { page.swipeUp(velocity: .slow); pause(0.6) }
        XCTAssertTrue(issue.exists, "The issue is missing")
        photo("83-row-issue")
        bar("native-back")
    }

    /// Write two tasks, tick one off and take it back, give one a day, hold one.
    private func tasks() {
        create()
        let entry = app.textFields["list-entry"].firstMatch
        guard entry.waitForExistence(timeout: 5) else { XCTFail("No field for a new task"); return }
        entry.typeText("Order the paper samples\n")
        pause(0.8)
        photo("06b-task-entry")
        XCTAssertTrue(entry.exists, "Return closed the field")
        entry.typeText("Pick a cover for January\n")
        pause(0.8)
        entry.typeText("\n")
        XCTAssertTrue(entry.waitForNonExistence(timeout: 5), "An empty Return did not close the field")
        XCTAssertTrue(find("Pick a cover for January").waitForExistence(timeout: 5), "The second task is missing")
        press(app.buttons["Complete Order the paper samples"].firstMatch, "the circle")
        // The hint goes after eight seconds, so it is not looked for twice: a slow simulator needs two for each look.
        let undo = app.buttons["Undo"].firstMatch
        XCTAssertTrue(undo.waitForExistence(timeout: 5), "No way back after ticking off")
        photo("06c-task-done")
        tap { undo.tap() }
        XCTAssertTrue(app.buttons["Complete Order the paper samples"].waitForExistence(timeout: 5), "Undo did nothing")
        find("Pick a cover for January").press(forDuration: Self.long)
        XCTAssertTrue(app.buttons["Due"].waitForExistence(timeout: 5), "The menu of the row has no Due")
        press(app.buttons["Due"].firstMatch, "Due")
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Tomorrow")).firstMatch.waitForExistence(timeout: 5), "No sheet for the day")
        photo("06d-task-day")
        press(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Tomorrow")).firstMatch, "Tomorrow")
        pause(1)
        find("Pick a cover for January").press(forDuration: Self.long)
        XCTAssertTrue(app.buttons["Priority"].waitForExistence(timeout: 5), "The menu of the row has no Priority")
        photo("06e-task-menu")
        dismissMenu("Priority")
        press(app.descendants(matching: .any)["list-view"].firstMatch, "the views")
        press(app.buttons["Board"].firstMatch, "Board")
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "New task in ")).firstMatch.waitForExistence(timeout: 8), "The board has no columns")
        pause(1)
        photo("06f-task-board")
    }

    /// How long a finger lies on something for its menu. On a busy Mac the app stood still while it built the first one, and
    /// after 0.9 s the end of the touch was there before the menu: iOS took it for a tap.
    private static let long: TimeInterval = 2

    /// `item` stands in the open menu. Without one the tap would land on whatever lies below, once on "Deny".
    private func dismissMenu(_ item: String) {
        guard app.buttons[item].firstMatch.exists else { return }
        // Beside the menu, whichever side it opened on: on it, the tap would choose something.
        let left = app.buttons[item].firstMatch.frame.midX < app.frame.midX
        tap { app.coordinate(withNormalizedOffset: CGVector(dx: left ? 0.95 : 0.1, dy: 0.6)).tap() }
        // While the menu goes iOS takes every tap for itself.
        _ = app.buttons[item].firstMatch.waitForNonExistence(timeout: 3)
        pause(1.2)
    }

    /// An item of the open menu. Above the keyboard a menu is longer than its place, and the finger rolls to the rest.
    private func option(_ name: String) -> XCUIElement {
        let wanted = app.buttons[name].firstMatch
        _ = wanted.waitForExistence(timeout: 3)
        for _ in 0..<4 where !(wanted.exists && wanted.isHittable) {
            let held = ["Header row", "Color", "Yellow", "Whole column", "Default"].lazy.map { self.app.buttons[$0].firstMatch }.first { $0.exists && $0.isHittable }
            held?.swipeUp(velocity: .slow)
            pause(0.6)
        }
        return wanted
    }

    /// A page with columns and a table: writing in cells, adding and removing, and a table made with "/".
    func testTable() throws {
        try launch()
        tab("Home")
        press(scroll(to: "Library"), "Library")
        press(scroll(to: "Room plan"), "Room plan")
        let text = app.textViews["page-text"].firstMatch
        XCTAssertTrue(text.waitForExistence(timeout: 15), "A page with columns and a table is not drawn by iOS")
        pause(1.5)
        photo("85-table")
        let said = (text.value as? String ?? "").replacingOccurrences(of: "\n", with: "|")
        XCTAssertTrue(said.contains("Ground floor|Measure the door|First floor|Desks by the window|"), "The columns do not stand one below the other: \(said)")
        func cell(_ row: Int, _ col: Int) -> XCUIElement { app.descendants(matching: .any)["table-cell-\(row)-\(col)"].firstMatch }
        let field = app.textViews["table-field"].firstMatch, menu = app.buttons["table-more"].firstMatch
        press(cell(1, 1), "a cell")
        XCTAssertTrue(field.waitForExistence(timeout: 8), "A tap does not write in the cell")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 8), "No keyboard for the cell")
        field.typeText(" and lamp")
        press(app.buttons["table-next"].firstMatch, "Next cell")
        field.typeText("Mia")
        photo("85b-table-writing")
        press(app.buttons["table-row"].firstMatch, "Add row")
        XCTAssertTrue(cell(4, 0).waitForExistence(timeout: 5), "No new row")
        field.typeText("Lift")
        press(menu, "Table options")
        photo("85c-table-options")
        press(option("Header column"), "Header column")
        pause(0.8)
        press(menu, "Table options")
        press(option("Color"), "Color")
        pause(0.6)
        photo("85h-table-colors")
        press(option("Green"), "Green")
        pause(0.8)
        XCTAssertTrue(field.exists && app.keyboards.firstMatch.exists, "The keyboard went with the colour")
        photo("85k-table-cell-green")
        press(menu, "Table options")
        press(option("Color"), "Color")
        press(option("Whole column"), "Whole column")
        pause(0.6)
        photo("85i-table-column-colors")
        press(option("Yellow"), "Yellow")
        pause(0.8)
        press(app.buttons["table-close"].firstMatch, "Hide keyboard")
        photo("85j-table-colored")
        XCTAssertTrue(field.waitForNonExistence(timeout: 5), "The cell is still being written")
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 5), "The keyboard stays and writes in the page")
        XCTAssertEqual(cell(1, 1).value as? String, "Desk and lamp")
        XCTAssertEqual(cell(1, 2).value as? String, "Mia")
        XCTAssertEqual(cell(2, 2).value as? String, "Lift", "The new row does not hold its words")
        photo("85d-table-changed")
        cell(2, 1).press(forDuration: Self.long)
        XCTAssertTrue(app.buttons["Delete row"].waitForExistence(timeout: 5), "A long press has no menu")
        photo("85e-table-menu")
        press(app.buttons["Delete row"].firstMatch, "Delete row")
        XCTAssertTrue(cell(4, 0).waitForNonExistence(timeout: 5), "The row is still there")
        // The new row went, and no other.
        let rest = { (when: String) in
            let shown = [cell(1, 0), cell(1, 1), cell(1, 2), cell(2, 0), cell(2, 1), cell(2, 2), cell(3, 0), cell(3, 1), cell(3, 2)].map { $0.value as? String ?? "" }
            XCTAssertEqual(shown, ["Office", "Desk and lamp", "Mia", "Kitchen", "Kettle and cups", "Paul", "Store", "Paper", "Mia"], when)
        }
        rest("Another row was deleted")
        app.scrollViews["page-table"].firstMatch.swipeLeft(velocity: .slow)
        pause(0.8)
        photo("85f-table-sideways")
        XCTAssertTrue(cell(1, 4).exists && cell(1, 4).isHittable, "The table does not roll sideways")
        XCTAssertEqual(cell(1, 4).value as? String, "The big one goes in first")

        // From the top of the library again: looking for a page only goes down.
        tab("Home")
        press(scroll(to: "Library"), "Library")
        press(scroll(to: "Interview questions"), "Interview questions")
        XCTAssertTrue(text.waitForExistence(timeout: 10), "The empty page is not drawn by iOS")
        tap { text.tap() }
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 8), "No keyboard for the page")
        text.typeText("/simple")
        pause(1)
        press(app.buttons.matching(identifier: "page-suggestion").firstMatch, "the table offered")
        XCTAssertTrue(field.waitForExistence(timeout: 8), "The new table cannot be written in at once")
        field.typeText("Question")
        press(app.buttons["table-next"].firstMatch, "Next cell")
        field.typeText("Answer")
        photo("85g-table-new")
        XCTAssertEqual(cell(0, 0).value as? String, "Question")

        // The app ends and starts again: the first table is as it was left.
        app.terminate()
        try launch()
        press(scroll(to: "Library"), "Library")
        press(scroll(to: "Room plan"), "Room plan")
        XCTAssertTrue(cell(3, 2).waitForExistence(timeout: 15), "The table is not there after a new start")
        rest("The table did not last")
        XCTAssertFalse(cell(4, 0).exists, "The deleted row came back")
    }

    /// Rows and columns come and go while a cell is open: what was typed stays in its own cell.
    func testTableWhileWriting() throws {
        try launch()
        tab("Home")
        press(scroll(to: "Library"), "Library")
        press(scroll(to: "Room plan"), "Room plan")
        func cell(_ row: Int, _ col: Int) -> XCUIElement { app.descendants(matching: .any)["table-cell-\(row)-\(col)"].firstMatch }
        let field = app.textViews["table-field"].firstMatch, menu = app.buttons["table-more"].firstMatch
        XCTAssertTrue(cell(1, 1).waitForExistence(timeout: 20), "The page with the table does not open")
        pause(1.5)
        press(cell(1, 1), "a cell")
        XCTAssertTrue(field.waitForExistence(timeout: 8), "A tap does not write in the cell")
        field.typeText(" one")
        press(app.buttons["table-next"].firstMatch, "Next cell")
        field.typeText("Anna")
        press(app.buttons["table-previous"].firstMatch, "Previous cell")
        field.typeText(" two")
        XCTAssertEqual(field.value as? String, "Desk one two", "The way back does not lead to the end of the first cell")
        XCTAssertEqual(cell(1, 2).value as? String, "Anna", "The words of the second cell are gone")
        press(app.buttons["table-column"].firstMatch, "Add column")
        XCTAssertTrue(field.exists && app.keyboards.firstMatch.exists, "The keyboard went with the new column")
        field.typeText("New")
        XCTAssertEqual(field.value as? String, "New", "The new column is not being written")
        photo("86-table-column-added")
        press(menu, "Table options")
        press(option("Delete column"), "Delete column")
        XCTAssertTrue(field.exists && app.keyboards.firstMatch.exists, "The keyboard went with the column")
        press(app.buttons["table-row"].firstMatch, "Add row")
        field.typeText("Extra")
        XCTAssertEqual(field.value as? String, "Extra", "The new row is not being written")
        photo("86b-table-row-added")
        press(menu, "Table options")
        press(option("Delete row"), "Delete row")
        XCTAssertTrue(field.exists && app.keyboards.firstMatch.exists, "The keyboard went with the row")
        press(app.buttons["table-close"].firstMatch, "Hide keyboard")
        XCTAssertTrue(field.waitForNonExistence(timeout: 5), "The cell is still being written")
        XCTAssertEqual(cell(1, 1).value as? String, "Desk one two")
        XCTAssertEqual(cell(1, 2).value as? String, "Anna", "The new column's words are in another cell")
        XCTAssertEqual(cell(1, 3).value as? String, "30 January", "Another column was deleted")
        XCTAssertEqual(cell(2, 1).value as? String, "Kettle and cups", "Another row was deleted or written in")
        XCTAssertEqual(cell(2, 2).value as? String, "Paul", "The new row's words are in another cell")
        XCTAssertEqual(cell(3, 1).value as? String, "Paper")
        XCTAssertFalse(cell(4, 0).exists, "The new row is still there")
        photo("86c-table-as-before")
    }

    /// Two quick taps on "Submit" send one answer, and the button works again afterwards. The simulator's second tap does not
    /// reach the button, so this stays green without the `sending` guard in ViewForm.swift: it does not cover that guard.
    func testFormTwice() throws {
        try launch()
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        tab("Search")
        app.searchFields.firstMatch.typeText("Shops")
        pause(1.5)
        row("Shops")
        press(any("list-view"), "the view")
        press(app.buttons["Sign up"].firstMatch, "Sign up")
        press(any("form-title"), "Name")
        any("form-title").typeText("Yvon Lambert")
        // The list draws a question only once it comes into view.
        let mail = any("form-ml")
        let show = { for _ in 0..<6 where !(mail.exists && mail.isHittable) { self.list.swipeUp(velocity: .slow); self.pause(0.6) } }
        show()
        press(mail, "Email")
        mail.typeText("post@example.invalid")
        _ = scroll(to: "Submit")
        any("form-submit").doubleTap()
        XCTAssertTrue(app.buttons["Submit another response"].waitForExistence(timeout: 8), "The response was not sent")
        pause(1.5)
        photo("84-form-sent-once")
        XCTAssertTrue(app.staticTexts["Response submitted"].exists, "Two taps sent more than one response")
        press(app.buttons["Submit another response"].firstMatch, "Submit another response")
        XCTAssertTrue(any("form-title").waitForExistence(timeout: 5), "No new form")
        // The first tap empties the form, so a second one that got through leaves its error at the email.
        show()
        XCTAssertTrue(mail.exists, "The email is not in the new form")
        photo("84b-form-new")
        XCTAssertFalse(app.staticTexts["This question is required"].exists, "The second tap was sent too")
        _ = scroll(to: "Submit")
        // The six shops of the example and this one.
        XCTAssertTrue(app.staticTexts["7 pages in this database"].waitForExistence(timeout: 5), "Two taps did not make exactly one entry")
        press(any("form-submit"), "Submit")
        XCTAssertTrue(app.staticTexts["This question is required"].waitForExistence(timeout: 5), "The button is dead after the first response")
    }

    /// Blocks without words in a page: files, sound, formulas, a diagram, a database, a button.
    func testThings() throws {
        try launch()
        tab("Home")
        press(scroll(to: "Library"), "Library")
        press(scroll(to: "Moving kit"), "Moving kit")
        let text = app.textViews["page-text"].firstMatch
        XCTAssertTrue(text.waitForExistence(timeout: 15), "The page is not drawn by iOS")
        let named = { (words: String) in self.app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", words)).firstMatch }
        // The text view makes cards only for what is near the screen.
        let reach = { (thing: XCUIElement, what: String) in
            for _ in 0..<8 where !(thing.exists && thing.isHittable && thing.frame.maxY < self.app.frame.maxY - 110) { text.swipeUp(velocity: .slow); self.pause(0.5) }
            XCTAssertTrue(thing.exists && thing.isHittable, "Missing on the page: \(what)")
        }
        pause(2)
        photo("110-things")
        let heading = named("Numbers")
        XCTAssertTrue(heading.waitForExistence(timeout: 5), "No table of contents")

        press(named("Packing list.txt"), "the file")
        // "Done" until iOS 18, a cross since iOS 26.
        let done = app.buttons.matching(NSPredicate(format: "label ==[c] %@ OR label ==[c] %@", "Done", "Close")).firstMatch
        XCTAssertTrue(done.waitForExistence(timeout: 10), "Quick Look does not open")
        pause(1)
        photo("110b-things-file")
        press(done, "Done")
        let play = app.buttons.matching(NSPredicate(format: "label == %@ AND value CONTAINS %@", "Play", "landlord")).firstMatch
        reach(play, "the recording")
        press(play, "Play")
        let position = app.sliders["Position"].firstMatch
        XCTAssertTrue(position.waitForExistence(timeout: 8), "Nothing plays")
        pause(1.5)
        photo("110c-things-playing")
        // A video that is too large to open says so and stops nothing that plays (#609).
        let huge = named("Whole flat.mp4")
        reach(huge, "the large video")
        press(huge, "the large video")
        XCTAssertTrue(app.alerts.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "larger than 250 MB")).firstMatch.waitForExistence(timeout: 5), "Nothing says that the video is too large")
        photo("110e-things-large-video")
        press(app.alerts.buttons["OK"].firstMatch, "OK")
        for _ in 0..<4 where !app.buttons["Pause"].firstMatch.isHittable { text.swipeDown(velocity: .slow); pause(0.4) }
        press(app.buttons["Pause"].firstMatch, "Pause")
        XCTAssertTrue(play.waitForExistence(timeout: 5), "It does not stop")
        press(named("Add an image"), "the empty image")
        XCTAssertTrue(app.buttons["Photo Library"].waitForExistence(timeout: 5), "Nothing asks where the image comes from")
        photo("110d-things-add-image")
        // Since iOS 26 the question stands at its block and has no "Cancel": a tap beside it closes it.
        if app.buttons["Cancel"].firstMatch.exists { press(app.buttons["Cancel"].firstMatch, "Cancel") } else { dismissMenu("Photo Library") }
        XCTAssertTrue(app.buttons["Photo Library"].waitForNonExistence(timeout: 5), "The question does not close")

        // The table of contents leads down to its heading.
        for _ in 0..<3 where !heading.isHittable { text.swipeDown(velocity: .fast); pause(0.6) }
        press(heading, "a heading")
        pause(1)
        photo("111-things-drawn")
        let formula = app.buttons.matching(NSPredicate(format: "label CONTAINS %@ AND NOT (label CONTAINS %@)", "boxes", "Label for the boxes")).firstMatch
        press(formula, "the formula")
        XCTAssertTrue(app.staticTexts["Equation"].waitForExistence(timeout: 8), "The formula can't be written")
        photo("111b-things-equation")
        press(app.buttons["Cancel"].firstMatch, "Cancel")
        press(named("Diagram"), "the diagram")
        XCTAssertTrue(done.waitForExistence(timeout: 10), "The diagram does not open")
        pause(1)
        photo("111c-things-diagram")
        press(done, "Done")
        reach(named("Label for the boxes"), "the HTML page")
        press(named("Label for the boxes"), "the HTML page")
        XCTAssertTrue(app.staticTexts["Fragile"].waitForExistence(timeout: 10), "The HTML page is empty")
        XCTAssertGreaterThan(app.staticTexts["Fragile"].frame.height, 14, "The HTML page is laid out for a desk, not for the phone")
        photo("111d-things-html")
        press(done, "Done")

        reach(named("Add a box"), "the button")
        photo("112-things-database")
        press(named("Add a box"), "the button")
        XCTAssertTrue((text.value as? String ?? "").contains("One more box"), "The button did nothing")
        named("Add a box").press(forDuration: Self.long)
        XCTAssertTrue(app.buttons["Duplicate"].waitForExistence(timeout: 5), "A block has no menu")
        photo("112b-things-menu")
        dismissMenu("Duplicate")
        press(named("Movers"), "the database")
        XCTAssertTrue(named("Two Men and a Van").waitForExistence(timeout: 10), "The database does not open")
        photo("112c-things-database-open")
        bar("native-back")
        XCTAssertTrue(text.waitForExistence(timeout: 10), "Back does not lead to the page")
    }

    /// A chart, a dashboard, a map and a form of a database.
    func testDrawnViews() throws {
        try launch()
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        tab("Search")
        app.searchFields.firstMatch.typeText("Shops")
        pause(1.5)
        row("Shops")
        XCTAssertTrue(any("list-view").waitForExistence(timeout: 15), "The database is not drawn by SwiftUI")
        let show = { (name: String) in
            self.press(any("list-view"), "the view")
            self.press(self.app.buttons[name].firstMatch, name)
            self.pause(1)
        }
        show("Kinds")
        let plot = any("chart-plot")
        XCTAssertTrue(plot.waitForExistence(timeout: 8), "No chart of iOS")
        photo("80-chart")
        tap { plot.coordinate(withNormalizedOffset: CGVector(dx: 0.17, dy: 0.7)).tap() }
        XCTAssertTrue(any("chart-close").waitForExistence(timeout: 5), "A bar does not show its rows")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label ==[c] %@", "Bookshop · 3 rows")).firstMatch.waitForExistence(timeout: 5), "Another bar was chosen")
        XCTAssertTrue(find("Walther König").waitForExistence(timeout: 5), "The rows of the bar are missing")
        pause(0.8)
        photo("80b-chart-rows")
        press(any("chart-close"), "Close")
        XCTAssertTrue(any("chart-close").waitForNonExistence(timeout: 5), "The rows of the bar stay")

        // A value below zero hangs from the zero line, and a tap down there meets its bar.
        show("Growth")
        XCTAssertTrue(plot.waitForExistence(timeout: 8), "No chart with values below zero")
        pause(0.8)
        photo("80c-chart-below-zero")
        tap { plot.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.8)).tap() }
        XCTAssertTrue(find("Corso").waitForExistence(timeout: 5), "The bar below zero does not show its rows")
        press(any("chart-close"), "Close")
        show("Growth across")
        XCTAssertTrue(plot.waitForExistence(timeout: 8), "No lying chart with values below zero")
        pause(0.8)
        photo("80d-chart-across-below-zero")
        show("Growth line")
        XCTAssertTrue(plot.waitForExistence(timeout: 8), "No line with values below zero")
        pause(0.8)
        photo("80e-chart-line-below-zero")

        show("Overview")
        XCTAssertTrue(any("widget-Copies by kind").waitForExistence(timeout: 8), "The dashboard has no cards")
        photo("81-dashboard")
        app.swipeUp(velocity: .slow)
        pause(0.8)
        photo("81b-dashboard-below")
        app.swipeDown(velocity: .fast)
        pause(0.8)
        press(any("widget-Copies by kind"), "a widget")
        // The dashboard has charts too: only its cards gone and a legend that answers say that this is the one.
        XCTAssertTrue(any("widget-Copies by kind").waitForNonExistence(timeout: 8), "The dashboard is still there")
        XCTAssertTrue(plot.waitForExistence(timeout: 8), "The widget has no screen of its own")
        pause(1)
        photo("81c-widget")
        press(find("Bookshop"), "Bookshop in the legend")
        XCTAssertTrue(find("Phil").waitForExistence(timeout: 5), "The legend does not show its rows")
        press(any("chart-close"), "Close")
        bar("native-back")
        XCTAssertTrue(any("widget-Copies by kind").waitForExistence(timeout: 8), "Back did not lead to the dashboard")
        pause(0.8)

        show("Places")
        let pin = app.buttons["Louisiana"].firstMatch
        XCTAssertTrue(pin.waitForExistence(timeout: 12), "The map has no pins")
        pause(2)
        photo("82-map")
        press(pin, "a pin")
        XCTAssertTrue(any("map-row").waitForExistence(timeout: 5), "The pin does not show its row")
        XCTAssertTrue(any("map-row").label.contains("Louisiana"), "The pin shows another row: \(any("map-row").label)")
        pause(0.6)
        photo("82b-map-row")
        press(app.buttons["Close"].firstMatch, "Close")
        press(any("map-placeless"), "No location")
        XCTAssertTrue(find("Kiosk at the station").waitForExistence(timeout: 5), "The row without a place is not listed")
        pause(0.8)
        photo("82c-map-placeless")
        press(app.buttons["Close"].firstMatch, "Close")
        pause(0.8)

        show("Sign up")
        let name = any("form-title")
        XCTAssertTrue(name.waitForExistence(timeout: 8), "The form is not drawn by SwiftUI")
        photo("83-form")
        press(name, "Name")
        name.typeText("Yvon Lambert")
        photo("83b-form-typing")
        _ = scroll(to: "Submit")
        press(any("form-submit"), "Submit")
        XCTAssertTrue(app.staticTexts["This question is required"].waitForExistence(timeout: 5), "A missing answer is not named")
        pause(0.8)
        photo("83c-form-wrong")
        let mail = any("form-ml")
        press(mail, "Email")
        mail.typeText("post@example.invalid")
        _ = scroll(to: "Submit")
        press(any("form-submit"), "Submit")
        XCTAssertTrue(app.buttons["Submit another response"].waitForExistence(timeout: 8), "The response was not sent")
        pause(0.8)
        photo("83d-form-sent")
        openOnly("Yvon Lambert")
        XCTAssertTrue(any("field-Email").waitForExistence(timeout: 15), "The response is no row with its properties")
        XCTAssertEqual(any("field-Email").value as? String, "post@example.invalid")
    }

    /// The graph: it moves, says what is linked, finds and filters pages, and leads to them.
    func testGraph() throws {
        try launch()
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        tab("Home")
        press(app.buttons["native-places"].firstMatch, "the sign of the workspace")
        press(app.buttons["Library"].firstMatch, "Library")
        press(any("list-view"), "what the library shows")
        press(app.buttons["Graph"].firstMatch, "Graph")
        let field = any("graph-field")
        XCTAssertTrue(field.waitForExistence(timeout: 20), "The graph is not drawn by SwiftUI")
        let page = { (name: String) in self.app.buttons.matching(NSPredicate(format: "identifier == %@ AND label == %@", "graph-page", name)).firstMatch }
        XCTAssertTrue(page("Launch plan").waitForExistence(timeout: 10), "The graph has no pages")
        pause(1.5)
        photo("95-graph")

        // Pushed, brought closer and shown as a whole again.
        press(any("graph-fit"), "Fit")
        // A page outside stands at the edge. So the one that moved furthest counts, not one that lay at the edge before.
        let marks = ["Launch plan", "Shops", "Studio move", "Movers"].map { (name: $0, at: page($0).frame) }
        let away = { () -> CGFloat in
            marks.map { mark in
                let now = page(mark.name).frame
                return hypot(now.midX - mark.at.midX, now.midY - mark.at.midY)
            }.max() ?? 0
        }
        field.swipeLeft(velocity: .slow)
        field.pinch(withScale: 2, velocity: 2)
        pause(1)
        XCTAssertGreaterThan(away(), 20, "The graph did not move")
        photo("95b-graph-closer")
        press(any("graph-fit"), "Fit")
        XCTAssertLessThan(away(), 12, "Fit does not lead back to the whole graph")
        photo("95c-graph-whole")

        // One tap says what a page is linked to, the button leads to its neighbours only.
        press(page("Launch plan"), "a page of the graph")
        XCTAssertTrue(any("graph-open").waitForExistence(timeout: 5), "No card for the page")
        XCTAssertTrue(app.staticTexts["Launch plan"].firstMatch.exists, "The card does not say which page it is")
        photo("96-graph-card")
        press(any("graph-close"), "Close")
        XCTAssertTrue(any("graph-open").waitForNonExistence(timeout: 5), "The card stays")

        page("Launch plan").press(forDuration: Self.long)
        XCTAssertTrue(app.buttons["Show neighbourhood"].waitForExistence(timeout: 5), "No menu at a page")
        photo("96b-graph-menu")
        press(app.buttons["Show neighbourhood"].firstMatch, "Show neighbourhood")
        XCTAssertTrue(any("graph-around").waitForExistence(timeout: 5), "The neighbourhood is not shown")
        pause(1)
        XCTAssertTrue(page("Studio move").exists, "A page that is linked to it is missing")
        XCTAssertFalse(page("Interview questions").exists, "A page two links away is still there")
        photo("96c-graph-around")
        press(any("graph-around"), "the whole graph")
        // The page is still chosen, and as long as it is, only its neighbours are read out.
        press(any("graph-close"), "Close")
        XCTAssertTrue(page("Interview questions").waitForExistence(timeout: 5), "The whole graph did not come back")

        // Nothing leads to the house rules.
        let alone = page("House rules")
        XCTAssertTrue(alone.exists, "A page without links is missing")
        press(any("graph-options"), "the filters")
        XCTAssertTrue(app.buttons["Only connected pages"].waitForExistence(timeout: 5), "No filters")
        photo("97-graph-filters")
        press(app.buttons["Only connected pages"].firstMatch, "Only connected pages")
        XCTAssertTrue(alone.waitForNonExistence(timeout: 5), "The filter keeps a page without links")
        XCTAssertTrue(page("Launch plan").exists, "The filter takes a page with links")
        press(any("graph-options"), "the filters")
        press(app.buttons["Only connected pages"].firstMatch, "Only connected pages")
        XCTAssertTrue(alone.waitForExistence(timeout: 5), "Without the filter the page stays away")

        press(any("graph-search"), "Find a page")
        let words = app.textFields["graph-words"].firstMatch
        XCTAssertTrue(words.waitForExistence(timeout: 5), "No field to search in")
        words.typeText("interview")
        XCTAssertTrue(any("graph-found").waitForExistence(timeout: 5), "The search finds nothing")
        pause(0.8)
        photo("97b-graph-search")
        press(any("graph-found"), "the page that was found")
        XCTAssertTrue(any("graph-open").waitForExistence(timeout: 5), "The found page is not chosen")
        XCTAssertEqual(any("graph-title").label, "Interview questions", "Another page was chosen")
        pause(1)
        photo("97c-graph-found")
        press(any("graph-open"), "Open")
        XCTAssertTrue(field.waitForNonExistence(timeout: 10), "The page does not open")
        let opened = app.textViews["page-title"].firstMatch
        XCTAssertTrue(opened.waitForExistence(timeout: 10), "The page is not drawn by iOS")
        XCTAssertEqual(opened.value as? String, "Interview questions", "Another page opened")
        photo("98-graph-opened")
        bar("native-back")
        XCTAssertTrue(field.waitForExistence(timeout: 10), "Back does not lead to the graph")
    }

    /// Write with formatting, close and open the draft again, choose several mails, look at an account and its signature.
    func testMailWriting() throws {
        try launch(mail: true)
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        let named = { (words: String) in self.app.buttons.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch }
        tab("Search")
        row("Mail")
        XCTAssertTrue(named("Quarterly numbers are in").waitForExistence(timeout: 15), "The mails are missing")
        create()
        let text = any("compose-text")
        XCTAssertTrue(text.waitForExistence(timeout: 8), "No sheet to write in")
        press(any("compose-subject"), "Subject")
        any("compose-subject").typeText("Packing list\n")
        pause(0.6)
        press(any("compose-format"), "Format")
        press(any("mail-format-bold"), "Bold")
        XCTAssertTrue(any("mail-format-bold").isSelected, "Bold is not on")
        text.typeText("For Friday")
        press(any("mail-format-bold"), "Bold")
        text.typeText("\n")
        press(any("mail-format-bulleted-list"), "Bulleted list")
        text.typeText("Two tents\nOne lamp\n\n")
        pause(0.5)
        XCTAssertFalse(any("mail-format-bulleted-list").isSelected, "Return in an empty point does not end the list")
        photo("68-format")
        press(any("mail-format-link"), "Link")
        let address = any("mail-link")
        XCTAssertTrue(address.waitForExistence(timeout: 5), "No question for the address")
        address.typeText("northwind.example")
        photo("68b-link")
        press(app.alerts.buttons["Done"].firstMatch, "Done")
        XCTAssertTrue((text.value as? String ?? "").contains("northwind.example"), "The address is not in the text")
        text.typeText(" is the shop.")
        photo("68c-written")
        press(app.navigationBars.buttons["Close"].firstMatch, "Close")
        press(app.buttons["Save draft"].firstMatch, "Save draft")
        XCTAssertTrue(text.waitForNonExistence(timeout: 8), "The sheet stays after saving")

        // The draft lies among the drafts and opens as it was written.
        let box = { (name: String) in
            self.press(any("list-view"), "the mailboxes")
            self.press(self.app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch, name)
        }
        box("Drafts")
        press(named("Packing list"), "the draft")
        press(any("thread-review"), "Edit draft")
        XCTAssertTrue(text.waitForExistence(timeout: 10), "The draft does not open")
        XCTAssertEqual(any("compose-subject").value as? String, "Packing list")
        let kept = text.value as? String ?? ""
        for words in ["For Friday", "Two tents", "One lamp", "northwind.example", "is the shop."] { XCTAssertTrue(kept.contains(words), "“\(words)” is not in the draft: \(kept)") }
        photo("68d-draft-again")
        press(app.navigationBars.buttons["Close"].firstMatch, "Close")
        if app.buttons["Save draft"].firstMatch.exists { press(app.buttons["Save draft"].firstMatch, "Save draft") }
        XCTAssertTrue(text.waitForNonExistence(timeout: 8), "The draft stays open")
        // A draft saved again may have closed its conversation already.
        for _ in 0..<2 where !(any("list-view").exists && any("list-view").isHittable) { bar("native-back") }
        box("Inbox")
        XCTAssertTrue(named("Quarterly numbers are in").waitForExistence(timeout: 8), "The inbox does not come back")

        press(any("list-options"), "the options of the list")
        press(app.buttons["Select"].firstMatch, "Select")
        XCTAssertTrue(any("pick-title").waitForExistence(timeout: 5), "Nothing can be chosen")
        let rows = app.buttons.matching(identifier: "pick-row")
        press(rows.element(boundBy: 0), "the first mail")
        press(rows.element(boundBy: 1), "the second mail")
        XCTAssertEqual(any("pick-title").label, "2 selected")
        photo("69-select")
        XCTAssertEqual(any("pick-read").label, "Mark read", "None of the two is unread")
        press(any("pick-read"), "Mark read")
        XCTAssertTrue(any("pick-title").waitForNonExistence(timeout: 5), "The choice stays after it is done")
        // The same two again: what can be done now says that both are read.
        press(any("list-options"), "the options of the list")
        press(app.buttons["Select"].firstMatch, "Select")
        press(rows.element(boundBy: 0), "the first mail")
        press(rows.element(boundBy: 1), "the second mail")
        XCTAssertEqual(any("pick-read").label, "Mark unread", "The mails were not marked as read")
        press(any("pick-done"), "Done")
        XCTAssertTrue(any("pick-title").waitForNonExistence(timeout: 5), "Done does not end the choice")

        press(any("list-options"), "the options of the list")
        press(app.buttons["Work settings"].firstMatch, "Work settings")
        XCTAssertTrue(any("form-password").waitForExistence(timeout: 8), "The account is not drawn by SwiftUI")
        pause(0.6)
        photo("69b-account")
        press(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Signature")).firstMatch, "Signature")
        XCTAssertTrue(app.navigationBars["Signature"].waitForExistence(timeout: 8), "No sheet for the signature")
        pause(0.6)
        photo("69c-signature")

        // What is added in one version goes along into the others (Astra F109).
        let version = { (name: String) in self.press(self.app.segmentedControls.buttons[name].firstMatch, name) }
        version("Plain text")
        press(any("form-text:signature"), "the plain signature")
        any("form-text:signature").typeText("Best")
        version("Formatted")
        press(any("form-rich:signature"), "the formatted signature")
        any("form-rich:signature").typeText(" Wednesday")
        version("Plain text")
        XCTAssertTrue((any("form-text:signature").value as? String ?? "").contains("Wednesday"), "What was added under Formatted is gone in Plain text")
        version("HTML")
        XCTAssertTrue((any("form-html:signature").value as? String ?? "").contains("Wednesday"), "What was added under Formatted is gone in HTML")
        photo("69d-signature-html")
    }

    /// The first start beyond its straight way: a workspace that exists already, what the finger does in the tour, and the
    /// choice at its end. The script installs the app anew for every test, so the first question comes.
    func testStart() throws {
        app = XCUIApplication()
        app.launch()
        photo("90-start-launch")
        let begin = app.buttons["start-begin"].firstMatch
        XCTAssertTrue(begin.waitForExistence(timeout: 90), "The first question is not drawn by SwiftUI")
        pause(2)
        photo("90-start-question")

        press(app.buttons["start-join"].firstMatch, "Open an existing workspace")
        let address = app.textFields["start-field-url"].firstMatch
        XCTAssertTrue(address.waitForExistence(timeout: 8), "No field for the address")
        photo("91-start-join")
        XCTAssertFalse(app.buttons["start-send"].firstMatch.isEnabled, "Connect without an address")
        press(address, "the address")
        address.typeText("https://sync.example.invalid\n")
        pause(0.8)
        let token = app.textFields["start-field-token"].firstMatch
        XCTAssertTrue(token.waitForExistence(timeout: 5), "No field for the token")
        token.typeText("bdo_test")
        // A token is secret from its first letters on. The field stays open under the finger and closes once it is left.
        XCTAssertTrue(token.exists, "The field was swapped while it is written in")
        XCTAssertEqual(token.value as? String, "bdo_test", "What was typed is gone")
        XCTAssertTrue(app.keyboards.firstMatch.exists, "The keyboard went while typing")
        XCTAssertTrue(app.buttons["start-send"].firstMatch.isHittable, "The button lies below the keyboard")
        photo("91b-start-join-keyboard")
        press(address, "the address")
        XCTAssertTrue(app.secureTextFields["start-field-token"].firstMatch.waitForExistence(timeout: 5), "The token stays in the open")
        photo("91d-start-join-covered")
        // Pictures leave out what stands in a secret field, so its dots are counted here. Touched again, it can be written on.
        let covered = app.secureTextFields["start-field-token"].firstMatch
        XCTAssertEqual((covered.value as? String)?.count, 8, "The token is gone once its field is left")
        XCTAssertNotEqual(covered.value as? String, "bdo_test", "The token can still be read")
        press(covered, "the token again")
        XCTAssertTrue(app.keyboards.firstMatch.exists, "The keyboard went with the covered field")
        // As in every secret field of iOS the first letter begins anew. A short code now must not swap the field either.
        app.typeText("ab12")
        XCTAssertEqual((covered.value as? String)?.count, 4, "Writing on does not reach the token")
        XCTAssertTrue(app.keyboards.firstMatch.exists, "The keyboard went while writing on")
        photo("91e-start-join-again")
        press(app.buttons["start-account"].firstMatch, "Sign in with email")
        XCTAssertTrue(app.textFields["start-field-email"].firstMatch.waitForExistence(timeout: 5), "No field for the email")
        photo("91c-start-account")
        // Back with the finger from the edge.
        XCTAssertTrue(drag(spot(0.01, 0.3), to: spot(0.9, 0.3), "start") { begin.waitForExistence(timeout: 8) }, "The edge does not lead back")
        pause(1)

        press(begin, "Start on this device")
        let tour = app.buttons["start-next"].firstMatch
        XCTAssertTrue(tour.waitForExistence(timeout: 30), "The tour is not drawn by SwiftUI")
        pause(1)
        photo("92-start-tour")
        XCTAssertTrue(drag(spot(0.85, 0.55), to: spot(0.1, 0.55), "tour") { app.descendants(matching: .any)["Your data stays on this device"].firstMatch.waitForExistence(timeout: 5) }, "The finger does not lead on")
        pause(1)
        photo("92b-start-tour-data")
        press(app.buttons["start-back"].firstMatch, "Back")
        XCTAssertFalse(app.buttons["start-back"].firstMatch.exists, "Back did not lead to the first step")
        // Two quick taps are one step: a single "Back" leads to the first one again.
        tour.doubleTap()
        pause(1.5)
        XCTAssertTrue(app.descendants(matching: .any)["Your data stays on this device"].firstMatch.exists, "Two quick taps did not lead one step on")
        press(app.buttons["start-back"].firstMatch, "Back")
        XCTAssertFalse(app.buttons["start-back"].firstMatch.exists, "Two quick taps went two steps")
        press(app.buttons["start-skip"].firstMatch, "Skip")
        let template = app.buttons["start-tasks"].firstMatch
        XCTAssertTrue(template.waitForExistence(timeout: 5), "No templates")
        photo("93-start-choice")
        app.swipeUp()
        pause(0.8)
        photo("93b-start-choice-below")
        press(template, "the template")
        XCTAssertTrue(template.waitForNonExistence(timeout: 15), "The start stays after the choice")
        XCTAssertTrue(find("Move one list from Notion").waitForExistence(timeout: 15), "The template did not make its board")
        XCTAssertTrue(app.buttons["native-create"].firstMatch.exists, "The workspace has no bars")
        pause(1)
        photo("94-start-done")
    }

    /// Pages one can only read: locked, then in the Trash. What stands above them says why and leads out, and nothing
    /// written there reaches the page.
    func testStill() throws {
        try launch()
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        let text = app.textViews["page-text"].firstMatch
        let holds = { (words: String) in (text.value as? String ?? "").contains(words) }
        tab("Home")
        press(scroll(to: "Library"), "Library")
        press(scroll(to: "House rules"), "House rules")
        XCTAssertTrue(text.waitForExistence(timeout: 15), "The locked page is not drawn by iOS")
        XCTAssertTrue(any("page-notes").waitForExistence(timeout: 5), "Nothing says that the page is locked")
        pause(1)
        photo("125-still-locked")
        // An open page may end in an empty line of its own.
        var said: String { (text.value as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        let rules = said
        XCTAssertTrue(holds("Shoes stay at the door."), "The locked page is empty")
        tap { text.tap() }
        pause(0.8)
        XCTAssertFalse(app.keyboards.firstMatch.exists, "A locked page takes the keyboard")
        XCTAssertEqual(said, rules, "The locked page changed")
        press(app.buttons["Unlock"].firstMatch, "Unlock")
        XCTAssertTrue(any("page-notes").waitForNonExistence(timeout: 5), "The note stays after unlocking")
        tap { text.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "The page can't be written after unlocking")
        photo("125b-still-unlocked")

        bar("native-Page menu")
        // Above the keyboard the menu is longer than its room, and iOS only knows the entries near it. The finger rolls inside the menu.
        let trash = app.buttons["Move to Trash"].firstMatch, low = app.coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.44))
        for _ in 0..<5 where !(trash.exists && trash.isHittable) { low.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.14))); pause(0.8) }
        photo("125c-still-menu")
        press(trash, "Move to Trash")
        tab("Home")
        press(app.buttons["native-places"].firstMatch, "the sign of the workspace")
        press(app.buttons["Trash"].firstMatch, "Trash")
        row("House rules")
        XCTAssertTrue(any("page-notes").waitForExistence(timeout: 10), "Nothing says that the page is in the Trash")
        XCTAssertTrue(holds("Shoes stay at the door."), "The page in the Trash is empty")
        pause(1)
        photo("121-still-trash")
        press(app.buttons["Delete forever"].firstMatch, "Delete forever")
        XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 5), "It deletes without a question")
        photo("121b-still-forever")
        press(app.alerts.buttons["Cancel"].firstMatch, "Cancel")
        XCTAssertTrue(any("page-notes").exists, "Cancel did not keep the page")
        press(app.buttons["Restore"].firstMatch, "Restore")
        XCTAssertTrue(any("page-notes").waitForNonExistence(timeout: 8), "The page did not come back")
        XCTAssertEqual(said, rules, "The page came back with other words")
        photo("121c-still-restored")
    }

    /// A meeting on its page (notes, summary, transcript, the name of a speaker) and the quick note as a sheet of iOS.
    /// A simulator may have no microphone: then the app has to say so.
    func testTalk() throws {
        try launch()
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        let named = { (words: String) in self.app.buttons.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch }
        tab("Home")
        press(scroll(to: "Library"), "Library")
        press(scroll(to: "Printer call"), "Printer call")
        let text = app.textViews["page-text"].firstMatch
        XCTAssertTrue(text.waitForExistence(timeout: 15), "A page with a meeting is not drawn by iOS")
        XCTAssertTrue(any("meeting-title").waitForExistence(timeout: 8), "The meeting has no head")
        pause(1)
        photo("120-meeting")
        press(app.buttons["Notes"].firstMatch, "Notes")
        XCTAssertTrue((text.value as? String ?? "").contains("Paper is the open question."), "The notes are not in the text")
        photo("120b-meeting-notes")
        press(app.buttons["Transcript"].firstMatch, "Transcript")
        pause(1.2)
        XCTAssertTrue(named("Good morning").waitForExistence(timeout: 5) || app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Good morning")).firstMatch.exists, "No transcript")
        photo("120c-meeting-transcript")
        press(app.buttons["Speaker 2"].firstMatch, "a speaker")
        let name = any("form-text")
        XCTAssertTrue(name.waitForExistence(timeout: 8), "No sheet for the name")
        photo("120d-meeting-speaker")
        // Written on at the end of what stands there, and saved.
        let write = { (words: String) in
            self.tap { name.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap() }
            self.pause(0.8)
            name.typeText(words)
            self.press(any("form-save"), "Done")
            XCTAssertTrue(name.waitForNonExistence(timeout: 8), "The sheet stays after saving")
        }
        write(" Paul")
        let speaker = app.buttons["Speaker 2 Paul"].firstMatch
        XCTAssertTrue(speaker.waitForExistence(timeout: 5), "The speaker keeps the old name")
        press(any("meeting-title"), "the title")
        XCTAssertTrue(name.waitForExistence(timeout: 8), "No sheet for the title")
        photo("120e-meeting-title")
        write(" again")
        XCTAssertTrue(any("meeting-title").label.contains("Printer call again"), "The meeting keeps the old title: \(any("meeting-title").label)")
        bar("native-back")

        press(scroll(to: "Weekly sync"), "Weekly sync")
        XCTAssertTrue(any("meeting-start").waitForExistence(timeout: 8), "Nothing starts the meeting")
        photo("121-meeting-ready")
        press(any("meeting-write"), "the empty notes")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 8), "No keyboard for the notes")
        text.typeText("Agenda\nBudget")
        pause(1)
        XCTAssertTrue((text.value as? String ?? "").contains("Agenda\nBudget"), "The notes were not written")
        photo("121b-meeting-written")
        tab("Home")
        // Opened again, the first meeting still has both names.
        row("Printer call")
        XCTAssertTrue(any("meeting-title").waitForExistence(timeout: 15), "The meeting does not open again")
        XCTAssertTrue(any("meeting-title").label.contains("Printer call again"), "The new title did not last")
        press(app.buttons["Transcript"].firstMatch, "Transcript")
        XCTAssertTrue(speaker.waitForExistence(timeout: 5), "The new name of the speaker did not last")
        tab("Home")

        let note = any("form-text")
        let type = {
            self.app.buttons["native-speak"].firstMatch.press(forDuration: 1)
            self.press(self.app.buttons["Type an idea"].firstMatch, "Type an idea")
            XCTAssertTrue(note.waitForExistence(timeout: 8), "No sheet for the note")
        }
        type()
        photo("122-note")
        note.typeText("Buy lemons")
        press(any("form-attach"), "Add a photo or file")
        photo("122b-note-attach")
        dismissMenu("Files")
        press(app.navigationBars.buttons["Close"].firstMatch, "Close")
        XCTAssertTrue(note.waitForNonExistence(timeout: 8), "The sheet stays")
        type()
        XCTAssertTrue((note.value as? String ?? "").contains("Buy lemons"), "The note was lost")
        press(any("form-save"), "Save")
        XCTAssertTrue(app.staticTexts["Saved on this device"].waitForExistence(timeout: 15), "The note was not saved")
        photo("122c-note-saved")
        press(app.navigationBars.buttons["Done"].firstMatch, "Done")
        openOnly("Buy lemons")
        let kept = app.textViews["page-title"].firstMatch
        XCTAssertTrue(kept.waitForExistence(timeout: 15), "The note is no page")
        XCTAssertEqual(kept.value as? String, "Buy lemons")
        tab("Home")

        type()
        press(named("Record a voice note"), "Record a voice note")
        // Only the question for the microphone is answered, any other one stays.
        let question = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.matching(NSPredicate(format: "label CONTAINS[c] %@", "microphone")).firstMatch
        if question.waitForExistence(timeout: 4) { question.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "Allow", "OK")).firstMatch.tap() }
        // Either it records or it says why it can't. Nothing at all is a fault.
        let stop = app.buttons.matching(NSPredicate(format: "identifier == %@ AND label == %@", "native-recording-action", "Stop")).firstMatch
        let fault = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "Microphone unavailable", "No audio recorded")).firstMatch
        for _ in 0..<10 where !stop.exists && !fault.exists { pause(1) }
        photo("123-note-recording")
        XCTAssertTrue(stop.exists || fault.exists, "The voice note neither records nor says why not")
        if stop.exists {
            pause(1.5)
            press(stop, "Stop")
            XCTAssertTrue(any("native-recording-action").waitForNonExistence(timeout: 15), "The recording does not end, or was not saved")
            photo("123b-note-kept")
            // What was recorded can be heard on its page. WebKit once refused it, because nobody told it what kind of sound it is.
            tab("Inbox")
            let voice = named("Voice note")
            if voice.waitForExistence(timeout: 10) {
                press(voice, "the voice note")
                let page = named("Open page")
                if page.waitForExistence(timeout: 5) { press(page, "Open page") }
                let play = app.buttons["Play recording"].firstMatch
                XCTAssertTrue(play.waitForExistence(timeout: 15), "The voice note has no recording to play")
                press(play, "Play recording")
                pause(1)
                photo("123c-note-playing")
                let wrong = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "play the recording")).firstMatch
                XCTAssertFalse(wrong.exists, "The voice note can't be played: \(wrong.exists ? wrong.label : "")")
                XCTAssertTrue(play.waitForExistence(timeout: 20), "After its end the recording can't be played again")
            }
        }
    }

    /// Two pages of paper become one PDF in a quick note, with a name from their text, and words spoken into the note.
    /// The simulator has neither camera nor ear: the app is told what stands on the paper and what was said.
    func testScanNote() throws {
        try launch(speech: "check this for the Atlas project", scan: "Papierwerk\nRechnung 7319\nDatum 15.12.2026|Lieferung 4817")
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        let holds = { (field: XCUIElement, words: String, seconds: TimeInterval) in
            XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "value CONTAINS %@", words), object: field)], timeout: seconds), .completed, "Not in the field: \(field.value ?? "")")
        }
        let note = any("form-text"), name = any("form-name")
        let type = {
            self.app.buttons["native-speak"].firstMatch.press(forDuration: 1)
            self.press(self.app.buttons["Type an idea"].firstMatch, "Type an idea")
            XCTAssertTrue(note.waitForExistence(timeout: 8), "No sheet for the note")
        }
        type()
        photo("124-scan-note")
        press(any("form-attach"), "Add a photo or file")
        XCTAssertTrue(option("Scan document").exists, "The menu offers no scan")
        photo("124b-scan-menu")
        press(option("Scan document"), "Scan document")
        // Reading the words of a page takes a slow machine a while.
        XCTAssertTrue(name.waitForExistence(timeout: 90), "No PDF in the note")
        holds(name, "2026-12-15 Papierwerk Rechnung 7319", 30)
        XCTAssertTrue(app.staticTexts["Text found on all 2 pages"].waitForExistence(timeout: 10), "Nothing says whether the text can be read")
        photo("124c-scan-named")

        // Speaking writes into the note and saves nothing by itself.
        press(any("dictate"), "the microphone")
        XCTAssertTrue(app.buttons["Stop dictating"].firstMatch.waitForExistence(timeout: 5), "It does not listen")
        holds(note, "check this for the Atlas project", 10)
        // While it listens the text may still grow: nothing takes half of it along.
        XCTAssertFalse(any("form-save").isEnabled, "Half a dictation could be saved")
        photo("124d-scan-dictated")
        press(app.buttons["Stop dictating"].firstMatch, "the microphone")
        XCTAssertTrue(app.buttons["Dictate"].firstMatch.waitForExistence(timeout: 5), "It goes on listening")
        XCTAssertFalse(app.staticTexts["Saved on this device"].exists, "Speaking saved the note")
        XCTAssertTrue(any("form-save").isEnabled, "Save stays locked after speaking")

        // Closed and opened again, file, name and words are still there.
        press(app.navigationBars.buttons["Close"].firstMatch, "Close")
        XCTAssertTrue(note.waitForNonExistence(timeout: 8), "The sheet stays")
        type()
        holds(name, "2026-12-15 Papierwerk Rechnung 7319", 15)
        holds(note, "check this for the Atlas project", 5)

        // File and words together are one draft for the main agent. Opening it sends nothing, and leaving it loses nothing.
        let handover = app.navigationBars["Give to main agent"].firstMatch
        let give = app.buttons["Give to main agent…"].firstMatch
        let reads = { (words: String) in self.app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", words, words)).firstMatch }
        if !give.waitForExistence(timeout: 5) { app.swipeUp(velocity: .slow) }
        press(give, "Give to main agent")
        XCTAssertTrue(handover.waitForExistence(timeout: 8), "No draft for the main agent")
        holds(any("form-message"), "check this for the Atlas project", 8)
        // The examples have no model. Without one nobody can say where the text would go, so it can't be sent, and the sheet says why.
        XCTAssertTrue(reads("Choose a model for the main agent first").waitForExistence(timeout: 15), "Nothing says why it can't be sent")
        XCTAssertFalse(any("form-save").isEnabled, "It could be sent without a known model")
        photo("124g-scan-handover")
        // A list only holds the rows near the screen.
        for words in ["Lieferung 4817", "Main agent", "Agent default"] {
            for _ in 0..<3 where !reads(words).waitForExistence(timeout: 2) { app.swipeUp(velocity: .slow) }
            XCTAssertTrue(reads(words).exists, "Not shown before sending: \(words)")
        }
        photo("124h-scan-handover-target")
        press(app.navigationBars.buttons["Cancel"].firstMatch, "Cancel")
        XCTAssertTrue(handover.waitForNonExistence(timeout: 8), "The draft stays open")
        holds(name, "2026-12-15 Papierwerk Rechnung 7319", 8)
        holds(note, "check this for the Atlas project", 5)
        XCTAssertFalse(app.staticTexts["Sent to the main agent"].exists, "Cancel sent the draft")
        press(any("form-save"), "Save")
        XCTAssertTrue(app.staticTexts["Saved on this device"].waitForExistence(timeout: 20), "The scan was not saved")
        photo("124e-scan-saved")
        press(app.navigationBars.buttons["Done"].firstMatch, "Done")
        tab("Inbox")
        photo("124f-scan-inbox")
    }

    /// The inbox opens with "For you". The way into the review stands only where nothing but decisions are listed.
    private func needsYou(line: UInt = #line) {
        tab("Inbox", line: line)
        press(app.descendants(matching: .any)["inbox-view"].firstMatch, "the view", line: line)
        // The entry carries how many wait ("Needs you 2").
        press(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Needs you")).firstMatch, "Needs you", line: line)
        XCTAssertTrue(app.buttons["Review one by one"].firstMatch.waitForExistence(timeout: 8), "No way into the review", line: line)
    }

    /// Going through the requests one by one only moves on: nothing is allowed, denied or hidden by it.
    func testReviewDecisions() throws {
        try launch()
        needsYou()
        let requests = ["Send the issue to 240 readers", "Book the studio for 14 January"]
        for request in requests { XCTAssertTrue(find(request).exists, "Missing before: \(request)") }
        // Project, question and place are read out as one.
        let place = { (number: Int) in self.app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "\(number) of ")).firstMatch }
        press(app.buttons["Review one by one"].firstMatch, "Review one by one")
        XCTAssertTrue(place(1).waitForExistence(timeout: 5), "The review does not begin with the first request")
        photo("04d-review-first")
        press(app.buttons["Skip"].firstMatch, "Skip")
        XCTAssertTrue(place(2).waitForExistence(timeout: 5), "Skip does not move on")
        photo("04e-review-second")
        press(app.buttons["Previous"].firstMatch, "Previous")
        XCTAssertTrue(place(1).waitForExistence(timeout: 5), "Previous does not go back")
        press(app.buttons["Back to list"].firstMatch, "Back to list")
        for request in requests { XCTAssertTrue(find(request).waitForExistence(timeout: 5), "Gone after looking: \(request)") }
    }

    /// The card of a made-up decision (`basedDecisions` in seed.js) and its place in the list.
    private func card(_ question: Int, _ place: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ AND label CONTAINS %@", String(format: "Question %02d", question), place)).firstMatch
    }
    private func question(_ number: Int) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", String(format: "Question %02d", number))).firstMatch
    }

    /// Back from the review the list stands where the finger left it, also after another device answered a question meanwhile.
    func testReviewReturns() throws {
        try launch(decisions: true)
        needsYou()
        let start = app.buttons["Review one by one"].firstMatch
        let top = question(4).frame.minY
        XCTAssertTrue(drag(spot(0.5, 0.7), to: spot(0.5, 0.64), "inbox", velocity: .slow) { self.pause(0.8); return self.question(4).frame.minY < top - 8 }, "The list does not scroll")
        let left = question(4).frame.minY
        press(start, "Review one by one")
        XCTAssertTrue(card(1, "1 of 16").waitForExistence(timeout: 5), "The review does not begin with the first question")
        for _ in 0..<4 { press(app.buttons["Skip"].firstMatch, "Skip") }
        XCTAssertTrue(card(5, "5 of 16").waitForExistence(timeout: 5), "Skip left out a question")
        // The finger scrolls the card, not the list behind it.
        app.swipeUp(velocity: .slow)
        pause(0.8)
        press(app.buttons["Review details"].firstMatch, "Review details")
        XCTAssertTrue(card(6, "5 of 15").waitForExistence(timeout: 10), "After an answer the next question does not follow")
        photo("04f-review-answered")
        press(app.buttons["Back to list"].firstMatch, "Back to list")
        XCTAssertTrue(question(4).waitForExistence(timeout: 5), "The list did not come back")
        XCTAssertEqual(question(4).frame.minY, left, accuracy: 2, "The list stands somewhere else")
        XCTAssertFalse(question(5).exists, "The answered question is still in the list")
        photo("04g-review-returned")
    }

    /// A finger rests on a button while the question above it changes: letting go decides nothing. On a question that stays it does.
    func testReviewHeldTouch() throws {
        try launch(decisions: true)
        needsYou()
        press(app.buttons["Review one by one"].firstMatch, "Review one by one")
        let details = app.buttons["Review details"].firstMatch
        press(app.buttons["Skip"].firstMatch, "Skip")
        XCTAssertTrue(card(2, "2 of 16").waitForExistence(timeout: 5), "Skip does not move on")
        tap { details.press(forDuration: 7) }
        XCTAssertTrue(card(2, "Opened here").waitForExistence(timeout: 5), "A long touch on an unchanged question does nothing, so the next step proves nothing")
        press(app.buttons["Skip"].firstMatch, "Skip")
        XCTAssertTrue(card(3, "3 of 16").waitForExistence(timeout: 5), "Skip does not move on")
        // It changes every four seconds, so at least once under this finger.
        details.press(forDuration: 7)
        pause(1.5)
        XCTAssertTrue(card(3, "3 of 16").exists, "The review moved by itself")
        XCTAssertFalse(card(3, "Opened here").exists, "The finger opened a question that had changed under it")
        photo("04h-review-held")
        // A new touch counts. The change may fall into one tap, not into two in a row.
        for _ in 0..<2 where !card(3, "Opened here").exists { press(details, "Review details") }
        XCTAssertTrue(card(3, "Opened here").waitForExistence(timeout: 5), "The button is dead after the change")
    }

    /// The filter goes away somewhere else while the review runs: these are other decisions, so the list comes back.
    func testReviewFilterGone() throws {
        try launch(decisions: true)
        needsYou()
        press(app.buttons["Filter"].firstMatch, "Filter")
        press(option("Atlas"), "Atlas")
        press(app.buttons["Review one by one"].firstMatch, "Review one by one")
        XCTAssertTrue(card(1, "1 of 8").waitForExistence(timeout: 5), "The review shows more than the project")
        photo("04i-review-filtered")
        XCTAssertTrue(app.buttons["Back to list"].firstMatch.waitForNonExistence(timeout: 30), "The review goes on in another list")
        XCTAssertTrue(app.buttons["Review one by one"].firstMatch.waitForExistence(timeout: 5), "The list did not come back")
        XCTAssertTrue(question(2).exists, "The other project is missing")
        pause(1.5)
        XCTAssertFalse(app.buttons["Back to list"].exists, "The review came back by itself")
    }

    /// A whiteboard: seen whole, drawn on with a finger, pushed with two, an object chosen, coloured, written in and moved.
    func testBoard() throws {
        try launch()
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        let objects = app.descendants(matching: .any).matching(identifier: "board-object")
        tab("Search")
        app.searchFields.firstMatch.typeText("Studio sketch")
        pause(1.5)
        row("Studio sketch")
        XCTAssertTrue(any("board-field").waitForExistence(timeout: 15), "The board is not drawn by SwiftUI")
        XCTAssertTrue(app.buttons["board-tool-pen"].firstMatch.waitForExistence(timeout: 8), "No tools")
        pause(1.5)
        photo("A0-board")
        XCTAssertEqual(objects.count, 7, "Not every object of the board is there")
        let title = app.navigationBars.staticTexts["Studio sketch"].firstMatch
        XCTAssertTrue(title.exists, "The bar doesn't name the board")
        XCTAssertLessThan(abs(title.frame.midX - app.frame.midX), 60, "After the search the title no longer stands in the middle")

        press(app.buttons["board-tool-pen"].firstMatch, "the pen")
        photo("A1-board-pen")
        press(app.buttons["board-ink-red"].firstMatch, "Red")
        let field = any("board-field"), at = { (x: CGFloat, y: CGFloat) in field.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)) }
        at(0.2, 0.1).press(forDuration: 0.05, thenDragTo: at(0.75, 0.16))
        pause(1.5)
        XCTAssertEqual(objects.count, 8, "The stroke did not reach the board")
        photo("A2-board-stroke")
        press(app.buttons["board-undo"].firstMatch, "Undo")
        XCTAssertEqual(objects.count, 7, "Undo left the stroke")
        press(app.buttons["board-redo"].firstMatch, "Redo")
        XCTAssertEqual(objects.count, 8, "Redo did not bring it back")
        field.pinch(withScale: 2, velocity: 2)
        pause(1)
        photo("A3-board-close")
        XCTAssertEqual(objects.count, 8, "Two fingers drew something")
        press(app.buttons["board-fit"].firstMatch, "Fit")

        press(app.buttons["board-tool-select"].firstMatch, "Select")
        let note = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'board-object' AND label CONTAINS 'Van at 8'")).firstMatch
        XCTAssertTrue(note.waitForExistence(timeout: 5), "The note has no name")
        press(note, "the note")
        XCTAssertTrue(any("board-selection").waitForExistence(timeout: 5), "A tap does not choose")
        photo("A4-board-chosen")
        let blue = app.buttons["board-fill-blue"].firstMatch
        XCTAssertFalse(blue.isSelected, "The orange note counts as blue")
        press(blue, "Blue")
        XCTAssertTrue(blue.isSelected, "The note did not turn blue")
        let before = note.frame
        note.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(forDuration: 0.05, thenDragTo: at(0.5, 0.6))
        pause(1.5)
        XCTAssertGreaterThan(note.frame.midY, before.midY + 20, "The note did not follow the finger")
        photo("A5-board-moved")
        press(app.buttons["board-do-text"].firstMatch, "Edit text")
        let writer = app.textViews["board-writer"].firstMatch
        XCTAssertTrue(writer.waitForExistence(timeout: 5), "No field for the text")
        writer.typeText(" today")
        photo("A6-board-writing")
        press(app.buttons["board-done"].firstMatch, "Done")
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Mia today'")).firstMatch.waitForExistence(timeout: 5), "The text was lost")
        photo("A7-board-written")

        press(app.buttons["board-more"].firstMatch, "Board options")
        press(app.buttons["Present frames"].firstMatch, "Present frames")
        XCTAssertTrue(app.buttons["board-present-end"].firstMatch.waitForExistence(timeout: 5), "No way out of the slides")
        pause(1)
        XCTAssertTrue(app.staticTexts["1 of 1"].exists && app.staticTexts["Moving day"].exists, "The slide does not say which one it is")
        photo("A8-board-present")
        press(app.buttons["board-present-end"].firstMatch, "Stop presenting")
        XCTAssertTrue(app.buttons["board-present-end"].waitForNonExistence(timeout: 5), "The slides do not end")
        XCTAssertTrue(app.buttons["board-more"].firstMatch.exists, "The board did not come back after the slides")
        bar("native-back")
        for _ in 0..<10 where any("board-field").isHittable { pause(0.5) }
        XCTAssertFalse(any("board-field").isHittable, "Back does not lead away from the board")

        // Opened again: everything drawn, moved and written is there, and what nobody touched too.
        row("Studio sketch")
        XCTAssertTrue(any("board-field").waitForExistence(timeout: 15), "The board does not open again")
        pause(1.5)
        XCTAssertEqual(objects.count, 8, "The board lost or doubled an object")
        for words in ["Mia today", "Boxes", "Old studio", "New studio", "Twelve minutes", "3 trips", "Moving day"] {
            XCTAssertTrue(objects.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch.exists, "“\(words)” is not on the board any more")
        }
        // The board opens where one was, close to one note. What lies outside can't be touched.
        press(app.buttons["board-fit"].firstMatch, "Fit")
        // Only the chosen note took the colour.
        press(app.buttons["board-tool-select"].firstMatch, "Select")
        for (words, color) in [("Mia today", "blue"), ("Boxes", "green")] {
            press(objects.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch, words)
            let fill = app.buttons["board-fill-\(color)"].firstMatch
            for _ in 0..<10 where !fill.isSelected { pause(0.5) }
            XCTAssertTrue(fill.isSelected, "“\(words)” is not \(color)")
        }
    }

    /// Ticked off and gone at once: the task is done although another database is open by then.
    func testTickAndLeave() throws {
        try launch()
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        openOnly("Tasks this week")
        XCTAssertTrue(any("list-options").waitForExistence(timeout: 15), "The tasks do not open")
        let circle = app.buttons["Complete Review the landing page copy"].firstMatch
        XCTAssertTrue(circle.waitForExistence(timeout: 8), "The task has no circle")
        circle.tap()
        app.navigationBars.buttons["native-back"].firstMatch.tap()
        openOnly("Content plan")
        XCTAssertTrue(find("January issue").waitForExistence(timeout: 10), "The other database does not open")
        tab("Home")
        row("Tasks this week")
        XCTAssertTrue(app.buttons["Reopen Review the landing page copy"].firstMatch.waitForExistence(timeout: 10), "The task is open again")
        XCTAssertTrue(app.buttons["Complete Send invoice to Studio Nord"].firstMatch.exists, "Another task was ticked off")
        photo("B0-ticked-and-left")
    }

    private func item(_ name: String) -> XCUIElement { app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch }
    private func sheet(_ title: String, line: UInt = #line) {
        XCTAssertTrue(app.navigationBars[title].firstMatch.waitForExistence(timeout: 8), "No sheet “\(title)”", line: line)
        pause(0.8)
    }
    /// The settings of the chat: accounts as rows, their sheet, and back into the conversation.
    func testModels() throws {
        try launch(models: true)
        tab("Chat")
        row("Moving the studio")
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        XCTAssertTrue(any("chat-field").waitForExistence(timeout: 10), "The conversation does not open")
        bar("native-More")
        press(item("Chat settings"), "Chat settings")
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "panel-")).firstMatch.waitForExistence(timeout: 12), "The models are not drawn by SwiftUI")
        XCTAssertTrue(item("Claude").waitForExistence(timeout: 15), "The account is missing")
        pause(1.5)
        photo("C0-models")
        press(item("Claude"), "Claude")
        sheet("Claude")
        photo("C1-account")
        press(app.navigationBars["Claude"].buttons["Done"].firstMatch, "Done")
        free(item("OpenAI"))
        press(item("OpenAI"), "OpenAI")
        sheet("OpenAI")
        photo("C2-key")
        tap { app.navigationBars["OpenAI"].buttons.firstMatch.tap() }
        pause(1)
        app.swipeUp(velocity: .slow)
        pause(0.8)
        photo("C0b-models-below")
        // A field far down takes the keyboard with the first tap (Astra F034).
        for _ in 0..<6 where !(item("Privacy").exists && item("Privacy").isHittable) { app.swipeDown(); pause(0.4) }
        press(item("Privacy"), "Privacy")
        let sample = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND identifier BEGINSWITH %@", "Try it", "form-")).firstMatch
        free(sample)
        tap { sample.tap() }
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "One tap into the field does not open the keyboard")
        photo("C3-try-it")
        // One step at a time: from Privacy to the models, from there to where they were opened.
        bar("native-back")
        XCTAssertTrue(item("Claude").waitForExistence(timeout: 8) || item("OpenAI").exists, "Back does not lead to the models")
        bar("native-back")
        XCTAssertTrue(any("chat-field").waitForExistence(timeout: 10), "Back does not lead into the conversation")
    }

    /// What opens above a screen is a sheet of iOS: a view's tools, the comments and versions of a page, and the agenda of Home.
    func testSheets() throws {
        try launch()
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        openOnly("Tasks this week")
        XCTAssertTrue(any("list-options").waitForExistence(timeout: 15), "The tasks do not open")
        for (name, photoName) in [("Filter", "D0-filter"), ("Sort", "D1-sort"), ("Group", "D2-group"), ("View settings", "D3-settings")] {
            press(app.buttons["View options"].firstMatch, "View options")
            press(item(name), name)
            sheet(name)
            photo(photoName)
            if name == "View settings" {
                press(item("Properties"), "Properties")
                sheet("Properties")
                photo("D3b-properties")
                press(any("form-back"), "Back")
                sheet("View settings")
            }
            tap { app.navigationBars[name].buttons.firstMatch.tap() }
            XCTAssertTrue(app.navigationBars[name].firstMatch.waitForNonExistence(timeout: 8), "“\(name)” does not close")
        }
        openOnly("Room plan")
        bar("native-Page comments")
        sheet("Comments")
        photo("D4-comments")
        tap { app.navigationBars["Comments"].buttons.firstMatch.tap() }
        pause(1)
        bar("native-Page menu")
        press(option("Version history"), "Version history")
        sheet("Version history")
        photo("D5-versions")
        tap { app.navigationBars["Version history"].buttons.firstMatch.tap() }
        pause(1)
        tab("Home")
        press(app.navigationBars.buttons["native-More"].firstMatch, "More")
        press(item("Agenda"), "Agenda")
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "panel-")).firstMatch.waitForExistence(timeout: 12), "The agenda is not drawn by SwiftUI")
        pause(1)
        photo("D6-agenda")
        bar("native-back")
        XCTAssertTrue(top.waitForExistence(timeout: 8), "The agenda does not lead home")
        press(app.navigationBars.buttons["native-More"].firstMatch, "More")
        press(item("Customize"), "Customize")
        sheet("Customize this page")
        photo("D7-customize")
    }

    /// An answer taken into the chat: the house leads back to Home, and Home works.
    func testAnswerInChat() throws {
        try launch()
        row("When does the lease")
        press(app.buttons["Open in Chat"].firstMatch, "Open in Chat")
        XCTAssertTrue(app.descendants(matching: .any)["chat-field"].firstMatch.waitForExistence(timeout: 15), "The answer does not open in the chat")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "31 March")).firstMatch.waitForExistence(timeout: 8), "The answer is not in the chat")
        photo("B1-answer-in-chat")
        bar("native-back")
        XCTAssertTrue(capsule("Home").waitForExistence(timeout: 8), "The chat does not lead home")
        XCTAssertTrue(capsule("Home").isSelected, "Home is not the place that is open")
        photo("B1b-home-after-chat")
        tab("Inbox")
        XCTAssertTrue(capsule("Inbox").isSelected, "The places do not answer after the chat")
        tab("Home")
        row("Content plan")
        XCTAssertTrue(app.descendants(matching: .any)["list-view"].firstMatch.waitForExistence(timeout: 10), "The rows of Home do not answer after the chat")
    }

    /// A page built in a chat runs in a view of its own at the place kept for it, and one that can't work says why.
    func testArtifact() throws {
        try launch()
        let any = { (id: String) in self.app.descendants(matching: .any)[id].firstMatch }
        let says = { (words: String) in self.app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch }
        tab("Chat")
        row("Build me a city")
        XCTAssertTrue(any("chat-field").waitForExistence(timeout: 10), "The conversation is not drawn by SwiftUI")
        let small = app.buttons.matching(NSPredicate(format: "identifier == 'chat-artifact' AND label CONTAINS 'Small city'")).firstMatch
        free(small)
        press(small, "the small city")
        let page = any("artifact-page")
        XCTAssertTrue(page.waitForExistence(timeout: 10), "The page does not run")
        XCTAssertTrue(page.staticTexts["5 houses"].waitForExistence(timeout: 10), "The page stays empty")
        XCTAssertGreaterThan(page.frame.height, app.frame.height * 0.5, "The page has little room")
        photo("B1-artifact")
        press(page.buttons["Add a house"].firstMatch, "the button in the page")
        XCTAssertTrue(page.staticTexts["6 houses"].waitForExistence(timeout: 5), "Its script does not run")
        // The search lies below the workspace: the page must not lie above what it finds.
        press(app.buttons["native-search"].firstMatch, "the search")
        app.searchFields.firstMatch.typeText("Renew")
        XCTAssertTrue(says("Renew the studio insurance").waitForExistence(timeout: 10), "The search finds nothing")
        XCTAssertFalse(page.exists, "The page lies above the search")
        photo("B6-artifact-search")
        press(app.buttons["Cancel"].firstMatch, "Cancel")
        XCTAssertTrue(page.staticTexts["6 houses"].waitForExistence(timeout: 5), "The page lost its state to the search")
        press(app.navigationBars.buttons["More"].firstMatch, "More")
        photo("B2-artifact-menu")
        press(says("Remember app state"), "Remember app state")
        XCTAssertTrue(page.staticTexts["5 houses"].waitForExistence(timeout: 10), "The page did not start again")
        photo("B3-artifact-kept")
        press(app.navigationBars.buttons["View source"].firstMatch, "View source")
        XCTAssertFalse(page.exists, "The page lies above its source")
        photo("B4-artifact-source")
        bar("native-back")
        XCTAssertFalse(page.exists, "The page outlives its screen")
        let large = app.buttons.matching(NSPredicate(format: "identifier == 'chat-artifact' AND label CONTAINS 'Large city'")).firstMatch
        free(large)
        press(large, "the large city")
        XCTAssertTrue(says("It loads code from cdn.example.com").waitForExistence(timeout: 10), "An empty page does not say why")
        photo("B5-artifact-blocked")
        bar("native-back")
    }
}

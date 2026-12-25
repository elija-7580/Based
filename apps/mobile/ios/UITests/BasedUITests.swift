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

    private func launch() throws {
        app = XCUIApplication()
        let seed = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "seed", withExtension: "js"))
        app.launchEnvironment["BASED_UI_TEST_SCRIPT"] = try String(contentsOf: seed, encoding: .utf8)
        app.launch()
        XCTAssertTrue(app.images["Examples ready"].waitForExistence(timeout: 120), "The examples did not load")
        XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 5), "No tab bar")
        pause(1.5)
    }

    private func pause(_ seconds: TimeInterval) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }

    private func photo(_ name: String) {
        guard let folder = ProcessInfo.processInfo.environment["BASED_PHOTOS"],
              let data = XCUIScreen.main.screenshot().image.jpegData(compressionQuality: 0.82) else { return }
        try? FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
        XCTAssertNoThrow(try data.write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(look)-\(name).jpg")))
    }

    private func press(_ element: XCUIElement, _ what: String, line: UInt = #line) {
        guard element.waitForExistence(timeout: 8) else { XCTFail("Missing: \(what)", line: line); return }
        element.tap()
        pause(1.2)
    }

    private func tab(_ name: String, line: UInt = #line) { press(app.tabBars.buttons[name].firstMatch, "tab \(name)", line: line) }
    private func bar(_ id: String, line: UInt = #line) { press(app.navigationBars.buttons[id].firstMatch, id, line: line) }
    private func row(_ words: String, line: UInt = #line) {
        press(app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ AND NOT (label MATCHES %@)", words, "(?s).{160,}")).firstMatch, words, line: line)
    }

    func testWalk() throws {
        try launch()
        photo("01-home")
        XCTAssertTrue(app.tabBars.buttons["Home"].isSelected)
        app.webViews.firstMatch.swipeUp(velocity: .slow)
        pause(0.8)
        photo("02-home-scrolled")
        // A tap on the clock leads to the top, like in every app of iOS.
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 60, dy: 20)).tap()
        pause(1)
        photo("02b-home-clock")
        app.webViews.firstMatch.swipeUp(velocity: .slow)
        pause(0.8)
        // A second tap on the tab leads back to the top; pulling Home down would open Search.
        tab("Home")

        bar("native-Create")
        XCTAssertTrue(app.buttons["Quick note"].waitForExistence(timeout: 5), "The menu of iOS did not open")
        photo("03-new-menu")
        dismissMenu()

        tab("Inbox")
        photo("04-inbox")
        row("Send the issue to 240 readers")
        photo("05-request")
        bar("native-back")
        XCTAssertFalse(app.navigationBars.buttons["native-back"].exists, "Back did not return to the list")

        tab("Tasks")
        photo("06-tasks")

        tab("Home")
        row("Content plan")
        photo("07-database")
        bar("native-back")
        row("Launch plan")
        // A cold simulator draws seconds behind. Swipe the page that is on the screen, not the one before.
        XCTAssertTrue(app.navigationBars.buttons["native-Page comments"].waitForExistence(timeout: 15), "The page did not open")
        photo("08-page")
        // From the edge, held halfway: the page follows the finger and Home lies below.
        let edge = app.coordinate(withNormalizedOffset: CGVector(dx: 0.01, dy: 0.5))
        edge.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.5)), withVelocity: .default, thenHoldForDuration: 0.1)
        XCTAssertTrue(app.navigationBars.buttons["native-back"].waitForNonExistence(withTimeout: 8), "The swipe from the edge did not go back")
        photo("08b-swiped-back")
        row("Launch plan")
        bar("native-Page menu")
        XCTAssertTrue(app.buttons["Version history"].waitForExistence(timeout: 5), "The page menu of iOS did not open")
        photo("11-page-menu")
        dismissMenu()
        bar("native-back")

        press(app.buttons["native-ask"].firstMatch, "Ask Based…")
        photo("09-ask")
        XCTAssertFalse(app.tabBars.firstMatch.isHittable, "The tab bar covers the sheet")
        press(app.webViews.buttons["Close"].firstMatch, "Close")

        row("When does the lease")
        photo("12-answer")
        press(app.webViews.buttons["Close"].firstMatch, "Close")

        tab("Search")
        photo("10-search")
        let keys = app.keyboards.firstMatch
        XCTAssertTrue(keys.waitForExistence(timeout: 5), "Search opened without the keyboard")
        XCTAssertLessThan(app.webViews.buttons["Close search"].firstMatch.frame.midY, app.frame.height / 4, "Search does not use the room above the keyboard")
        row("Calendar")
        photo("13-calendar")
        bar("native-back")
        tab("Search")
        press(app.webViews.buttons["Close search"].firstMatch, "Close search")
        XCTAssertTrue(app.tabBars.buttons["Home"].isSelected, "Search is no place of its own")
    }

    private func dismissMenu() {
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.6)).tap()
        pause(0.8)
    }
}

import XCTest

/// Temporary: flow screenshots for the founder's review. Not committed.
final class FlowShotsTests: XCTestCase {
    private let doctor = "a1a1a1a1-0000-4000-8000-000000000002"
    private let desk = "a1a1a1a1-0000-4000-8000-000000000003"
    private let env = ProcessInfo.processInfo.environment
    private var app: XCUIApplication!
    private var n = 0
    private var flow = ""

    override func setUpWithError() throws { continueAfterFailure = false }

    // MARK: flows

    func testDeskHistory() throws {
        flow = "deskhistory"
        launch(as: desk, extra: ["AAROGYAM_DEV_PATIENT": env["STORE_PATIENT"] ?? ""])
        sleep(6); dismissPrompts()
        let history = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "History")).firstMatch
        wait(history).tap(); sleep(3)
        shot()
    }

    func testPatient() throws {
        flow = "patient"
        launch(as: doctor, extra: ["AAROGYAM_DEV_PATIENT": env["STORE_PATIENT"] ?? ""])
        sleep(6); dismissPrompts()
        shot()
        let history = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "History")).firstMatch
        wait(history).tap(); sleep(3)
        shot()
        drag(0.45); sleep(1)
        shot()
        app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Overview")).firstMatch.tap(); sleep(2)
        drag(0.5); sleep(1)
        shot()
    }

    func testVisit() throws {
        flow = "visit"
        let token = env["STORE_TOKEN"] ?? "1"
        launch(as: doctor)
        wait(app.buttons["Send in token \(token)"], timeout: 30).tap()
        wait(app.buttons["Start visit for token \(token)"], timeout: 15).tap()
        _ = wait(app.buttons["Wrap up this visit"], timeout: 20)
        sleep(2); dismissPrompts(); shot()
        scrolledTo(app.buttons["Other…"]).tap()
        wait(app.buttons["16"]).tap()
        sleep(1); shot()
        let chips = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Add ' AND NOT label CONTAINS 'to the prescription' AND NOT label BEGINSWITH 'Add image'"))
        scrolledTo(wait(chips.firstMatch)).tap()
        sleep(1); shot()
        scrolledTo(app.buttons["Wrap up this visit"]).tap()
        _ = wait(app.switches["Issue Rx"])
        sleep(1); shot()
    }

    func testTooth() throws {
        flow = "visit"; n = 4
        launch(as: doctor, extra: ["AAROGYAM_DEV_PATIENT": env["STORE_PATIENT"] ?? ""])
        sleep(5); dismissPrompts()
        let teeth = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Tooth '"))
        wait(teeth.firstMatch, timeout: 20)
        drag(0.4); sleep(1)
        shot()
        let first = teeth.firstMatch
        first.tap(); sleep(2); shot()
        app.swipeUp(); sleep(1); shot()
        let add = app.buttons["Add treatment"]
        if add.waitForExistence(timeout: 3) { scrolledTo(add).tap(); sleep(2); app.swipeDown(); app.swipeDown(); sleep(1); shot() }
    }

    func testReg() throws {
        flow = "reg"
        launch(as: desk)
        sleep(2); dismissPrompts()
        let number = wait(app.textFields["Patient mobile number"], timeout: 20)
        number.tap(); number.typeText("9800077123")
        wait(app.buttons["New patient"], timeout: 15).tap()
        let name = wait(app.textFields["Full name"]); sleep(1)
        name.tap(); name.typeText("Test Patient\n"); sleep(1)
        if app.keyboards.count > 0 { app.staticTexts["New patient"].firstMatch.tap(); sleep(1) }
        if app.keyboards.count > 0 { drag(0.3); sleep(1) }
        shot()
        var women = false
        for _ in 0..<14 {
            drag(0.55); sleep(1)
            let f = app.buttons["Female"]
            if !women, f.exists, f.isHittable, f.frame.maxY < app.windows.firstMatch.frame.height * 0.78 { f.tap(); women = true; sleep(1) }
            shot()
        }
    }

    func testBill() throws {
        flow = "bill"; n = 2
        launch(as: desk)
        sleep(4); dismissPrompts(); putKeyboardAway()
        let collect = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Collect'")).firstMatch
        scrolledTo(wait(collect, timeout: 20)).tap()
        _ = wait(app.staticTexts["Collect payment"]); sleep(1)
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Cash'")).firstMatch.tap()
        app.buttons["Record payment"].tap()
        _ = wait(app.staticTexts["Payment recorded"], timeout: 20); sleep(1)
        shot()
    }

    func testBooking() throws {
        flow = "booking"
        launch(as: desk, extra: ["AAROGYAM_DEV_PATIENT": env["STORE_PATIENT"] ?? ""])
        sleep(5); dismissPrompts()
        let book = app.buttons.matching(NSPredicate(format: "label == 'Book'")).firstMatch
        scrolledTo(wait(book, timeout: 20)).tap()
        sleep(2); shot()
        let docs = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Rao'")).firstMatch
        if docs.waitForExistence(timeout: 3) { docs.tap(); sleep(2) }
        shot()
        let slot = app.buttons.matching(NSPredicate(format: "label CONTAINS '9:30'")).firstMatch
        if slot.waitForExistence(timeout: 3) { slot.tap(); sleep(1) }
        shot()
        let cal = app.buttons["Pick a date from the calendar"]
        if cal.waitForExistence(timeout: 3) { cal.tap(); sleep(2); shot() }
    }

    func testQr() throws {
        flow = "reg"; n = 20
        launch(as: desk)
        sleep(3); dismissPrompts(); putKeyboardAway()
        let strip = app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "checked in by QR")).firstMatch
        if !strip.waitForExistence(timeout: 5) { app.tabBars.buttons["Schedule"].tap(); sleep(3) }
        if strip.waitForExistence(timeout: 8) { strip.tap(); sleep(2) } else { n += 1; attach("reg-qr-missing") }
        shot()
    }

    func testQueue() throws {
        flow = "queue"
        launch(as: desk)
        sleep(4); dismissPrompts(); putKeyboardAway()
        shot()
        app.terminate()
        launch(as: doctor)
        sleep(4); dismissPrompts()
        let list = app.buttons.containing(NSPredicate(format: "label BEGINSWITH %@", "Waiting for you")).firstMatch
        if list.waitForExistence(timeout: 10) { list.tap(); sleep(2) }
        shot()
    }

    // MARK: helpers

    private func launch(as person: String, extra: [String: String] = [:]) {
        app = XCUIApplication()
        app.launchEnvironment = ["AAROGYAM_DEV_SIGN_OUT": "1", "AAROGYAM_DEV_SIGN_IN": person, "AAROGYAM_DEV_CLINIC": "sunrise"].merging(extra) { $1 }
        for _ in 0..<3 {
            app.launch()
            let clinic = app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "Sunrise Dental")).firstMatch
            if clinic.waitForExistence(timeout: 3), clinic.isHittable, !app.tabBars.firstMatch.exists { clinic.tap() }
            if app.tabBars.firstMatch.waitForExistence(timeout: 25) { break }
            app.terminate()
        }
        dismissPrompts()
    }

    private func dismissPrompts() {
        for _ in 0..<2 {
            for label in ["Not now", "Later", "Don’t Allow", "Don't Allow"] where app.buttons[label].waitForExistence(timeout: 2) { app.buttons[label].tap(); sleep(1) }
        }
    }

    /// Drags the content up by a fraction of the screen height (a gentle scroll).
    private func drag(_ fraction: CGFloat) {
        let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.72))
        let to = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: max(0.05, 0.72 - fraction)))
        from.press(forDuration: 0.05, thenDragTo: to, withVelocity: .slow, thenHoldForDuration: 0.3)
    }

    private func putKeyboardAway() {
        guard app.keyboards.count > 0 else { return }
        let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        from.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.97)))
        sleep(1)
        if app.keyboards.count > 0 { app.swipeDown(); sleep(1) }
    }

    @discardableResult
    private func scrolledTo(_ element: XCUIElement) -> XCUIElement {
        for _ in 0..<8 where !(element.exists && element.isHittable) { app.swipeUp() }
        return element
    }

    @discardableResult
    private func wait(_ element: XCUIElement, timeout: TimeInterval = 10, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        if !element.waitForExistence(timeout: timeout) {
            n += 1; attach("\(flow)-missing\(n)")
            XCTFail("not found: \(element)", file: file, line: line)
        }
        return element
    }

    private func shot() { n += 1; attach("\(flow)-\(n)") }

    private func attach(_ name: String) {
        let a = XCTAttachment(screenshot: app.screenshot()); a.name = name; a.lifetime = .keepAlways; add(a)
    }
}

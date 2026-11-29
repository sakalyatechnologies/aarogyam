import XCTest

/// Temporary: screenshots of the Clear Glass surfaces against the local API. Not committed.
final class GlassPreviewTests: XCTestCase {
    private var app: XCUIApplication!

    private func launch(as person: String, dark: Bool = false) {
        app = XCUIApplication()
        app.launchEnvironment = ["AAROGYAM_DEV_SIGN_OUT": "1", "AAROGYAM_DEV_SIGN_IN": person, "AAROGYAM_DEV_CLINIC": "sunrise"]
        for _ in 0..<3 {
            app.launch()
            let clinic = app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "Sunrise Dental")).firstMatch
            if clinic.waitForExistence(timeout: 3), !app.tabBars.firstMatch.exists { clinic.tap() }
            if app.tabBars.firstMatch.waitForExistence(timeout: 25) { break }
            app.terminate()
        }
        for label in ["Not now", "Later", "Don’t Allow", "Don't Allow"] where app.buttons[label].exists { app.buttons[label].tap() }
        sleep(2)
    }

    func testOwnerSurfaces() throws {
        launch(as: "a1a1a1a1-0000-4000-8000-000000000001")
        shot("1-today")
        app.swipeUp(); sleep(1); shot("2-today-scrolled"); app.swipeDown()
        let bell = app.buttons["Notifications"].firstMatch
        if bell.waitForExistence(timeout: 10) { bell.tap(); sleep(2); shot("3-notifications") ; app.swipeDown(velocity: .fast); sleep(1) }
        let patients = app.tabBars.buttons["Patients"]
        if patients.waitForExistence(timeout: 10) { patients.tap(); sleep(3); shot("4-patients") }
    }

    func testDeskWalkIn() throws {
        launch(as: "a1a1a1a1-0000-4000-8000-000000000003")
        shot("5-desk-home")
        let plus = app.buttons.containing(NSPredicate(format: "label CONTAINS[c] %@", "walk-in")).firstMatch
        if plus.waitForExistence(timeout: 10) {
            plus.tap(); sleep(2); shot("6-walkin-open")
            app.typeText("Mee"); sleep(3); shot("7-walkin-name")
        }
    }

    private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: app.screenshot()); a.name = name; a.lifetime = .keepAlways; add(a)
    }
}

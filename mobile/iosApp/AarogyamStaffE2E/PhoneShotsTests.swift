import XCTest

/// Temporary: Home tab screenshots per role for the founder's top-bar mockups. Not committed.
final class PhoneShotsTests: XCTestCase {
    func testHome() throws {
        let env = ProcessInfo.processInfo.environment
        let people = (env["SHOT_PEOPLE"] ?? "").split(separator: ",").map(String.init)
        for entry in people {
            let parts = entry.split(separator: "=").map(String.init)
            let app = XCUIApplication()
            app.launchEnvironment = ["AAROGYAM_DEV_SIGN_OUT": "1", "AAROGYAM_DEV_SIGN_IN": parts[1], "AAROGYAM_DEV_CLINIC": "sunrise"]
            for _ in 0..<3 {
                app.launch()
                let clinic = app.buttons.containing(NSPredicate(format: "label CONTAINS %@", "Sunrise Dental")).firstMatch
                if clinic.waitForExistence(timeout: 3), !app.tabBars.firstMatch.exists { clinic.tap() }
                if app.tabBars.firstMatch.waitForExistence(timeout: 25) { break }
                app.terminate()
            }
            for label in ["Not now", "Later", "Don’t Allow", "Don't Allow"] where app.buttons[label].exists { app.buttons[label].tap() }
            sleep(3)
            for _ in 0..<3 {
                for label in ["Not now", "Later", "Don’t Allow", "Don't Allow"] where app.buttons[label].exists { app.buttons[label].tap(); sleep(1) }
            }
            if app.keyboards.count > 0 {
                app.typeText("\n")
                sleep(1)
            }
            let a = XCTAttachment(screenshot: app.screenshot()); a.name = parts[0]; a.lifetime = .keepAlways; add(a)
            let qr = app.buttons["Patient QR"].firstMatch
            if qr.waitForExistence(timeout: 5) {
                qr.tap(); sleep(4)
                let q1 = XCTAttachment(screenshot: app.screenshot()); q1.name = parts[0] + "-qr1"; q1.lifetime = .keepAlways; add(q1)
                let book = app.buttons["Book appointment"].firstMatch
                if book.exists { book.tap(); sleep(3) }
                let q2 = XCTAttachment(screenshot: app.screenshot()); q2.name = parts[0] + "-qr2"; q2.lifetime = .keepAlways; add(q2)
            }
            app.terminate()
        }
    }
}

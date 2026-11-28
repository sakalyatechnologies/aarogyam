import AarogyamShared
import SakalyaUI
import SwiftUI

extension View {
    /// "Patient QR" beside the bar's "+" on Home, for everyone (the Book tab). Booking starts from "+" alone.
    func homeBarIcons(onQR: @escaping () -> Void) -> some View {
        toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button(action: onQR) { Label(String(localized: "home.qr.title"), systemImage: "qrcode") }
            }
        }
    }
}

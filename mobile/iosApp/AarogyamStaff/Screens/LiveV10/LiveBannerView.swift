import AarogyamShared
import AudioToolbox
import SakalyaUI
import SwiftUI
import UIKit

/// The app-wide banner for a patient arriving, waiting, send in and collect payment. It shows over
/// any tab for 6 seconds, a tap opens its destination (e.g. the checked-in patient's profile) and
/// dismisses it, VoiceOver is told, and with Reduce Motion it fades instead of sliding.
struct LiveBannerView: View {
    let holder: LiveBannerHolder
    let banner: LiveBanner?
    var onTap: (LiveBanner) -> Void = { _ in }
    @State private var shown: LiveBanner?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.skTheme) private var theme

    var body: some View {
        let r = theme.roles
        ZStack {
            if let shown, let text = LiveV10Logic.text(kind: shown.kind, token: shown.tokenNumber?.intValue) {
                Button {
                    let tapped = shown
                    close()
                    onTap(tapped)
                } label: {
                    Text(text).v7Text(16, .bold).foregroundStyle(r.onPrimaryContainer.color)
                        .multilineTextAlignment(.leading)
                        .padding(SkSpacing.m).frame(maxWidth: .infinity, minHeight: SkSpacing.minTouchTarget, alignment: .leading)
                        .background(r.primaryContainer.color, in: RoundedRectangle(cornerRadius: 14))
                        .shadow(radius: 4, y: 2)
                }
                .buttonStyle(.plain)
                .padding(.horizontal, SkSpacing.l)
                .accessibilityLabel(text)
                .accessibilityHint(lv("lv10.dismiss"))
                .transition(reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .allowsHitTesting(shown != nil)
        .animation(reduceMotion ? .easeInOut(duration: 0.2) : .spring(duration: 0.35), value: shown?.notificationId)
        // The holder hides a banner after 6 s (its timer keeps running under a full-screen cover such as chair mode).
        .onChange(of: banner?.notificationId) { _, _ in if let banner { show(banner) } else { shown = nil } }
    }

    private func show(_ banner: LiveBanner) {
        guard let text = LiveV10Logic.text(kind: banner.kind, token: banner.tokenNumber?.intValue) else { return }
        shown = banner
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        if banner.kind == "send_in" || banner.kind == "patient_arrived" { AudioServicesPlaySystemSound(1007) }
        UIAccessibility.post(notification: .announcement, argument: text)
    }

    private func close() {
        shown = nil
        holder.dismiss()
    }
}

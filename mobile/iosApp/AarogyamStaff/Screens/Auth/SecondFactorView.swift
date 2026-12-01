import AarogyamShared
import SakalyaUI
import SwiftUI

/// The authenticator-app code after sign-in, when two-step sign-in is on (Android `SecondFactorScreen`).
struct SecondFactorView: View {
    let holder: SecondFactorStateHolder
    let state: SecondFactorState
    let onSignOut: () -> Void
    @Environment(\.skTheme) private var theme

    var body: some View {
        let r = theme.roles
        ScrollView {
            VStack(spacing: 0) {
                ZStack {
                    SignInBlob()
                    V7Icon(name: "lock", size: 44, tint: .white)
                }
                .frame(width: 110, height: 110).padding(.top, 8).padding(.bottom, 18)
                Text("mfa.title").font(.system(size: 29, weight: .heavy)).tracking(-0.6)
                    .foregroundStyle(r.onSurface.color).multilineTextAlignment(.center).accessibilityAddTraits(.isHeader)
                Text("mfa.body").font(.system(size: 14)).foregroundStyle(r.onSurfaceVariant.color)
                    .multilineTextAlignment(.center).padding(.top, 6).padding(.bottom, 18)
                OtpBoxes(count: 6, code: Binding(get: { state.code }, set: { holder.onCodeChange(text: $0) })) { holder.submit() }
                if let message = state.error?.message {
                    Text(message).skTextStyle(SkTypeScale.footnote).foregroundStyle(r.error.color)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.top, 10)
                }
                SkPillButton(String(localized: "sign_in.verify"), wide: true, loading: state.busy) { holder.submit() }.padding(.top, 16)
                Button(action: onSignOut) {
                    Text("mfa.sign_out").font(.system(size: 13.5, weight: .bold)).foregroundStyle(r.primary.color).frame(minHeight: 44)
                }
                .padding(.top, 6)
            }
            .padding(.horizontal, SkSpacing.xl)
            .padding(.top, 56)
            .padding(.bottom, SkSpacing.xxl)
        }
        .scrollDismissesKeyboard(.interactively)
    }
}

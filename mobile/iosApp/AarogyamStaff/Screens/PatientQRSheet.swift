import AarogyamShared
import SakalyaUI
import SwiftUI

/// "Patient QR" (Option A · Full-Height `.large` Hero Sheet): opens at full height immediately so
/// 100% of the QR code, scan hint, Share, and Print actions fit on screen with zero scrolling.
struct PatientQRSheet: View {
    let graph: AppGraph
    let clinic: ClinicContext
    @State private var tab: PatientQrTab
    @Environment(\.skTheme) private var theme

    init(graph: AppGraph, clinic: ClinicContext, start: PatientQrTab) {
        self.graph = graph
        self.clinic = clinic
        _tab = State(initialValue: PatientQr.shared.initial(permissions: clinic.permissions, wanted: start))
    }

    private var tabs: [PatientQrTab] { PatientQr.shared.tabs(permissions: clinic.permissions) }

    var body: some View {
        SkSheetScaffold(String(localized: "home.qr.title"), subtitle: clinic.session.clinic.name) {
            VStack(spacing: 12) {
                if tabs.count > 1 {
                    Picker(String(localized: "pqr.tabs"), selection: $tab) {
                        ForEach(tabs, id: \.self) { Text(label($0)) }
                    }
                    .pickerStyle(.segmented)
                }
                switch tab {
                case .checkIn:
                    ScreenHost(make: { graph.selfCheckIn(clinic: clinic, screen: $0) }, state: { $0.state }) { holder, state in
                        CheckInQRTab(holder: holder, state: state, clinicName: clinic.session.clinic.name,
                                     canManage: PatientQr.shared.canManageCheckInQr(permissions: clinic.permissions))
                    }
                case .book:
                    BookQRTab(url: TodayV7.bookingURL(origin: clinic.api.origin), clinicName: clinic.session.clinic.name)
                }
            }
        }
        .skGlassSheet(large: true)
    }

    private func label(_ tab: PatientQrTab) -> String {
        switch tab {
        case .checkIn: String(localized: "pqr.tab.checkin")
        case .book: String(localized: "pqr.tab.book")
        }
    }
}

/// Centered white hero card holding the crisp QR image and a 1-line scan hint (Option A).
private struct QRHeroCard: View {
    let image: UIImage
    let label: String
    let hint: String
    var dimmed: Bool = false
    @Environment(\.skTheme) private var theme

    var body: some View {
        let r = theme.roles
        VStack(spacing: 10) {
            Image(uiImage: image)
                .interpolation(.none)
                .resizable()
                .scaledToFit()
                .frame(width: 216, height: 216)
                .accessibilityLabel(label)
            Text(hint)
                .font(.footnote.weight(.medium))
                .foregroundStyle(r.onSurfaceVariant.color)
                .multilineTextAlignment(.center)
                .lineLimit(2)
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 16)
        .frame(maxWidth: .infinity)
        .background(Color.white, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).stroke(r.outline.color.opacity(0.18), lineWidth: 1))
        .shadow(color: .black.opacity(0.06), radius: 14, y: 6)
        .opacity(dimmed ? 0.4 : 1)
    }
}

private struct PosterButton: View {
    let url: String
    let clinicName: String
    let caption: String
    var body: some View {
        SkPillButton(String(localized: "pqr.print"), variant: .tonal, wide: true) {
            PosterPrinter.print(url: url, clinicName: clinicName, caption: caption)
        }
    }
}

/// Check in: hero QR + side-by-side Share & Print + compact admin card underneath (Option A).
private struct CheckInQRTab: View {
    let holder: SelfCheckInHolder
    let state: SelfCheckInState
    let clinicName: String
    let canManage: Bool
    @State private var confirming = false
    @Environment(\.skTheme) private var theme

    var body: some View {
        let r = theme.roles
        VStack(spacing: 12) {
            switch onEnum(of: state) {
            case .loading, .notAllowed:
                ProgressView().frame(maxWidth: .infinity).padding(.vertical, 32)
            case .failed(let failed):
                Text(failed.error.message).font(.footnote.weight(.semibold)).foregroundStyle(r.error.color)
                SkPillButton(String(localized: "try_again"), variant: .tonal) { holder.load() }
            case .loaded(let loaded):
                content(loaded)
            }
        }
        .frame(maxWidth: .infinity)
        .alert(String(localized: "selfcheckin.new_key.title"), isPresented: $confirming) {
            Button(String(localized: "selfcheckin.new_key"), role: .destructive) { holder.regenerateKey() }
            Button(String(localized: "selfcheckin.cancel"), role: .cancel) {}
        } message: {
            Text("selfcheckin.new_key.body")
        }
    }

    @ViewBuilder private func content(_ loaded: SelfCheckInStateLoaded) -> some View {
        let r = theme.roles
        if let error = loaded.error {
            Text(error.message).font(.footnote.weight(.semibold)).foregroundStyle(r.error.color)
        }
        if loaded.enabled, let url = loaded.url, let image = QRCode.image(for: url) {
            QRHeroCard(
                image: image,
                label: String(localized: "selfcheckin.code"),
                hint: String(localized: "pqr.poster.checkin")
            )
            HStack(spacing: 8) {
                if let link = URL(string: url) {
                    ShareLink(item: link) {
                        Label {
                            Text("selfcheckin.share")
                        } icon: {
                            Image(systemName: "square.and.arrow.up")
                        }
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(r.onPrimary.color)
                        .frame(maxWidth: .infinity, minHeight: 46)
                        .background(r.primary.color, in: Capsule())
                    }
                }
                PosterButton(url: url, clinicName: clinicName, caption: String(localized: "pqr.poster.checkin"))
            }
        } else if !loaded.enabled {
            Text("selfcheckin.off")
                .font(.footnote)
                .foregroundStyle(r.onSurfaceVariant.color)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 24)
                .background(r.card.color, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        }
        if canManage {
            VStack(alignment: .leading, spacing: 10) {
                Toggle(isOn: Binding(get: { loaded.enabled }, set: { holder.setEnabled(on: $0) })) {
                    Text("selfcheckin.switch").font(.subheadline.weight(.semibold)).foregroundStyle(r.onSurface.color)
                }
                .tint(r.primary.color)
                .disabled(loaded.saving)
                if loaded.enabled {
                    Divider()
                    Button(role: .destructive) {
                        confirming = true
                    } label: {
                        Label {
                            Text("selfcheckin.new_key")
                        } icon: {
                            Image(systemName: "arrow.clockwise")
                        }
                        .font(.footnote.weight(.semibold))
                    }
                    .disabled(loaded.saving)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(r.card.color, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(r.outline.color.opacity(0.25), lineWidth: 1))
        }
    }
}

/// Book appointment: hero QR + Share & Print + Copy link, all fitting with zero scroll (Option A).
private struct BookQRTab: View {
    let url: String?
    let clinicName: String
    @Environment(\.skTheme) private var theme
    @State private var copied = false

    var body: some View {
        let r = theme.roles
        VStack(spacing: 12) {
            if let url, let image = QRCode.image(for: url) {
                QRHeroCard(
                    image: image,
                    label: String(localized: "pqr.book.code"),
                    hint: String(localized: "pqr.poster.book")
                )
                HStack(spacing: 8) {
                    if let link = URL(string: url) {
                        ShareLink(item: link) {
                            Label {
                                Text("selfcheckin.share")
                            } icon: {
                                Image(systemName: "square.and.arrow.up")
                            }
                            .font(.system(size: 14, weight: .bold))
                            .foregroundStyle(r.onPrimary.color)
                            .frame(maxWidth: .infinity, minHeight: 46)
                            .background(r.primary.color, in: Capsule())
                        }
                    }
                    PosterButton(url: url, clinicName: clinicName, caption: String(localized: "pqr.poster.book"))
                }
                HStack(spacing: 10) {
                    Text(url)
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(r.onSurfaceVariant.color)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .textSelection(.enabled)
                    Spacer(minLength: 4)
                    Button {
                        UIPasteboard.general.string = url
                        copied = true
                    } label: {
                        Text(copied ? "pqr.copied" : "pqr.copy")
                            .font(.footnote.weight(.bold))
                            .foregroundStyle(r.primary.color)
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .background(r.card.color, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(r.outline.color.opacity(0.25), lineWidth: 1))
            } else {
                Text("pqr.book.unavailable").font(.footnote).foregroundStyle(r.onSurfaceVariant.color)
            }
        }
        .frame(maxWidth: .infinity)
    }
}

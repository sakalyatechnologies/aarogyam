import AarogyamShared
import SakalyaUI
import SwiftUI

/// The mockup's fixed tooth colours (`.tooth.*`): a radial highlight, the body, the ink for the number.
struct JawPaint {
    let stops: [(Color, CGFloat)]
    let ink: Color

    private static func rgb(_ hex: UInt32) -> Color { SkRGB(hex).color }

    static func of(_ tone: JawTone) -> JawPaint {
        switch tone {
        case .plain: JawPaint(stops: [(rgb(0xFFFFFF), 0), (rgb(0xF4F1EA), 0.45), (rgb(0xDCD6C8), 1)], ink: rgb(0x5D6B64))
        case .treated: JawPaint(stops: [(rgb(0xE6FFF4), 0), (rgb(0x9BE3C3), 0.6), (rgb(0x5FBF98), 1)], ink: rgb(0x064A33))
        case .progress: JawPaint(stops: [(rgb(0xFFF2E6), 0), (rgb(0xFFC28F), 0.6), (rgb(0xE8833A), 1)], ink: rgb(0x5A2500))
        case .watch: JawPaint(stops: [(rgb(0xFFFBE6), 0), (rgb(0xFFE58A), 0.6), (rgb(0xE6BF2E), 1)], ink: rgb(0x5A4600))
        case .care: JawPaint(stops: [(rgb(0xFFEDED), 0), (rgb(0xFFB0B0), 0.6), (rgb(0xE05555), 1)], ink: rgb(0x5A0F0F))
        case .missing: JawPaint(stops: [(rgb(0xF4F1EA).opacity(0.25), 0), (rgb(0xDCD6C8).opacity(0.25), 1)], ink: rgb(0x8A948E))
        }
    }

    /// The dot beside a legend label: the body colour.
    var dot: Color { stops.count > 2 ? stops[1].0 : stops[0].0 }
}

/// Both arches of one dentition as the mockup's 2.5D jaw: teeth placed from the shared `JawGeometry`,
/// tilted back with `rotation3DEffect`, the picked tooth lifting on a spring. Reduced motion keeps it flat and still.
struct JawChart: View {
    let dentition: Dentition
    let teeth: [Int32: ToothView]
    let picked: Set<Int32>
    let onSelect: (Int32) -> Void
    /// A long press: the tooth opens with its note being dictated.
    var onLongSelect: ((Int32) -> Void)?
    /// The colour each tooth takes: its headline finding, or its health in the Health view.
    var tone: (ToothView) -> JawTone = { JawTone.of($0.headline) }
    /// What VoiceOver says after the tooth's number; nil says the headline finding.
    var label: ((ToothView) -> String)?
    /// A small symbol on the tooth (the Health view's ✓ ! ✕), so colour is not the only cue.
    var glyph: ((ToothView) -> String?)?
    /// Drawn as an outline only (the Health view's not assessed).
    var outlined: ((ToothView) -> Bool)?
    /// Teeth with notes get a small dot.
    var noted: Set<Int32> = []
    @Environment(\.skTheme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let height: CGFloat = 250
    static let restingTilt: Double = 24
    static let pickedTilt: Double = 8

    var body: some View {
        let r = theme.roles
        let tilt = reduceMotion ? 0 : (picked.isEmpty ? Self.restingTilt : Self.pickedTilt)
        GeometryReader { proxy in
            let w = proxy.size.width, h = proxy.size.height
            let aspect = h > 0 ? Double(w / h) : JawGeometry.shared.PHONE_ASPECT
            let size = min(30, w * CGFloat(JawGeometry.shared.toothShare(dentition: dentition, aspect: aspect)))
            ZStack {
                Ellipse()
                    .stroke(gum(r), lineWidth: 18)
                    .opacity(0.55)
                    .frame(width: w * 0.84, height: h * 0.92)
                    .position(x: w / 2, y: h / 2)
                ForEach(JawGeometry.shared.spots(dentition: dentition, aspect: aspect), id: \.tooth) { spot in
                    if let tooth = teeth[Int32(spot.tooth)] {
                        JawTooth(tooth: tooth, tone: tone(tooth), label: label?(tooth), glyph: glyph?(tooth) ?? nil, outlined: outlined?(tooth) ?? false, noted: noted.contains(tooth.number), size: size, picked: picked.contains(tooth.number), onLongTap: onLongSelect.map { long in { long(tooth.number) } }) { onSelect(tooth.number) }
                            .position(x: w * spot.x, y: h * spot.y)
                            .zIndex(picked.contains(tooth.number) ? 1 : 0)
                    }
                }
                centre.position(x: w / 2, y: h / 2).allowsHitTesting(false)
            }
            .frame(width: w, height: h)
            .rotation3DEffect(.degrees(tilt), axis: (x: 1, y: 0, z: 0), perspective: 0.5)
            .animation(reduceMotion ? nil : .spring(response: 0.8, dampingFraction: 0.7), value: tilt)
        }
        .frame(height: Self.height)
        .padding(.vertical, 4)
    }

    private var centre: some View {
        let withHistory = teeth.values.filter { $0.needsCare }.count
        return VStack(spacing: 1) {
            Text(pvf("pv.jaw.centre", withHistory)).v7Text(11, .bold)
            Text(pv("pv.jaw.tap")).v7Text(11, .medium)
        }
        .multilineTextAlignment(.center)
        .foregroundStyle(theme.roles.onSurfaceVariant.color)
    }

    /// The mockup's gum: `#f3a7a7` mixed half and half with the page.
    private func gum(_ r: SkRoles) -> Color { SkRGB(0xF3A7A7).mixed(with: r.background, weight: 0.5).color }
}

/// One tooth of the jaw: a rounded crown with a lower edge for depth, lifting when picked.
struct JawTooth: View {
    let tooth: ToothView
    var tone: JawTone
    var label: String?
    var glyph: String?
    var outlined = false
    var noted = false
    let size: CGFloat
    let picked: Bool
    var onLongTap: (() -> Void)?
    let onTap: () -> Void
    @Environment(\.skTheme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let paint = JawPaint.of(tone)
        let shape = UnevenRoundedRectangle(
            topLeadingRadius: size * 0.44, bottomLeadingRadius: size * 0.48,
            bottomTrailingRadius: size * 0.48, topTrailingRadius: size * 0.44, style: .continuous
        )
        Button(action: onTap) {
            ZStack {
                if outlined {
                    shape.strokeBorder(paint.ink, lineWidth: 1.5)
                } else {
                    shape.fill(SkRGB(0xC9C2B1).color).offset(y: size * 0.16).opacity(tone == .missing ? 0 : 1)
                    shape.fill(RadialGradient(stops: paint.stops.map { .init(color: $0.0, location: $0.1) }, center: UnitPoint(x: 0.35, y: 0.3), startRadius: 0, endRadius: size * 0.8))
                }
                if tone == .missing { shape.strokeBorder(paint.ink, style: StrokeStyle(lineWidth: 1, dash: [3, 2])) }
                Text(String(tooth.number)).font(.system(size: size * 0.32, weight: .bold, design: .monospaced)).foregroundStyle(paint.ink)
                if noted {
                    Circle().fill(theme.roles.primary.color).overlay(Circle().stroke(.white, lineWidth: 1))
                        .frame(width: size * 0.3, height: size * 0.3)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
                }
                if let glyph {
                    Text(glyph).font(.system(size: size * 0.34, weight: .heavy)).foregroundStyle(paint.ink)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
                }
            }
            .frame(width: size, height: size)
            .overlay { if picked { shape.stroke(theme.roles.primary.color, lineWidth: 3) } }
            .shadow(color: .black.opacity(picked ? 0.45 : 0.3), radius: picked ? 9 : 5, y: picked ? 10 : 6)
            .scaleEffect(picked ? 1.22 : 1)
            .offset(y: picked ? -6 : 0)
            .animation(reduceMotion ? nil : .spring(response: 0.4, dampingFraction: 0.55), value: picked)
            .padding(6)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .simultaneousGesture(LongPressGesture(minimumDuration: 0.5).onEnded { _ in onLongTap?() })
        .accessibilityLabel(label.map { pvf("pv.tooth.title", Int(tooth.number)) + ", " + $0 } ?? tooth.accessibilityText)
        .accessibilityAddTraits(picked ? [.isSelected, .isButton] : .isButton)
    }
}

/// The jaw's legend: a dot and a label per colour, centred.
struct JawLegend: View {
    /// Replaces the findings' colours (the Health view's legend).
    var entries: [(JawTone, String)]?
    /// Added after the findings' colours (the saved health marks on the one jaw view).
    var extra: [(JawTone, String)] = []
    @Environment(\.skTheme) private var theme

    var body: some View {
        let shown = (entries ?? [JawTone.treated, .progress, .watch, .care, .missing].map { ($0, $0.title) }) + extra
        V7Flow(spacing: 10) {
            ForEach(Array(shown.enumerated()), id: \.offset) { _, item in
                HStack(spacing: 4) {
                    Circle().fill(JawPaint.of(item.0).dot).frame(width: 10, height: 10)
                    Text(item.1).v7Text(11.5).foregroundStyle(theme.roles.onSurfaceVariant.color)
                }
            }
        }
        .frame(maxWidth: .infinity)
    }
}

/// The list that stands in for the jaw with VoiceOver on (and on request): every tooth, its finding, one tap to open.
struct JawList: View {
    let upper: [ToothView]
    let lower: [ToothView]
    let picked: Set<Int32>
    let onSelect: (Int32) -> Void
    var onLongSelect: ((Int32) -> Void)?
    @Environment(\.skTheme) private var theme

    var body: some View {
        let r = theme.roles
        VStack(alignment: .leading, spacing: 3) {
            section(pv("pv.jaw.upper"), upper, r)
            section(pv("pv.jaw.lower"), lower, r)
        }
    }

    @ViewBuilder private func section(_ title: String, _ teeth: [ToothView], _ r: SkRoles) -> some View {
        Text(title).v7Text(11, .bold).foregroundStyle(r.onSurfaceVariant.color).padding(.top, 6)
        ForEach(Array(teeth.enumerated()), id: \.element.number) { index, tooth in
            Button { onSelect(tooth.number) } label: {
                V7ListSurface(index: index, count: teeth.count) {
                    HStack(spacing: 10) {
                        Circle().fill(JawPaint.of(JawTone.of(tooth.headline)).dot).frame(width: 12, height: 12)
                        Text(String(tooth.number)).v7Text(13.5, .bold).foregroundStyle(r.onSurface.color)
                        Text(tooth.headline.label).v7Text(12).foregroundStyle(r.onSurfaceVariant.color)
                        Spacer()
                        if picked.contains(tooth.number) { V7Icon(name: "check", size: 16, tint: r.primary.color) }
                    }
                }
            }
            .buttonStyle(.skPressable)
            .simultaneousGesture(LongPressGesture(minimumDuration: 0.5).onEnded { _ in onLongSelect?(tooth.number) })
            .accessibilityLabel(tooth.accessibilityText)
            .accessibilityAddTraits(picked.contains(tooth.number) ? .isSelected : [])
        }
    }
}

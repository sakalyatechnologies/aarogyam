import AarogyamShared
import SakalyaUI
import SwiftUI

/// One bell row for any kind (Option A · Clear Glass): 40pt tinted icon tile with corner unread dot,
/// localized title + Done badge + right-aligned timestamp, rich 2-line detail subtitle, and trailing
/// chevron whenever tapping opens a destination. Unread is weight and corner dot, never colour alone.
struct NotificationKindRow: View {
    let row: AlertRow
    var now = Date()
    @Environment(\.skTheme) private var theme
    @ScaledMetric(relativeTo: .body) private var tile: CGFloat = 40

    var body: some View {
        let r = theme.roles
        let tint = NotificationKindRow.color(TasksV10.notificationTint(kind: row.kind), r)
        let title = TasksV10.notificationTitle(kind: row.kind)
        let detail = TasksV10.notificationDetail(for: row, now: now)
        let navigable = TasksV10.destination(for: row) != nil
        HStack(spacing: 12) {
            ZStack(alignment: .topTrailing) {
                Image(systemName: symbol)
                    .symbolRenderingMode(.hierarchical)
                    .font(.system(size: tile * 0.44, weight: .semibold))
                    .foregroundStyle(tint)
                    .frame(width: tile, height: tile)
                    .background(tint.opacity(0.14), in: RoundedRectangle(cornerRadius: tile * 0.3, style: .continuous))
                    .accessibilityHidden(true)
                if !row.read {
                    Circle()
                        .fill(r.primary.color)
                        .frame(width: 10, height: 10)
                        .overlay(Circle().stroke(r.card.color, lineWidth: 2))
                        .offset(x: 3, y: -3)
                        .accessibilityLabel(Text("t7.notif.unread", tableName: "TodayV7"))
                }
            }
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(title)
                        .font(.subheadline.weight(row.read ? .medium : .bold))
                        .foregroundStyle(r.onSurface.color)
                        .lineLimit(1)
                    if row.groupCount > 1 {
                        Text("\(row.groupCount)")
                            .font(.caption2.weight(.bold)).monospacedDigit()
                            .foregroundStyle(tint)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1)
                            .background(tint.opacity(0.14), in: Capsule())
                    }
                    if row.handled {
                        Text("t7.notif.done", tableName: "TodayV7")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(r.onSurfaceVariant.color)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1)
                            .background(r.surface2.color, in: Capsule())
                    }
                    Spacer(minLength: 4)
                    if let time = TasksV10.notificationTime(row.at, now: now) {
                        Text(time)
                            .font(.caption)
                            .foregroundStyle(r.onSurfaceVariant.color)
                            .lineLimit(1)
                    }
                }
                if let detail {
                    Text(detail)
                        .font(.footnote)
                        .foregroundStyle(r.onSurfaceVariant.color)
                        .lineLimit(2)
                }
            }
            if navigable {
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(r.onSurfaceVariant.color.opacity(0.6))
                    .accessibilityHidden(true)
            }
        }
        .opacity(row.handled ? 0.62 : 1)
        .padding(.vertical, 10)
        .frame(minHeight: 62)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    /// Money rows get the rupee, check-ins get person arrival; the rest keep the shared icon.
    private var symbol: String {
        if TasksV10.notificationTint(kind: row.kind) == .money { return "indianrupeesign" }
        if row.kind == "patient_arrived" || row.kind == "arrival" { return "person.crop.circle.badge.checkmark" }
        return TasksV10.notificationSymbol(kind: row.kind)
    }

    static func color(_ tint: NotificationTint, _ r: SkRoles) -> Color {
        switch tint {
        case .queue: r.primary.color
        case .money: r.tertiary.color
        case .booking: r.chart3.color
        case .clinical: r.error.color
        case .neutral: r.onSurfaceVariant.color
        }
    }
}

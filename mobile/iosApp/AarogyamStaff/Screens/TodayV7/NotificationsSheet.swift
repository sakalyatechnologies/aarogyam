import AarogyamShared
import SakalyaUI
import SwiftUI

/// The bell's sheet (Option A · Clear Glass): scrollable filter pills, grouped Today and Earlier
/// cards, pull-to-refresh, per-row mark-read, and tap-to-open navigation for every notification kind.
struct NotificationsSheet: View {
    let holder: NotificationsStateHolder
    let state: ListState
    /// Opens the tapped notification's screen; the sheet closes first.
    var onNavigate: (NotificationDestination) -> Void = { _ in }
    @State private var filter = NotificationFilter.all
    @Environment(\.dismiss) private var dismiss
    @Environment(\.skTheme) private var theme

    private var rows: [AlertRow] {
        if case .loaded(let loaded) = onEnum(of: state) { Array(loaded.items.compactMap { $0 as? AlertRow }.prefix(50)) } else { [] }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) { content }
                    .padding(.horizontal, SkSpacing.l).padding(.bottom, SkSpacing.xxl)
            }
            .refreshable { holder.refresh() }
            .scrollBounceBehavior(.basedOnSize)
            .navigationTitle(String(localized: "t7.notifications", table: "TodayV7"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { toolbar }
        }
        .skGlassSheet(large: true)
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            Button { dismiss() } label: { Image(systemName: "xmark") }
                .accessibilityLabel(a11("a11.close"))
                .accessibilityIdentifier("sheet.close")
        }
        if rows.contains(where: { !$0.read }) {
            ToolbarItem(placement: .topBarTrailing) {
                Button { holder.readAll() } label: {
                    Label { Text("t7.notif.read_all_short", tableName: "TodayV7") } icon: { Image(systemName: "checkmark.circle") }
                        .labelStyle(.titleAndIcon)
                }
                .tint(theme.roles.primary.color)
                .accessibilityLabel(String(localized: "t7.notifications.read_all", table: "TodayV7"))
            }
        }
    }

    @ViewBuilder private var content: some View {
        let r = theme.roles
        switch onEnum(of: state) {
        case .loading:
            SkLoadingIndicator(String(localized: "v7.loading")).frame(maxWidth: .infinity).padding(.top, SkSpacing.xl)
        case .notAllowed:
            Text("today.not_allowed.message").font(.footnote).foregroundStyle(r.onSurfaceVariant.color).padding(.top, SkSpacing.l)
        case .failed(let failed):
            Text(failed.error.message).font(.footnote).foregroundStyle(r.error.color).padding(.top, SkSpacing.l)
        case .loaded:
            if rows.isEmpty {
                Text("t7.notifications.none", tableName: "TodayV7").font(.body).foregroundStyle(r.onSurfaceVariant.color)
                    .padding(.top, SkSpacing.l)
            } else {
                filterPills.padding(.top, SkSpacing.s).padding(.bottom, SkSpacing.xs)
                grouped(rows.filter { TasksV10.matches(filter, kind: $0.kind, read: $0.read) })
            }
        }
    }

    private var filterPills: some View {
        let r = theme.roles
        let unread = rows.filter { !$0.read }.count
        return ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(NotificationFilter.allCases, id: \.self) { option in
                    let active = filter == option
                    Button {
                        filter = option
                    } label: {
                        Text(NotificationsSheet.label(option, unread: unread))
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(active ? r.onInverseSurface.color : r.onSurfaceVariant.color)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 7)
                            .background(
                                active ? r.inverseSurface.color : r.card.color,
                                in: Capsule()
                            )
                            .overlay(
                                Capsule().stroke(active ? Color.clear : r.outline.color.opacity(0.4), lineWidth: 1)
                            )
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(active ? .isSelected : [])
                }
            }
            .padding(.horizontal, SkSpacing.l)
            .padding(.vertical, 2)
        }
        .padding(.horizontal, -SkSpacing.l)
    }

    @ViewBuilder private func grouped(_ shown: [AlertRow]) -> some View {
        let now = Date()
        let today = shown.filter { TasksV10.isToday($0.at, now: now) }
        let earlier = shown.filter { !TasksV10.isToday($0.at, now: now) }
        if shown.isEmpty {
            Text("t7.notif.filter.empty", tableName: "TodayV7").font(.callout).foregroundStyle(theme.roles.onSurfaceVariant.color)
                .frame(maxWidth: .infinity).padding(.top, SkSpacing.xl)
        }
        if !today.isEmpty {
            GroupedHeader(String(localized: "t7.notif.today", table: "TodayV7"))
            GroupedRows(items: today, inset: NotificationsSheet.inset) { cell($0, now: now) }
        }
        if !earlier.isEmpty {
            GroupedHeader(String(localized: "t7.notif.earlier", table: "TodayV7"))
            GroupedRows(items: earlier, inset: NotificationsSheet.inset) { cell($0, now: now) }
        }
    }

    private func cell(_ row: AlertRow, now: Date) -> some View {
        Button {
            if !row.read { holder.markReadMany(ids: row.groupedIds) }
            if let destination = TasksV10.destination(for: row) {
                onNavigate(destination)
            }
        } label: {
            NotificationKindRow(row: row, now: now).padding(.horizontal, GroupedSizes.rowPaddingH)
        }
        .buttonStyle(.plain)
    }

    /// Separators start at the title: padding, the 40pt tile and its gap.
    private static let inset: CGFloat = GroupedSizes.rowPaddingH + 40 + 12

    static func label(_ filter: NotificationFilter, unread: Int) -> String {
        switch filter {
        case .all: String(localized: "t7.notif.filter.all", table: "TodayV7")
        case .unread: unread > 0
            ? String(format: String(localized: "t7.notif.filter.unread_count", table: "TodayV7"), unread)
            : String(localized: "t7.notif.filter.unread", table: "TodayV7")
        case .queue: String(localized: "t7.notif.filter.queue", table: "TodayV7")
        case .tasks: String(localized: "t7.notif.filter.tasks", table: "TodayV7")
        case .bookings: String(localized: "t7.notif.filter.bookings", table: "TodayV7")
        }
    }
}

/// Pending payments / unpaid bills sheet opened from `payment_due` / `collect_payment` notifications,
/// backed by `GET /queue/to-collect` with 1-tap `Collect` per patient.
struct UnpaidBillsSheet: View {
    let graph: AppGraph
    let clinic: ClinicContext
    @State private var paying: DeskPayTarget?
    @State private var refreshTick = 0
    @Environment(\.dismiss) private var dismiss
    @Environment(\.skTheme) private var theme

    private var canCollect: Bool { clinic.permissions.contains("payments.collect") }
    private var canSplit: Bool { clinic.permissions.contains("billing.read") && clinic.permissions.contains("billing.write") }

    var body: some View {
        NavigationStack {
            ScreenHost(make: { graph.toCollect(clinic: clinic, screen: $0) }, state: { $0.state }) { holder, state in
                ScrollView {
                    VStack(alignment: .leading, spacing: 10) {
                        content(holder: holder, state: state)
                    }
                    .padding(.horizontal, SkSpacing.l)
                    .padding(.vertical, SkSpacing.m)
                }
                .refreshable { holder.refresh() }
                .onChange(of: refreshTick) { holder.refresh() }
            }
            .navigationTitle(String(localized: "t7.notif.unpaid.title", table: "TodayV7"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }
                        .accessibilityLabel(a11("a11.close"))
                }
            }
            .sheet(item: $paying, onDismiss: { refreshTick += 1 }) { target in
                DeskPaymentSheet(graph: graph, clinic: clinic, target: target, refreshTick: refreshTick)
            }
        }
        .skGlassSheet(large: true)
    }

    @ViewBuilder private func content(holder: ToCollectHolder, state: ToCollectState) -> some View {
        let r = theme.roles
        switch onEnum(of: state) {
        case .loading:
            SkLoadingIndicator(String(localized: "v7.loading")).frame(maxWidth: .infinity).padding(.top, SkSpacing.xl)
        case .notAllowed:
            Text("today.not_allowed.message").font(.footnote).foregroundStyle(r.onSurfaceVariant.color)
        case .failed(let failed):
            Text(failed.error.message).font(.footnote).foregroundStyle(r.error.color)
            SkPillButton(String(localized: "try_again"), variant: .tonal) { holder.refresh() }
        case .loaded(let loaded):
            if loaded.patients.isEmpty {
                SkEmptyState(String(localized: "t7.notif.unpaid.title", table: "TodayV7"), message: String(localized: "t7.notif.unpaid.empty", table: "TodayV7"))
            } else {
                Text(
                    String(
                        format: String(localized: "t7.notif.unpaid.summary", table: "TodayV7"),
                        Int64(loaded.items.count),
                        ClinicFormat.rupees(paise: loaded.totalPaise)
                    )
                )
                .font(.footnote.weight(.semibold))
                .foregroundStyle(r.onSurfaceVariant.color)
                ForEach(loaded.patients, id: \.patientId) { patient in
                    patientRow(patient)
                }
            }
        }
    }

    private func patientRow(_ patient: ToCollectPatient) -> some View {
        let r = theme.roles
        let item = patient.bills[0]
        let count = Int(patient.billCount)
        let sub = count > 1
            ? String(format: dx("dx.earlier.bills_other"), count) + " · " + DeskV10Earlier.dayText(item.day)
            : dxf("dx.earlier.token", Int(item.tokenNumber)) + " · " + DeskV10Earlier.dayText(item.day)
        return HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(patient.patientNumber).v7Text(15, .bold).foregroundStyle(r.onSurface.color)
                Text(sub).v7Text(12.5).foregroundStyle(r.onSurfaceVariant.color)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Text(ClinicFormat.rupees(paise: patient.totalPaise)).v7Text(15, .bold).monospacedDigit().foregroundStyle(r.onSurface.color)
            if canCollect {
                SkPillButton(dx("dx.earlier.collect"), variant: .tonal) {
                    let whole = count > 1 && canSplit
                    paying = DeskPayTarget(patientId: item.patientId, name: item.patientNumber, invoiceId: whole ? nil : item.invoiceId)
                }
            }
        }
        .padding(.vertical, 12)
        .padding(.horizontal, 14)
        .background(r.card.color, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

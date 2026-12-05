import AarogyamShared
import SakalyaUI
import SwiftUI

/// The team list (`staff.manage`): who is in the clinic, their role and whether they are active.
/// Tapping a person opens (or finds) a direct chat with them when the role may chat.
struct TeamPage: View {
    let holder: TeamStateHolder
    let state: ListState
    let canChat: Bool
    let graph: AppGraph
    let clinic: ClinicContext
    @Binding var path: [MoreRoute]
    @State private var chattingWith = ""
    @State private var inviting = false
    @State private var pending: [PendingInviteRow] = []
    @State private var busy: String?
    @State private var cancelling: PendingInviteRow?
    @State private var toast: String?
    @Environment(\.skTheme) private var theme

    var body: some View {
        let r = theme.roles
        ScrollView {
            VStack(spacing: 3) {
                switch onEnum(of: state) {
                case .loading:
                    SkLoadingIndicator(CL("c.loading")).padding(SkSpacing.xxl)
                case .notAllowed:
                    if canChat { chatsRow.padding(.bottom, 9) }
                    SkEmptyState(CL("c.team.not_allowed.title"), message: CL("c.team.not_allowed.message"))
                case .failed(let failed):
                    SkEmptyState(CL("c.team.title"), message: failed.error.message, actionTitle: String(localized: "try_again"), action: holder.refresh)
                case .loaded(let loaded):
                    let rows = loaded.items.compactMap { $0 as? MemberRow }
                    if canChat { chatsRow.padding(.bottom, 9) }
                    ForEach(Array(rows.enumerated()), id: \.element.membershipId) { index, row in
                        Button {
                            guard canChat && !row.me else { return }
                            chattingWith = row.name
                            holder.message(membershipId: row.membershipId)
                        } label: {
                            MemberRowView(row: row, chat: canChat && !row.me, graph: graph, clinic: clinic)
                                .background(r.card.color, in: UnevenRoundedRectangle(cornerRadii: MoreSizes.listRadii(index, of: rows.count), style: .continuous))
                        }
                        .buttonStyle(.skPressable)
                    }
                    if !pending.isEmpty { pendingList }
                }
            }
            .padding(.horizontal, SkSpacing.l)
            .padding(.bottom, SkSpacing.xxl)
        }
        .background(r.background.color)
        .navigationTitle(CL("c.team.title"))
        .refreshable { holder.refresh() }
        .toolbar {
            if clinic.permissions.contains("staff.manage") {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(CL("c.team.invite")) { inviting = true }
                }
            }
        }
        .sheet(isPresented: $inviting, onDismiss: { holder.refresh() }) {
            InviteStaffSheet(graph: graph, clinic: clinic) { _ in inviting = false }
        }
        .skToast($toast)
        .confirmationDialog(
            CL("c.team.cancel_title"),
            isPresented: Binding(get: { cancelling != nil }, set: { if !$0 { cancelling = nil } }),
            titleVisibility: .visible, presenting: cancelling
        ) { row in
            Button(CL("c.team.cancel"), role: .destructive) { holder.cancel(id: row.id) }
            Button(CL("c.team.cancel_keep"), role: .cancel) {}
        } message: { _ in
            Text(CL("c.team.cancel_message"))
        }
        .task { for await rows in holder.pending { pending = rows } }
        .task { for await id in holder.busy { busy = id } }
        .task {
            for await notice in holder.notice {
                guard let notice else { continue }
                holder.consumeNotice()
                switch onEnum(of: notice) {
                case .resent(let resent): toast = String(format: CL("c.team.resent %@"), resent.email)
                case .cancelled: toast = CL("c.team.cancelled")
                case .failed(let failed): toast = failed.error.message
                }
            }
        }
        .task {
            for await opened in holder.opened {
                guard let id = opened else { continue }
                holder.consumeOpened()
                path.append(.thread(id: id, title: chattingWith.isEmpty ? CL("c.chat.direct") : chattingWith))
            }
        }
    }

    /// Invitations neither accepted nor expired: who, the role and until when.
    private var pendingList: some View {
        let r = theme.roles
        return VStack(alignment: .leading, spacing: 3) {
            Text(CL("c.team.pending")).v7Text(12.5, .bold).foregroundStyle(r.onSurfaceVariant.color)
                .padding(.top, SkSpacing.l).padding(.bottom, SkSpacing.xs)
            ForEach(Array(pending.enumerated()), id: \.element.id) { index, row in
                HStack(spacing: 10) {
                    SkAvatar(row.name ?? row.email ?? "?", tone: .neutral, size: 38, shape: .rounded)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(row.name ?? row.email ?? CL("c.team.pending_no_email")).font(.system(size: 13.5, weight: .bold)).foregroundStyle(r.onSurface.color)
                        Text(pendingSubtitle(row)).font(.system(size: 11.5)).foregroundStyle(r.onSurfaceVariant.color)
                    }
                    .accessibilityElement(children: .combine)
                    Spacer(minLength: 0)
                    if row.manageable { inviteMenu(row) }
                }
                .padding(.vertical, 9).padding(.horizontal, 11)
                .background(r.card.color, in: UnevenRoundedRectangle(cornerRadii: MoreSizes.listRadii(index, of: pending.count), style: .continuous))
                .accessibilityElement(children: .contain)
            }
        }
    }

    /// Resend or cancel; only an owner acts on an owner's invitation, so the row comes marked.
    private func inviteMenu(_ row: PendingInviteRow) -> some View {
        Menu {
            Button(CL("c.team.resend")) { holder.resend(id: row.id) }
            Button(CL("c.team.cancel"), role: .destructive) { cancelling = row }
        } label: {
            V7Icon(name: "more", size: 20, tint: theme.roles.onSurfaceVariant.color)
                .frame(width: 40, height: 40)
                .contentShape(Rectangle())
        }
        .disabled(busy != nil)
        .accessibilityLabel(CL("c.team.invite_actions"))
    }

    private func pendingSubtitle(_ row: PendingInviteRow) -> String {
        guard let until = row.expires else { return row.roleName }
        return String(format: CL("c.team.pending_until %@ %@"), row.roleName, ClinicFormat.date(iso: until.date.isoText))
    }

    private var chatsRow: some View {
        Button { path.append(.chats) } label: {
            HStack(spacing: 10) {
                V7Icon(name: "msg", size: 19, tint: theme.roles.onPrimaryContainer.color)
                    .frame(width: 38, height: 38)
                    .background(theme.roles.primaryContainer.color, in: RoundedRectangle(cornerRadius: 13, style: .continuous))
                Text("c.chat.open", tableName: "ClinicalV7").font(.system(size: 13.5, weight: .bold)).foregroundStyle(theme.roles.onSurface.color)
                Spacer(minLength: 0)
                V7Icon(name: "chev", size: 18, tint: theme.roles.onSurfaceVariant.color)
            }
            .padding(.vertical, 9).padding(.horizontal, 11)
            .background(theme.roles.card.color, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        }
        .buttonStyle(.skPressable)
    }
}

private struct MemberRowView: View {
    let row: MemberRow
    let chat: Bool
    let graph: AppGraph
    let clinic: ClinicContext
    @State private var photo: UIImage?
    @Environment(\.skTheme) private var theme

    var body: some View {
        let r = theme.roles
        HStack(spacing: 10) {
            avatar
            VStack(alignment: .leading, spacing: 1) {
                Text(row.name).font(.system(size: 13.5, weight: .bold)).foregroundStyle(r.onSurface.color)
                Text(row.roleName).font(.system(size: 11.5)).foregroundStyle(r.onSurfaceVariant.color)
            }
            Spacer(minLength: 6)
            if row.me { SkChip(CL("c.team.you"), tone: .brand) } else if !row.active { SkChip(CL("c.team.inactive"), tone: .neutral) }
            if chat { V7Icon(name: "msg", size: 18, tint: r.onSurfaceVariant.color) }
        }
        .padding(.vertical, 9).padding(.horizontal, 11)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .task(id: row.avatar?.photoUrl?.components(separatedBy: "?").first) {
            guard row.avatar?.preset.flatMap({ AvatarArt.shared.all[$0] }) == nil,
                  let bytes = try? await graph.avatars.photoOf(api: clinic.api, avatar: row.avatar) else { return }
            photo = UIImage(data: bytes.data)
        }
    }

    /// Their illustration or photo (BK-10); initials when they have none.
    @ViewBuilder private var avatar: some View {
        let r = theme.roles
        if let piece = row.avatar?.preset.flatMap({ AvatarArt.shared.all[$0] }) {
            SkAvatarFrame(shape: .rounded, size: 38, background: r.primaryContainer.color) { ArtView(piece: piece) }
        } else if let photo {
            SkAvatarFrame(shape: .rounded, size: 38, background: r.primaryContainer.color) {
                Image(uiImage: photo).resizable().scaledToFill()
            }
        } else {
            SkAvatar(row.name, tone: row.active ? .brand : .neutral, size: 38, shape: .rounded)
        }
    }
}

/// The Messages page: booking reminders and escalations from the clinic's inbox, with the way
/// into team chat on top.
struct InboxPage: View {
    let holder: InboxStateHolder
    let state: ListState
    let canChat: Bool
    @Binding var path: [MoreRoute]
    @Environment(\.skTheme) private var theme

    var body: some View {
        let r = theme.roles
        ScrollView {
            VStack(spacing: 3) {
                if canChat {
                    Button { path.append(.chats) } label: {
                        HStack(spacing: 10) {
                            V7Icon(name: "team", size: 19, tint: r.onPrimaryContainer.color).frame(width: 38, height: 38)
                                .background(r.primaryContainer.color, in: RoundedRectangle(cornerRadius: 13, style: .continuous))
                            Text("c.chat.open", tableName: "ClinicalV7").font(.system(size: 13.5, weight: .bold)).foregroundStyle(r.onSurface.color)
                            Spacer(minLength: 0)
                            V7Icon(name: "chev", size: 18, tint: r.onSurfaceVariant.color)
                        }
                        .padding(.vertical, 9).padding(.horizontal, 11)
                        .background(r.card.color, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                    }
                    .buttonStyle(.skPressable).padding(.bottom, 9)
                }
                switch onEnum(of: state) {
                case .loading:
                    SkLoadingIndicator(CL("c.loading")).padding(SkSpacing.xxl)
                case .notAllowed:
                    SkEmptyState(CL("c.inbox.not_allowed.title"), message: CL("c.inbox.not_allowed.message"))
                case .failed(let failed):
                    SkEmptyState(CL("c.inbox.title"), message: failed.error.message, actionTitle: String(localized: "try_again"), action: holder.refresh)
                case .loaded(let loaded):
                    let rows = loaded.items.compactMap { $0 as? AlertRow }
                    if rows.isEmpty { SkEmptyState(CL("c.inbox.empty.title"), message: CL("c.inbox.empty.message")) }
                    ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                        alert(row).background(r.card.color, in: UnevenRoundedRectangle(cornerRadii: MoreSizes.listRadii(index, of: rows.count), style: .continuous))
                    }
                }
            }
            .padding(.horizontal, SkSpacing.l)
            .padding(.bottom, SkSpacing.xxl)
        }
        .background(r.background.color)
        .navigationTitle(CL("c.inbox.title"))
        .refreshable { holder.refresh() }
    }

    private func alert(_ row: AlertRow) -> some View {
        let r = theme.roles
        return HStack(spacing: 10) {
            V7Icon(name: "msg", size: 19, tint: r.onSurfaceVariant.color)
            VStack(alignment: .leading, spacing: 1) {
                Text(ClinicalFormat.keyText(row.kind)).font(.system(size: 13.5, weight: .bold)).foregroundStyle(r.onSurface.color)
                Text(ClinicalFormat.chatTime(row.at)).font(.system(size: 11.5)).foregroundStyle(r.onSurfaceVariant.color)
            }
            Spacer(minLength: 6)
            if !row.read { SkChip(CL("c.inbox.new"), tone: .warning) }
        }
        .padding(.vertical, 9).padding(.horizontal, 11)
        .accessibilityElement(children: .combine)
    }
}

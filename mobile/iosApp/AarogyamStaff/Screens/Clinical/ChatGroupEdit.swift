import AarogyamShared
import SakalyaUI
import SwiftUI

/// The conversation's menu: Chat settings (mute, members, leave) for everyone, and for a group admin or
/// settings.manage also rename, archive or bring back; with its failure alert.
struct ChatGroupEdit: ViewModifier {
    let holder: ChatThreadStateHolder
    let state: ThreadState
    let makeSettings: (ScreenScope) -> ChatSettingsStateHolder
    let onLeft: () -> Void
    @State private var settings = false
    @State private var renaming = false
    @State private var draft = ""

    func body(content: Content) -> some View {
        content
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                        Menu {
                            Button { settings = true } label: { Label(c11("c12.settings"), systemImage: "gearshape") }
                            if state.canEdit {
                                Button { draft = state.title ?? ""; renaming = true } label: {
                                    Label(c11("c11.group.rename"), systemImage: "pencil")
                                }
                                Button { holder.setArchived(on: !state.archived) } label: {
                                    Label(c11(state.archived ? "c11.group.unarchive" : "c11.group.archive"),
                                          systemImage: state.archived ? "tray.and.arrow.up" : "archivebox")
                                }
                            }
                        } label: {
                            Image(systemName: "ellipsis.circle")
                        }
                        .disabled(state.saving)
                        .accessibilityLabel(c11("c11.group.menu"))
                }
            }
            .sheet(isPresented: $settings) { ChatSettingsSheet(make: makeSettings, onLeft: onLeft) }
            .alert(c11("c11.group.rename"), isPresented: $renaming) {
                TextField(c11("c11.group.name"), text: $draft)
                Button(c11("c11.group.save")) { holder.rename(title: draft) }
                Button(c11("c11.group.cancel"), role: .cancel) {}
            }
            .alert(c11("c11.group.failed"), isPresented: Binding(get: { state.editError != nil }, set: { if !$0 { holder.dismissEditError() } })) {
                Button(c11("c11.ok"), role: .cancel) {}
            } message: {
                Text(state.editError?.message ?? "")
            }
    }
}

/// In place of the composer in an archived group.
struct ChatArchivedBar: View {
    @Environment(\.skTheme) private var theme

    var body: some View {
        let r = theme.roles
        Label(c11("c11.group.archived_bar"), systemImage: "archivebox")
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(r.onSurfaceVariant.color)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 14)
            .background(r.card.color)
    }
}

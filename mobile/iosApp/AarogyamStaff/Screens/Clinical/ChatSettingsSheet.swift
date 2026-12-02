import AarogyamShared
import SakalyaUI
import SwiftUI

/// A conversation's settings: Mute for oneself, the members (a group admin adds and removes them) and Leave group.
/// Leaving closes the conversation through `onLeft`.
struct ChatSettingsSheet: View {
    let make: (ScreenScope) -> ChatSettingsStateHolder
    let onLeft: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScreenHost(make: make, state: { $0.state }) { holder, state in
                ChatSettingsForm(holder: holder, state: state, onLeft: { dismiss(); onLeft() })
            }
            .navigationTitle(c11("c12.settings"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button(c11("c11.ok")) { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }
}

private struct ChatSettingsForm: View {
    let holder: ChatSettingsStateHolder
    let state: ChatSettingsState
    let onLeft: () -> Void
    @State private var adding = false
    @State private var leaving = false

    var body: some View {
        Form {
            Toggle(c11("c12.mute"), isOn: Binding(get: { state.muted }, set: { holder.setMuted(on: $0) }))
                .disabled(state.busy || state.loading)
            Section(c11("c12.members")) {
                ForEach(state.members, id: \.membershipId) { member in
                    HStack {
                        Text(([member.name] + (member.me ? [c11("c12.you")] : []) + (member.admin ? [c11("c12.admin")] : [])).joined(separator: " · "))
                        Spacer()
                        if state.admin && !member.me {
                            Button(c11("c12.remove"), role: .destructive) { holder.remove(membershipId: member.membershipId) }
                                .disabled(state.busy)
                        }
                    }
                }
                if state.admin {
                    if adding {
                        if state.candidates.isEmpty { Text(c11("c12.add_none")).foregroundStyle(.secondary) }
                        ForEach(state.candidates, id: \.membershipId) { person in
                            Button { holder.add(membershipIds: [person.membershipId]) } label: { Label(person.name, systemImage: "plus") }
                                .disabled(state.busy)
                        }
                    } else {
                        Button { adding = true } label: { Label(c11("c12.add"), systemImage: "person.badge.plus") }
                    }
                }
            }
            if state.group {
                Section {
                    Button(c11("c12.leave"), role: .destructive) { leaving = true }.disabled(state.busy)
                }
            }
        }
        .onChange(of: state.left) { _, left in if left { onLeft() } }
        .confirmationDialog(c11("c12.leave"), isPresented: $leaving, titleVisibility: .visible) {
            Button(c11("c12.leave"), role: .destructive) { holder.leave() }
            Button(c11("c11.group.cancel"), role: .cancel) {}
        } message: {
            Text(c11("c12.leave_confirm"))
        }
        .alert(c11("c12.failed"), isPresented: Binding(get: { state.error != nil }, set: { if !$0 { holder.dismissError() } })) {
            Button(c11("c11.ok"), role: .cancel) {}
        } message: {
            Text(state.error?.message ?? "")
        }
    }
}

import AarogyamShared
import PhotosUI
import SakalyaUI
import SwiftUI

/// The message box: a paperclip for a photo, the text, send, and (with `chat.notice`) a "Post as notice" switch.
struct ChatComposer: View {
    let holder: ChatThreadStateHolder
    let state: ThreadState
    @State private var choosing = false
    @State private var camera = false
    @State private var pickingLibrary = false
    @State private var library: PhotosPickerItem?
    @State private var unreadable = false
    @Environment(\.skTheme) private var theme

    var body: some View {
        let r = theme.roles
        let editing = state.editing
        let activeText = editing != nil ? state.editDraft : state.draft
        let empty = activeText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let disabled = empty || state.draftProblem != nil || (editing != nil && state.editSaving)
        VStack(alignment: .leading, spacing: 6) {
            if let editing {
                banner(label: c11("c13.editing"), preview: editing.body) { holder.cancelEdit() }
            } else if let replyingTo = state.replyingTo {
                let author = replyingTo.mine ? c11("c12.you") : (replyingTo.author ?? c11("c11.file.a11y"))
                let label = String(format: c11("c13.replying_to"), author)
                banner(label: label, preview: replyingTo.body ?? c11("c11.file.a11y")) { holder.cancelReply() }
            }
            if let problem = state.draftProblem {
                Text(problem.message).font(.system(size: 12)).foregroundStyle(r.error.color)
            }
            if let editError = state.editMessageError {
                Text(editError.message).font(.system(size: 12)).foregroundStyle(r.error.color)
            }
            if editing == nil && state.canNotice {
                Toggle(isOn: Binding(get: { state.notice }, set: { holder.setNotice(on: $0) })) {
                    Label(c11("c11.notice.toggle"), systemImage: "megaphone.fill").font(.system(size: 13, weight: .semibold))
                }
                .toggleStyle(.switch).tint(r.primary.color).frame(minHeight: SkSpacing.minTouchTarget)
            }
            HStack(alignment: .bottom, spacing: SkSpacing.sm) {
                if editing == nil {
                    Button { choosing = true } label: {
                        Image(systemName: "paperclip").font(.system(size: 18, weight: .semibold)).foregroundStyle(r.onSurfaceVariant.color).frame(width: 44, height: 44)
                    }
                    .accessibilityLabel(c11("c11.attach"))
                }
                TextField(
                    CL("c.chat.compose"),
                    text: Binding(
                        get: { editing != nil ? state.editDraft : state.draft },
                        set: { if editing != nil { holder.setEditDraft(text: $0) } else { holder.setDraft(text: $0) } }
                    ),
                    axis: .vertical
                )
                    .font(.system(size: 15)).lineLimit(1...5)
                    .padding(.horizontal, 14).padding(.vertical, 11)
                    .background(r.surface3.color, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                Button {
                    if editing != nil { holder.saveEdit() } else { holder.send() }
                } label: {
                    Image(systemName: editing != nil ? "checkmark" : "arrow.up").font(.system(size: 17, weight: .bold))
                        .foregroundStyle(r.onPrimary.color).frame(width: 44, height: 44)
                        .background((disabled ? r.surface3 : r.primary).color, in: Circle())
                }
                .disabled(disabled)
                .accessibilityLabel(editing != nil ? c11("c11.group.save") : CL("c.chat.send"))
            }
        }
        .padding(.horizontal, SkSpacing.l).padding(.vertical, SkSpacing.sm)
        .background(r.background.color)
        .confirmationDialog(c11("c11.attach"), isPresented: $choosing) {
            if CameraPicker.isAvailable { Button(c11("c11.photo.camera")) { camera = true } }
            Button(c11("c11.photo.library")) { pickingLibrary = true }
        }
        .photosPicker(isPresented: $pickingLibrary, selection: $library, matching: .images)
        .sheet(isPresented: $camera) { CameraPicker { send($0) }.ignoresSafeArea() }
        .onChange(of: library) { _, item in
            guard let item else { return }
            Task {
                if let data = try? await item.loadTransferable(type: Data.self) { send(data) } else { unreadable = true }
                library = nil
            }
        }
        .alert(c11("c11.photo.refused"), isPresented: Binding(get: { state.refused }, set: { if !$0 { holder.dismissRefused() } })) {
            Button(c11("c11.ok"), role: .cancel) {}
        }
        .alert(c11("c11.photo.unreadable"), isPresented: $unreadable) {
            Button(c11("c11.ok"), role: .cancel) {}
        }
    }

    private func banner(label: String, preview: String?, onCancel: @escaping () -> Void) -> some View {
        let r = theme.roles
        return HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 1) {
                Text(label).font(.system(size: 12, weight: .bold)).foregroundStyle(r.primary.color).lineLimit(1)
                if let preview, !preview.isEmpty {
                    Text(preview).font(.system(size: 12)).foregroundStyle(r.onSurfaceVariant.color).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            Button(c11("c11.group.cancel"), action: onCancel).font(.system(size: 13, weight: .semibold))
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(r.surface3.color, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    /// Shrinks the photo on the phone (upright, no location data), then hands it to the thread.
    private func send(_ data: Data) {
        guard let jpeg = PhotoPrep.jpeg(from: data) else { unreadable = true; return }
        holder.sendPhoto(jpeg: jpeg.kotlinBytes)
    }
}

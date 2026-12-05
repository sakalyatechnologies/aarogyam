package com.aarogyam.staff.team

import com.aarogyam.staff.ScreenError
import com.aarogyam.staff.api.chatAttachmentLink
import com.aarogyam.staff.api.conversation
import com.aarogyam.staff.api.deleteChatMessage
import com.aarogyam.staff.api.editChatMessage
import com.aarogyam.staff.api.editConversation
import com.aarogyam.staff.api.markRead
import com.aarogyam.staff.api.messages
import com.aarogyam.staff.api.model.EditChatMessageBody
import com.aarogyam.staff.api.model.EditGroup
import com.aarogyam.staff.api.model.NewChatMessageBody
import com.aarogyam.staff.api.postChatAttachment
import com.aarogyam.staff.api.postMessage
import com.aarogyam.staff.clinic.ClinicContext
import com.aarogyam.staff.richtext.RichText
import com.aarogyam.staff.richtext.RichTextProblem
import com.sakalya.mobile.core.IdempotencyKey
import com.sakalya.mobile.core.Logger
import com.sakalya.mobile.core.Outcome
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * One message bubble. [pending] while it is on its way; [failed] when the send did not go through.
 * A [notice] is pinned in its conversation; an [attachment] is the file it carries.
 */
data class MessageView(
    val id: String,
    val clientId: String,
    val mine: Boolean,
    val author: String?,
    val body: String?,
    val at: String,
    val deleted: Boolean,
    val pending: Boolean = false,
    val failed: Boolean = false,
    val notice: Boolean = false,
    val attachment: AttachmentView? = null,
    val editedAt: String? = null,
    val replyTo: ReplyPreviewView? = null,
) {
    val edited: Boolean get() = editedAt != null
}

data class ThreadState(
    val loading: Boolean = true,
    val messages: List<MessageView> = emptyList(),
    val draft: String = "",
    val error: ScreenError? = null,
    /** The newest notice, shown as a banner above the messages. */
    val pinned: MessageView? = null,
    /** The clinic-wide "Everyone" channel. */
    val channel: Boolean = false,
    /** Whether add, remove and leave are offered: false for direct chats and the channel. */
    val canManageMembers: Boolean = false,
    /** The group's title (null for direct chats and before the conversation loads). */
    val title: String? = null,
    /** The group is archived: read-only, out of the default list. */
    val archived: Boolean = false,
    /** Rename and archive are offered: a group, and the caller is its admin or holds settings.manage. */
    val canEdit: Boolean = false,
    /** A rename or archive is being saved. */
    val saving: Boolean = false,
    /** The last rename or archive failed. */
    val editError: ScreenError? = null,
    /** The caller holds `chat.notice`, so the composer offers "Post as notice". */
    val canNotice: Boolean = false,
    /** The toggle: the next text message is posted as a notice. */
    val notice: Boolean = false,
    /** A photo was not sent because it is over [ChatLimits.MAX_FILE_BYTES]. */
    val refused: Boolean = false,
    /** A file link is being fetched. */
    val opening: Boolean = false,
    /** The link to show or open now; clear it with [ChatThreadStateHolder.closeLink]. */
    val link: AttachmentLink? = null,
    /** The link could not be fetched. */
    val linkFailed: Boolean = false,
    /** Thumbnail links of image attachments by file id (fetched by [ChatThreadStateHolder.requestThumb]); never logged. */
    val thumbs: Map<String, String> = emptyMap(),
    /** The message the next sent message or photo replies to. */
    val replyingTo: MessageView? = null,
    /** One of the caller's own messages currently open for editing. */
    val editing: MessageView? = null,
    /** Text being edited for [editing]. */
    val editDraft: String = "",
    /** An inline message edit is being saved. */
    val editSaving: Boolean = false,
    /** The last inline message edit failed. */
    val editMessageError: ScreenError? = null,
) {
    /** Why the API would refuse the active draft (or edit draft), or null when within the safe Markdown subset. */
    val draftProblem: RichTextProblem? get() = RichText.problem(if (editing != null) editDraft else draft)
}

object ChatLimits {
    const val MAX_FILE_BYTES = 5 * 1024 * 1024
}

/**
 * One conversation: the latest page, then polling with `after` the newest id. A sent message shows
 * at once; its client id makes a resend safe, so a failed one can be retried with [retry].
 */
class ChatThreadStateHolder(
    private val clinic: ClinicContext,
    private val conversationId: String,
    private val scope: CoroutineScope,
    private val log: Logger = Logger("aarogyam.chat"),
) {
    private val me = clinic.session.membership.id
    private val mutableState =
        MutableStateFlow(ThreadState(canNotice = "chat.notice" in clinic.permissions))
    val state: StateFlow<ThreadState> = mutableState.asStateFlow()

    /** The JPEG of each photo bubble that has not been sent yet, by client id, for a retry. */
    private val photos = mutableMapOf<String, ByteArray>()
    private val deleting = mutableSetOf<String>()
    private val thumbsAsked = mutableSetOf<String>()
    private val thumbRenewals = mutableMapOf<String, Int>()

    internal fun hasPendingPhoto(clientId: String): Boolean = clientId in photos

    init {
        scope.launch { load(after = null) }
        scope.launch { loadConversation() }
    }

    /** Fetches messages newer than the last one shown (the screen calls this on its poll). */
    fun poll() {
        val newest =
            mutableState.value.messages
                .lastOrNull { !it.pending && !it.failed }
                ?.id
        scope.launch { load(after = newest) }
    }

    fun setDraft(text: String) = mutableState.update { it.copy(draft = text.take(MAX_BODY)) }

    /** The "Post as notice" toggle; ignored without `chat.notice`. */
    fun setNotice(on: Boolean) = mutableState.update { it.copy(notice = on && it.canNotice) }

    /** Marks a sent message in this thread as the parent for the next reply. */
    fun startReply(messageId: String) {
        val target =
            mutableState.value.messages.firstOrNull {
                it.id == messageId && !it.deleted && !it.pending && !it.failed
            } ?: return
        if (mutableState.value.archived) return
        mutableState.update {
            it.copy(replyingTo = target, editing = null, editDraft = "", editMessageError = null)
        }
    }

    fun cancelReply() = mutableState.update { it.copy(replyingTo = null) }

    /** Opens one of the caller's own sent text messages for inline editing. */
    fun startEdit(messageId: String) {
        val target =
            mutableState.value.messages.firstOrNull {
                it.id == messageId && it.mine && !it.deleted && !it.pending && !it.failed && !it.body.isNullOrEmpty()
            } ?: return
        if (mutableState.value.archived) return
        mutableState.update {
            it.copy(
                editing = target,
                editDraft = target.body.orEmpty(),
                editMessageError = null,
                replyingTo = null,
            )
        }
    }

    fun setEditDraft(text: String) =
        mutableState.update { it.copy(editDraft = text.take(MAX_BODY), editMessageError = null) }

    fun cancelEdit() = mutableState.update { it.copy(editing = null, editDraft = "", editMessageError = null) }

    /** Saves the current inline edit (`PATCH /conversations/{id}/messages/{message_id}`). */
    fun saveEdit() {
        val s = mutableState.value
        val target = s.editing ?: return
        if (s.archived || s.editSaving) return
        val clean = s.editDraft.trim()
        if (clean.isEmpty() || RichText.problem(clean) != null) return
        if (clean == target.body) {
            cancelEdit()
            return
        }
        mutableState.update { it.copy(editSaving = true, editMessageError = null) }
        scope.launch {
            when (
                val answer =
                    clinic.api.editChatMessage(
                        conversationId,
                        target.id,
                        EditChatMessageBody(body = clean),
                    )
            ) {
                is Outcome.Success -> {
                    val view = answer.value.toView(me)
                    mutableState.update { state ->
                        state.copy(
                            messages =
                                state.messages.map {
                                    if (it.id == view.id ||
                                        it.clientId == view.clientId
                                    ) {
                                        view
                                    } else {
                                        it
                                    }
                                },
                            pinned = if (state.pinned?.id == view.id) view else state.pinned,
                            editing = null,
                            editDraft = "",
                            editSaving = false,
                            editMessageError = null,
                        )
                    }
                }

                is Outcome.Failure -> {
                    log.warn("chat.message_edit_failed") {
                        id("conversation", conversationId)
                        code("error", answer.error.code.value)
                    }
                    mutableState.update {
                        it.copy(editSaving = false, editMessageError = ScreenError.of(answer.error))
                    }
                }
            }
        }
    }

    fun send() {
        val s = mutableState.value
        val text = s.draft.trim()
        if (text.isEmpty() || s.archived || RichText.problem(text) != null) return
        val clientId = IdempotencyKey.generate().toString()
        val bubble =
            MessageView(
                "local-$clientId",
                clientId,
                true,
                null,
                text,
                "",
                deleted = false,
                pending = true,
                notice = s.notice && s.canNotice,
                replyTo = s.replyingTo?.toReplyPreview(),
            )
        mutableState.update {
            it.copy(draft = "", notice = false, replyingTo = null, messages = it.messages + bubble)
        }
        post(bubble)
    }

    /** Sends [jpeg] (already resized on the phone) as a photo message, the draft text as its caption; it shows at once as sending. */
    fun sendPhoto(jpeg: ByteArray) {
        val s = mutableState.value
        if (jpeg.isEmpty() || s.archived) return
        if (jpeg.size > ChatLimits.MAX_FILE_BYTES) {
            mutableState.update { it.copy(refused = true) }
            return
        }
        val caption =
            s.draft
                .trim()
                .ifEmpty { null }
        if (caption != null && RichText.problem(caption) != null) return
        val clientId = IdempotencyKey.generate().toString()
        val bubble =
            MessageView(
                "local-$clientId",
                clientId,
                true,
                null,
                caption,
                "",
                deleted = false,
                pending = true,
                attachment = AttachmentView("", true, null, jpeg.size.toLong()),
                replyTo = s.replyingTo?.toReplyPreview(),
            )
        photos[clientId] = jpeg
        mutableState.update { it.copy(draft = "", replyingTo = null, messages = it.messages + bubble) }
        post(bubble)
    }

    fun dismissRefused() = mutableState.update { it.copy(refused = false) }

    fun retry(clientId: String) {
        val bubble = mutableState.value.messages.firstOrNull { it.clientId == clientId && it.failed } ?: return
        replace(bubble.copy(failed = false, pending = true))
        post(bubble)
    }

    /** Gets a five-minute link for the file of [attachmentId]; the screen shows or opens [ThreadState.link]. */
    fun openAttachment(attachmentId: String) {
        if (attachmentId.isEmpty() || mutableState.value.opening) return
        val s = mutableState.value
        val known =
            (s.messages + listOfNotNull(s.pinned)).firstNotNullOfOrNull { m ->
                m.attachment?.takeIf {
                    it.id ==
                        attachmentId
                }
            }
        mutableState.update { it.copy(opening = true, linkFailed = false) }
        scope.launch {
            when (val answer = clinic.api.chatAttachmentLink(attachmentId)) {
                is Outcome.Success -> {
                    val url = absolute(answer.value.url)
                    mutableState.update {
                        it.copy(opening = false, link = AttachmentLink(url, known?.image ?: false, known?.fileName))
                    }
                }

                is Outcome.Failure -> {
                    log.warn("chat.link_failed") {
                        id("conversation", conversationId)
                        code("error", answer.error.code.value)
                    }
                    mutableState.update { it.copy(opening = false, linkFailed = true) }
                }
            }
        }
    }

    /** Fetches the thumbnail link of an image file once; the screen reads it from [ThreadState.thumbs]. */
    fun requestThumb(attachmentId: String) {
        if (attachmentId.isEmpty() || attachmentId in mutableState.value.thumbs ||
            !thumbsAsked.add(attachmentId)
        ) {
            return
        }
        scope.launch {
            when (val answer = clinic.api.chatAttachmentLink(attachmentId)) {
                is Outcome.Success -> {
                    val url = absolute(answer.value.url)
                    mutableState.update { it.copy(thumbs = it.thumbs + (attachmentId to url)) }
                }

                is Outcome.Failure -> {
                    thumbsAsked.remove(attachmentId)
                    log.warn("chat.thumb_failed") { code("error", answer.error.code.value) }
                }
            }
        }
    }

    /**
     * The screen could not load [attachmentId]'s thumbnail from its link: links last five minutes, so
     * drop it and fetch a new one, at most [MAX_THUMB_RENEWALS] times per file.
     */
    fun thumbFailed(attachmentId: String) {
        val renewals = thumbRenewals[attachmentId] ?: 0
        if (attachmentId !in mutableState.value.thumbs || renewals >= MAX_THUMB_RENEWALS) return
        thumbRenewals[attachmentId] = renewals + 1
        thumbsAsked.remove(attachmentId)
        mutableState.update { it.copy(thumbs = it.thumbs - attachmentId) }
        requestThumb(attachmentId)
    }

    private fun absolute(path: String) = if (path.startsWith("/")) clinic.api.origin + path else path

    fun closeLink() = mutableState.update { it.copy(link = null, linkFailed = false) }

    private fun post(bubble: MessageView) {
        scope.launch {
            val jpeg = photos[bubble.clientId]
            val answer =
                if (jpeg != null) {
                    clinic.api.postChatAttachment(
                        conversationId,
                        bubble.clientId,
                        jpeg,
                        bubble.body,
                        replyToId = bubble.replyTo?.id,
                    )
                } else {
                    clinic.api.postMessage(
                        conversationId,
                        NewChatMessageBody(
                            clientId = bubble.clientId,
                            body = bubble.body.orEmpty(),
                            isNotice = bubble.notice.takeIf { it },
                            replyToId = bubble.replyTo?.id,
                        ),
                    )
                }
            when (answer) {
                is Outcome.Success -> {
                    photos.remove(bubble.clientId)
                    val view = answer.value.toView(me)
                    replace(view)
                    if (view.notice) mutableState.update { it.copy(pinned = view) }
                }

                is Outcome.Failure -> {
                    log.warn("chat.send_failed") {
                        id("conversation", conversationId)
                        code("error", answer.error.code.value)
                    }
                    replace(bubble.copy(pending = false, failed = true))
                }
            }
        }
    }

    /** Renames the group: 1 to 80 characters on one line, trimmed; anything else is ignored. */
    fun rename(title: String) {
        val clean = title.trim()
        if (clean.isEmpty() || clean.length > MAX_TITLE || '\n' in clean || clean == mutableState.value.title) return
        edit(EditGroup(title = clean)) { it.copy(title = clean) }
    }

    /** Archives the group ([on]) or brings it back. */
    fun setArchived(on: Boolean) {
        if (on == mutableState.value.archived) return
        edit(EditGroup(archived = on)) { it.copy(archived = on) }
    }

    fun dismissEditError() = mutableState.update { it.copy(editError = null) }

    private fun edit(
        body: EditGroup,
        saved: (ThreadState) -> ThreadState,
    ) {
        val s = mutableState.value
        if (!s.canEdit || s.saving) return
        mutableState.update { it.copy(saving = true, editError = null) }
        scope.launch {
            when (val answer = clinic.api.editConversation(conversationId, body)) {
                is Outcome.Success -> {
                    mutableState.update { saved(it).copy(saving = false) }
                }

                is Outcome.Failure -> {
                    log.warn("chat.edit_failed") {
                        id("conversation", conversationId)
                        code("error", answer.error.code.value)
                    }
                    mutableState.update { it.copy(saving = false, editError = ScreenError.of(answer.error)) }
                }
            }
        }
    }

    private suspend fun loadConversation() {
        when (val answer = clinic.api.conversation(conversationId)) {
            is Outcome.Success -> {
                val group = answer.value.kind == ChatKind.GROUP
                val admin = answer.value.members.any { it.membershipId == me && it.role == ADMIN }
                mutableState.update {
                    it.copy(
                        pinned = answer.value.pinnedNotice?.toView(me),
                        channel = answer.value.kind == ChatKind.CHANNEL,
                        canManageMembers = group,
                        title = answer.value.title,
                        archived = answer.value.archivedAt != null,
                        canEdit = group && (admin || SETTINGS_MANAGE in clinic.permissions),
                    )
                }
            }

            is Outcome.Failure -> {
                log.warn("chat.conversation_failed") {
                    id("conversation", conversationId)
                    code("error", answer.error.code.value)
                }
            }
        }
    }

    private suspend fun load(after: String?) {
        when (val answer = clinic.api.messages(conversationId, after = after)) {
            is Outcome.Success -> {
                val fresh =
                    answer.value.items
                        .map { it.toView(me) }
                        .sortedBy { it.at }
                var newNotice = false
                mutableState.update { s ->
                    val known = s.messages.map { it.clientId }.toSet()
                    newNotice = fresh.any { it.notice && it.clientId !in known }
                    val merged = (
                        s.messages.map { m -> fresh.firstOrNull { it.clientId == m.clientId } ?: m } +
                            fresh.filter { it.clientId !in known }
                    )
                    val pinnedDeleted = s.pinned?.let { pin -> fresh.any { it.id == pin.id && it.deleted } } == true
                    s.copy(
                        loading = false,
                        messages = merged,
                        pinned = if (pinnedDeleted) null else s.pinned,
                        error = null,
                    )
                }
                fresh.forEach { m -> photos.remove(m.clientId) }
                if (newNotice) loadConversation()
                fresh.lastOrNull()?.let { clinic.api.markRead(conversationId, it.id) }
            }

            is Outcome.Failure -> {
                log.warn("chat.load_failed") {
                    id("conversation", conversationId)
                    code("error", answer.error.code.value)
                }
                mutableState.update { it.copy(loading = false, error = ScreenError.of(answer.error)) }
            }
        }
    }

    /** Deletes one of the caller's own sent messages; members then see it as deleted. */
    fun delete(messageId: String) {
        if (mutableState.value.archived) return
        val message =
            mutableState.value.messages.firstOrNull {
                it.id == messageId && it.mine && !it.deleted &&
                    !it.pending && !it.failed
            }
        if (message == null || !deleting.add(messageId)) return
        scope.launch {
            try {
                when (val answer = clinic.api.deleteChatMessage(conversationId, messageId)) {
                    is Outcome.Success -> {
                        val deleted = message.copy(deleted = true, body = null, attachment = null)
                        mutableState.update { s ->
                            s.copy(
                                messages =
                                    s.messages.map { m ->
                                        when {
                                            m.clientId == deleted.clientId -> {
                                                deleted
                                            }

                                            m.replyTo?.id == messageId -> {
                                                m.copy(replyTo = m.replyTo.copy(deleted = true, snippet = null))
                                            }

                                            else -> {
                                                m
                                            }
                                        }
                                    },
                                pinned = if (s.pinned?.id == messageId) null else s.pinned,
                                replyingTo = if (s.replyingTo?.id == messageId) null else s.replyingTo,
                                editing = if (s.editing?.id == messageId) null else s.editing,
                                editDraft = if (s.editing?.id == messageId) "" else s.editDraft,
                            )
                        }
                    }

                    is Outcome.Failure -> {
                        log.warn("chat.delete_failed") {
                            id("conversation", conversationId)
                            code("error", answer.error.code.value)
                        }
                        mutableState.update { it.copy(error = ScreenError.of(answer.error)) }
                    }
                }
            } finally {
                deleting.remove(messageId)
            }
        }
    }

    private fun replace(view: MessageView) =
        mutableState.update { s ->
            s.copy(messages = s.messages.map { if (it.clientId == view.clientId) view else it })
        }

    private fun MessageView.toReplyPreview(): ReplyPreviewView =
        ReplyPreviewView(
            id = id,
            author = author,
            snippet =
                body
                    ?.replace(WHITESPACE, " ")
                    ?.trim()
                    ?.take(MAX_REPLY_SNIPPET)
                    ?.ifEmpty { null },
            deleted = deleted,
        )

    private companion object {
        const val MAX_BODY = 4000
        const val MAX_TITLE = 80
        const val MAX_REPLY_SNIPPET = 140
        const val ADMIN = "admin"
        const val SETTINGS_MANAGE = "settings.manage"
        const val MAX_THUMB_RENEWALS = 2
        val WHITESPACE = Regex("\\s+")
    }
}

package com.aarogyam.staff.team

import com.aarogyam.staff.ScreenError
import com.aarogyam.staff.api.addConversationMembers
import com.aarogyam.staff.api.conversation
import com.aarogyam.staff.api.conversations
import com.aarogyam.staff.api.leaveConversation
import com.aarogyam.staff.api.muteConversation
import com.aarogyam.staff.api.removeConversationMember
import com.aarogyam.staff.api.staff
import com.aarogyam.staff.clinic.ClinicContext
import com.sakalya.mobile.core.ApiError
import com.sakalya.mobile.core.Logger
import com.sakalya.mobile.core.Outcome
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** One member of a conversation; [admin] may add and remove members of a group. */
data class ChatMemberView(
    val membershipId: String,
    val name: String,
    val admin: Boolean,
    val me: Boolean,
)

/** Someone on the team who could join the group. */
data class ChatCandidate(
    val membershipId: String,
    val name: String,
)

/**
 * A conversation's settings sheet: Mute for the caller, the members, and for a group Leave; a group
 * admin also adds and removes members. [left] tells the screen to close the conversation.
 */
data class ChatSettingsState(
    val loading: Boolean = true,
    val group: Boolean = false,
    val muted: Boolean = false,
    val members: List<ChatMemberView> = emptyList(),
    val admin: Boolean = false,
    val candidates: List<ChatCandidate> = emptyList(),
    val busy: Boolean = false,
    val left: Boolean = false,
    val error: ScreenError? = null,
)

class ChatSettingsStateHolder(
    private val clinic: ClinicContext,
    private val conversationId: String,
    private val scope: CoroutineScope,
    private val log: Logger = Logger("aarogyam.chat"),
) {
    private val me = clinic.session.membership.id
    private val mutableState = MutableStateFlow(ChatSettingsState())
    val state: StateFlow<ChatSettingsState> = mutableState.asStateFlow()

    init {
        scope.launch { load() }
    }

    fun setMuted(on: Boolean) =
        act("chat.mute_failed", { it.copy(muted = on) }) { clinic.api.muteConversation(conversationId, on) }

    fun leave() = act("chat.leave_failed", { it.copy(left = true) }) { clinic.api.leaveConversation(conversationId) }

    fun add(membershipIds: List<String>) {
        if (membershipIds.isEmpty()) return
        act(
            "chat.add_failed",
            { it },
            reload = true,
        ) { clinic.api.addConversationMembers(conversationId, membershipIds) }
    }

    fun remove(membershipId: String) =
        act("chat.remove_failed", { s -> s.copy(members = s.members.filterNot { it.membershipId == membershipId }) }) {
            clinic.api.removeConversationMember(conversationId, membershipId)
        }

    fun dismissError() = mutableState.update { it.copy(error = null) }

    private fun act(
        event: String,
        done: (ChatSettingsState) -> ChatSettingsState,
        reload: Boolean = false,
        call: suspend () -> Outcome<Unit, ApiError>,
    ) {
        if (mutableState.value.busy) return
        mutableState.update { it.copy(busy = true, error = null) }
        scope.launch {
            when (val answer = call()) {
                is Outcome.Success -> {
                    // A reload ends before the next change can start, so it never undoes one.
                    if (reload) load()
                    mutableState.update { done(it).copy(busy = false) }
                }

                is Outcome.Failure -> {
                    log.warn(event) {
                        id("conversation", conversationId)
                        code("error", answer.error.code.value)
                    }
                    mutableState.update { it.copy(busy = false, error = ScreenError.of(answer.error)) }
                }
            }
        }
    }

    private suspend fun load() {
        val detail = (clinic.api.conversation(conversationId) as? Outcome.Success)?.value
        if (detail == null) return mutableState.update { it.copy(loading = false, error = ScreenError.Unknown) }
        val members =
            detail.members.map {
                ChatMemberView(
                    it.membershipId,
                    it.name,
                    it.role == ADMIN,
                    it.membershipId == me,
                )
            }
        val group = detail.kind == ChatKind.GROUP
        val admin = group && members.any { it.me && it.admin }
        // The list row is the only place the caller's mute shows.
        val muted =
            (clinic.api.conversations(includeArchived = true) as? Outcome.Success)
                ?.value
                ?.items
                ?.firstOrNull { it.id == conversationId }
                ?.muted ?: mutableState.value.muted
        val inside = members.map { it.membershipId }.toSet()
        val candidates =
            if (admin) {
                (clinic.api.staff() as? Outcome.Success)
                    ?.value
                    ?.members
                    .orEmpty()
                    .filter { it.status == ACTIVE && it.id !in inside }
                    .map { ChatCandidate(it.id, it.displayName) }
                    .sortedBy { it.name.lowercase() }
            } else {
                emptyList()
            }
        mutableState.update {
            it.copy(
                loading = false,
                group = group,
                muted = muted,
                members = members,
                admin = admin,
                candidates = candidates,
            )
        }
    }

    private companion object {
        const val ADMIN = "admin"
        const val ACTIVE = "active"
    }
}

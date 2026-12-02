package com.aarogyam.staff.api

import com.aarogyam.staff.api.model.AddMembers
import com.aarogyam.staff.api.model.Badges
import com.aarogyam.staff.api.model.ChatMessage
import com.aarogyam.staff.api.model.ChatMessageList
import com.aarogyam.staff.api.model.ConversationList
import com.aarogyam.staff.api.model.ConversationStarted
import com.aarogyam.staff.api.model.CreatedInvitation
import com.aarogyam.staff.api.model.InboxList
import com.aarogyam.staff.api.model.ItemList
import com.aarogyam.staff.api.model.MarkedRead
import com.aarogyam.staff.api.model.MuteBody
import com.aarogyam.staff.api.model.NewChatMessageBody
import com.aarogyam.staff.api.model.NewConversationBody
import com.aarogyam.staff.api.model.NewInvitation
import com.aarogyam.staff.api.model.NotificationList
import com.aarogyam.staff.api.model.ReadUpTo
import com.aarogyam.staff.api.model.Roles
import com.aarogyam.staff.api.model.Staff
import com.sakalya.mobile.core.ApiError
import com.sakalya.mobile.core.Outcome
import com.sakalya.mobile.http.call
import io.ktor.client.request.parameter
import io.ktor.client.request.setBody
import io.ktor.client.request.url
import io.ktor.http.ContentType
import io.ktor.http.HttpMethod
import io.ktor.http.contentType
import io.ktor.http.encodeURLPathPart

/** `GET /api/v1/staff` (`listStaff`): members and pending invitations; needs `staff.manage`. */
suspend fun ClinicApi.staff(): Outcome<Staff, ApiError> = client.call { url("api/v1/staff") }

/** `GET /api/v1/roles` (`listRoles`): the clinic's roles, standard ones first, for choosing a role. */
suspend fun ClinicApi.roles(): Outcome<Roles, ApiError> = client.call { url("api/v1/roles") }

/**
 * `POST /api/v1/staff/invitations` (`inviteStaff`): creates the invitee's sign-in account and
 * emails the link; needs `staff.manage`, and only owners may invite owners. The answer's
 * `invite_token` is a secret the caller drops.
 */
suspend fun ClinicApi.inviteStaff(body: NewInvitation): Outcome<CreatedInvitation, ApiError> =
    client.call {
        method = HttpMethod.Post
        url("api/v1/staff/invitations")
        contentType(ContentType.Application.Json)
        setBody(body)
    }

/**
 * `POST /api/v1/staff/invitations/{id}/resend` (`resendStaffInvitation`): a fresh link valid 7 more
 * days; the old one stops working. The answer's `invite_token` is a secret the caller drops.
 */
suspend fun ClinicApi.resendInvitation(id: String): Outcome<CreatedInvitation, ApiError> =
    client.call {
        method = HttpMethod.Post
        url("api/v1/staff/invitations/${id.encodeURLPathPart()}/resend")
    }

/** `DELETE /api/v1/staff/invitations/{id}` (`cancelStaffInvitation`): the link stops working. */
suspend fun ClinicApi.cancelInvitation(id: String): Outcome<Unit, ApiError> =
    client.call {
        method = HttpMethod.Delete
        url("api/v1/staff/invitations/${id.encodeURLPathPart()}")
    }

/** `GET /api/v1/stock/low` (`lowStock`): items at or below their reorder level, worst first. */
suspend fun ClinicApi.lowStock(): Outcome<ItemList, ApiError> = client.call { url("api/v1/stock/low") }

/** `GET /api/v1/me/badges` (`getBadges`): unread chat and notifications for the minute poll. */
suspend fun ClinicApi.badges(): Outcome<Badges, ApiError> = client.call { url("api/v1/me/badges") }

/** `GET /api/v1/conversations` (`listConversations`): the caller's conversations with unread counts; archived groups only with [includeArchived]. */
suspend fun ClinicApi.conversations(includeArchived: Boolean = false): Outcome<ConversationList, ApiError> =
    client.call {
        url("api/v1/conversations")
        if (includeArchived) parameter("include_archived", true)
    }

/** `POST /api/v1/conversations` (`startConversation`): a direct one is idempotent per pair. */
suspend fun ClinicApi.startConversation(body: NewConversationBody): Outcome<ConversationStarted, ApiError> =
    client.call {
        method = HttpMethod.Post
        url("api/v1/conversations")
        contentType(ContentType.Application.Json)
        setBody(body)
    }

/** `GET /api/v1/conversations/{id}/messages` (`listMessages`): newer than [after] or older than [before]. */
suspend fun ClinicApi.messages(
    conversationId: String,
    after: String? = null,
    before: String? = null,
): Outcome<ChatMessageList, ApiError> =
    client.call {
        url("api/v1/conversations/${conversationId.encodeURLPathPart()}/messages")
        after?.let { parameter("after", it) }
        before?.let { parameter("before", it) }
    }

/** `POST /api/v1/conversations/{id}/messages` (`postMessage`): the client id makes a resend return the first message. */
suspend fun ClinicApi.postMessage(
    conversationId: String,
    body: NewChatMessageBody,
): Outcome<ChatMessage, ApiError> =
    client.call {
        method = HttpMethod.Post
        url("api/v1/conversations/${conversationId.encodeURLPathPart()}/messages")
        contentType(ContentType.Application.Json)
        setBody(body)
    }

/** `POST /api/v1/conversations/{id}/read` (`markRead`): moves the read pointer forward. */
suspend fun ClinicApi.markRead(
    conversationId: String,
    messageId: String,
): Outcome<Unit, ApiError> =
    client.call {
        method = HttpMethod.Post
        url("api/v1/conversations/${conversationId.encodeURLPathPart()}/read")
        contentType(ContentType.Application.Json)
        setBody(ReadUpTo(messageId = messageId))
    }

/** `GET /api/v1/notifications` (`listNotifications`): newest first. */
suspend fun ClinicApi.notifications(): Outcome<NotificationList, ApiError> = client.call { url("api/v1/notifications") }

/** `POST /api/v1/notifications/read-all` (`markAllNotificationsRead`). */
suspend fun ClinicApi.readAllNotifications(): Outcome<MarkedRead, ApiError> =
    client.call {
        method = HttpMethod.Post
        url("api/v1/notifications/read-all")
    }

/** `GET /api/v1/inbox` (`listInbox`): booking reminders and escalations. */
suspend fun ClinicApi.inbox(): Outcome<InboxList, ApiError> = client.call { url("api/v1/inbox") }

/** `DELETE /api/v1/conversations/{id}/messages/{message_id}` (`deleteChatMessage`): one of the caller's own messages. */
suspend fun ClinicApi.deleteChatMessage(
    conversationId: String,
    messageId: String,
): Outcome<Unit, ApiError> =
    client.call {
        method = HttpMethod.Delete
        url("api/v1/conversations/${conversationId.encodeURLPathPart()}/messages/${messageId.encodeURLPathPart()}")
    }

/** `PUT /api/v1/conversations/{id}/mute` (`muteConversation`): for the caller only; muted unread stays off the badge. */
suspend fun ClinicApi.muteConversation(
    conversationId: String,
    muted: Boolean,
): Outcome<Unit, ApiError> =
    client.call {
        method = HttpMethod.Put
        url("api/v1/conversations/${conversationId.encodeURLPathPart()}/mute")
        contentType(ContentType.Application.Json)
        setBody(MuteBody(muted = muted))
    }

/** `POST /api/v1/conversations/{id}/leave` (`leaveConversation`): the group disappears for the caller. */
suspend fun ClinicApi.leaveConversation(conversationId: String): Outcome<Unit, ApiError> =
    client.call {
        method = HttpMethod.Post
        url("api/v1/conversations/${conversationId.encodeURLPathPart()}/leave")
    }

/** `POST /api/v1/conversations/{id}/members` (`addConversationMembers`): a group the caller administers. */
suspend fun ClinicApi.addConversationMembers(
    conversationId: String,
    membershipIds: List<String>,
): Outcome<Unit, ApiError> =
    client.call {
        method = HttpMethod.Post
        url("api/v1/conversations/${conversationId.encodeURLPathPart()}/members")
        contentType(ContentType.Application.Json)
        setBody(AddMembers(membershipIds = membershipIds))
    }

/** `DELETE /api/v1/conversations/{id}/members/{membership_id}` (`removeConversationMember`): a group admin only. */
suspend fun ClinicApi.removeConversationMember(
    conversationId: String,
    membershipId: String,
): Outcome<Unit, ApiError> =
    client.call {
        method = HttpMethod.Delete
        url("api/v1/conversations/${conversationId.encodeURLPathPart()}/members/${membershipId.encodeURLPathPart()}")
    }

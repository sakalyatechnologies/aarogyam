package com.aarogyam.staff.api

import com.aarogyam.staff.api.model.ChatMessage
import com.aarogyam.staff.api.model.Conversation
import com.aarogyam.staff.api.model.DownloadLink
import com.aarogyam.staff.api.model.EditChatMessageBody
import com.aarogyam.staff.api.model.EditGroup
import com.sakalya.mobile.core.ApiError
import com.sakalya.mobile.core.Outcome
import com.sakalya.mobile.http.call
import io.ktor.client.request.forms.MultiPartFormDataContent
import io.ktor.client.request.forms.formData
import io.ktor.client.request.setBody
import io.ktor.client.request.url
import io.ktor.http.ContentType
import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.contentType
import io.ktor.http.encodeURLPathPart

/** `GET /api/v1/conversations/{id}` (`getConversation`): kind, members and the pinned notice. */
internal suspend fun ClinicApi.conversation(id: String): Outcome<Conversation, ApiError> =
    client.call { url("api/v1/conversations/${id.encodeURLPathPart()}") }

/**
 * `PATCH /api/v1/conversations/{id}` (`editConversation`): renames a group or archives it (`archived: false` brings it
 * back). Group admin or settings.manage; 409 for direct chats and the channel.
 */
internal suspend fun ClinicApi.editConversation(
    id: String,
    body: EditGroup,
): Outcome<Unit, ApiError> =
    client.call {
        method = HttpMethod.Patch
        url("api/v1/conversations/${id.encodeURLPathPart()}")
        contentType(ContentType.Application.Json)
        setBody(body)
    }

/** `GET /api/v1/chat-attachments/{id}/download` (`getChatAttachmentDownloadLink`): a five-minute link. */
internal suspend fun ClinicApi.chatAttachmentLink(id: String): Outcome<DownloadLink, ApiError> =
    client.call { url("api/v1/chat-attachments/${id.encodeURLPathPart()}/download") }

/**
 * `PATCH /api/v1/conversations/{id}/messages/{message_id}` (`editChatMessage`): updates the body of one of the
 * caller's own messages (safe Markdown subset).
 */
internal suspend fun ClinicApi.editChatMessage(
    conversationId: String,
    messageId: String,
    body: EditChatMessageBody,
): Outcome<ChatMessage, ApiError> =
    client.call {
        method = HttpMethod.Patch
        url("api/v1/conversations/${conversationId.encodeURLPathPart()}/messages/${messageId.encodeURLPathPart()}")
        contentType(ContentType.Application.Json)
        setBody(body)
    }

/**
 * `POST /api/v1/conversations/{id}/attachments` (`postChatAttachment`): form fields `client_id`, `file` (JPEG,
 * PNG or PDF up to 5 MB), optional `body` caption and optional `reply_to_id`. The same client id and file makes a retry return the first message.
 */
internal suspend fun ClinicApi.postChatAttachment(
    conversationId: String,
    clientId: String,
    jpeg: ByteArray,
    caption: String? = null,
    replyToId: String? = null,
): Outcome<ChatMessage, ApiError> =
    client.call {
        method = HttpMethod.Post
        url("api/v1/conversations/${conversationId.encodeURLPathPart()}/attachments")
        setBody(
            MultiPartFormDataContent(
                formData {
                    append("client_id", clientId)
                    if (!caption.isNullOrEmpty()) append("body", caption)
                    if (!replyToId.isNullOrEmpty()) append("reply_to_id", replyToId)
                    append(
                        "file",
                        jpeg,
                        Headers.build {
                            append(HttpHeaders.ContentType, "image/jpeg")
                            append(HttpHeaders.ContentDisposition, "filename=\"photo.jpg\"")
                        },
                    )
                },
            ),
        )
    }

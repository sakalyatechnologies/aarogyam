package com.aarogyam.staff.android.ui.clinical

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.aarogyam.staff.android.R
import com.aarogyam.staff.android.ui.RichTextView
import com.aarogyam.staff.team.AttachmentView
import com.aarogyam.staff.team.MessageView
import com.aarogyam.staff.team.ReplyPreviewView
import com.sakalya.mobile.design.Spacing
import com.sakalya.mobile.designcompose.SkTheme
import com.sakalya.mobile.designcompose.SkTypography
import com.sakalya.mobile.designcompose.color

private val bubbleShape = RoundedCornerShape(18.dp)

/** One message: text, a notice card or a file; mine on the right, a failed one tappable to retry. */
@Composable
fun ChatBubble(
    message: MessageView,
    thumbLink: String?,
    onRetry: () -> Unit,
    onOpen: (String) -> Unit,
    onThumb: (String) -> Unit,
    /** Long-press offers Reply (and Edit/Delete for own messages); null for deleted, sending, or archived messages. */
    onLongPress: (() -> Unit)? = null,
) {
    val colors = SkTheme.colors
    val actionsLabel = stringResource(R.string.cn_c13_message_actions)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = if (message.mine) Arrangement.End else Arrangement.Start) {
        Column(
            Modifier.fillMaxWidth(BUBBLE_WIDTH),
            horizontalAlignment = if (message.mine) Alignment.End else Alignment.Start,
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            val author = message.author
            if (!message.mine &&
                author != null
            ) {
                Text(author, style = SkTypography.caption, color = colors.textMuted.color)
            }
            Column(
                Modifier
                    .alpha(if (message.pending) 0.6f else 1f)
                    .then(
                        if (onLongPress == null) {
                            Modifier
                        } else {
                            Modifier.combinedClickable(
                                onClick = {},
                                onLongClick = onLongPress,
                                onLongClickLabel = actionsLabel,
                            )
                        },
                    ),
                horizontalAlignment = if (message.mine) Alignment.End else Alignment.Start,
            ) {
                BubbleContent(message, thumbLink, onOpen, onThumb)
            }
            when {
                message.failed -> {
                    Text(
                        stringResource(R.string.cn_c_chat_failed),
                        style = SkTypography.label,
                        color = colors.dangerText.color,
                        modifier =
                            Modifier
                                .heightIn(
                                    min = Spacing.MIN_TOUCH_TARGET.dp,
                                ).clickable(role = Role.Button, onClick = onRetry),
                    )
                }

                message.pending -> {
                    Text(
                        stringResource(R.string.cn_c_chat_sending),
                        style = SkTypography.caption,
                        color = colors.textMuted.color,
                    )
                }

                message.at.isNotEmpty() -> {
                    val time = ClinicalFormat.chatTime(message.at)
                    val stamp =
                        if (message.edited && !message.deleted) {
                            "$time · ${stringResource(R.string.cn_c13_edited)}"
                        } else {
                            time
                        }
                    Text(
                        stamp,
                        style = SkTypography.caption,
                        color = colors.textMuted.color,
                    )
                }
            }
        }
    }
}

private const val BUBBLE_WIDTH = 0.82f

@Composable
private fun BubbleContent(
    message: MessageView,
    thumbLink: String?,
    onOpen: (String) -> Unit,
    onThumb: (String) -> Unit,
) {
    if (message.deleted) {
        DeletedCard(stringResource(R.string.cn_c_chat_deleted), message.mine)
        return
    }
    val reply = message.replyTo
    val file = message.attachment
    if (file != null) {
        if (reply != null && message.body.isNullOrEmpty()) ReplyQuoteCard(reply, message.mine)
        AttachmentCard(file, thumbLink, onOpen, onThumb)
    }
    val body = message.body
    if (!body.isNullOrEmpty()) {
        if (message.notice) {
            NoticeCard(body, reply)
        } else {
            TextCard(body, message.mine, reply)
        }
    }
}

@Composable
private fun DeletedCard(
    text: String,
    mine: Boolean,
) {
    val colors = SkTheme.colors
    Text(
        text,
        style = SkTypography.bodyText,
        fontStyle = FontStyle.Italic,
        color = (if (mine) colors.onPrimary else colors.text).color,
        modifier =
            Modifier
                .padding(vertical = 2.dp)
                .background((if (mine) colors.primary else colors.card).color, bubbleShape)
                .padding(horizontal = 13.dp, vertical = 9.dp),
    )
}

@Composable
private fun TextCard(
    text: String,
    mine: Boolean,
    reply: ReplyPreviewView?,
) {
    val colors = SkTheme.colors
    val contentColor = (if (mine) colors.onPrimary else colors.text).color
    Column(
        Modifier
            .padding(vertical = 2.dp)
            .background((if (mine) colors.primary else colors.card).color, bubbleShape)
            .padding(horizontal = 13.dp, vertical = 9.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (reply != null) ReplyQuote(reply, accent = contentColor, text = contentColor)
        RichTextView(text = text, color = contentColor)
    }
}

@Composable
private fun ReplyQuoteCard(
    reply: ReplyPreviewView,
    mine: Boolean,
) {
    val colors = SkTheme.colors
    val contentColor = (if (mine) colors.onPrimary else colors.text).color
    Box(
        Modifier
            .padding(vertical = 2.dp)
            .background((if (mine) colors.primary else colors.card).color, bubbleShape)
            .padding(horizontal = 12.dp, vertical = 8.dp),
    ) {
        ReplyQuote(reply, accent = contentColor, text = contentColor)
    }
}

@Composable
private fun ReplyQuote(
    reply: ReplyPreviewView,
    accent: androidx.compose.ui.graphics.Color,
    text: androidx.compose.ui.graphics.Color,
) {
    Row(
        Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(accent.copy(alpha = 0.12f))
            .padding(horizontal = 8.dp, vertical = 5.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .width(3.dp)
                .heightIn(min = 24.dp)
                .clip(RoundedCornerShape(2.dp))
                .background(accent.copy(alpha = 0.7f)),
        )
        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
            val author = reply.author
            if (!author.isNullOrEmpty() && !reply.deleted) {
                Text(
                    author,
                    style = SkTypography.caption,
                    color = text.copy(alpha = 0.85f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            val line =
                if (reply.deleted) {
                    stringResource(R.string.cn_c13_reply_deleted)
                } else {
                    reply.snippet ?: stringResource(R.string.cn_c11_file_a11y)
                }
            Text(
                line,
                style = SkTypography.caption,
                fontStyle = if (reply.deleted) FontStyle.Italic else FontStyle.Normal,
                color = text.copy(alpha = 0.75f),
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** A notice: the tinted card with a "Notice" kicker, apart from ordinary bubbles. */
@Composable
private fun NoticeCard(
    text: String,
    reply: ReplyPreviewView?,
) {
    val colors = SkTheme.colors
    Column(
        Modifier
            .padding(vertical = 2.dp)
            .background(colors.warningSoft.color, bubbleShape)
            .padding(horizontal = 13.dp, vertical = 9.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(
            stringResource(R.string.cn_c11_notice).uppercase(),
            style = SkTypography.overline,
            color = colors.warningText.color,
        )
        if (reply != null) ReplyQuote(reply, accent = colors.warningText.color, text = colors.warningText.color)
        RichTextView(text = text, color = colors.warningText.color)
    }
}

@Composable
private fun AttachmentCard(
    file: AttachmentView,
    thumbLink: String?,
    onOpen: (String) -> Unit,
    onThumb: (String) -> Unit,
) {
    val colors = SkTheme.colors
    if (file.image) {
        val photo = stringResource(R.string.cn_c11_photo_a11y)
        LaunchedEffect(file.id) { if (file.id.isNotEmpty() && thumbLink == null) onThumb(file.id) }
        val bitmap by rememberChatBitmap(thumbLink, file.id.ifEmpty { null }, THUMB_EDGE)
        Box(
            Modifier
                .padding(vertical = 2.dp)
                .size(200.dp, 150.dp)
                .clip(RoundedCornerShape(16.dp))
                .background(colors.inset.color)
                .then(if (file.id.isEmpty()) Modifier else Modifier.clickable(role = Role.Button) { onOpen(file.id) })
                .semantics { contentDescription = photo },
            contentAlignment = Alignment.Center,
        ) {
            bitmap?.let {
                Image(
                    it.asImageBitmap(),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.matchParentSize(),
                )
            }
        }
    } else {
        Column(
            Modifier
                .padding(vertical = 2.dp)
                .heightIn(min = Spacing.MIN_TOUCH_TARGET.dp)
                .background(colors.card.color, RoundedCornerShape(16.dp))
                .clickable(role = Role.Button) { onOpen(file.id) }
                .padding(horizontal = 12.dp, vertical = 9.dp),
        ) {
            Text(
                file.fileName ?: stringResource(R.string.cn_c11_file_a11y),
                style = SkTypography.bodyStrong,
                color = colors.text.color,
                maxLines = 1,
            )
            Text(ClinicalFormat.sizeLabel(file.sizeBytes), style = SkTypography.caption, color = colors.textMuted.color)
        }
    }
}

private const val THUMB_EDGE = 600

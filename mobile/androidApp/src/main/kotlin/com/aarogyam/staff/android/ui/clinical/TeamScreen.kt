package com.aarogyam.staff.android.ui.clinical

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.aarogyam.staff.android.R
import com.aarogyam.staff.android.ui.BarAction
import com.aarogyam.staff.android.ui.LoadingIndicator
import com.aarogyam.staff.android.ui.StatusBarTone
import com.aarogyam.staff.android.ui.display
import com.aarogyam.staff.android.ui.message
import com.aarogyam.staff.android.ui.patient.V7Icon
import com.aarogyam.staff.android.ui.rememberHolder
import com.aarogyam.staff.api.model.Avatar
import com.aarogyam.staff.team.InviteNotice
import com.aarogyam.staff.team.InviteStaffStateHolder
import com.aarogyam.staff.team.ListState
import com.aarogyam.staff.team.MemberRow
import com.aarogyam.staff.team.PendingInviteRow
import com.aarogyam.staff.team.TeamStateHolder
import com.sakalya.mobile.design.Spacing
import com.sakalya.mobile.designcompose.SkAvatar
import com.sakalya.mobile.designcompose.SkChip
import com.sakalya.mobile.designcompose.SkEmptyState
import com.sakalya.mobile.designcompose.SkListRow
import com.sakalya.mobile.designcompose.SkTheme
import com.sakalya.mobile.designcompose.SkToastHost
import com.sakalya.mobile.designcompose.SkTone
import com.sakalya.mobile.designcompose.SkTopBar
import com.sakalya.mobile.designcompose.SkTypography
import com.sakalya.mobile.designcompose.color
import com.sakalya.mobile.designcompose.rememberSkToastState
import kotlinx.coroutines.CoroutineScope

/** The team list (`staff.manage`): who is in the clinic, their role and whether they are active; a tap opens a direct chat when the role may chat. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TeamScreen(
    holder: TeamStateHolder,
    canChat: Boolean,
    /** Makes the invite sheet's holder; null when the role may not invite. */
    invite: ((CoroutineScope) -> InviteStaffStateHolder)?,
    onBack: () -> Unit,
    onChats: () -> Unit,
    onOpenChat: (id: String, title: String) -> Unit,
    /** Fetches a member's avatar photo (BK-10). */
    photo: suspend (Avatar?) -> ByteArray? = { null },
) {
    val state by holder.state.collectAsStateWithLifecycle()
    val opened by holder.opened.collectAsStateWithLifecycle()
    val pending by holder.pending.collectAsStateWithLifecycle()
    val busy by holder.busy.collectAsStateWithLifecycle()
    val notice by holder.notice.collectAsStateWithLifecycle()
    var inviting by remember { mutableStateOf(false) }
    var cancelling by remember { mutableStateOf<PendingInviteRow?>(null) }
    val toast = rememberSkToastState()
    val resources = LocalResources.current
    LaunchedEffect(notice) {
        val shown = notice ?: return@LaunchedEffect
        holder.consumeNotice()
        val text =
            when (shown) {
                is InviteNotice.Resent -> resources.getString(R.string.cn_c_team_resent, shown.email)
                InviteNotice.Cancelled -> resources.getString(R.string.cn_c_team_cancelled)
                is InviteNotice.Failed -> resources.getString(shown.error.message())
            }
        toast.show(text)
    }
    var chattingWith by remember { mutableStateOf("") }
    val direct = stringResource(R.string.cn_c_chat_direct)
    LaunchedEffect(opened) {
        val id = opened ?: return@LaunchedEffect
        holder.consumeOpened()
        onOpenChat(id, chattingWith.ifEmpty { direct })
    }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            StatusBarTone.DarkHeader()
            SkTopBar(
                title = stringResource(R.string.cn_c_team_title),
                navigation = { BarAction(stringResource(R.string.back), SkTheme.colors.onBrandDark.color, onBack) },
                actions = {
                    if (invite != null) {
                        BarAction(stringResource(R.string.cn_c_team_invite), SkTheme.colors.onBrandDark.color, {
                            inviting =
                                true
                        })
                    }
                },
            )
            PullToRefreshBox(isRefreshing = false, onRefresh = holder::refresh, modifier = Modifier.weight(1f)) {
                when (val current = state) {
                    ListState.Loading -> {
                        LoadingIndicator()
                    }

                    ListState.NotAllowed -> {
                        if (canChat) {
                            Column(
                                Modifier.fillMaxSize().padding(Spacing.ML.dp),
                                verticalArrangement = Arrangement.spacedBy(Spacing.M.dp),
                            ) {
                                ChatsRow(onChats)
                                SkEmptyState(
                                    stringResource(R.string.cn_c_team_not_allowed_title),
                                    stringResource(R.string.cn_c_team_not_allowed_message),
                                )
                            }
                        } else {
                            SkEmptyState(
                                stringResource(R.string.cn_c_team_not_allowed_title),
                                stringResource(R.string.cn_c_team_not_allowed_message),
                            )
                        }
                    }

                    is ListState.Failed -> {
                        SkEmptyState(
                            stringResource(R.string.cn_c_team_title),
                            stringResource(current.error.message()),
                            actionLabel = stringResource(R.string.try_again),
                            onAction = holder::refresh,
                        )
                    }

                    is ListState.Loaded -> {
                        LazyColumn(
                            Modifier.fillMaxSize(),
                            contentPadding = PaddingValues(Spacing.ML.dp),
                            verticalArrangement = Arrangement.spacedBy(3.dp),
                        ) {
                            if (canChat) item { ChatsRow(onChats) }
                            items(current.items, key = { it.membershipId }) { row ->
                                MemberItem(row, canChat && !row.me, photo) {
                                    chattingWith = row.name
                                    holder.message(row.membershipId)
                                }
                            }
                            if (pending.isNotEmpty()) {
                                item {
                                    Text(
                                        stringResource(R.string.cn_c_team_pending),
                                        style = SkTypography.label,
                                        color = SkTheme.palette.onSurfaceVariant.color,
                                        modifier = Modifier.padding(top = Spacing.L.dp, bottom = Spacing.XS.dp),
                                    )
                                }
                                items(pending, key = { it.id }) { row ->
                                    PendingItem(row, enabled = busy == null, onResend = { holder.resend(row.id) }) {
                                        cancelling = row
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        SkToastHost(toast)
    }
    cancelling?.let { row ->
        AlertDialog(
            onDismissRequest = { cancelling = null },
            title = { Text(stringResource(R.string.cn_c_team_cancel_title)) },
            text = { Text(stringResource(R.string.cn_c_team_cancel_message)) },
            confirmButton = {
                TextButton(onClick = {
                    cancelling = null
                    holder.cancel(row.id)
                }) { Text(stringResource(R.string.cn_c_team_cancel), color = SkTheme.colors.dangerText.color) }
            },
            dismissButton = {
                TextButton(onClick = { cancelling = null }) { Text(stringResource(R.string.cn_c_team_cancel_keep)) }
            },
        )
    }
    if (inviting && invite != null) {
        val inviter = rememberHolder { invite(it) }
        InviteSheet(inviter) {
            inviting = false
            if (inviter.state.value.sentTo != null) holder.refresh()
            inviter.another()
        }
    }
}

/** One invitation; its menu resends or cancels it when the caller may act on it. */
@Composable
private fun PendingItem(
    row: PendingInviteRow,
    enabled: Boolean,
    onResend: () -> Unit,
    onCancel: () -> Unit,
) {
    val until = row.expires?.date?.display()
    var menu by remember { mutableStateOf(false) }
    val actions = stringResource(R.string.cn_c_team_invite_actions)
    Box(Modifier.clip(RoundedCornerShape(16.dp)).background(SkTheme.colors.card.color)) {
        SkListRow(
            title = row.name ?: row.email ?: stringResource(R.string.cn_c_team_pending_no_email),
            subtitle =
                until?.let {
                    stringResource(
                        R.string.cn_c_team_pending_until,
                        row.roleName,
                        it,
                    )
                } ?: row.roleName,
            leading = { SkAvatar(row.name ?: row.email ?: "?", tone = SkTone.Neutral, size = 38.dp) },
            trailing = {
                if (row.manageable) {
                    Box {
                        IconButton(
                            onClick = { menu = true },
                            enabled = enabled,
                            modifier =
                                Modifier.size(40.dp).semantics { contentDescription = actions },
                        ) {
                            V7Icon("more", SkTheme.palette.onSurfaceVariant.color, 20.dp)
                        }
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                            DropdownMenuItem(text = { Text(stringResource(R.string.cn_c_team_resend)) }, onClick = {
                                menu = false
                                onResend()
                            })
                            DropdownMenuItem(
                                text = {
                                    Text(
                                        stringResource(R.string.cn_c_team_cancel),
                                        color = SkTheme.colors.dangerText.color,
                                    )
                                },
                                onClick = {
                                    menu = false
                                    onCancel()
                                },
                            )
                        }
                    }
                }
            },
        )
    }
}

@Composable
private fun ChatsRow(onClick: () -> Unit) {
    Box(Modifier.clip(RoundedCornerShape(20.dp)).background(SkTheme.colors.card.color)) {
        SkListRow(stringResource(R.string.cn_c_chat_open), onClick = onClick)
    }
}

@Composable
private fun MemberItem(
    row: MemberRow,
    chat: Boolean,
    photo: suspend (Avatar?) -> ByteArray?,
    onClick: () -> Unit,
) {
    Box(Modifier.clip(RoundedCornerShape(16.dp)).background(SkTheme.colors.card.color)) {
        SkListRow(
            title = row.name,
            subtitle = row.roleName,
            onClick = if (chat) onClick else null,
            leading = {
                MemberAvatar(
                    row.name,
                    row.avatar,
                    if (row.active) SkTone.Brand else SkTone.Neutral,
                    38.dp,
                    photo,
                )
            },
            trailing = {
                if (row.me) {
                    SkChip(stringResource(R.string.cn_c_team_you), tone = SkTone.Brand)
                } else if (!row.active) {
                    SkChip(stringResource(R.string.cn_c_team_inactive), tone = SkTone.Neutral)
                }
            },
        )
    }
}

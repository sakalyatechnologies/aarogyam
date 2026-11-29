package com.aarogyam.staff.notifications

/** Where a tapped push goes: the screens the app can open from one. */
enum class PushScreen { Today, Queue, Tasks, Labs, TimeOff, Chat }

/**
 * What a tapped push carries (ids and a path, never a name): the kind, the clinic (`org_id`), the
 * staff notification id and the in-app `href`. Any field may be missing; none may crash the app.
 */
data class PushTap(
    val kind: String?,
    val orgId: String?,
    val notificationId: String?,
    val href: String?,
) {
    /** The screen for [href]; `/today` and anything unknown go to Today. A team chat push opens its conversation. */
    val screen: PushScreen get() = if (conversationId != null) PushScreen.Chat else screenFor(href)

    /** A team chat push carries the conversation as its `id`, not a staff notification. */
    val conversationId: String? get() = notificationId.takeIf { kind == CHAT_KIND }

    /** The staff notification to mark read: none for a chat push (reading the conversation clears it). */
    val readId: String? get() = notificationId.takeIf { kind != CHAT_KIND }

    companion object {
        /** The kind of a push about new team chat messages. */
        const val CHAT_KIND = "chat_message"

        /** Reads the `userInfo` of a notification (the values arrive as `Any?`, so non-text values are ignored). */
        fun of(userInfo: Map<*, *>): PushTap =
            PushTap(
                kind = text(userInfo["kind"]),
                orgId = text(userInfo["org_id"]),
                notificationId = text(userInfo["id"]),
                href = text(userInfo["href"]),
            )

        /** Like [of], but null when none of the four fields is there (a launch that is not from a push). */
        fun ofOrNull(values: Map<*, *>): PushTap? =
            of(values).takeIf { it.kind != null || it.orgId != null || it.notificationId != null || it.href != null }

        /** `/queue` is the desk board or the doctor's waiting list, `/tasks` My tasks, `/labs` Labs. */
        fun screenFor(href: String?): PushScreen {
            val path =
                href
                    ?.trim()
                    ?.substringBefore('?')
                    ?.substringBefore('#')
                    ?.trimEnd('/')
                    .orEmpty()
            return when {
                path == "/queue" || path.startsWith("/queue/") -> PushScreen.Queue
                path == "/tasks" || path.startsWith("/tasks/") -> PushScreen.Tasks
                path == "/time-off" || path.startsWith("/time-off/") -> PushScreen.TimeOff
                path == "/labs" || path.startsWith("/labs/") -> PushScreen.Labs
                else -> PushScreen.Today
            }
        }

        /**
         * The patient a `/patients/{id}` path names (a plan reply), or null for any other path. Ids
         * only: the path never carries a name.
         */
        fun patientIdFor(href: String?): String? {
            val parts =
                href
                    ?.trim()
                    ?.substringBefore('?')
                    ?.substringBefore('#')
                    ?.trim('/')
                    ?.split('/')
                    .orEmpty()
            return parts.takeIf { it.size == 2 && it[0] == "patients" }?.get(1)?.takeIf(String::isNotBlank)
        }

        private fun text(value: Any?): String? = (value as? String)?.trim()?.takeIf { it.isNotEmpty() }
    }
}

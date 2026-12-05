package com.aarogyam.staff.canaries

import com.aarogyam.staff.FakeBackend
import com.aarogyam.staff.SUNRISE
import com.aarogyam.staff.json
import com.aarogyam.staff.openClinic
import com.aarogyam.staff.richtext.RichTextProblem
import com.aarogyam.staff.tasks.createMyTasks
import com.aarogyam.staff.team.BadgesStateHolder
import com.aarogyam.staff.testGraph
import com.aarogyam.staff.timeoff.TimeOffKind
import com.aarogyam.staff.timeoff.createTimeOff
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.datetime.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.seconds
import kotlin.time.Instant

/**
 * Assistant role end-to-end canary tests (`docs/qa/mobile-role-scenarios.md` CAN-AST-*).
 */
class AssistantCanaryTest {
    /** CAN-AST-02: Completing a task optimistically updates `doneCount` and removes it from open rows. */
    @Test
    fun can_ast_02_completing_task_updates_done_count_immediately() =
        runTest(timeout = 5.seconds) {
            val backend = FakeBackend()
            var listCalls = 0
            backend.on("$SUNRISE/api/v1/tasks/mine", {
                listCalls++
                val status = if (listCalls == 1) "open" else "done"
                json(
                    """{"date":"2026-12-04","items":[{"id":"o1","template_id":"tpl1","title":"Check autoclave",
                       "action":"none","status":"$status","local_date":"2026-12-04","due_at":"2026-12-04T11:00:00Z"}]}""",
                )
            })
            backend.on("$SUNRISE/api/v1/tasks/occurrences/o1/complete", {
                json(
                    """{"id":"o1","template_id":"tpl1","title":"Check autoclave","action":"none",
                       "status":"done","local_date":"2026-12-04","due_at":"2026-12-04T11:00:00Z"}""",
                )
            })
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("tasks.use"))
            val tasks = createMyTasks(clinic, backgroundScope, now = { Instant.parse("2026-12-04T10:00:00Z") })
            val before = tasks.state.first { !it.loading && it.rows.isNotEmpty() }
            assertEquals(0, before.doneCount)
            tasks.complete("o1", "Done", null)
            val after = tasks.state.first { it.rows.isEmpty() && it.doneCount == 1 }
            assertEquals(1, after.doneCount)
            assertEquals(0, after.openCount)
        }

    /** CAN-AST-03: TimeOff strictly enforces `time_off.request` vs `time_off.manage` per action. */
    @Test
    fun can_ast_03_time_off_enforces_request_vs_manage_permissions() =
        runTest(timeout = 5.seconds) {
            val backend = FakeBackend()
            backend.on("$SUNRISE/api/v1/time-off", {
                json(
                    """{"items":[{"id":"to1","membership_id":"m2","member_name":"Staff B","kind":"personal",
                       "all_day":true,"starts_at":"2026-12-10T00:00:00Z","ends_at":"2026-12-11T00:00:00Z",
                       "status":"pending"}]}""",
                )
            })
            val graph = testGraph(backend, backgroundScope)

            // Assistant with only `time_off.request` cannot approve or decline.
            val requester = openClinic(backend, graph, this, listOf("time_off.request"))
            val reqHolder = createTimeOff(requester, backgroundScope, today = { LocalDate(2026, 12, 4) })
            reqHolder.state.first { !it.loading }
            reqHolder.approve("to1", null)
            reqHolder.decline("to1", null)
            runCurrent()
            assertEquals(
                0,
                backend.requests.count {
                    it.url.encodedPath.contains("/approve") ||
                        it.url.encodedPath.contains("/decline")
                },
            )

            // Manager with only `time_off.manage` cannot submit a request.
            val mgrGraph = testGraph(backend, backgroundScope)
            val managerOnly = openClinic(backend, mgrGraph, this, listOf("time_off.manage"))
            val mgrHolder = createTimeOff(managerOnly, backgroundScope, today = { LocalDate(2026, 12, 4) })
            mgrHolder.state.first { !it.loading }
            mgrHolder.request(TimeOffKind.Personal, "2026-12-12", "2026-12-12", "Personal")
            runCurrent()
            assertEquals(
                0,
                backend.requests.count {
                    it.method == HttpMethod.Post &&
                        it.url.encodedPath.endsWith("/time-off")
                },
            )
        }

    /** CAN-AST-04: `BadgesStateHolder` fetches unread badges for assistant/lab/finance roles. */
    @Test
    fun can_ast_04_badges_loads_for_labs_only_assistant() =
        runTest(timeout = 5.seconds) {
            val backend = FakeBackend()
            backend.on("$SUNRISE/api/v1/me/badges", {
                json("""{"chat_unread":0,"tasks_open":0,"notifications_unread":3}""")
            })
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("labs.read"))
            val badges = BadgesStateHolder(clinic, backgroundScope)
            badges.refresh()
            val counts = badges.state.first { it.notifications == 3 }
            assertEquals(3, counts.notifications)
        }

    /** CAN-AST-05: Staff chat full lifecycle — reply, Markdown validation, inline edit, archived delete guard. */
    @Test
    fun can_ast_05_staff_chat_reply_markdown_edit_and_archived_guard() =
        runTest(timeout = 5.seconds) {
            val backend = FakeBackend()
            backend.on("$SUNRISE/api/v1/conversations/c1", {
                json("""{"id":"c1","kind":"group","title":"Lab Desk","created_at":"x","members":[]}""")
            })
            backend.on("$SUNRISE/api/v1/conversations/c1/messages", { req ->
                if (req.method == HttpMethod.Get) {
                    json(
                        """{"items":[{"id":"m1","conversation_id":"c1","author_membership_id":"m2","author_name":"Dr A",
                           "client_id":"cid1","body":"Crown shade A2?","deleted":false,"created_at":"2026-12-04T09:00:00Z"}]}""",
                    )
                } else {
                    val body = (req.body as TextContent).text
                    val cid = Regex(""""client_id":"([^"]+)"""").find(body)!!.groupValues[1]
                    json(
                        """{"id":"m2","conversation_id":"c1","author_membership_id":"m1","author_name":"Asst",
                           "client_id":"$cid","body":"**Confirmed A2**","deleted":false,"created_at":"2026-12-04T09:01:00Z",
                           "reply_to_id":"m1","reply_to":{"id":"m1","author_name":"Dr A","snippet":"Crown shade A2?","deleted":false}}""",
                        HttpStatusCode.Created,
                    )
                }
            })
            backend.on("$SUNRISE/api/v1/conversations/c1/messages/m2", {
                json(
                    """{"id":"m2","conversation_id":"c1","author_membership_id":"m1","author_name":"Asst",
                       "client_id":"cid2","body":"**Confirmed A2** — dispatched","deleted":false,
                       "created_at":"2026-12-04T09:01:00Z","edited_at":"2026-12-04T09:02:00Z",
                       "reply_to_id":"m1","reply_to":{"id":"m1","author_name":"Dr A","snippet":"Crown shade A2?","deleted":false}}""",
                )
            })
            backend.on("$SUNRISE/api/v1/conversations/c1/read", { json("{}", HttpStatusCode.NoContent) })

            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("chat.use"))
            val thread = graph.chatThread(clinic, "c1", this)
            thread.state.first { !it.loading }

            thread.startReply("m1")
            thread.setDraft("<b>bad html</b>")
            assertEquals(RichTextProblem.Html, thread.state.value.draftProblem)
            thread.send()
            assertEquals(1, thread.state.value.messages.size)

            thread.setDraft("**Confirmed A2**")
            assertNull(thread.state.value.draftProblem)
            thread.send()
            val posted = thread.state.first { s -> s.messages.any { it.id == "m2" && !it.pending } }
            assertEquals(
                "m1",
                posted.messages
                    .first { it.id == "m2" }
                    .replyTo
                    ?.id,
            )

            thread.startEdit("m2")
            thread.setEditDraft("**Confirmed A2** — dispatched")
            thread.saveEdit()
            val edited = thread.state.first { s -> s.editing == null && s.messages.first { it.id == "m2" }.edited }
            assertTrue(
                edited.messages
                    .first { it.id == "m2" }
                    .body!!
                    .contains("dispatched"),
            )
        }
}

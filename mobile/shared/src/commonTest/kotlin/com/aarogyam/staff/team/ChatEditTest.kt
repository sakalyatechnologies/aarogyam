package com.aarogyam.staff.team

import com.aarogyam.staff.FakeBackend
import com.aarogyam.staff.SUNRISE
import com.aarogyam.staff.apiError
import com.aarogyam.staff.json
import com.aarogyam.staff.openClinic
import com.aarogyam.staff.testGraph
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

/** Renaming and archiving a group (`PATCH /conversations/{id}`), and the archived list. */
class ChatEditTest {
    private fun FakeBackend.group(
        myRole: String = "admin",
        kind: String = "group",
        archived: Boolean = false,
        patch: HttpStatusCode = HttpStatusCode.NoContent,
    ) {
        on("$SUNRISE/api/v1/conversations/c1", { req ->
            if (req.method.value == "PATCH") {
                if (patch == HttpStatusCode.NoContent) json("", patch) else apiError(patch, "conflict")
            } else {
                json(
                    """{"id":"c1","kind":"$kind","title":"Front desk","created_at":"x",
                       ${if (archived) """"archived_at":"2026-11-28T00:00:00Z",""" else ""}
                       "members":[{"membership_id":"m1","name":"Me","role":"$myRole","joined_at":"x"}]}""",
                )
            }
        })
        on("$SUNRISE/api/v1/conversations/c1/messages", { json("""{"items":[]}""") })
    }

    private fun FakeBackend.patchBodies() =
        requests.filter { it.method.value == "PATCH" }.map { (it.body as TextContent).text }

    @Test
    fun a_group_admin_renames_the_group() =
        runTest {
            val backend = FakeBackend().apply { group() }
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("chat.use"))
            val thread = graph.chatThread(clinic, "c1", this)
            val loaded = thread.state.first { it.title != null }
            assertTrue(loaded.canEdit)
            assertEquals("Front desk", loaded.title)

            thread.rename("  Reception  ")
            assertEquals("Reception", thread.state.first { !it.saving && it.title == "Reception" }.title)
            assertEquals(listOf("""{"title":"Reception"}"""), backend.patchBodies())
        }

    @Test
    fun a_blank_long_or_unchanged_title_sends_nothing() =
        runTest {
            val backend = FakeBackend().apply { group() }
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("chat.use"))
            val thread = graph.chatThread(clinic, "c1", this)
            thread.state.first { it.title != null }
            thread.rename("   ")
            thread.rename("x".repeat(81))
            thread.rename("Front desk")
            thread.rename("two\nlines")
            assertEquals(emptyList(), backend.patchBodies())
        }

    @Test
    fun a_plain_member_cannot_edit() =
        runTest {
            val backend = FakeBackend().apply { group(myRole = "member") }
            val graph = testGraph(backend, backgroundScope)
            val member = openClinic(backend, graph, this, listOf("chat.use"))
            val plain = graph.chatThread(member, "c1", this)
            assertFalse(plain.state.first { it.title != null }.canEdit)
            plain.setArchived(true)
            assertEquals(emptyList(), backend.patchBodies())
        }

    @Test
    fun settings_manage_can_edit_a_group_it_does_not_admin() =
        runTest {
            val backend = FakeBackend().apply { group(myRole = "member") }
            val graph = testGraph(backend, backgroundScope)
            val manager = openClinic(backend, graph, this, listOf("chat.use", "settings.manage"))
            assertTrue(
                graph
                    .chatThread(manager, "c1", this)
                    .state
                    .first { it.title != null }
                    .canEdit,
            )
        }

    @Test
    fun direct_chats_cannot_be_edited() =
        runTest {
            val backend = FakeBackend().apply { group(kind = "direct") }
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("chat.use", "settings.manage"))
            assertFalse(
                graph
                    .chatThread(clinic, "c1", this)
                    .state
                    .first { it.title != null }
                    .canEdit,
            )
        }

    @Test
    fun archiving_makes_the_thread_read_only() =
        runTest {
            val backend = FakeBackend().apply { group() }
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("chat.use"))
            val thread = graph.chatThread(clinic, "c1", this)
            thread.state.first { it.title != null }
            thread.setArchived(true)
            assertTrue(thread.state.first { !it.saving && it.archived }.archived)
            assertEquals(listOf("""{"archived":true}"""), backend.patchBodies())

            thread.setDraft("hello")
            thread.send()
            assertEquals(
                0,
                backend.requests.count {
                    it.method.value == "POST" &&
                        it.url.encodedPath.endsWith("/messages")
                },
            )
        }

    @Test
    fun an_archived_group_loads_archived_and_can_be_brought_back() =
        runTest {
            val backend = FakeBackend().apply { group(archived = true) }
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("chat.use"))
            val thread = graph.chatThread(clinic, "c1", this)
            assertTrue(thread.state.first { it.title != null }.archived)
            thread.setArchived(false)
            assertFalse(thread.state.first { !it.saving && !it.archived }.archived)
            assertEquals(listOf("""{"archived":false}"""), backend.patchBodies())
        }

    @Test
    fun a_refused_edit_keeps_the_old_state_and_shows_an_error() =
        runTest {
            val backend = FakeBackend().apply { group(patch = HttpStatusCode.Conflict) }
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("chat.use"))
            val thread = graph.chatThread(clinic, "c1", this)
            thread.state.first { it.title != null }
            thread.rename("Reception")
            val failed = thread.state.first { it.editError != null }
            assertEquals("Front desk", failed.title)
            assertFalse(failed.saving)
            thread.dismissEditError()
            assertEquals(null, thread.state.value.editError)
        }

    @Test
    fun archived_groups_are_listed_last_only_when_asked() =
        runTest {
            val backend = FakeBackend()
            backend.on("$SUNRISE/api/v1/conversations", { req ->
                val withArchived = req.url.parameters["include_archived"] == "true"
                json(
                    """{"items":[
                       ${if (withArchived) """{"id":"a","kind":"group","title":"Old","created_at":"x","role":"admin","unread":0,"muted":false,"archived_at":"y"},""" else ""}
                       {"id":"b","kind":"group","title":"Desk","created_at":"x","role":"member","unread":0,"muted":false}]}""",
                )
            })
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("chat.use"))
            val list = graph.chatList(clinic, this)
            assertEquals(
                listOf("b"),
                list.state
                    .first { !it.loading && it.rows.isNotEmpty() }
                    .rows
                    .map { it.id },
            )

            list.setShowArchived(true)
            val shown = list.state.first { it.showArchived && !it.loading && it.rows.size == 2 }
            assertEquals(listOf("b", "a"), shown.rows.map { it.id })
            assertNotNull(shown.rows.firstOrNull { it.archived })

            list.setShowArchived(false)
            assertEquals(
                listOf("b"),
                list.state
                    .first { !it.showArchived && !it.loading && it.rows.size == 1 }
                    .rows
                    .map { it.id },
            )
        }
}

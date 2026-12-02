package com.aarogyam.staff.team

import com.aarogyam.staff.FakeBackend
import com.aarogyam.staff.SUNRISE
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
import kotlin.test.assertTrue

/** Mute, members and Leave on a conversation (`/mute`, `/members`, `/leave`), and deleting one's own message. */
class ChatSettingsTest {
    private fun member(
        id: String,
        name: String,
        status: String = "active",
    ) = """{"id":"$id","user_id":"u$id","display_name":"$name","role_key":"doctor","role_name":"Doctor",
        "status":"$status","branches":[]}"""

    private fun FakeBackend.group(myRole: String = "admin") {
        on("$SUNRISE/api/v1/conversations/c1", {
            json(
                """{"id":"c1","kind":"group","title":"Front desk","created_at":"x","members":[
                   {"membership_id":"m1","name":"Me","role":"$myRole","joined_at":"x"},
                   {"membership_id":"m2","name":"Asha","role":"member","joined_at":"x"}]}""",
            )
        })
        on("$SUNRISE/api/v1/conversations", {
            json("""{"items":[{"id":"c1","kind":"group","created_at":"x","muted":true,"unread":0,"role":"$myRole"}]}""")
        })
        on("$SUNRISE/api/v1/staff", {
            json(
                """{"invitations":[],"members":[${member("m1", "Me")},${member("m2", "Asha")},${member("m3", "Ravi")},
                   ${member("m4", "Gone", status = "left")}]}""",
            )
        })
        on("$SUNRISE/api/v1/conversations/c1/mute", { json("", HttpStatusCode.NoContent) })
        on("$SUNRISE/api/v1/conversations/c1/members", { json("{}") })
        on("$SUNRISE/api/v1/conversations/c1/members/m2", { json("", HttpStatusCode.NoContent) })
        on("$SUNRISE/api/v1/conversations/c1/leave", { json("", HttpStatusCode.NoContent) })
    }

    private fun FakeBackend.bodies(path: String) =
        requests
            .filter {
                it.url.encodedPath.endsWith(path) && it.method.value != "GET"
            }.map { (it.body as? TextContent)?.text }

    @Test
    fun an_admin_sees_members_and_who_can_be_added_and_the_mute_state() =
        runTest {
            val backend = FakeBackend().apply { group() }
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("chat.use"))
            val settings = graph.chatSettings(clinic, "c1", backgroundScope)
            val loaded = settings.state.first { !it.loading }
            assertTrue(loaded.admin)
            assertTrue(loaded.muted)
            assertEquals(listOf("Me", "Asha"), loaded.members.map { it.name })
            assertEquals(listOf(ChatCandidate("m3", "Ravi")), loaded.candidates)

            settings.setMuted(false)
            assertFalse(settings.state.first { !it.busy && !it.muted }.muted)
            assertEquals(listOf("""{"muted":false}"""), backend.bodies("/mute"))

            settings.add(listOf("m3"))
            settings.state.first { !it.busy }
            assertEquals(listOf("""{"membership_ids":["m3"]}"""), backend.bodies("/members"))

            settings.remove("m2")
            assertEquals(
                listOf("Me"),
                settings.state
                    .first { it.members.size == 1 }
                    .members
                    .map { it.name },
            )
        }

    @Test
    fun a_member_can_leave_and_is_offered_nobody_to_add() =
        runTest {
            val backend = FakeBackend().apply { group(myRole = "member") }
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("chat.use"))
            val settings = graph.chatSettings(clinic, "c1", backgroundScope)
            val loaded = settings.state.first { !it.loading }
            assertFalse(loaded.admin)
            assertEquals(emptyList(), loaded.candidates)
            assertTrue(backend.requests.none { it.url.encodedPath.endsWith("/staff") })
            settings.leave()
            assertTrue(settings.state.first { it.left }.left)
        }

    @Test
    fun deleting_ones_own_message_shows_it_deleted() =
        runTest {
            val backend = FakeBackend()
            backend.on("$SUNRISE/api/v1/conversations/c1", {
                json("""{"id":"c1","kind":"direct","created_at":"x","members":[]}""")
            })
            backend.on("$SUNRISE/api/v1/conversations/c1/messages", {
                json(
                    """{"items":[{"id":"x1","client_id":"k1","conversation_id":"c1","author_membership_id":"m1",
                       "author_name":"Me","body":"hello","created_at":"2026-12-01T10:00:00Z","deleted":false},
                       {"id":"x2","client_id":"k2","conversation_id":"c1","author_membership_id":"m2",
                       "author_name":"Asha","body":"hi","created_at":"2026-12-01T10:01:00Z","deleted":false}]}""",
                )
            })
            backend.on("$SUNRISE/api/v1/conversations/c1/messages/x1", { json("", HttpStatusCode.NoContent) })
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("chat.use"))
            val thread = graph.chatThread(clinic, "c1", backgroundScope)
            thread.state.first { it.messages.size == 2 }
            thread.delete("x2")
            thread.delete("x1")
            val mine =
                thread.state
                    .first { s -> s.messages.any { it.deleted } }
                    .messages
                    .first { it.id == "x1" }
            assertTrue(mine.deleted)
            assertEquals(null, mine.body)
            assertEquals(1, backend.requests.count { it.method.value == "DELETE" })
        }
}

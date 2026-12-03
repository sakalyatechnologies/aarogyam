package com.aarogyam.staff.visit

import com.aarogyam.staff.FakeBackend
import com.aarogyam.staff.SUNRISE
import com.aarogyam.staff.apiError
import com.aarogyam.staff.device.DictationLanguage
import com.aarogyam.staff.device.FakeDictation
import com.aarogyam.staff.json
import com.aarogyam.staff.openClinic
import com.aarogyam.staff.testGraph
import io.ktor.client.request.HttpRequestData
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class VisitStateHolderTest {
    private val visit = """{"id":"v1","number":"V-318","patient_id":"p1","status":"open","started_at":"2026-10-09T04:30:00Z",
        "clinician":{"id":"m1","name":"Dr. Patil"}}"""

    private fun note(version: Int) =
        """{"id":"n1","visit_id":"v1","kind":"soap","source":"typed","status":"draft","sections":{},"author":{"id":"m1","name":"Dr. Patil"},
           "created_at":"2026-10-09T04:31:00Z","updated_at":"2026-10-09T04:31:00Z","row_version":$version,"addenda":[]}"""

    private fun HttpRequestData.text() = (body as TextContent).text

    private fun FakeBackend.serveNotes() {
        on("$SUNRISE/api/v1/visits/v1/notes", { json(note(1), HttpStatusCode.Created) })
        on("$SUNRISE/api/v1/notes/n1", { json(note(2)) })
        on("$SUNRISE/api/v1/notes/n1/sign", { json(note(3).replace("\"draft\"", "\"signed\"")) })
        on("$SUNRISE/api/v1/visits/v1/finish", {
            json("""{"signed_note_ids":[],"unsigned_note_ids":[],"visit":${visit.replace("\"open\"", "\"closed\"")}}""")
        })
    }

    @Test
    fun a_patient_without_a_token_starts_a_visit_directly() =
        runTest {
            val backend = FakeBackend()
            backend.on("$SUNRISE/api/v1/patients/p1/visits", { json(visit, HttpStatusCode.Created) })
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("clinical.write"))
            val holder = VisitStateHolder(clinic, "p1", null, "a1", FakeDictation(), backgroundScope)
            val open = holder.state.first { it is VisitState.Open } as VisitState.Open
            assertEquals("V-318", open.view.number)
            val body = backend.requests.last { it.url.encodedPath == "/api/v1/patients/p1/visits" }.text()
            assertTrue(""""appointment_id":"a1"""" in body && """"id":"""" in body, body)
        }

    @Test
    fun bullets_become_one_soap_note_created_once_then_edited_with_its_version() =
        runTest {
            val backend = FakeBackend().apply { serveNotes() }
            backend.on("$SUNRISE/api/v1/patients/p1/visits", { json(visit, HttpStatusCode.Created) })
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("clinical.write"))
            val holder = VisitStateHolder(clinic, "p1", null, null, FakeDictation(), backgroundScope)
            holder.state.first { it is VisitState.Open }
            holder.addBullet(BulletKind.Complaint, "Pain on 36 for 3 days")
            holder.addBullet(BulletKind.Finding, "Deep caries 36 O")
            holder.state.first { (it as? VisitState.Open)?.view?.save == NoteSave.Saved }
            assertEquals(1, backend.count("$SUNRISE/api/v1/visits/v1/notes"), "two quick bullets, one save")
            val created = backend.requests.last { it.url.encodedPath == "/api/v1/visits/v1/notes" }.text()
            assertTrue(
                """"subjective":"• Pain on 36 for 3 days"""" in created &&
                    """"objective":"• Deep caries 36 O"""" in created,
                created,
            )
            holder.addBullet(BulletKind.Advice, "RCT next visit")
            holder.state.first {
                (it as? VisitState.Open)?.view?.save == NoteSave.Saved &&
                    backend.count("$SUNRISE/api/v1/notes/n1") == 1
            }
            val edit = backend.requests.last { it.url.encodedPath == "/api/v1/notes/n1" }
            assertEquals("\"1\"", edit.headers["If-Match"])
            assertTrue(""""plan":"• RCT next visit"""" in edit.text())
            holder.sign()
            holder.state.first { (it as? VisitState.Open)?.view?.save == NoteSave.Signed }
            holder.close()
            holder.state.first { (it as? VisitState.Open)?.view?.closed == true }
        }

    @Test
    fun a_queued_patient_starts_from_the_token_and_dictation_adds_bullets() =
        runTest {
            val backend = FakeBackend()
            backend.on(
                "$SUNRISE/api/v1/queue/t1/start-visit",
                {
                    json(
                        """{"visit":$visit,"created":true,"token":${com.aarogyam.staff.walkin.tokenJson(
                            "t1",
                            status = "in_chair",
                        )}}""",
                    )
                },
            )
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("clinical.write"))
            val dictation = FakeDictation()
            val holder = VisitStateHolder(clinic, "p1", "t1", null, dictation, backgroundScope)
            holder.state.first { it is VisitState.Open }
            holder.listen(DictationLanguage.Hindi)
            runCurrent()
            assertEquals(DictationLanguage.Hindi, dictation.listening)
            dictation.say("दांत में", "दांत में दर्द")
            runCurrent()
            val view = (holder.state.value as VisitState.Open).view
            assertEquals(listOf(Bullet(1, BulletKind.Dictated, "दांत में दर्द")), view.bullets)
            holder.retag(1, BulletKind.Finding)
            assertEquals(BulletKind.Finding, (holder.state.value as VisitState.Open).view.bullets[0].kind)
            dictation.stop()
            runCurrent()
            assertEquals(null, (holder.state.value as VisitState.Open).view.listening)
        }

    @Test
    fun words_still_being_recognised_are_kept_when_listening_stops_or_fails() =
        runTest {
            val backend = FakeBackend()
            backend.on("$SUNRISE/api/v1/patients/p1/visits", { json(visit, HttpStatusCode.Created) })
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("clinical.write"))
            val dictation = FakeDictation()
            val holder = VisitStateHolder(clinic, "p1", null, null, dictation, backgroundScope)
            holder.state.first { it is VisitState.Open }
            holder.listen(DictationLanguage.English)
            runCurrent()
            dictation.say("pain on biting")
            dictation.stop()
            runCurrent()
            holder.listen(DictationLanguage.English)
            runCurrent()
            dictation.say("sensitive to cold")
            dictation.fail(com.aarogyam.staff.device.DictationFailure.Network)
            runCurrent()
            val view = (holder.state.value as VisitState.Open).view
            assertEquals(listOf("pain on biting", "sensitive to cold"), view.bullets.map { it.text })
            assertEquals(null, view.liveText)
        }

    @Test
    fun a_failed_save_is_shown_and_close_waits_for_it() =
        runTest {
            val backend = FakeBackend()
            backend.on("$SUNRISE/api/v1/patients/p1/visits", { json(visit, HttpStatusCode.Created) })
            backend.on("$SUNRISE/api/v1/visits/v1/notes", { apiError(HttpStatusCode.InternalServerError, "internal") })
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("clinical.write"))
            val holder = VisitStateHolder(clinic, "p1", null, null, FakeDictation(), backgroundScope)
            holder.state.first { it is VisitState.Open }
            holder.addBullet(BulletKind.Complaint, "Sensitivity")
            holder.close()
            val view =
                (
                    holder.state.first {
                        (it as? VisitState.Open)?.view?.save == NoteSave.Failed
                    } as VisitState.Open
                ).view
            assertTrue(!view.closed && view.error != null)
            assertEquals(0, backend.count("$SUNRISE/api/v1/visits/v1/finish"))
        }

    @Test
    fun without_clinical_write_no_visit_starts() =
        runTest {
            val backend = FakeBackend()
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("clinical.read"))
            assertEquals(
                VisitState.NotAllowed,
                VisitStateHolder(clinic, "p1", null, null, FakeDictation(), backgroundScope).state.value,
            )
        }

    @Test
    fun my_open_visit_is_carried_on_with_its_draft_note_instead_of_a_second_visit() =
        runTest {
            val backend = FakeBackend().apply { serveNotes() }
            backend.on("$SUNRISE/api/v1/patients/p1/visits", { json("""{"items":[$visit]}""") })
            val draft =
                note(4).replace(
                    "\"sections\":{}",
                    "\"sections\":{\"subjective\":\"• Cold sensitivity on 36\",\"plan\":\"• Desensitising paste\"}",
                )
            backend.on(
                "$SUNRISE/api/v1/visits/v1",
                {
                    json(
                        """{"visit":$visit,"notes":[$draft],"procedures":[],"chart_entries":[],"attachments":[],"observations":[]}""",
                    )
                },
            )
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("clinical.write"))
            val holder = VisitStateHolder(clinic, "p1", null, null, FakeDictation(), backgroundScope)
            val open = holder.state.first { it is VisitState.Open } as VisitState.Open
            assertEquals(
                listOf(
                    Bullet(1, BulletKind.Complaint, "Cold sensitivity on 36"),
                    Bullet(2, BulletKind.Advice, "Desensitising paste"),
                ),
                open.view.bullets,
            )
            assertEquals(NoteSave.Saved, open.view.save)
            assertTrue(
                backend.requests.none {
                    it.method.value == "POST" &&
                        it.url.encodedPath == "/api/v1/patients/p1/visits"
                },
            )
            holder.addBullet(BulletKind.Finding, "No caries")
            holder.state.first { backend.count("$SUNRISE/api/v1/notes/n1") == 1 }
            assertEquals(0, backend.count("$SUNRISE/api/v1/visits/v1/notes"), "the draft is edited, not a second note")
            assertEquals(
                "\"4\"",
                backend.requests.last { it.url.encodedPath == "/api/v1/notes/n1" }.headers["If-Match"],
            )
        }

    @Test
    fun a_patient_still_waiting_in_the_queue_starts_from_their_token() =
        runTest {
            val backend = FakeBackend()
            backend.on("$SUNRISE/api/v1/patients/p1/visits", { json("""{"items":[]}""") })
            backend.on(
                "$SUNRISE/api/v1/queue",
                {
                    json(
                        """{"date":"2026-10-08","items":[${com.aarogyam.staff.walkin.tokenJson("t0", patientId = "p2")},
                           ${com.aarogyam.staff.walkin.tokenJson("t1")}]}""",
                    )
                },
            )
            backend.on(
                "$SUNRISE/api/v1/queue/t1/start-visit",
                {
                    json(
                        """{"visit":$visit,"created":true,"token":${com.aarogyam.staff.walkin.tokenJson(
                            "t1",
                            status = "in_chair",
                        )}}""",
                    )
                },
            )
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("clinical.write"))
            val holder = VisitStateHolder(clinic, "p1", null, null, FakeDictation(), backgroundScope)
            holder.state.first { it is VisitState.Open }
            assertEquals(1, backend.count("$SUNRISE/api/v1/queue/t1/start-visit"))
            assertTrue(
                backend.requests.none {
                    it.method.value == "POST" &&
                        it.url.encodedPath == "/api/v1/patients/p1/visits"
                },
            )
        }

    @Test
    fun bullets_come_back_from_saved_sections_unless_there_is_an_assessment() {
        val bullets =
            listOf(
                Bullet(1, BulletKind.Complaint, "a"),
                Bullet(2, BulletKind.Complaint, "b"),
                Bullet(3, BulletKind.Finding, "c"),
            )
        assertEquals(bullets, bulletsOf(sectionsOf(bullets)))
        assertEquals(
            null,
            bulletsOf(
                com.aarogyam.staff.api.model
                    .NoteSections(subjective = "• a", assessment = "Caries"),
            ),
        )
    }

    @Test
    fun sections_join_bullets_by_kind() {
        val s =
            sectionsOf(
                listOf(
                    Bullet(1, BulletKind.Dictated, " a "),
                    Bullet(2, BulletKind.Complaint, "b"),
                    Bullet(3, BulletKind.Advice, "  "),
                ),
            )
        assertEquals("• a\n• b", s.subjective)
        assertEquals(null, s.objective)
        assertEquals(null, s.plan)
    }

    @Test
    fun closeWith_stops_dictation_and_saves_flushed_words_before_finishing() =
        runTest {
            val backend = FakeBackend().apply { serveNotes() }
            backend.on("$SUNRISE/api/v1/patients/p1/visits", { json(visit, HttpStatusCode.Created) })
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("clinical.write"))
            val dictation = FakeDictation()
            val holder = VisitStateHolder(clinic, "p1", null, null, dictation, backgroundScope)
            holder.state.first { it is VisitState.Open }
            holder.listen(DictationLanguage.English)
            runCurrent()
            dictation.say("mild tenderness on 36")
            runCurrent()
            holder.closeWith(null, null, null)
            holder.state.first { (it as? VisitState.Open)?.view?.closed == true }
            assertEquals(null, dictation.listening)
            assertEquals(1, backend.count("$SUNRISE/api/v1/visits/v1/notes"))
            assertEquals(1, backend.count("$SUNRISE/api/v1/visits/v1/finish"))
        }

    @Test
    fun sign_guards_concurrent_double_tap_and_sends_once() =
        runTest {
            val backend = FakeBackend().apply { serveNotes() }
            val started = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            backend.on("$SUNRISE/api/v1/patients/p1/visits", { json(visit, HttpStatusCode.Created) })
            backend.onSuspend(
                "$SUNRISE/api/v1/notes/n1/sign",
                {
                    started.complete(Unit)
                    release.await()
                    json(note(3).replace("\"draft\"", "\"signed\""))
                },
            )
            val graph = testGraph(backend, backgroundScope)
            val clinic = openClinic(backend, graph, this, listOf("clinical.write"))
            val holder = VisitStateHolder(clinic, "p1", null, null, FakeDictation(), backgroundScope)
            holder.state.first { it is VisitState.Open }
            holder.addBullet(BulletKind.Complaint, "Pain")
            holder.sign()
            started.await()
            holder.sign() // second tap while in flight is ignored
            release.complete(Unit)
            holder.state.first { (it as? VisitState.Open)?.view?.save == NoteSave.Signed }
            assertEquals(1, backend.count("$SUNRISE/api/v1/visits/v1/notes"))
            assertEquals(1, backend.count("$SUNRISE/api/v1/notes/n1/sign"))
        }
}

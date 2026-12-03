package com.aarogyam.staff

import com.aarogyam.staff.api.model.MyClinic
import com.aarogyam.staff.desk.PaymentJob
import com.aarogyam.staff.desk.encodeJob
import com.aarogyam.staff.desk.registerDeskPayments
import com.aarogyam.staff.device.PreferenceKey
import com.aarogyam.staff.outbox.OutboxKind
import com.sakalya.mobile.auth.SessionState
import com.sakalya.mobile.core.IdempotencyKey
import com.sakalya.mobile.core.Outcome
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AppGraphSecurityTest {
    @Test
    fun appGraphRegistersDeskPaymentSenderByDefaultAndDeliversQueuedPayments() =
        runTest {
            val backend = FakeBackend()
            val graph = testGraph(backend, backgroundScope)
            assertTrue(graph.hasSender(OutboxKind.Payment))
            // Calling registerDeskPayments() again is idempotent.
            graph.registerDeskPayments()
            assertTrue(graph.hasSender(OutboxKind.Payment))

            val clinic = openClinic(backend, graph, this, listOf("billing.read", "billing.write"))
            val paymentsRoute = "$SUNRISE/api/v1/payments"
            backend.on(
                paymentsRoute,
                {
                    json(
                        """{"id":"pay-1","number":"RCP-1","patient":{"id":"p1","name":"Meera Shah","number":"SD-1042"},
                           "amount_paise":50000,"method":"cash","status":"received","allocated_paise":0,
                           "unallocated_paise":50000,"received_at":"2026-10-09T04:30:00Z","allocations":[]}""",
                        HttpStatusCode.Created,
                    )
                },
            )
            val key = IdempotencyKey.generate().toString()
            val job = PaymentJob(clinicSlug = clinic.slug, patientId = "p1", method = "Cash", amountPaise = 50_000)
            graph.outbox.enqueue(OutboxKind.Payment, encodeJob(job), key)
            graph.outbox.pending.first { it == 0 }
            assertEquals(1, backend.count(paymentsRoute))
            assertEquals(0, graph.outbox.unsentCount())
        }

    @Test
    fun clinicDirectoryClearDuringInFlightOpenDoesNotWriteBackPreviousUsersContext() =
        runTest {
            val backend = FakeBackend()
            val started = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            backend.onSuspend(
                "$SUNRISE/api/v1/session",
                {
                    started.complete(Unit)
                    release.await()
                    json(sessionBody(listOf("patients.read")))
                },
            )
            val graph = testGraph(backend, backgroundScope)
            val clinic =
                MyClinic(
                    orgId = "org-1",
                    slug = "sunrise",
                    name = "Sunrise Dental",
                    roleKey = "doctor",
                    roleName = "Doctor",
                )
            val opening = async { graph.directory.open(clinic) }
            started.await()
            // Sign-out clears directory while open() is still awaiting /session.
            graph.directory.clear()
            release.complete(Unit)
            assertIs<Outcome.Failure<*>>(opening.await())
            assertNull(graph.directory.current.value)
            assertNull(graph.directory.opened("sunrise"))
        }

    @Test
    fun clinicDirectoryClearDuringInFlightClinicsDoesNotCachePreviousUsersList() =
        runTest {
            val backend = FakeBackend()
            val started = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            backend.onSuspend(
                "$DEMO_APP/api/v1/me",
                {
                    started.complete(Unit)
                    release.await()
                    json(ME_TWO_CLINICS)
                },
            )
            val graph = testGraph(backend, backgroundScope)
            val fetching = async { graph.directory.clinics() }
            started.await()
            graph.directory.clear()
            release.complete(Unit)
            assertIs<Outcome.Failure<*>>(fetching.await())
            // Next call must fetch from the server rather than returning a stale cached list.
            backend.on(
                "$DEMO_APP/api/v1/me",
                { json("""{"clinics":[],"console_access":false,"staff_mfa_required":false}""") },
            )
            val fresh = assertIs<Outcome.Success<List<MyClinic>>>(graph.directory.clinics())
            assertTrue(fresh.value.isEmpty())
            assertEquals(2, backend.count("$DEMO_APP/api/v1/me"))
        }

    @Test
    fun signOutClearsAvatarChoiceAndCachedAvatarState() =
        runTest {
            val backend = FakeBackend()
            val graph = testGraph(backend, backgroundScope)
            signIn(graph, backend)
            graph.preferences.set(PreferenceKey.AvatarChoice, "d3")
            graph.signOut()
            graph.sessionState.first { it is SessionState.SignedOut }
            runCurrent()
            assertNull(graph.preferences.get(PreferenceKey.AvatarChoice))
        }
}

package com.aarogyam.staff.signin

import com.aarogyam.staff.AppGraph
import com.aarogyam.staff.FakeBackend
import com.aarogyam.staff.SUPABASE
import com.aarogyam.staff.json
import com.aarogyam.staff.jwt
import com.aarogyam.staff.sessionJson
import com.aarogyam.staff.testGraph
import com.sakalya.mobile.auth.EmailAddress
import com.sakalya.mobile.auth.OneTimeCode
import com.sakalya.mobile.auth.SessionState
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull

class SecondFactorStateHolderTest {
    private val factor = "6f1d2c3b-0000-4000-8000-00000000f001"

    private fun FakeBackend.withFactor(verify: Boolean = true) {
        on("$SUPABASE/auth/v1/verify", { json(sessionJson(jwt("one", aal = "aal1"))) })
        on(
            "$SUPABASE/auth/v1/user",
            { json("""{"factors":[{"id":"$factor","factor_type":"totp","status":"verified"}]}""") },
        )
        on("$SUPABASE/auth/v1/factors/$factor/challenge", { json("""{"id":"ch-1"}""") })
        on(
            "$SUPABASE/auth/v1/factors/$factor/verify",
            if (verify) {
                { json(sessionJson(jwt("two", aal = "aal2"), "r2")) }
            } else {
                { json("""{"error_code":"mfa_verification_failed"}""", HttpStatusCode.UnprocessableEntity) }
            },
        )
    }

    /** The emailed code, answered with an `aal1` session (the shared `signIn` helper would answer without `aal`). */
    private suspend fun signInOneStep(graph: AppGraph) {
        val email = requireNotNull(EmailAddress.parse("asha.patil@example.com"))
        graph.sessions.verifyEmailCode(email, requireNotNull(OneTimeCode.parse("123456")))
    }

    @Test
    fun a_turned_on_authenticator_holds_sign_in_until_its_code() =
        runTest {
            val backend = FakeBackend().apply { withFactor() }
            val graph = testGraph(backend, backgroundScope)
            signInOneStep(graph)
            assertIs<SessionState.SecondFactorNeeded>(graph.sessions.state.value)
            val holder = graph.secondFactor(backgroundScope)
            holder.onCodeChange("12 34 56")
            holder.submit()
            graph.sessions.state.first { it is SessionState.SignedIn }
            assertNull(holder.state.value.error)
        }

    @Test
    fun a_short_code_is_not_sent() =
        runTest {
            val backend = FakeBackend().apply { withFactor() }
            val graph = testGraph(backend, backgroundScope)
            signInOneStep(graph)
            val holder = graph.secondFactor(backgroundScope)
            holder.onCodeChange("12345")
            holder.submit()
            assertEquals(SignInError.InvalidCode, holder.state.value.error)
            assertEquals(0, backend.requests.count { it.url.encodedPath.endsWith("/challenge") })
        }

    @Test
    fun a_wrong_code_says_so_and_clears_the_field() =
        runTest {
            val backend = FakeBackend().apply { withFactor(verify = false) }
            val graph = testGraph(backend, backgroundScope)
            signInOneStep(graph)
            val holder = graph.secondFactor(backgroundScope)
            holder.onCodeChange("654321")
            holder.submit()
            val failed = holder.state.first { it.error != null }
            assertEquals(SignInError.CodeRejected, failed.error)
            assertEquals("", failed.code)
            assertIs<SessionState.SecondFactorNeeded>(graph.sessions.state.value)
        }
}

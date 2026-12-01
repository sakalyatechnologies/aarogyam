package com.aarogyam.staff.signin

import com.sakalya.mobile.auth.OneTimeCode
import com.sakalya.mobile.auth.SessionManager
import com.sakalya.mobile.core.ApiError
import com.sakalya.mobile.core.ApiErrorKind
import com.sakalya.mobile.core.ErrorCode
import com.sakalya.mobile.core.Outcome
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** The authenticator-app code screen. */
data class SecondFactorState(
    val code: String = "",
    val busy: Boolean = false,
    val error: SignInError? = null,
)

/**
 * The second step of sign-in, shown while the session is `SecondFactorNeeded` (the person turned
 * on an authenticator app on the website). A verified code moves the session to signed in; the
 * app's root observes it, so this holder never navigates. The code is never logged.
 */
class SecondFactorStateHolder(
    private val sessions: SessionManager,
    private val scope: CoroutineScope,
) {
    private val mutableState = MutableStateFlow(SecondFactorState())

    val state: StateFlow<SecondFactorState> = mutableState.asStateFlow()

    fun onCodeChange(text: String) =
        mutableState.update { it.copy(code = text.filter(Char::isDigit).take(CODE_LENGTH), error = null) }

    /** Verifies the six digits from the authenticator app. */
    fun submit() {
        val current = mutableState.value
        if (current.busy) return
        val code =
            OneTimeCode.parse(current.code)?.takeIf { current.code.length == CODE_LENGTH }
                ?: return mutableState.update { it.copy(error = SignInError.InvalidCode) }
        mutableState.update { it.copy(busy = true, error = null) }
        scope.launch {
            when (val verified = sessions.verifySecondFactor(code)) {
                is Outcome.Success -> {
                    mutableState.update { it.copy(busy = false) }
                }

                is Outcome.Failure -> {
                    mutableState.update {
                        it.copy(
                            busy = false,
                            code = "",
                            error = error(verified.error),
                        )
                    }
                }
            }
        }
    }

    private fun error(error: ApiError): SignInError =
        when {
            error.code == ErrorCode.Offline -> SignInError.Offline
            error.kind == ApiErrorKind.Transport -> SignInError.Network
            error.kind == ApiErrorKind.TooManyRequests -> SignInError.TooManyAttempts
            error.kind in REFUSED -> SignInError.CodeRejected
            else -> SignInError.Unknown
        }

    private companion object {
        const val CODE_LENGTH = 6
        val REFUSED =
            setOf(
                ApiErrorKind.BadRequest,
                ApiErrorKind.Unprocessable,
                ApiErrorKind.Forbidden,
                ApiErrorKind.NotFound,
                ApiErrorKind.Unauthenticated,
            )
    }
}

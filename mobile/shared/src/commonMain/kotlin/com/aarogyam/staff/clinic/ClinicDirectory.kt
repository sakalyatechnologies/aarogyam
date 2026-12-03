package com.aarogyam.staff.clinic

import com.aarogyam.staff.ScreenError
import com.aarogyam.staff.SyncLock
import com.aarogyam.staff.api.AppApi
import com.aarogyam.staff.api.ClinicApi
import com.aarogyam.staff.api.model.MyClinic
import com.aarogyam.staff.api.model.Session
import com.aarogyam.staff.config.Hosts
import com.sakalya.mobile.core.ApiError
import com.sakalya.mobile.core.ErrorCode
import com.sakalya.mobile.core.Logger
import com.sakalya.mobile.core.Outcome
import com.sakalya.mobile.http.BaseUrl
import io.ktor.client.HttpClient
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.datetime.TimeZone

/** An open clinic: its host, API, session and how to draw it. Reused until sign-out. */
class ClinicContext(
    val slug: String,
    val api: ClinicApi,
    val session: Session,
    /** The member's role as the clinic names it ("Dental assistant"), from `/me`. */
    val roleName: String = session.membership.roleKey,
) {
    /** The brand colour and mode from the session. */
    val branding: ClinicBranding = ClinicBranding.of(session.clinic)

    /** The clinic's time zone; times are never shown in the phone's. */
    val timeZone: TimeZone = runCatching { TimeZone.of(session.clinic.timezone) }.getOrDefault(TimeZone.UTC)

    /** Permission keys the role holds; anything missing is denied. */
    val permissions: Set<String> = session.membership.permissions.toSet()

    /** After End visit, "Bill later" replaces "Send to desk": see [billsLater]. */
    val billsLater: Boolean = billsLater(permissions, session.othersCollect)

    /** Doctors and rooms, fetched once per clinic and reused by every screen. */
    val reference: ReferenceData = ReferenceData(api)
}

/**
 * The person's clinics and the open one. Caches `/me` and each clinic's `/session`, so moving
 * between screens never refetches reference data; [clear] drops everything at sign-out.
 */
class ClinicDirectory(
    private val hosts: Hosts,
    private val clientFor: (BaseUrl) -> HttpClient,
    private val log: Logger = Logger("aarogyam.clinics"),
) {
    private val lock = SyncLock()
    private val mutex = Mutex()
    private var generation = 0L
    private var clinics: List<MyClinic>? = null
    private val contexts = mutableMapOf<String, ClinicContext>()
    private val mutableCurrent = MutableStateFlow<ClinicContext?>(null)

    /** The clinic the person is working in, or null while choosing. */
    val current: StateFlow<ClinicContext?> = mutableCurrent.asStateFlow()

    /** The person's clinics, from the cache unless [refresh]. */
    suspend fun clinics(refresh: Boolean = false): Outcome<List<MyClinic>, ApiError> =
        mutex.withLock {
            val (gen, cached) = lock.withLock { generation to clinics }
            if (!refresh && cached != null) return@withLock Outcome.Success(cached)
            val app = hosts.app() ?: return@withLock Outcome.Failure(ScreenError.notConfigured())
            when (val me = AppApi(clientFor(app)).me()) {
                is Outcome.Success -> {
                    val stale =
                        lock.withLock {
                            if (generation == gen) {
                                clinics = me.value.clinics
                                false
                            } else {
                                true
                            }
                        }
                    if (stale) Outcome.Failure(signedOutError()) else Outcome.Success(me.value.clinics)
                }

                is Outcome.Failure -> {
                    me.also { log.warn("clinics.load_failed") { code("error", it.error.code.value) } }
                }
            }
        }

    /** Calls on the app host (registration, invitations), or null when this build has none. */
    fun appApi(): AppApi? = hosts.app()?.let { AppApi(clientFor(it)) }

    /** Opens [clinic]: loads its session once, then makes it [current]. */
    suspend fun open(clinic: MyClinic): Outcome<ClinicContext, ApiError> =
        mutex.withLock {
            val (gen, cached) = lock.withLock { generation to contexts[clinic.slug] }
            if (cached != null) {
                val stale =
                    lock.withLock {
                        if (generation == gen) {
                            mutableCurrent.value = cached
                            false
                        } else {
                            true
                        }
                    }
                return@withLock if (stale) Outcome.Failure(signedOutError()) else Outcome.Success(cached)
            }
            val base =
                hosts.clinic(clinic.slug, clinic.host)
                    ?: return@withLock Outcome.Failure(ScreenError.notConfigured())
            val api = ClinicApi(clientFor(base), base.toString().trimEnd('/'))
            when (val session = api.session()) {
                is Outcome.Success -> {
                    val context = ClinicContext(clinic.slug, api, session.value, clinic.roleName)
                    val stale =
                        lock.withLock {
                            if (generation == gen) {
                                contexts[clinic.slug] = context
                                mutableCurrent.value = context
                                false
                            } else {
                                true
                            }
                        }
                    if (stale) {
                        Outcome.Failure(signedOutError())
                    } else {
                        log.info("clinic.opened") { id("org", clinic.orgId) }
                        Outcome.Success(context)
                    }
                }

                is Outcome.Failure -> {
                    session.also { log.warn("clinic.open_failed") { code("error", it.error.code.value) } }
                }
            }
        }

    /** The clinic already opened this run, or null (after a restart, until the person opens it). */
    fun opened(slug: String): ClinicContext? = lock.withLock { contexts[slug] }

    /** Leaves the open clinic and returns to the picker, keeping the caches. */
    fun leave() {
        lock.withLock { mutableCurrent.value = null }
    }

    /** Forgets every clinic (sign-out). */
    fun clear() {
        lock.withLock {
            generation++
            clinics = null
            contexts.clear()
            mutableCurrent.value = null
        }
    }

    private fun signedOutError(): ApiError =
        ApiError(ErrorCode.Unauthenticated, "signed out", status = null, requestId = null)
}

/**
 * Whether the member collects and nobody else does: `others_collect` is false (the server sends it
 * only to members with `billing.write` or `payments.collect`). Wrap up then shows Collect now and
 * "Bill later" (the same `ready_to_bill` finish as Send to desk). Missing or true keeps Send to desk.
 */
internal fun billsLater(
    permissions: Set<String>,
    othersCollect: Boolean?,
): Boolean = othersCollect == false && ("billing.write" in permissions || "payments.collect" in permissions)

package com.aarogyam.staff.android

import android.app.Application
import androidx.appcompat.app.AppCompatDelegate
import com.aarogyam.staff.AppGraph
import com.aarogyam.staff.android.device.FilesDirOutboxFile
import com.aarogyam.staff.android.device.SharedPreferencesStore
import com.aarogyam.staff.android.push.AarogyamMessagingService
import com.aarogyam.staff.android.push.PushInbox
import com.aarogyam.staff.android.ui.applyAppearance
import com.aarogyam.staff.android.ui.visit.AndroidDictation
import com.aarogyam.staff.config.AppConfig
import com.aarogyam.staff.config.AppEnvironment
import com.aarogyam.staff.device.AppearancePreference
import com.aarogyam.staff.outbox.AndroidOutboxFiles
import com.aarogyam.staff.outbox.JsonOutboxPersistence
import com.aarogyam.staff.outbox.PersistentOutboxStore
import com.sakalya.mobile.http.ConnectivityNetworkMonitor
import com.sakalya.mobile.securestorage.PlatformSecureStore
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.util.Locale

/** Whether the app graph is ready. */
sealed interface GraphState {
    data object Starting : GraphState

    /** The build has no Supabase URL or key. */
    data object NotConfigured : GraphState

    data class Ready(
        val graph: AppGraph,
    ) : GraphState
}

/** Holds the one [AppGraph] for the process. */
class AarogyamApp : Application() {
    private val scope = MainScope()
    private val mutableGraph = MutableStateFlow<GraphState>(GraphState.Starting)

    /** The graph once it is built. */
    val graph: StateFlow<GraphState> = mutableGraph.asStateFlow()

    override fun onCreate() {
        super.onCreate()
        AarogyamMessagingService.ensureChannel(this)
        // Light or dark as picked in More, before the first screen draws.
        applyAppearance(AppearancePreference.stored(SharedPreferencesStore(this)))
        val config =
            AppConfig(
                environment = AppEnvironment.valueOf(BuildConfig.ENVIRONMENT),
                version = "${BuildConfig.VERSION_NAME}-${BuildConfig.VERSION_CODE}",
                debug = BuildConfig.DEBUG,
                supabaseUrl = BuildConfig.SUPABASE_URL,
                supabaseKey = BuildConfig.SUPABASE_KEY,
                prodAppHost = BuildConfig.PROD_APP_HOST,
            )
        scope.launch {
            val graph =
                AppGraph.create(
                    config,
                    PlatformSecureStore(this@AarogyamApp, "aarogyam"),
                    scope,
                    ConnectivityNetworkMonitor(this@AarogyamApp),
                    preferences = SharedPreferencesStore(this@AarogyamApp),
                    dictation = AndroidDictation(this@AarogyamApp),
                    outboxStore = PersistentOutboxStore(JsonOutboxPersistence(FilesDirOutboxFile(this@AarogyamApp))),
                    outboxFiles = AndroidOutboxFiles(this@AarogyamApp),
                )
            // The app's language (or the phone's) goes with the device registration at sign-in.
            val chosen = AppCompatDelegate.getApplicationLocales().toLanguageTags()
            graph?.push?.setLocale(chosen.ifEmpty { Locale.getDefault().toLanguageTag() })
            if (graph != null) {
                // The FCM token (a refreshed one arrives through the service) goes to the server once signed in.
                launch { PushInbox.token.collect { it?.let(graph.push::setFcmToken) } }
                PushInbox.fetchToken(this@AarogyamApp)
            }
            mutableGraph.value = graph?.let(GraphState::Ready) ?: GraphState.NotConfigured
        }
    }
}

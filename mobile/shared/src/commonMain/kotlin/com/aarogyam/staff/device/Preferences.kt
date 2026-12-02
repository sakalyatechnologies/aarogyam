package com.aarogyam.staff.device

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

/** A setting kept on this device only: not secret, not synced, gone when the app is removed. */
enum class PreferenceKey(
    val storageName: String,
) {
    /** Which illustrated avatar the person picked, by its art ID. */
    AvatarChoice("avatar_choice"),

    /** Each person's voice-notes language on this device, as `user id=tag` pairs ([VoiceLanguagePreference]). */
    DictationLanguage("dictation_language"),

    /** The random ID of this installation, the key of its push registration. Not secret. */
    PushInstallationId("push_installation_id"),

    /** A fingerprint of the token and locale the server last accepted; never the token itself. */
    PushSent("push_sent"),

    /** `1` once the pre-prompt for alerts was answered, so it is not asked again. */
    PushAsked("push_asked"),

    /** `light` or `dark` when picked in More; absent follows the phone ([AppearancePreference]). */
    Appearance("appearance"),

    /** The slug of the clinic last opened, so a cold start goes straight back in. Cleared at sign-out. */
    LastClinic("last_clinic"),
}

/**
 * Small device settings (SharedPreferences on Android, UserDefaults on iOS). Never holds tokens,
 * health data or anything that identifies a patient.
 */
interface Preferences {
    /** The stored value, or null when none was set. */
    fun get(key: PreferenceKey): String?

    /** Stores [value], or removes the key when it is null. */
    fun set(
        key: PreferenceKey,
        value: String?,
    )
}

/**
 * Preferences held in memory: the default before a platform store is passed, and for tests.
 * An immutable map swapped atomically, because push registration reads it from another thread while sign-out writes.
 */
class MemoryPreferences : Preferences {
    private val values = MutableStateFlow(emptyMap<PreferenceKey, String>())

    override fun get(key: PreferenceKey): String? = values.value[key]

    override fun set(
        key: PreferenceKey,
        value: String?,
    ) {
        values.update { if (value == null) it - key else it + (key to value) }
    }
}

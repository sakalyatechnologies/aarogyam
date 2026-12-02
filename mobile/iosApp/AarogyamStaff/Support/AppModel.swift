import Foundation
import Observation
// Named imports: the shared `Observation` model would otherwise hide Swift's `Observation` module
// from the `@Observable` macro.
import class AarogyamShared.AppGraph
import class AarogyamShared.ClinicContext
import class AarogyamShared.InviteLink
import class AarogyamShared.PushTap
import class AarogyamShared.MyClinic
import class AarogyamShared.IosAppKt
import protocol AarogyamShared.SessionState

struct PushPending {
    var token: String?
    var tap: PushTap?
}

/// Builds the shared app graph once and exposes the session and the open clinic to SwiftUI.
@MainActor
@Observable
final class AppModel {
    enum Phase {
        case starting
        /// The build has no Supabase URL or key.
        case notConfigured
        case ready(AppGraph)
    }

    private(set) var phase: Phase = .starting
    private(set) var session: SessionState?
    private(set) var clinic: ClinicContext?
    /// False while a cold start is still reopening the last or only clinic (the splash stays up, briefly).
    private(set) var launchSettled = false
    /// After the person leaves a clinic, the picker waits for a tap even with only one clinic.
    var choseToLeave = false
    /// An invitation link (opened as `aarogyam://invite#...` or pasted) waiting for sign-in and Join.
    var pendingInvite: String?

    /// Set by a tapped push, cleared by MainTabs once it has opened the screen.
    var pushTarget: PushTarget?
    /// A token or tap that came before the graph or the sign-in was ready (see AppModel+Push).
    @ObservationIgnored var pushState = PushPending()

    @ObservationIgnored private let speech = SpeechDictation()
    @ObservationIgnored private var watchers: [Task<Void, Never>] = []

    /// Takes a URL the system opened the app with; only `aarogyam://invite#<token>` links count.
    func handle(url: URL) {
        guard url.scheme == "aarogyam", url.host == "invite", InviteLink.shared.parse(text: url.absoluteString) != nil else { return }
        pendingInvite = url.absoluteString
    }

    func start() async {
        guard case .starting = phase else { return }
        let config = BuildSettings.current()
        guard let graph = try? await IosAppKt.createAppGraph(config: config, dictation: speech) else {
            phase = .notConfigured
            return
        }
        #if DEBUG && AARO_ENV_Local
        // Screenshot runs: `SIMCTL_CHILD_AAROGYAM_DEV_SIGN_OUT=1` starts from the signed-out screens.
        if ProcessInfo.processInfo.environment["AAROGYAM_DEV_SIGN_OUT"] != nil { graph.signOut() }
        #endif
        session = graph.sessionState.value
        clinic = graph.directory.current.value
        launchSettled = graph.launchSettled.value.boolValue
        phase = .ready(graph)
        flushPush()
        watchers = [
            Task { [weak self] in
                for await state in graph.sessionState {
                    self?.session = state
                    self?.flushPush()
                }
            },
            Task { [weak self] in
                for await open in graph.directory.current { self?.clinic = open }
            },
            Task { [weak self] in
                for await settled in graph.launchSettled { self?.launchSettled = settled.boolValue }
            },
        ]
    }
}

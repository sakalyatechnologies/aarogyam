import AarogyamShared
import SakalyaUI
import SwiftUI

/// Where a Patient 360 push goes; carries the ID only, never a name.
struct PatientRoute: Hashable {
    let id: String
}

/// The signed-in shell of the v7 design: the system tab bar (glass on iOS 26) with the tabs the
/// role's permissions give (NavModel), and the bar action (walk-in or add expense) as a glass
/// toolbar button. Each tab keeps its state holder while the person moves between tabs.
struct MainTabs: View {
    let graph: AppGraph
    let clinic: ClinicContext
    /// A tapped push asking for a screen; cleared once opened.
    @Binding var pushTarget: PushTarget?
    let onSwitchClinic: () -> Void
    @State private var clinicCount: Int32 = 1
    @State private var selected: NavTab = .today
    @State private var patientsPath: [PatientRoute] = []
    @State private var todayPath: [PatientRoute] = []
    @State private var todayVisit: VisitRoute?
    @State private var schedulePath: [PatientRoute] = []
    /// The Schedule segment Today asked for (0 Queue, 1 Day); the tab applies it and clears it.
    @State private var scheduleRequest: Int?
    @State private var walkIn = false
    @State private var patientQR = false
    @State private var qrTab = PatientQrTab.checkIn
    @State private var addExpense = false
    @State private var morePath: [MoreRoute] = []
    @State private var expenseRevision = 0
    @State private var intake: IntakeRequest?
    @State private var intakeBooking: DeskPayTarget?
    @State private var tasksOpen = false
    @State private var unpaidBillsOpen = false
    @State private var patientsFilterRequest: PatientFilter?
    @State private var deskRevision = 0

    private var nav: NavModel { NavModel.companion.of(permissions: clinic.permissions, clinicCount: clinicCount) }

    var body: some View {
        let nav = nav
        TabView(selection: $selected) {
            ForEach(nav.tabs, id: \.self) { tab in
                content(tab, nav: nav)
                    .tabItem { Label { Text(tab.title) } icon: { V7Icon.image(tab.iconName) } }
                    .tag(tab)
            }
        }
        .minimizingTabBar()
        .onAppear {
            if !nav.tabs.contains(selected), let first = nav.tabs.first { selected = first }
        }
        .onChange(of: nav.tabs) { _, tabs in
            if !tabs.contains(selected), let first = tabs.first { selected = first }
        }
        .background {
            // v10 hooks (plan R4): each draws nothing until its screen is built, in its own file.
            RoutesV10Desk.hook(graph: graph, clinic: clinic)
            RoutesV10Intake.hook(graph: graph, clinic: clinic)
            RoutesV10Doctor.hook(graph: graph, clinic: clinic)
            RoutesV10Tasks.hook(graph: graph, clinic: clinic)
        }
        .sheet(item: $intake) { request in
            // The same three endings as the "+" flow: check in now, book a visit, or just save.
            RoutesV10Intake.screen(
                graph: graph, clinic: clinic, phone: request.phone.isEmpty ? nil : request.phone, family: request.family,
                ends: IntakeEnds(
                    onBook: clinic.permissions.contains("appointments.write")
                        ? { intakeBooking = DeskPayTarget(patientId: $0, name: $1) } : nil,
                    onOpen: { id in
                        intake = nil
                        openPatient(id)
                    }
                )
            ) {
                intake = nil
                deskRevision += 1
            }
            .sheet(item: $intakeBooking) { target in
                PatientBookSheet(graph: graph, clinic: clinic, patientId: target.patientId, name: target.name)
            }
        }
        .sheet(isPresented: $tasksOpen) { RoutesV10Tasks.screen(graph: graph, clinic: clinic) }
        .sheet(isPresented: $unpaidBillsOpen) { UnpaidBillsSheet(graph: graph, clinic: clinic) }
        .sheet(isPresented: $walkIn) { RoutesDesk.sheet(graph: graph, clinic: clinic) }
        .sheet(isPresented: $patientQR) { PatientQRSheet(graph: graph, clinic: clinic, start: qrTab) }
        .sheet(isPresented: $addExpense, onDismiss: { expenseRevision += 1 }) { ExpenseSheetHost(graph: graph, clinic: clinic) }
        .devClinicalHooks(graph: graph, clinic: clinic, selected: $selected, morePath: $morePath)
        .task { clinicCount = await countClinics() }
        .onChange(of: pushTarget, initial: true) { _, target in
            guard let target else { return }
            pushTarget = nil
            openPush(target.destination, nav: nav)
        }
        #if DEBUG && AARO_ENV_Local
        .onAppear {
            if let tab = DevLaunch.tab { selected = tab }
            if DevLaunch.sheet == "walkin" { walkIn = true }
            if DevLaunch.sheet == "patientqr" { patientQR = true }
            if DevLaunch.sheet == "patientqrbook" { qrTab = .book; patientQR = true }
            if DevLaunch.sheet == "team" {
                selected = .more
                morePath = [.team]
            }
            // `SIMCTL_CHILD_AAROGYAM_DEV_PATIENT=<patient id>` opens that patient's page on Patients.
            if let id = ProcessInfo.processInfo.environment["AAROGYAM_DEV_PATIENT"] {
                selected = .patients
                patientsPath = [PatientRoute(id: id)]
            }
        }
        #endif
    }

    /// Opens a patient's page on the tab the person is on (from the intake's "Open profile").
    private func openPatient(_ id: String) {
        switch selected {
        case .schedule: schedulePath.append(PatientRoute(id: id))
        case .today: todayPath.append(PatientRoute(id: id))
        default:
            selected = .patients
            patientsPath.append(PatientRoute(id: id))
        }
    }

    @ViewBuilder private func content(_ tab: NavTab, nav: NavModel) -> some View {
        switch tab {
        case .today:
            NavigationStack(path: $todayPath) {
                VStack(spacing: 0) {
                    if clinic.permissions.contains("clinical.write") {
                        // Sized to its rows: an empty host must not split the screen with Today.
                        RoutesV10Doctor.waitingTop(graph: graph, clinic: clinic) { todayVisit = $0 }
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if TodayV10Logic.usesDesk(permissions: clinic.permissions) {
                        RoutesV10Desk.home(
                            graph: graph, clinic: clinic, onNewPatient: { intake = IntakeRequest(phone: $0, family: $1) },
                            onOpenPatient: { todayPath.append(PatientRoute(id: $0)) }
                        )
                        .id(deskRevision)
                    } else {
                        RoutesA.today(
                            graph: graph, clinic: clinic, onOpenPatient: { todayPath.append(PatientRoute(id: $0)) },
                            onOpenSchedule: { scheduleRequest = $0; selected = .schedule },
                            onOpenNotification: { openNotification($0, nav: nav) }, onAddExpense: { addExpense = true }
                        )
                    }
                }
                .toolbar {
                    if TodayV10Logic.showsTasksOnHome(permissions: clinic.permissions) {
                        ToolbarItem(placement: .topBarLeading) {
                            Button { tasksOpen = true } label: {
                                HStack(spacing: 4) {
                                    Image(systemName: "checklist")
                                    RoutesV10Tasks.badge(graph: graph, clinic: clinic)
                                }
                            }
                            .accessibilityLabel(String(localized: "tasks10.title", table: "TasksV10"))
                        }
                    }
                }
                .barAction(nav.action, walkIn: $walkIn, addExpense: $addExpense, permissions: clinic.permissions)
                .homeBarIcons(onQR: { qrTab = .checkIn; patientQR = true })
                .brandMark(onTap: goHome)
                .patientDestination(graph: graph, clinic: clinic)
                .navigationDestination(item: $todayVisit) { VisitScreen(graph: graph, clinic: clinic, route: $0) }
            }
        case .patients:
            NavigationStack(path: $patientsPath) {
                ScreenHost(make: { graph.patients(clinic: clinic, screen: $0) }, state: { $0.state }) { holder, state in
                    PatientsScreen(holder: holder, state: state, onOpen: { patientsPath.append(PatientRoute(id: $0)) }, filterRequest: $patientsFilterRequest)
                }
                .barAction(nav.action, walkIn: $walkIn, addExpense: $addExpense, permissions: clinic.permissions)
                .brandMark(onTap: goHome)
                .patientDestination(graph: graph, clinic: clinic)
            }
        case .schedule:
            NavigationStack(path: $schedulePath) {
                ScheduleTab(
                    graph: graph, clinic: clinic, onOpenPatient: { schedulePath.append(PatientRoute(id: $0)) }, onWalkIn: { walkIn = true },
                    request: $scheduleRequest
                )
                    .barAction(nav.action, walkIn: $walkIn, addExpense: $addExpense, permissions: clinic.permissions)
                    .brandMark(onTap: goHome)
                    .patientDestination(graph: graph, clinic: clinic)
            }
        case .expenses:
            NavigationStack {
                ClinicalRoutes.expensesPage(graph: graph, clinic: clinic, showsAdd: false)
                    .id(expenseRevision)
                    .barAction(nav.action, walkIn: $walkIn, addExpense: $addExpense, permissions: clinic.permissions)
                    .brandMark(onTap: goHome)
            }
        case .more:
            NavigationStack(path: $morePath) {
                MoreScreen(graph: graph, clinic: clinic, nav: nav, onSwitchClinic: onSwitchClinic, path: $morePath)
                    .brandMark(onTap: goHome)
            }
        }
    }

    /// The logo: back to the Today tab (the first one without it) with its stack at the root.
    private func goHome() {
        todayPath = []
        todayVisit = nil
        let tabs = nav.tabs
        selected = tabs.contains(.today) ? .today : (tabs.first ?? .today)
    }

    /// Opens the screen a tapped notification row names; falls back safely when the role lacks a tab.
    private func openNotification(_ destination: NotificationDestination, nav: NavModel) {
        switch destination {
        case .patient(let id):
            selected = .today
            todayPath = [PatientRoute(id: id)]
        case .schedule(let segment):
            if nav.tabs.contains(.schedule) {
                scheduleRequest = segment
                selected = .schedule
            } else {
                selected = .today
            }
        case .tasks where TodayV10Logic.showsTasks(permissions: clinic.permissions):
            selected = .today
            tasksOpen = true
        case .labs where nav.tabs.contains(.more):
            selected = .more
            morePath = [.labs]
        case .timeOff where nav.tabs.contains(.more) && nav.tiles.contains(.timeOff):
            selected = .more
            morePath = [.timeOff]
        case .stock where nav.tabs.contains(.more) && nav.tiles.contains(.stock):
            selected = .more
            morePath = [.stock]
        case .patientsRecalls where nav.tabs.contains(.patients):
            patientsPath = []
            patientsFilterRequest = .recalls
            selected = .patients
        case .unpaidBills:
            if clinic.permissions.contains("payments.collect") || clinic.permissions.contains("billing.read") {
                unpaidBillsOpen = true
            } else if nav.tabs.contains(.more) && nav.tiles.contains(.analytics) {
                selected = .more
                morePath = [.analytics]
            } else {
                selected = .today
            }
        default:
            selected = .today
        }
    }

    /// Opens the screen a tapped push names; Today when the role has no such screen.
    private func openPush(_ destination: PushDestination, nav: NavModel) {
        todayPath = []
        todayVisit = nil
        switch destination {
        case .tasks where TodayV10Logic.showsTasks(permissions: clinic.permissions):
            selected = .today
            tasksOpen = true
        case .labs where nav.tabs.contains(.more):
            selected = .more
            morePath = [.labs]
        case .timeOff where nav.tabs.contains(.more) && nav.tiles.contains(.timeOff):
            selected = .more
            morePath = [.timeOff]
        case .patient(let id):
            selected = .today
            todayPath = [PatientRoute(id: id)]
        case .chat(let id) where nav.tabs.contains(.more):
            selected = .more
            morePath = [.chats, .thread(id: id, title: "")]
        default:
            selected = .today
        }
    }

    /// The person's clinic count, for "Switch clinic"; one when it cannot be read.
    private func countClinics() async -> Int32 {
        guard let result = try? await graph.directory.clinics(refresh: false) else { return 1 }
        if case .success(let ok) = onEnum(of: result), let list = ok.value as? [Any] { return Int32(max(list.count, 1)) }
        return 1
    }
}

/// The shared module's tab (SwiftUI has its own `Tab`).
typealias NavTab = AarogyamShared.Tab

extension NavTab {
    var title: String {
        switch self {
        case .today: String(localized: "tab.today")
        case .patients: String(localized: "tab.patients")
        case .schedule: String(localized: "v7.tab.schedule")
        case .expenses: String(localized: "v7.tab.expenses")
        case .more: String(localized: "v7.tab.more")
        }
    }

    /// The mockup's tab icons (TABDEF): home, users, cal, wallet (finance's Expenses), grid.
    var iconName: String {
        switch self {
        case .today: "home"
        case .patients: "users"
        case .schedule: "cal"
        case .expenses: "wallet"
        case .more: "grid"
        }
    }
}

private extension View {
    /// The role's bar action as a glass toolbar button: New walk-in, or Add expense for finance.
    @ViewBuilder func barAction(
        _ action: PrimaryAction?, walkIn: Binding<Bool>, addExpense: Binding<Bool>, permissions: Set<String>
    ) -> some View {
        switch action {
        case .walkIn:
            toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    PlusMenu(walkIn: walkIn)
                }
            }
        case .addExpense:
            toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { addExpense.wrappedValue = true } label: {
                        Label { Text("v7.action.add_expense") } icon: { V7Icon.image("wallet") }
                    }
                }
            }
        default:
            self
        }
    }

    /// iOS 26 shrinks the glass tab bar while scrolling down; earlier systems keep it.
    @ViewBuilder func minimizingTabBar() -> some View {
        if #available(iOS 26.0, *) {
            tabBarMinimizeBehavior(.onScrollDown)
        } else {
            self
        }
    }
}

extension View {
    func patientDestination(graph: AppGraph, clinic: ClinicContext) -> some View {
        navigationDestination(for: PatientRoute.self) { route in
            ScreenHost(make: { graph.billing(clinic: clinic, patientId: route.id, screen: $0) }, state: { $0.state }) { billing, billingState in
                ScreenHost(make: { graph.patient360(clinic: clinic, patientId: route.id, screen: $0) }, state: { $0.state }) { holder, state in
                    Patient360Screen(
                        holder: holder, state: state, graph: graph, clinic: clinic, patientId: route.id,
                        billing: billing, billingState: billingState
                    )
                }
            }
        }
    }
}

/// The designed state for a page whose server support or screen is not built yet.
struct PreviewPage: View {
    let title: String
    @Environment(\.skTheme) private var theme

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: SkSpacing.l) {
                SkLargeTitleHeader(title)
                PreviewNotice()
            }
            .padding(.horizontal, SkSpacing.l)
        }
    }
}

/// "Preview: needs server support", the marker on every part of v7 the server cannot fill yet.
struct PreviewNotice: View {
    var text: String = String(localized: "v7.preview")
    @Environment(\.skTheme) private var theme

    var body: some View {
        HStack(spacing: SkSpacing.s) {
            V7Icon(name: "spark", size: 16, tint: theme.roles.onTertiaryContainer.color)
            Text(text).skTextStyle(SkTypeScale.caption).foregroundStyle(theme.roles.onTertiaryContainer.color)
        }
        .padding(.horizontal, SkSpacing.m)
        .padding(.vertical, SkSpacing.s)
        .background(theme.roles.tertiaryContainer.color, in: Capsule())
        .accessibilityElement(children: .combine)
    }
}

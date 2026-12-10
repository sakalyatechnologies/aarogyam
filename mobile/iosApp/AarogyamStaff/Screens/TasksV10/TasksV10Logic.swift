import AarogyamShared
import Foundation

/// Plain helpers for My tasks and the bell's notification kinds; no UI, so tests reach them.
enum TasksV10 {
    static func t(_ key: String.LocalizationValue) -> String { String(localized: key, table: "TasksV10") }

    /// The SF Symbol for an icon name from the shared set; anything else is the message bubble.
    static func symbol(_ icon: String) -> String {
        switch icon {
        case "clock": "clock"
        case "bell": "bell"
        case "check": "checkmark.circle"
        case "alert": "exclamationmark.triangle"
        case "calendar": "calendar"
        case "box": "shippingbox"
        default: "bubble.left"
        }
    }

    /// The localized title for a kind's `titleKey`, from the table its prefix names.
    static func title(key: String) -> String {
        let table = key.hasPrefix("d9.") ? "DeskV9" : key.hasPrefix("t7.") ? "TodayV7" : "TasksV10"
        return String(localized: String.LocalizationValue(key), table: table)
    }

    static func notificationTitle(kind: String) -> String {
        let info = NotificationKinds.shared.of(kind: kind)
        let key = info.known || info.titleKey == "v10.notif.generic" ? info.titleKey : "v10.notif.generic"
        return title(key: key)
    }

    static func notificationSymbol(kind: String) -> String { symbol(NotificationKinds.shared.of(kind: kind).icon) }

    /// `Due 4:30 pm`, with the day when it is not today; in the given zone (the device's by default).
    static func dueLabel(_ iso: String, zone: TimeZone = .current, now: Date = Date(), locale: Locale = .current) -> String? {
        guard let date = parse(iso) else { return nil }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zone
        let f = DateFormatter()
        f.locale = locale
        f.timeZone = zone
        f.setLocalizedDateFormatFromTemplate(cal.isDate(date, inSameDayAs: now) ? "jmm" : "dMMMjmm")
        return String(format: t("tasks10.due"), f.string(from: date))
    }

    static func parse(_ iso: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        if let d = f.date(from: iso) { return d }
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: iso)
    }

    static func emptyLabel() -> String { t("tasks10.empty") }
    static func overdueLabel() -> String { t("tasks10.overdue") }
    static func openLabel(_ count: Int) -> String { String(format: t("tasks10.open_count"), count) }
    static func photosLabel(_ count: Int) -> String { String(format: t("tasks10.photos"), count) }

    /// Whole units from the quantity field; nil for blank, zero or anything else.
    static func quantity(_ text: String) -> Int64? {
        guard let n = Int64(text.trimmingCharacters(in: .whitespaces)), n > 0 else { return nil }
        return n
    }
}

/// A bell row's colour family (redesign A); the view maps each to a theme role.
enum NotificationTint: Equatable {
    case queue, money, booking, clinical, neutral
}

/// The bell's scrollable filter pills (Option A).
enum NotificationFilter: CaseIterable, Hashable {
    case all, unread, queue, tasks, bookings
}

/// Where tapping a notification row in the bell sheet navigates.
enum NotificationDestination: Equatable {
    case patient(String)
    /// Opens the Schedule tab on a segment: 0 Queue, 1 Day, 3 Online bookings.
    case schedule(Int)
    case tasks
    case labs
    case timeOff
    case stock
    /// Opens the Patients tab pre-filtered to patients with follow-ups/recalls due.
    case patientsRecalls
    /// Opens the clinic's pending payments / unpaid bills list with direct Collect actions.
    case unpaidBills
}

extension TasksV10 {
    /// Queue rows teal, money warm, bookings indigo, clinical rose, the rest neutral.
    static func notificationTint(kind: String) -> NotificationTint {
        if kind == "collect_payment" { return .money }
        switch NotificationKinds.shared.of(kind: kind).category {
        case .queue: return .queue
        case .payment: return .money
        case .booking, .timeOff: return .booking
        case .lab, .recall, .patient: return .clinical
        default: return .neutral
        }
    }

    static func matches(_ filter: NotificationFilter, kind: String, read: Bool) -> Bool {
        switch filter {
        case .all: true
        case .unread: !read
        case .queue: NotificationKinds.shared.of(kind: kind).category == .queue
        case .tasks: NotificationKinds.shared.of(kind: kind).category == .task
        case .bookings: NotificationKinds.shared.of(kind: kind).category == .booking
        }
    }

    /// Resolves where tapping a notification row should open, using `patientId`, `href`, and `kind` fallback.
    static func destination(for row: AlertRow) -> NotificationDestination? {
        if let patient = row.patientId, !patient.isEmpty { return .patient(patient) }
        if row.kind == "payment_due" || row.kind == "collect_payment" { return .unpaidBills }
        if row.kind == "recall_due" { return .patientsRecalls }
        if let href = row.href {
            if let patient = PushTap.companion.patientIdFor(href: href) { return .patient(patient) }
            let path = href.trimmingCharacters(in: .whitespacesAndNewlines)
                .split(separator: "?", maxSplits: 1).first.map(String.init) ?? ""
            if path == "/stock" || path.hasPrefix("/stock/") { return .stock }
            if path == "/appointments" || path.hasPrefix("/appointments/") {
                return row.kind == "booking_requested" ? .schedule(3) : .schedule(1)
            }
            switch PushTap.companion.screenFor(href: href) {
            case .tasks: return .tasks
            case .labs: return .labs
            case .timeOff: return .timeOff
            case .queue: return .schedule(0)
            default: break
            }
        }
        switch NotificationKinds.shared.of(kind: row.kind).category {
        case .queue: return .schedule(0)
        case .payment: return .unpaidBills
        case .booking: return row.kind == "booking_requested" ? .schedule(3) : .schedule(1)
        case .task: return .tasks
        case .lab: return .labs
        case .timeOff: return .timeOff
        case .stock: return .stock
        case .recall: return .patientsRecalls
        case .patient, .generic: return nil
        }
    }

    /// Rich, zero-PHI second-line detail for any notification kind (single or grouped).
    static func notificationDetail(
        for row: AlertRow,
        now: Date = Date(),
        zone: TimeZone = .current,
        locale: Locale = .current
    ) -> String? {
        var parts: [String] = []
        let cat = NotificationKinds.shared.of(kind: row.kind).category
        let grouped = row.groupCount > 1

        switch cat {
        case .queue:
            if let token = row.tokenNumber?.intValue { parts.append("#\(token)") }
            if let number = row.patientNumber, !number.isEmpty { parts.append(number) }
            if let doctor = row.doctor, !doctor.isEmpty { parts.append(doctor) }
            if row.patientId != nil, parts.count < 2 {
                parts.append(String(localized: "t7.notif.tap_profile", table: "TodayV7"))
            }
        case .task:
            if let subject = row.subject, !subject.isEmpty { parts.append(subject) }
            if !grouped, let when = row.whenAt, let due = dueLabel(when, zone: zone, now: now, locale: locale) {
                parts.append(due)
            } else if grouped, parts.isEmpty {
                parts.append(String(localized: "t7.notif.tap_tasks", table: "TodayV7"))
            }
        case .payment:
            if grouped, let paise = row.amountPaise?.int64Value, paise > 0 {
                parts.append(
                    String(
                        format: String(localized: "t7.notif.unpaid.summary", table: "TodayV7"),
                        Int64(row.groupCount),
                        ClinicFormat.rupees(paise: paise)
                    )
                )
            } else {
                if let ref = row.refNumber, !ref.isEmpty { parts.append(ref) }
                if let paise = row.amountPaise?.int64Value, paise > 0 {
                    parts.append(ClinicFormat.rupees(paise: paise))
                }
                if let token = row.tokenNumber?.intValue { parts.append("#\(token)") }
            }
            if parts.isEmpty {
                parts.append(String(localized: "t7.notif.tap_collect", table: "TodayV7"))
            }
        case .booking:
            if let doctor = row.doctor, !doctor.isEmpty { parts.append(doctor) }
            if !grouped, let when = row.whenAt, let label = shortDateTime(when, zone: zone, now: now, locale: locale) {
                parts.append(label)
            }
        case .lab:
            if let ref = row.refNumber, !ref.isEmpty { parts.append(ref) }
            if let vendor = row.subtitle, !vendor.isEmpty { parts.append(vendor) }
            if !grouped, let when = row.whenAt, let label = shortDate(when, zone: zone, now: now, locale: locale) {
                parts.append(label)
            }
            if parts.isEmpty {
                parts.append(String(localized: "t7.notif.tap_labs", table: "TodayV7"))
            }
        case .stock:
            if let item = row.subject, !item.isEmpty { parts.append(item) }
            if !grouped, let days = row.daysCover?.doubleValue {
                let rounded = days < 1 ? "<1" : "\(Int(days.rounded()))"
                parts.append(String(format: String(localized: "t7.notif.days_left", table: "TodayV7"), rounded))
            }
            if parts.isEmpty {
                parts.append(String(localized: "t7.notif.tap_stock", table: "TodayV7"))
            }
        case .recall:
            if let kind = row.subtitle, !kind.isEmpty { parts.append(kind.capitalized) }
            if !grouped, let when = row.whenAt, let label = shortDate(when, zone: zone, now: now, locale: locale) {
                parts.append(label)
            }
            if parts.isEmpty {
                parts.append(String(localized: "t7.notif.tap_recalls", table: "TodayV7"))
            }
        case .patient:
            if row.patientId != nil {
                parts.append(String(localized: "t7.notif.tap_profile", table: "TodayV7"))
            }
        case .timeOff, .generic:
            if let subject = row.subject, !subject.isEmpty { parts.append(subject) }
        }

        if parts.isEmpty {
            return DeskAlert.detail(token: row.tokenNumber?.intValue, number: row.patientNumber, doctor: row.doctor)
        }
        return parts.joined(separator: " · ")
    }

    /// Formats an RFC 3339 timestamp as `5:30 pm` (today) or `12 Nov, 5:30 pm` (other days).
    static func shortDateTime(_ iso: String, zone: TimeZone = .current, now: Date = Date(), locale: Locale = .current) -> String? {
        guard let date = parse(iso) else { return nil }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zone
        let f = DateFormatter()
        f.locale = locale
        f.timeZone = zone
        f.setLocalizedDateFormatFromTemplate(cal.isDate(date, inSameDayAs: now) ? "jmm" : "dMMMjmm")
        return f.string(from: date)
    }

    /// Formats an ISO `YYYY-MM-DD` date (or RFC 3339 timestamp) concisely (`12 Nov`).
    static func shortDate(_ iso: String, zone: TimeZone = .current, now: Date = Date(), locale: Locale = .current) -> String? {
        if let date = parse(iso) {
            let f = DateFormatter()
            f.locale = locale
            f.timeZone = zone
            f.setLocalizedDateFormatFromTemplate("dMMM")
            return f.string(from: date)
        }
        let parser = DateFormatter()
        parser.calendar = Calendar(identifier: .gregorian)
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.timeZone = zone
        parser.dateFormat = "yyyy-MM-dd"
        guard let date = parser.date(from: iso) else { return nil }
        let out = DateFormatter()
        out.locale = locale
        out.timeZone = zone
        out.setLocalizedDateFormatFromTemplate("dMMM")
        return out.string(from: date)
    }

    /// True when `iso` falls on the same calendar day as `now`; an unreadable time is Earlier.
    static func isToday(_ iso: String, now: Date = Date(), calendar: Calendar = .current) -> Bool {
        guard let date = parse(iso) else { return false }
        return calendar.isDate(date, inSameDayAs: now)
    }

    /// `5 min ago` today, `Yesterday`, a weekday within the week, else `12 Nov`; localized by the system.
    static func notificationTime(_ iso: String, now: Date = Date(), calendar: Calendar = .current, locale: Locale = .current) -> String? {
        guard let date = parse(iso) else { return nil }
        if calendar.isDate(date, inSameDayAs: now) {
            let f = RelativeDateTimeFormatter()
            f.locale = locale
            f.calendar = calendar
            f.unitsStyle = .short
            f.dateTimeStyle = .named
            return f.localizedString(for: min(date, now), relativeTo: now)
        }
        let f = DateFormatter()
        f.locale = locale
        f.calendar = calendar
        f.timeZone = calendar.timeZone
        if isYesterday(date, now: now, calendar: calendar) {
            f.dateStyle = .medium
            f.timeStyle = .none
            f.doesRelativeDateFormatting = true
        } else if let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day,
                  days >= 0, days < 7 {
            f.setLocalizedDateFormatFromTemplate("EEE")
        } else {
            f.setLocalizedDateFormatFromTemplate("dMMM")
        }
        return f.string(from: date)
    }

    private static func isYesterday(_ date: Date, now: Date, calendar: Calendar) -> Bool {
        guard let yesterday = calendar.date(byAdding: .day, value: -1, to: now) else { return false }
        return calendar.isDate(date, inSameDayAs: yesterday)
    }
}

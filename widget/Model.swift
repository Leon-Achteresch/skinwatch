import Foundation

struct Row: Decodable {
    let name: String
    let imageUrl: String?
    let marketId: String?
    let market: String
    let totalCents: Int64
    let targetReached: Bool
}

struct Snapshot: Decodable {
    let version: Int
    let updatedAt: Int64
    let netCents: Int64?
    let sell: [Row]
    let buy: [Row]

    var updated: Date { Date(timeIntervalSince1970: Double(updatedAt) / 1000) }

    static func decode(_ data: Data) throws -> Snapshot? {
        let snapshot = try JSONDecoder().decode(Snapshot.self, from: data)
        return snapshot.version == 1 ? snapshot : nil
    }

    func entryDates(from now: Date) -> [Date] {
        let hours = max(0, Int(now.timeIntervalSince(updated) / 3600))
        return [now] + (1...24).map { updated.addingTimeInterval(Double(hours + $0) * 3600 + 1) }
    }
}

struct SkinName {
    let title: String
    let weapon: String?
    let wear: String?

    init(_ name: String) {
        let wears = [
            " (Factory New)": "FN", " (Minimal Wear)": "MW", " (Field-Tested)": "FT",
            " (Well-Worn)": "WW", " (Battle-Scarred)": "BS",
        ]
        let suffix = wears.keys.first(where: name.hasSuffix)
        let base = name.dropLast(suffix?.count ?? 0)
        wear = suffix.flatMap { wears[$0] }
        if let separator = base.range(of: " | ") {
            title = String(base[separator.upperBound...])
            weapon = String(base[..<separator.lowerBound])
        } else {
            title = String(base)
            weapon = nil
        }
    }
}

func money(_ cents: Int64) -> String {
    (Decimal(cents) / 100).formatted(.currency(code: "EUR").locale(Locale(identifier: "de_DE")))
}

func resultLabel(netCents: Int64) -> String {
    netCents < 0 ? "Du zahlst noch" : netCents > 0 ? "Dir bleiben" : "Geht genau auf"
}

func age(of updated: Date, at now: Date) -> String? {
    let hours = Int(now.timeIntervalSince(updated) / 3600)
    switch hours {
    case ..<1: return nil
    case ..<24: return "vor \(hours) Std."
    case ..<48: return "vor 1 Tag"
    default: return "vor \(hours / 24) Tagen"
    }
}

func thumbnailURL(_ text: String?) -> URL? {
    guard let url = text.flatMap(URL.init(string:)), url.scheme == "https", let host = url.host(),
          host == "raw.githubusercontent.com" || ".\(host)".hasSuffix(".steamstatic.com")
    else { return nil }
    let isFullSize = url.pathComponents.dropLast() == ["/", "economy", "image"]
    return isFullSize ? url.appending(path: "128fx128f") : url
}

let planURL = URL(string: "skinwatch://plan")!

func itemURL(_ name: String) -> URL {
    name.addingPercentEncoding(withAllowedCharacters: .alphanumerics)
        .flatMap { URL(string: "skinwatch://item/\($0)") } ?? planURL
}

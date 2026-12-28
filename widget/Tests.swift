import Foundation

@main
struct Tests {
    static func main() async throws {
        func expect<T: Equatable>(_ actual: T, _ expected: T, line: Int = #line) {
            guard actual != expected else { return }
            print("Tests.swift:\(line): \(actual) is not \(expected)")
            exit(1)
        }

        expect(money(123_450).replacing("\u{a0}", with: " "), "1.234,50 €")
        expect(money(3).replacing("\u{a0}", with: " "), "0,03 €")
        expect(resultLabel(netCents: -1), "Du zahlst noch")
        expect(resultLabel(netCents: 1), "Dir bleiben")
        expect(resultLabel(netCents: 0), "Geht genau auf")

        let knife = SkinName("★ Karambit | Gamma Doppler Phase 2 (Factory New)")
        expect([knife.weapon, knife.title, knife.wear], ["★ Karambit", "Gamma Doppler Phase 2", "FN"])
        let crate = SkinName("Clutch Case")
        expect([crate.weapon, crate.title, crate.wear], [nil, "Clutch Case", nil])

        expect(itemURL("M4A4 | 龍王 (Well/Worn)").absoluteString, "skinwatch://item/M4A4%20%7C%20%E9%BE%8D%E7%8E%8B%20%28Well%2FWorn%29")

        let json = #"{"version":1,"updatedAt":1000,"netCents":null,"sell":[],"buy":[{"name":"A","market":"B","totalCents":5,"targetReached":true}]}"#
        let snapshot = try Snapshot.decode(Data(json.utf8))!
        expect(snapshot.netCents, nil)
        expect(snapshot.buy[0].targetReached, true)
        expect(try Snapshot.decode(Data(json.replacing("\"version\":1", with: "\"version\":2").utf8)) == nil, true)

        expect([snapshot.buy[0].imageUrl, snapshot.buy[0].marketId], [nil, nil])

        let steam = "https://community.akamai.steamstatic.com/economy/image/a-b_1"
        let github = "https://raw.githubusercontent.com/ByMykel/x/a.png"
        expect(thumbnailURL(steam)?.absoluteString, steam + "/128fx128f")
        expect(thumbnailURL(steam + "/360fx360f")?.absoluteString, steam + "/360fx360f")
        expect(thumbnailURL("https://cdn.steamstatic.com/apps/a.png")?.absoluteString, "https://cdn.steamstatic.com/apps/a.png")
        expect(thumbnailURL(github)?.absoluteString, github)
        for blocked in [
            nil, "", "a.png", "file:///a.png", "http://cdn.steamstatic.com/a.png", "https://example.com/a.png",
            "https://evilsteamstatic.com/a.png", "https://cdn.steamstatic.com.example.com/a.png",
            "https://a.raw.githubusercontent.com/a.png", "https://cdn.steamstatic.com@example.com/a.png",
        ] {
            expect(thumbnailURL(blocked), nil)
        }

        let row = #""market":"B","marketId":"steam","imageUrl":"\#(steam)""#
        let pictured = try Snapshot.decode(Data(json.replacing(#""market":"B""#, with: row).utf8))!
        expect(pictured.buy[0].marketId, "steam")
        let cache = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: cache) }
        try FileManager.default.createDirectory(at: cache, withIntermediateDirectories: true)
        let url = thumbnailURL(steam)!
        try Data(contentsOf: URL(filePath: "../src/assets/markets/steam.png")).write(to: cache.appending(path: cacheName(url)))
        try Data().write(to: cache.appending(path: "old"))
        expect(await loadThumbnails(for: pictured, cache: cache).mapValues(\.width), [url: 64])
        expect(try FileManager.default.contentsOfDirectory(atPath: cache.path()), [cacheName(url)])

        let start = snapshot.updated
        expect(age(of: start, at: start + 3599), nil)
        expect(age(of: start, at: start - 9999), nil)
        expect(age(of: start, at: start + 3601), "vor 1 Std.")
        expect(age(of: start, at: start + 25 * 3600), "vor 1 Tag")
        expect(age(of: start, at: start + 73 * 3600), "vor 3 Tagen")
        expect(snapshot.entryDates(from: start + 60).prefix(3).map { age(of: start, at: $0) }, [nil, "vor 1 Std.", "vor 2 Std."])
        expect(snapshot.entryDates(from: start + 5 * 3600 + 60).prefix(2).map { age(of: start, at: $0) }, ["vor 5 Std.", "vor 6 Std."])
        print("Widget-Tests bestanden")
    }
}

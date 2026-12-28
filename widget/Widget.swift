import SwiftUI
import WidgetKit
import os

struct Entry: TimelineEntry {
    let date: Date
    let snapshot: Snapshot?
    var thumbnails: [URL: CGImage] = [:]
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry {
        Entry(date: .now, snapshot: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        Task {
            let snapshot = load()
            completion(Entry(date: .now, snapshot: snapshot, thumbnails: await thumbnails(for: snapshot, in: context)))
        }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        Task {
            let snapshot = load()
            let thumbnails = await thumbnails(for: snapshot, in: context)
            let dates = snapshot?.entryDates(from: .now) ?? [.now]
            let entries = dates.map { Entry(date: $0, snapshot: snapshot, thumbnails: thumbnails) }
            completion(Timeline(entries: entries, policy: snapshot == nil ? .after(.now + 3600) : .atEnd))
        }
    }

    private func thumbnails(for snapshot: Snapshot?, in context: Context) async -> [URL: CGImage] {
        guard let snapshot, context.family != .systemSmall else { return [:] }
        return await loadThumbnails(for: snapshot, cache: .cachesDirectory.appending(path: "thumbnails"))
    }

    private func load() -> Snapshot? {
        guard let file = snapshotFile(for: .main) else { return nil }
        do {
            return try Snapshot.decode(Data(contentsOf: file))
        } catch {
            Logger(subsystem: Bundle.main.bundleIdentifier ?? "", category: "widget")
                .error("snapshot not readable: \(String(describing: error), privacy: .public)")
            return nil
        }
    }
}

@main
struct SkinwatchWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "Skinwatch", provider: Provider()) { entry in
            SkinwatchView(entry: entry)
        }
        .configurationDisplayName("Tauschplan")
        .description("Was du noch zahlst und die besten Angebote nach Gebühren.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

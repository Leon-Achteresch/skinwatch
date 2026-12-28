import SwiftUI
import WidgetKit

private let base = Color(red: 16 / 255, green: 16 / 255, blue: 18 / 255)
private let raised = Color(red: 34 / 255, green: 34 / 255, blue: 36 / 255)
private let lime = Color(red: 184 / 255, green: 240 / 255, blue: 60 / 255)
private let amber = Color(red: 245 / 255, green: 165 / 255, blue: 36 / 255)
private let ink = Color.white.opacity(0.96)
private let dim = Color.white.opacity(0.6)
private let hairline = Color.white.opacity(0.16)

private struct ThumbnailsKey: EnvironmentKey {
    static let defaultValue: [URL: CGImage] = [:]
}

private extension EnvironmentValues {
    var thumbnails: [URL: CGImage] {
        get { self[ThumbnailsKey.self] }
        set { self[ThumbnailsKey.self] = newValue }
    }
}

struct SkinwatchView: View {
    @Environment(\.widgetFamily) private var family
    let entry: Entry

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .foregroundStyle(ink)
            .environment(\.thumbnails, entry.thumbnails)
            .containerBackground(base, for: .widget)
            .widgetURL(planURL)
    }

    @ViewBuilder private var content: some View {
        if let snapshot = entry.snapshot {
            switch family {
            case .systemSmall: SmallView(snapshot: snapshot, now: entry.date)
            case .systemMedium: MediumView(snapshot: snapshot, now: entry.date)
            default: LargeView(snapshot: snapshot, now: entry.date)
            }
        } else {
            EmptyStateView()
        }
    }
}

struct EmptyStateView: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Mark()
            Spacer(minLength: 0)
            MonoLabel("Noch keine Preise")
            Text("Öffne Skinwatch").font(.system(size: 17, weight: .semibold))
        }
    }
}

struct SmallView: View {
    let snapshot: Snapshot
    let now: Date

    var body: some View {
        let reached = (snapshot.sell + snapshot.buy).count(where: \.targetReached)
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                Mark()
                Spacer(minLength: 0)
                AgeLabel(snapshot: snapshot, now: now)
            }
            Spacer(minLength: 0)
            Result(netCents: snapshot.netCents, size: 27)
            if reached > 0 {
                HStack(spacing: 4) {
                    TargetMark().accessibilityHidden(true)
                    Text(reached == 1 ? "1 Ziel erreicht" : "\(reached) Ziele erreicht")
                }
                .font(.system(size: 11))
                .foregroundStyle(dim)
                .padding(.top, 4)
            }
        }
    }
}

struct MediumView: View {
    let snapshot: Snapshot
    let now: Date

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Header(snapshot: snapshot, now: now, size: 22)
            HStack(alignment: .top, spacing: 10) {
                Offers(title: "Verkaufen", rows: snapshot.sell.prefix(2), compact: true)
                hairline.frame(width: 1)
                Offers(title: "Kaufen", rows: snapshot.buy.prefix(2), compact: true)
            }
        }
    }
}

struct LargeView: View {
    let snapshot: Snapshot
    let now: Date

    var body: some View {
        ViewThatFits(in: .vertical) {
            content(rows: 8)
            content(rows: 7)
            content(rows: 6)
        }
    }

    private func content(rows: Int) -> some View {
        let sell = snapshot.sell.prefix(max((rows + 1) / 2, rows - snapshot.buy.count))
        return VStack(alignment: .leading, spacing: 8) {
            Header(snapshot: snapshot, now: now, size: 22)
            hairline.frame(height: 1)
            Offers(title: "Verkaufen", rows: sell, compact: false)
            Offers(title: "Kaufen", rows: snapshot.buy.prefix(rows - sell.count), compact: false)
        }
    }
}

private struct Header: View {
    let snapshot: Snapshot
    let now: Date
    let size: CGFloat

    var body: some View {
        HStack(alignment: .top) {
            Result(netCents: snapshot.netCents, size: size)
            Spacer(minLength: 8)
            AgeLabel(snapshot: snapshot, now: now)
        }
    }
}

private struct Result: View {
    let netCents: Int64?
    let size: CGFloat

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let netCents {
                MonoLabel(resultLabel(netCents: netCents))
                Amount(cents: Int64(clamping: netCents.magnitude), size: size, weight: .semibold)
                    .minimumScaleFactor(0.6)
            } else {
                MonoLabel("Tauschplan")
                Text("Noch kein Ergebnis")
                    .font(.system(size: size * 0.65, weight: .semibold))
                    .minimumScaleFactor(0.6)
            }
        }
        .lineLimit(1)
        .accessibilityElement(children: .combine)
    }
}

private struct Amount: View {
    let cents: Int64
    let size: CGFloat
    let weight: Font.Weight

    var body: some View {
        let parts = money(cents).split(whereSeparator: \.isWhitespace)
        Text("\(Text(parts[0])) \(Text(parts.dropFirst().joined()).foregroundStyle(dim))")
            .font(.system(size: size, weight: weight))
            .monospacedDigit()
    }
}

private struct Offers: View {
    let title: String
    let rows: ArraySlice<Row>
    let compact: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: compact ? 4 : 3) {
            MonoLabel(title)
            if rows.isEmpty {
                Text("Keine Angebote").font(.system(size: 11)).foregroundStyle(dim)
            }
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                Link(destination: itemURL(row.name)) {
                    if compact { CompactRow(row: row) } else { WideRow(row: row) }
                }
                .foregroundStyle(ink)
                .accessibilityElement(children: .combine)
            }
        }
        .lineLimit(1)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct CompactRow: View {
    let row: Row

    var body: some View {
        let name = SkinName(row.name)
        HStack(spacing: 5) {
            Thumbnail(imageUrl: row.imageUrl, size: 24)
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 4) {
                    Text("\(Text(name.title).fontWeight(.medium)) \(Text(name.weapon ?? "").foregroundStyle(dim))")
                    Spacer(minLength: 0)
                    Wear(name.wear)
                }
                HStack(spacing: 3) {
                    Market(row: row)
                    Spacer(minLength: 2)
                    if row.targetReached { TargetMark() }
                    Amount(cents: row.totalCents, size: 11, weight: .medium).fixedSize()
                }
            }
        }
        .font(.system(size: 11))
    }
}

private struct WideRow: View {
    let row: Row

    var body: some View {
        let name = SkinName(row.name)
        HStack(spacing: 8) {
            Thumbnail(imageUrl: row.imageUrl, size: 26)
            VStack(alignment: .leading, spacing: 0) {
                Text(name.title).fontWeight(.medium)
                HStack(spacing: 4) {
                    if let weapon = name.weapon { Text(weapon).font(.system(size: 10)).foregroundStyle(dim) }
                    Wear(name.wear)
                }
            }
            Spacer(minLength: 0)
            VStack(alignment: .trailing, spacing: 0) {
                HStack(spacing: 4) {
                    if row.targetReached { TargetMark() }
                    Amount(cents: row.totalCents, size: 12, weight: .medium).fixedSize()
                }
                Market(row: row)
            }
            .layoutPriority(1)
        }
        .font(.system(size: 12))
    }
}

private struct Thumbnail: View {
    @Environment(\.thumbnails) private var thumbnails
    let imageUrl: String?
    let size: CGFloat

    var body: some View {
        ZStack {
            if let image = thumbnailURL(imageUrl).flatMap({ thumbnails[$0] }) {
                Image(decorative: image, scale: 2).resizable().inFullColor().scaledToFit().padding(2)
            } else {
                Image(systemName: "photo").font(.system(size: 10)).foregroundStyle(hairline)
            }
        }
        .frame(width: size, height: size)
        .background(raised, in: .rect(cornerRadius: 5))
        .accessibilityHidden(true)
    }
}

private struct Market: View {
    let row: Row

    var body: some View {
        let logo = MarketLogo(id: row.marketId)
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 3) {
                logo.accessibilityHidden(true)
                Text(row.market)
            }
            if logo.image != nil { logo.accessibilityLabel(row.market) }
        }
        .font(.system(size: 10))
        .foregroundStyle(dim)
    }
}

private struct MarketLogo: View {
    let image: NSImage?

    init(id: String?) {
        image = id.flatMap { Bundle.main.url(forResource: $0, withExtension: "png") }.flatMap(NSImage.init(contentsOf:))
    }

    var body: some View {
        if let image {
            Image(nsImage: image).resizable().inFullColor()
                .frame(width: 11, height: 11)
                .clipShape(.rect(cornerRadius: 2.5))
        }
    }
}

private extension Image {
    @ViewBuilder func inFullColor() -> some View {
        if #available(macOS 15, *) { widgetAccentedRenderingMode(.fullColor) } else { self }
    }
}

private struct Wear: View {
    let wear: String?

    init(_ wear: String?) {
        self.wear = wear
    }

    var body: some View {
        if let wear {
            Text(wear).font(.system(size: 9, design: .monospaced)).foregroundStyle(dim).fixedSize()
        }
    }
}

private struct MonoLabel: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .textCase(.uppercase)
            .font(.system(size: 9, design: .monospaced))
            .kerning(0.8)
            .foregroundStyle(dim)
            .lineLimit(1)
    }
}

private struct AgeLabel: View {
    let snapshot: Snapshot
    let now: Date

    var body: some View {
        if let age = age(of: snapshot.updated, at: now) {
            HStack(spacing: 3) {
                Image(systemName: "clock").accessibilityLabel("Preise")
                Text(age)
            }
            .font(.system(size: 10, weight: .medium))
            .foregroundStyle(amber)
            .lineLimit(1)
            .accessibilityElement(children: .combine)
        }
    }
}

private struct TargetMark: View {
    var body: some View {
        Image(systemName: "checkmark.circle.fill")
            .font(.system(size: 9, weight: .bold))
            .foregroundStyle(lime)
            .widgetAccentable()
            .accessibilityLabel("Ziel erreicht")
    }
}

private struct Mark: View {
    var body: some View {
        HStack(alignment: .top, spacing: 1.5) {
            HalfDisc(left: true).fill(lime).widgetAccentable().padding(.top, 5)
            HalfDisc(left: false).fill(ink).padding(.bottom, 5)
        }
        .frame(width: 14, height: 18)
        .accessibilityHidden(true)
    }
}

private struct HalfDisc: Shape {
    let left: Bool

    func path(in rect: CGRect) -> Path {
        Path { path in
            path.addArc(
                center: CGPoint(x: left ? rect.maxX : rect.minX, y: rect.midY),
                radius: rect.height / 2,
                startAngle: .degrees(90), endAngle: .degrees(270), clockwise: !left
            )
        }
    }
}

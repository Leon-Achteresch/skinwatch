import CryptoKit
import Foundation
import ImageIO

func loadThumbnails(for snapshot: Snapshot, cache: URL) async -> [URL: CGImage] {
    let urls = Set((snapshot.sell + snapshot.buy).compactMap { thumbnailURL($0.imageUrl) })
    let files = FileManager.default
    try? files.createDirectory(at: cache, withIntermediateDirectories: true)
    let used = Set(urls.map(cacheName))
    for name in (try? files.contentsOfDirectory(atPath: cache.path(percentEncoded: false))) ?? []
    where !used.contains(name) {
        try? files.removeItem(at: cache.appending(path: name))
    }
    return await withTaskGroup(of: (URL, CGImage?).self) { group in
        for url in urls {
            group.addTask { (url, await loadThumbnail(url, file: cache.appending(path: cacheName(url)))) }
        }
        return await group.reduce(into: [:]) { $0[$1.0] = $1.1 }
    }
}

func cacheName(_ url: URL) -> String {
    SHA256.hash(data: Data(url.absoluteString.utf8)).map { String(format: "%02x", $0) }.joined()
}

private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _: URLSession, task _: URLSessionTask,
        willPerformHTTPRedirection _: HTTPURLResponse, newRequest _: URLRequest
    ) async -> URLRequest? { nil }
}

private let session = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForResource = 5
    return URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
}()

private func loadThumbnail(_ url: URL, file: URL) async -> CGImage? {
    if let data = try? Data(contentsOf: file), let image = downsample(data) { return image }
    guard let (data, response) = try? await session.data(from: url),
          (response as? HTTPURLResponse)?.statusCode == 200,
          let image = downsample(data)
    else { return nil }
    try? data.write(to: file, options: .atomic)
    return image
}

private func downsample(_ data: Data) -> CGImage? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
    return CGImageSourceCreateThumbnailAtIndex(source, 0, [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceThumbnailMaxPixelSize: 64,
    ] as CFDictionary)
}

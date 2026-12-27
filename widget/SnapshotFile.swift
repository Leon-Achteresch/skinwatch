import Foundation

func snapshotFile(for widget: Bundle) -> URL? {
    if let group = widget.object(forInfoDictionaryKey: "SkinwatchAppGroup") as? String {
        return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?
            .appending(path: "widget.json")
    }
    guard let directory = widget.object(forInfoDictionaryKey: "SkinwatchSnapshotDirectory") as? String,
          let home = getpwuid(getuid())?.pointee.pw_dir
    else { return nil }
    return URL(filePath: String(cString: home)).appending(path: directory).appending(path: "widget.json")
}

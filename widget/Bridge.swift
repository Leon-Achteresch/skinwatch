import Foundation
import WidgetKit

private let embeddedSnapshotPath: UnsafeMutablePointer<CChar>? = {
    guard let plugIns = Bundle.main.builtInPlugInsURL,
          let widget = Bundle(url: plugIns.appending(path: "SkinwatchWidget.appex")),
          let file = snapshotFile(for: widget)
    else { return nil }
    return strdup(file.path(percentEncoded: false))
}()

@_cdecl("skinwatch_widget_snapshot_path")
public func widgetSnapshotPath() -> UnsafePointer<CChar>? {
    UnsafePointer(embeddedSnapshotPath)
}

@_cdecl("skinwatch_reload_widgets")
public func reloadWidgets() {
    WidgetCenter.shared.reloadAllTimelines()
}

use tauri::menu::{AboutMetadata, Menu, MenuBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::{App, Wry};

pub fn create(app: &App) -> tauri::Result<Menu<Wry>> {
    let about = AboutMetadata {
        version: Some(app.package_info().version.to_string()),
        ..AboutMetadata::default()
    };
    let program = SubmenuBuilder::new(app, "Skinwatch")
        .item(&PredefinedMenuItem::about(
            app,
            Some("Über Skinwatch"),
            Some(about),
        )?)
        .separator()
        .item(&PredefinedMenuItem::services(app, Some("Dienste"))?)
        .separator()
        .item(&PredefinedMenuItem::hide(
            app,
            Some("Skinwatch ausblenden"),
        )?)
        .item(&PredefinedMenuItem::hide_others(
            app,
            Some("Andere ausblenden"),
        )?)
        .item(&PredefinedMenuItem::show_all(app, Some("Alle einblenden"))?)
        .separator()
        .item(&PredefinedMenuItem::quit(app, Some("Skinwatch beenden"))?)
        .build()?;
    let edit = SubmenuBuilder::new(app, "Bearbeiten")
        .item(&PredefinedMenuItem::undo(app, Some("Widerrufen"))?)
        .item(&PredefinedMenuItem::redo(app, Some("Wiederholen"))?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, Some("Ausschneiden"))?)
        .item(&PredefinedMenuItem::copy(app, Some("Kopieren"))?)
        .item(&PredefinedMenuItem::paste(app, Some("Einsetzen"))?)
        .item(&PredefinedMenuItem::select_all(
            app,
            Some("Alles auswählen"),
        )?)
        .build()?;
    let window = SubmenuBuilder::new(app, "Fenster")
        .item(&PredefinedMenuItem::minimize(app, Some("Im Dock ablegen"))?)
        .item(&PredefinedMenuItem::maximize(app, Some("Zoomen"))?)
        .item(&PredefinedMenuItem::fullscreen(app, Some("Vollbildmodus"))?)
        .separator()
        .item(&PredefinedMenuItem::close_window(
            app,
            Some("Fenster schließen"),
        )?)
        .build()?;
    MenuBuilder::new(app)
        .items(&[&program, &edit, &window])
        .build()
}

#[cfg(unix)]
mod account_tables;
#[cfg(unix)]
mod cli;
#[cfg(unix)]
mod database;
#[cfg(unix)]
mod read_demo;
#[cfg(unix)]
mod steam_bot;

#[cfg(unix)]
fn main() -> std::process::ExitCode {
    cli::main()
}

#[cfg(not(unix))]
fn main() {
    eprintln!("skinwatch-server läuft nur auf Linux und macOS.");
}

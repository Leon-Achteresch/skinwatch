use std::error::Error;
use std::fs;
use std::time::Instant;

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [demo, walls, folder] = &args[..] else {
        return Err("read DEMO KARTE.mesh ORDNER".into());
    };
    let started = Instant::now();
    let bytes = skinwatch_demo::unpack(fs::read(demo)?)?;
    let walls = fs::read(walls).ok();
    let demo = skinwatch_demo::read(&bytes, walls.as_deref())?;
    fs::write(
        format!("{folder}/report.json"),
        serde_json::to_vec(&demo.report)?,
    )?;
    fs::write(format!("{folder}/replay.bin"), &demo.replay)?;
    println!(
        "{:?}, {} Bytes Wiederholung",
        started.elapsed(),
        demo.replay.len()
    );
    Ok(())
}

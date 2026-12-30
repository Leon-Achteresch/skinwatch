use std::borrow::Borrow;
use std::collections::HashMap;
use std::hash::Hash;

use parser::first_pass::parser_settings::{ParserInputs, rm_user_friendly_names};
use parser::parse_demo::{DemoOutput, Parser, ParsingMode};
use parser::second_pass::game_events::{EventField, GameEvent};
use parser::second_pass::parser_settings::create_huffman_lookup_table;
use parser::second_pass::variants::{VarVec, Variant};
use skinwatch_matches::MatchSide;

use crate::DemoError;

pub const STEP: i32 = 2;
const BLIND: &str = "player_blind";
const FLASH_LATE: i32 = 8;
const PROPS: [&str; 45] = [
    "X",
    "Y",
    "Z",
    "yaw",
    "pitch",
    "velocity_X",
    "velocity_Y",
    "health",
    "armor_value",
    "is_alive",
    "team_num",
    "approximate_spotted_by",
    "last_place_name",
    "active_weapon_name",
    "inventory_as_ids",
    "current_equip_value",
    "duck_amount",
    "is_scoped",
    "balance",
    "has_defuser",
    "is_defusing",
    "flash_duration",
    "active_weapon_ammo",
    "total_ammo_left",
    "zoom_lvl",
    "has_helmet",
    "is_airborne",
    "crosshair_code",
    "item_def_idx",
    "weapon_skin_id",
    "weapon_paint_seed",
    "weapon_float",
    "glove_item_idx",
    "glove_paint_id",
    "glove_paint_seed",
    "glove_paint_float",
    "CCSPlayerController.m_nPawnCharacterDefIndex",
    "m_bPinPulled",
    "m_flThrowStrength",
    "is_silencer_on",
    "CCSPlayerPawn.m_flViewmodelOffsetX",
    "CCSPlayerPawn.m_flViewmodelOffsetY",
    "CCSPlayerPawn.m_flViewmodelOffsetZ",
    "CCSPlayerPawn.m_flViewmodelFOV",
    "CCSPlayerPawn.m_bLeftHanded",
];
const PUSHED: [&str; 11] = [
    "CCSPlayerPawn.CCSPlayer_AimPunchServices.m_predictableBaseTick",
    "CCSPlayerPawn.CCSPlayer_AimPunchServices.m_predictableBaseTickInterpAmount",
    "CCSPlayerPawn.CCSPlayer_AimPunchServices.m_predictableBaseAngle",
    "CCSPlayerPawn.CCSPlayer_AimPunchServices.m_predictableBaseAngleVel",
    "CCSPlayerPawn.CCSPlayer_CameraServices.m_vecCsViewPunchAngle",
    "CCSPlayerPawn.CCSPlayer_AimPunchServices.m_unpredictableBaseTick",
    "CCSPlayerPawn.CCSPlayer_AimPunchServices.m_unpredictableBaseAngle",
    "CCSPlayerPawn.m_aimPunchTickBase",
    "CCSPlayerPawn.m_aimPunchTickFraction",
    "CCSPlayerPawn.m_aimPunchAngle",
    "CCSPlayerPawn.m_aimPunchAngleVel",
];

#[derive(Debug, Clone, Copy, Default)]
pub struct Cell {
    pub place: [f32; 3],
    pub yaw: f32,
    pub pitch: f32,
    pub speed: f32,
    pub health: u8,
    pub armor: u8,
    pub alive: bool,
    pub side: Option<MatchSide>,
    pub seen_by: u32,
    pub area: u16,
    pub weapon: u16,
    pub grenades: u16,
    pub equipment: u32,
    pub money: u32,
    pub duck: f32,
    pub scoped: bool,
    pub kit: bool,
    pub defusing: bool,
    pub bomb: bool,
    pub flash: f32,
    pub ammo: u8,
    pub reserve: u8,
    pub zoom: u8,
    pub helmet: bool,
    pub airborne: bool,
    pub load: u16,
    pub crosshair: u16,
    pub skin: u16,
    pub glove: u16,
    pub agent: u16,
    pub windup: Option<u8>,
    pub silenced: bool,
    pub view: u16,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct View {
    pub percent: [i32; 4],
    pub is_left: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Paint {
    pub item: u32,
    pub paint: u32,
    pub seed: u32,
    pub wear_bits: u32,
}

pub struct Push {
    pub player: usize,
    pub tick: f64,
    pub turn: [f32; 6],
}

pub struct Thrown {
    pub kind: String,
    pub by: Option<u64>,
    pub path: Vec<(i32, [f32; 3])>,
}

#[derive(Default)]
pub struct Table {
    pub map: String,
    pub server: Option<String>,
    pub events: Vec<GameEvent>,
    pub players: Vec<(u64, String)>,
    pub ticks: Vec<i32>,
    pub cells: Vec<Vec<Option<Cell>>>,
    pub areas: Vec<String>,
    pub weapons: Vec<String>,
    pub loads: Vec<Vec<u32>>,
    pub crosshairs: Vec<String>,
    pub paints: Vec<Paint>,
    pub views: Vec<View>,
    pub thrown: Vec<Thrown>,
    pub kicks: Vec<Push>,
    pub flinches: Vec<Push>,
}

#[derive(Clone, Copy)]
struct Column<'a>(Option<&'a VarVec>);

impl<'a> Column<'a> {
    fn of(output: &'a DemoOutput, name: &str) -> Self {
        let infos = &output.prop_controller.prop_infos;
        let info = infos.iter().find(|info| info.prop_friendly_name == name);
        Self(
            info.and_then(|info| output.df.get(&info.id))
                .and_then(|column| column.data.as_ref()),
        )
    }

    fn number(self, row: usize) -> f64 {
        let found = match self.0 {
            Some(VarVec::F32(all)) => all.get(row).copied().flatten().map(f64::from),
            Some(VarVec::I32(all)) => all.get(row).copied().flatten().map(f64::from),
            Some(VarVec::U32(all)) => all.get(row).copied().flatten().map(f64::from),
            Some(VarVec::Bool(all)) => all.get(row).copied().flatten().map(f64::from),
            _ => None,
        };
        found.filter(|value| value.is_finite()).unwrap_or_default()
    }

    fn float(self, row: usize) -> f32 {
        self.number(row) as f32
    }

    fn flag(self, row: usize) -> bool {
        self.number(row) != 0.0
    }

    fn turn(self, row: usize) -> [f32; 3] {
        let found = match self.0 {
            Some(VarVec::XYZVec(all)) => all.get(row).copied().flatten(),
            _ => None,
        };
        found
            .filter(|turn| turn.iter().all(|axis| axis.is_finite()))
            .unwrap_or_default()
    }

    fn byte(self, row: usize) -> u8 {
        self.number(row).clamp(0.0, 255.0) as u8
    }

    fn id(self, row: usize) -> Option<u64> {
        match self.0? {
            VarVec::U64(all) => *all.get(row)?,
            _ => None,
        }
    }

    fn text(self, row: usize) -> &'a str {
        match self.0 {
            Some(VarVec::StrDict(all)) if row < all.codes.len() => all.get(row).unwrap_or_default(),
            Some(VarVec::String(all)) => {
                all.get(row).and_then(Option::as_deref).unwrap_or_default()
            }
            _ => "",
        }
    }

    fn ids(self, row: usize) -> &'a [u64] {
        match self.0 {
            Some(VarVec::U64Vec(all)) => all.get(row).map(Vec::as_slice).unwrap_or_default(),
            _ => &[],
        }
    }

    fn numbers(self, row: usize) -> &'a [u32] {
        match self.0 {
            Some(VarVec::U32Vec(all)) => all.get(row).map(Vec::as_slice).unwrap_or_default(),
            _ => &[],
        }
    }

    fn len(self) -> usize {
        match self.0 {
            Some(VarVec::I32(all)) => all.len(),
            _ => 0,
        }
    }
}

struct Known<T> {
    all: Vec<T>,
    known: HashMap<T, u16>,
}

impl<T: Clone + Eq + Hash> Known<T> {
    fn new() -> Self {
        Self {
            all: Vec::new(),
            known: HashMap::new(),
        }
    }

    fn index<Q: ToOwned<Owned = T> + Eq + Hash + ?Sized>(&mut self, value: &Q) -> u16
    where
        T: Borrow<Q>,
    {
        if let Some(index) = self.known.get(value) {
            return *index;
        }
        let index = self.all.len().min(usize::from(u16::MAX)) as u16;
        self.all.push(value.to_owned());
        self.known.insert(value.to_owned(), index);
        index
    }
}

pub fn field<'a>(event: &'a GameEvent, name: &str) -> Option<&'a Variant> {
    let found = event.fields.iter().find(|field| field.name == name)?;
    found.data.as_ref()
}

pub fn number(event: &GameEvent, name: &str) -> f64 {
    match field(event, name) {
        Some(Variant::I32(value)) => f64::from(*value),
        Some(Variant::U32(value)) => f64::from(*value),
        Some(Variant::F32(value)) => f64::from(*value),
        Some(Variant::Bool(value)) => f64::from(*value),
        _ => 0.0,
    }
}

pub fn text<'a>(event: &'a GameEvent, name: &str) -> &'a str {
    match field(event, name) {
        Some(Variant::String(text)) => text,
        _ => "",
    }
}

fn price(item: u32) -> u16 {
    match item {
        43 => 200,
        44 | 45 => 300,
        46 => 400,
        47 => 50,
        48 => 500,
        _ => 0,
    }
}

struct Wanted<'a> {
    props: &'a [&'a str],
    ticks: Vec<i32>,
    events: bool,
    projectiles: bool,
}

fn run(bytes: &[u8], lookup: &Vec<(u8, u8)>, wanted: Wanted) -> Result<DemoOutput, DemoError> {
    let friendly: Vec<String> = wanted.props.iter().map(|name| (*name).into()).collect();
    let real = rm_user_friendly_names(&friendly).map_err(|_| DemoError::Damaged)?;
    let inputs = ParserInputs {
        real_name_to_og_name: real.iter().cloned().zip(friendly).collect(),
        wanted_players: Vec::new(),
        wanted_player_props: real,
        wanted_other_props: Vec::new(),
        wanted_prop_states: Default::default(),
        wanted_ticks: wanted.ticks,
        wanted_events: match wanted.events {
            true => vec!["all".into()],
            false => Vec::new(),
        },
        parse_ents: true,
        parse_projectiles: wanted.projectiles,
        parse_grenades: false,
        parse_weapons: false,
        parse_world_entities: false,
        vector_props_as_lists: false,
        only_header: false,
        only_convars: false,
        huffman_lookup_table: lookup,
        order_by_steamid: false,
        list_props: false,
        fallback_bytes: None,
    };
    let mode = match cfg!(target_family = "wasm") {
        true => ParsingMode::ForceSingleThreaded,
        false => ParsingMode::Normal,
    };
    let mut parser = Parser::new(inputs, mode);
    parser.parse_demo(bytes).map_err(|_| DemoError::Damaged)
}

fn thrown(output: &DemoOutput) -> Vec<Thrown> {
    let [kind, by, entity, tick] = ["grenade_type", "steamid", "grenade_entity_id", "tick"]
        .map(|name| Column::of(output, name));
    let place = ["x", "y", "z"].map(|name| Column::of(output, name));
    let mut open: HashMap<i32, Thrown> = HashMap::new();
    let mut done = Vec::new();
    for row in 0..tick.len() {
        let at = tick.number(row) as i32;
        let id = entity.number(row) as i32;
        let here = place.map(|axis| axis.float(row));
        let name = kind.text(row);
        if here == [0.0; 3] {
            continue;
        }
        let is_same = open.get(&id).is_some_and(|known| {
            known.kind == name && known.path.last().is_some_and(|(last, _)| at - last <= 16)
        });
        if !is_same
            && let Some(old) = open.insert(
                id,
                Thrown {
                    kind: name.into(),
                    by: by.id(row),
                    path: Vec::new(),
                },
            )
        {
            done.push(old);
        }
        if let Some(known) = open.get_mut(&id) {
            known.path.push((at, here));
        }
    }
    done.extend(open.into_values());
    done.sort_by_key(|thrown| (thrown.path.first().map(|(tick, _)| *tick), thrown.by));
    done
}

fn pushes(output: &DemoOutput, players: &[(u64, String)]) -> [Vec<Push>; 2] {
    let column = |name| Column::of(output, name);
    let (tick, id) = (column("tick"), column("steamid"));
    let [
        base,
        part,
        angle,
        speed,
        view,
        hit_base,
        hit,
        old_base,
        old_part,
        old_angle,
        old_speed,
    ] = PUSHED.map(column);
    let ([base, part, angle, speed], halves) = match base.0 {
        Some(_) => ([base, part, angle, speed], 2.0),
        None => ([old_base, old_part, old_angle, old_speed], 1.0),
    };
    let mut last = HashMap::new();
    let mut late = Vec::new();
    let mut found = [Vec::new(), Vec::new()];
    for row in 0..tick.len() {
        let known = id.id(row);
        let Some(player) = players.iter().position(|(id, _)| Some(*id) == known) else {
            continue;
        };
        let [pitch, yaw, _] = angle.turn(row);
        let [up, side, _] = speed.turn(row);
        let [nod, shake, _] = view.turn(row);
        let [flinch, turned, _] = hit.turn(row);
        let kinds = [
            (
                base.number(row) / halves + part.number(row),
                [pitch, yaw, up, side, nod, shake],
            ),
            (
                hit_base.number(row) / 2.0,
                [flinch, turned, 0.0, 0.0, 0.0, 0.0],
            ),
        ];
        for (kind, (time, turn)) in kinds.into_iter().enumerate() {
            if time <= 0.0 || last.insert((player, kind), time) == Some(time) {
                continue;
            }
            late.push(time - tick.number(row));
            found[kind].push(Push {
                player,
                tick: time,
                turn,
            });
        }
    }
    late.sort_by(f64::total_cmp);
    let ahead = late.get(late.len() * 9 / 10).map_or(0.0, |late| late - 1.0);
    for push in found.iter_mut().flatten() {
        push.tick -= ahead;
    }
    found
}

pub fn load(bytes: &[u8]) -> Result<Table, DemoError> {
    match bytes.get(..8) {
        Some(b"PBDEMS2\0") if bytes.len() > 16 => {}
        Some(b"HL2DEMO\0") => return Err(DemoError::Old),
        _ => return Err(DemoError::Unknown),
    }
    let lookup = create_huffman_lookup_table();
    let first = run(
        bytes,
        &lookup,
        Wanted {
            props: &[],
            ticks: Vec::new(),
            events: true,
            projectiles: false,
        },
    )?;
    let mut events = first.game_events;
    events.sort_by_key(|event| event.tick);
    let last = events.last().map_or(0, |event| event.tick);
    let header = first.header.unwrap_or_default();
    let output = run(
        bytes,
        &lookup,
        Wanted {
            props: &PROPS,
            ticks: (0..=last + STEP).step_by(STEP as usize).collect(),
            events: false,
            projectiles: false,
        },
    )?;
    let flying = run(
        bytes,
        &lookup,
        Wanted {
            props: &[],
            ticks: Vec::new(),
            events: false,
            projectiles: true,
        },
    )?;
    let mut moments: Vec<i32> = events
        .iter()
        .filter(|event| matches!(&event.name[..], "weapon_fire" | "player_hurt"))
        .flat_map(|event| [event.tick, event.tick + 1])
        .collect();
    moments.sort_unstable();
    moments.dedup();
    let pushed = match moments.is_empty() {
        true => None,
        false => Some(run(
            bytes,
            &lookup,
            Wanted {
                props: &PUSHED,
                ticks: moments,
                events: false,
                projectiles: false,
            },
        )?),
    };
    let mut table = Table {
        map: header.get("map_name").cloned().unwrap_or_default(),
        server: header
            .get("server_name")
            .cloned()
            .filter(|name| !name.is_empty()),
        events,
        thrown: thrown(&flying),
        ..Table::default()
    };
    fill(&mut table, &output);
    if let Some(pushed) = pushed {
        [table.kicks, table.flinches] = pushes(&pushed, &table.players);
    }
    let has_blinds = table.events.iter().any(|event| event.name == BLIND);
    if !has_blinds {
        let blinds = blinds(&table);
        table.events.extend(blinds);
        table.events.sort_by_key(|event| event.tick);
    }
    Ok(table)
}

fn blinds(table: &Table) -> Vec<GameEvent> {
    let flashes = |tick: i32| {
        let bursts = table.events.iter().filter(move |event| {
            event.name == "flashbang_detonate"
                && (tick - FLASH_LATE..=tick + STEP).contains(&event.tick)
        });
        bursts.min_by_key(|event| (tick - event.tick).abs())
    };
    let mut found = Vec::new();
    for (player, cells) in table.cells.iter().enumerate() {
        let mut last = 0.0;
        for (index, cell) in cells.iter().enumerate() {
            let now = cell.map_or(0.0, |cell| cell.flash);
            let is_new = now > 0.0 && now != last;
            last = now;
            let Some(burst) = flashes(table.ticks[index]).filter(|_| is_new) else {
                continue;
            };
            let field = |name: &str, data| EventField {
                name: name.into(),
                data: Some(data),
            };
            found.push(GameEvent {
                name: BLIND.into(),
                fields: vec![
                    field(
                        "attacker_steamid",
                        Variant::String(text(burst, "user_steamid").into()),
                    ),
                    field(
                        "user_steamid",
                        Variant::String(table.players[player].0.to_string()),
                    ),
                    field("blind_duration", Variant::F32(now)),
                ],
                tick: burst.tick,
            });
        }
    }
    found
}

fn fill(table: &mut Table, output: &DemoOutput) {
    let column = |name| Column::of(output, name);
    let (tick, id, name) = (column("tick"), column("steamid"), column("name"));
    let [
        x,
        y,
        z,
        yaw,
        pitch,
        speed_x,
        speed_y,
        health,
        armor,
        alive,
        team,
        seen,
        area,
        weapon,
        items,
        equipment,
        duck,
        scoped,
        money,
        kit,
        defusing,
        flash,
        ammo,
        reserve,
        zoom,
        helmet,
        airborne,
        crosshair,
        item,
        skin,
        seed,
        wear,
        glove,
        glove_skin,
        glove_seed,
        glove_wear,
        agent,
        pulled,
        strength,
        silenced,
        view_x,
        view_y,
        view_z,
        view_fov,
        left_handed,
    ] = PROPS.map(column);
    let painted = |[item, paint, seed, wear]: [Column; 4], row: usize| Paint {
        item: item.number(row) as u32,
        paint: paint.number(row) as u32,
        seed: seed.number(row) as u32,
        wear_bits: wear.float(row).to_bits(),
    };
    let mut known: HashMap<u64, usize> = HashMap::new();
    let (mut areas, mut weapons) = (Known::<String>::new(), Known::<String>::new());
    let mut loads = Known::<Vec<u32>>::new();
    let (mut crosshairs, mut paints) = (Known::<String>::new(), Known::<Paint>::new());
    let mut views = Known::<View>::new();
    let rows = tick.len();
    for row in 0..rows {
        let Some(id) = id.id(row).filter(|id| *id != 0) else {
            continue;
        };
        known.entry(id).or_insert_with(|| {
            table.players.push((id, name.text(row).into()));
            table.players.len() - 1
        });
        let at = tick.number(row) as i32;
        if table.ticks.last().is_none_or(|last| *last < at) {
            table.ticks.push(at);
        }
    }
    table.cells = vec![vec![None; table.ticks.len()]; table.players.len()];
    let mut index = 0;
    for row in 0..rows {
        let Some(player) = id.id(row).and_then(|id| known.get(&id)) else {
            continue;
        };
        let at = tick.number(row) as i32;
        while table.ticks[index] < at {
            index += 1;
        }
        let side = match team.number(row) as u32 {
            2 => Some(MatchSide::T),
            3 => Some(MatchSide::Ct),
            _ => None,
        };
        let watchers = seen.ids(row).iter().filter_map(|id| known.get(id));
        let carried = items.numbers(row);
        table.cells[*player][index] = Some(Cell {
            place: [x.float(row), y.float(row), z.float(row)],
            yaw: yaw.float(row),
            pitch: pitch.float(row),
            speed: speed_x.float(row).hypot(speed_y.float(row)),
            health: health.byte(row),
            armor: armor.byte(row),
            alive: alive.flag(row),
            side,
            seen_by: watchers.fold(0, |mask, watcher| {
                mask | 1u32.checked_shl(*watcher as u32).unwrap_or(0)
            }),
            area: areas.index(area.text(row)),
            weapon: weapons.index(weapon.text(row)),
            grenades: carried.iter().map(|item| price(*item)).sum(),
            equipment: equipment.number(row) as u32,
            money: money.number(row).max(0.0) as u32,
            duck: duck.float(row),
            scoped: scoped.flag(row),
            kit: kit.flag(row),
            defusing: defusing.flag(row),
            bomb: carried.contains(&49),
            flash: flash.float(row),
            ammo: ammo.byte(row),
            reserve: reserve.byte(row),
            zoom: zoom.byte(row).min(3),
            helmet: helmet.flag(row),
            airborne: airborne.flag(row),
            load: loads.index(carried),
            crosshair: crosshairs.index(crosshair.text(row)),
            skin: paints.index(&painted([item, skin, seed, wear], row)),
            glove: paints.index(&painted([glove, glove_skin, glove_seed, glove_wear], row)),
            agent: agent.number(row) as u16,
            windup: pulled
                .flag(row)
                .then(|| (strength.float(row).clamp(0.0, 1.0) * 2.0).round() as u8),
            silenced: silenced.flag(row),
            view: views.index(&View {
                percent: [view_x, view_y, view_z, view_fov]
                    .map(|value| (value.float(row) * 100.0).round() as i32),
                is_left: left_handed.flag(row),
            }),
        });
    }
    table.areas = areas.all;
    table.weapons = weapons.all;
    table.loads = loads.all;
    table.crosshairs = crosshairs.all;
    table.paints = paints.all;
    table.views = views.all;
}

impl Table {
    pub fn index(&self, tick: i32) -> usize {
        self.ticks
            .partition_point(|known| *known <= tick)
            .saturating_sub(1)
    }

    pub fn cell(&self, player: usize, tick: i32) -> Option<&Cell> {
        self.cells[player].get(self.index(tick))?.as_ref()
    }

    pub fn player(&self, event: &GameEvent, name: &str) -> Option<usize> {
        let id: u64 = text(event, name).parse().ok()?;
        self.players.iter().position(|(known, _)| *known == id)
    }
}

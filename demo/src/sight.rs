use crate::table::Cell;

const LEAF: usize = 4;
const EDGE: f32 = 1e-4;
const HALF_WIDTH: f32 = 45.0;
const HALF_HEIGHT: f32 = 32.0;
const SMOKE_RADIUS: f32 = 130.0;
const STANDING: f32 = 64.0;
const CROUCHED: f32 = 46.0;

pub type Point = [f32; 3];

pub struct Smoke {
    pub at: Point,
    pub from: i32,
    pub until: i32,
}

struct Node {
    low: Point,
    high: Point,
    first: u32,
    count: u32,
    right: u32,
}

pub struct Walls {
    points: Vec<Point>,
    faces: Vec<[u32; 3]>,
    nodes: Vec<Node>,
}

pub fn minus(a: Point, b: Point) -> Point {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn cross(a: Point, b: Point) -> Point {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

fn dot(a: Point, b: Point) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

pub fn distance(a: Point, b: Point) -> f32 {
    let between = minus(a, b);
    dot(between, between).sqrt()
}

impl Walls {
    pub fn read(bytes: &[u8]) -> Option<Self> {
        let word = |at: usize| Some(u32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?));
        if bytes.get(..4)? != b"AWMH" || word(4)? != 1 {
            return None;
        }
        let (points, faces) = (word(8)? as usize, word(12)? as usize);
        let expected = points
            .checked_add(faces)?
            .checked_mul(12)?
            .checked_add(16)?;
        if bytes.len() != expected || faces == 0 {
            return None;
        }
        let triple = |index: usize| -> Option<[u32; 3]> {
            let at = 16 + 12 * index;
            Some([word(at)?, word(at + 4)?, word(at + 8)?])
        };
        let points: Vec<Point> = (0..points)
            .map(|index| triple(index).map(|bits| bits.map(f32::from_bits)))
            .collect::<Option<_>>()?;
        let start = points.len();
        let faces: Vec<[u32; 3]> = (start..start + faces).map(triple).collect::<Option<_>>()?;
        let fits = |face: &[u32; 3]| face.iter().all(|point| (*point as usize) < start);
        if !faces.iter().all(fits) || !points.iter().flatten().all(|value| value.is_finite()) {
            return None;
        }
        let mut walls = Self {
            points,
            faces,
            nodes: Vec::new(),
        };
        walls.build(0, walls.faces.len());
        Some(walls)
    }

    fn build(&mut self, first: usize, count: usize) -> u32 {
        let (mut low, mut high) = ([f32::MAX; 3], [f32::MIN; 3]);
        for face in &self.faces[first..first + count] {
            for point in face.map(|point| self.points[point as usize]) {
                for axis in 0..3 {
                    low[axis] = low[axis].min(point[axis]);
                    high[axis] = high[axis].max(point[axis]);
                }
            }
        }
        let index = self.nodes.len();
        self.nodes.push(Node {
            low,
            high,
            first: first as u32,
            count: count as u32,
            right: 0,
        });
        if count <= LEAF {
            return index as u32;
        }
        let size = minus(high, low);
        let axis = (0..3)
            .max_by(|a, b| size[*a].total_cmp(&size[*b]))
            .unwrap_or_default();
        let points = &self.points;
        let middle = |face: &[u32; 3]| -> f32 {
            face.iter().map(|point| points[*point as usize][axis]).sum()
        };
        let half = count / 2;
        self.faces[first..first + count]
            .select_nth_unstable_by(half, |a, b| middle(a).total_cmp(&middle(b)));
        self.build(first, half);
        let right = self.build(first + half, count - half);
        self.nodes[index].right = right;
        self.nodes[index].count = 0;
        index as u32
    }

    pub fn between(&self, from: Point, to: Point) -> bool {
        let way = minus(to, from);
        let inverse = way.map(|part| 1.0 / part);
        let mut open = vec![0_u32];
        while let Some(index) = open.pop() {
            let node = &self.nodes[index as usize];
            if !crosses(node, from, inverse) {
                continue;
            }
            if node.count == 0 {
                open.push(index + 1);
                open.push(node.right);
                continue;
            }
            let faces = node.first as usize..(node.first + node.count) as usize;
            if self.faces[faces]
                .iter()
                .any(|face| self.hits(face, from, way))
            {
                return true;
            }
        }
        false
    }

    fn hits(&self, face: &[u32; 3], from: Point, way: Point) -> bool {
        let [a, b, c] = face.map(|point| self.points[point as usize]);
        let (one, two) = (minus(b, a), minus(c, a));
        let p = cross(way, two);
        let scale = dot(one, p);
        if scale.abs() < f32::EPSILON {
            return false;
        }
        let start = minus(from, a);
        let u = dot(start, p) / scale;
        let q = cross(start, one);
        let v = dot(way, q) / scale;
        let t = dot(two, q) / scale;
        u >= 0.0 && v >= 0.0 && u + v <= 1.0 && t > EDGE && t < 1.0 - EDGE
    }
}

fn crosses(node: &Node, from: Point, inverse: Point) -> bool {
    let (mut near, mut far) = (0.0_f32, 1.0_f32);
    for axis in 0..3 {
        let a = (node.low[axis] - from[axis]) * inverse[axis];
        let b = (node.high[axis] - from[axis]) * inverse[axis];
        near = near.max(a.min(b));
        far = far.min(a.max(b));
    }
    near <= far
}

pub fn eye(cell: &Cell) -> Point {
    let [x, y, z] = cell.place;
    [
        x,
        y,
        z + STANDING - (STANDING - CROUCHED) * cell.duck.clamp(0.0, 1.0),
    ]
}

pub fn angles_to(from: &Cell, target: Point) -> (f32, f32) {
    let way = minus(target, eye(from));
    let yaw = way[1].atan2(way[0]).to_degrees();
    let pitch = -way[2].atan2(way[0].hypot(way[1])).to_degrees();
    (turn(yaw - from.yaw), pitch - from.pitch)
}

pub fn turn(degrees: f32) -> f32 {
    (degrees + 180.0).rem_euclid(360.0) - 180.0
}

pub fn view(cell: &Cell) -> Point {
    let (yaw, pitch) = (cell.yaw.to_radians(), cell.pitch.to_radians());
    [
        yaw.cos() * pitch.cos(),
        yaw.sin() * pitch.cos(),
        -pitch.sin(),
    ]
}

pub fn angle_between(a: &Cell, b: &Cell) -> f32 {
    dot(view(a), view(b)).clamp(-1.0, 1.0).acos().to_degrees()
}

pub fn in_front(from: &Cell, to: &Cell) -> bool {
    let (side, height) = angles_to(from, eye(to));
    side.abs() < HALF_WIDTH && height.abs() < HALF_HEIGHT
}

fn through(smoke: &Smoke, from: Point, to: Point) -> bool {
    let way = minus(to, from);
    let start = minus(smoke.at, from);
    let along = (dot(start, way) / dot(way, way).max(1.0)).clamp(0.0, 1.0);
    let nearest = [
        from[0] + way[0] * along,
        from[1] + way[1] * along,
        from[2] + way[2] * along,
    ];
    distance(nearest, smoke.at) < SMOKE_RADIUS
}

pub fn is_open(walls: &Walls, smokes: &[Smoke], tick: i32, a: &Cell, b: &Cell) -> bool {
    let (from, head) = (eye(a), eye(b));
    let chest = [head[0], head[1], head[2] - 18.0];
    let burning = smokes
        .iter()
        .filter(|smoke| (smoke.from..smoke.until).contains(&tick));
    if burning.clone().any(|smoke| through(smoke, from, head)) {
        return false;
    }
    [head, chest].into_iter().any(|to| !walls.between(from, to))
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn wall() -> Vec<u8> {
        let points: [Point; 4] = [
            [100.0, -200.0, 0.0],
            [100.0, 200.0, 0.0],
            [100.0, 200.0, 200.0],
            [100.0, -200.0, 200.0],
        ];
        let mut bytes = b"AWMH".to_vec();
        for word in [1_u32, 4, 2] {
            bytes.extend(word.to_le_bytes());
        }
        for value in points.iter().flatten() {
            bytes.extend(value.to_le_bytes());
        }
        for index in [0_u32, 1, 2, 0, 2, 3] {
            bytes.extend(index.to_le_bytes());
        }
        bytes
    }

    fn at(x: f32, y: f32) -> Cell {
        Cell {
            place: [x, y, 0.0],
            ..Cell::default()
        }
    }

    #[test]
    fn a_wall_and_a_smoke_block_the_view() {
        let walls = Walls::read(&wall()).unwrap();
        assert!(!is_open(&walls, &[], 0, &at(0.0, 0.0), &at(200.0, 0.0)));
        assert!(is_open(&walls, &[], 0, &at(0.0, 0.0), &at(90.0, 0.0)));
        assert!(is_open(&walls, &[], 0, &at(0.0, 300.0), &at(200.0, 300.0)));
        let smoke = [Smoke {
            at: [100.0, 300.0, 60.0],
            from: 10,
            until: 20,
        }];
        let sees = |tick| is_open(&walls, &smoke, tick, &at(0.0, 300.0), &at(400.0, 300.0));
        assert!(sees(9) && !sees(10) && sees(20));
    }

    #[test]
    fn angles_turn_the_short_way() {
        let mut from = at(0.0, 0.0);
        from.yaw = 170.0;
        let (side, height) = angles_to(&from, [-100.0, -17.6, 64.0]);
        assert!((side - 20.0).abs() < 0.1 && height.abs() < 0.1, "{side}");
        assert!(!in_front(&from, &at(100.0, 0.0)));
        assert!(in_front(&from, &at(-100.0, 0.0)));
    }

    #[test]
    fn broken_maps_are_refused() {
        let whole = wall();
        assert!(Walls::read(&whole[..whole.len() - 1]).is_none());
        assert!(Walls::read(b"AWMH").is_none());
        let mut far = whole.clone();
        let end = far.len();
        far[end - 4..].copy_from_slice(&9_u32.to_le_bytes());
        assert!(Walls::read(&far).is_none());
    }
}

use skinwatch_core::types::StickerSpot;

const MAX_HEX_CHARS: usize = 8192;
const STICKER: u64 = 12;

#[derive(Debug, Default, PartialEq)]
pub struct Certificate {
    pub item_id: u64,
    pub defindex: u64,
    pub paint_index: u64,
    pub wear_bits: u64,
    pub seed: u64,
    pub stickers: Vec<StickerSpot>,
}

impl Certificate {
    pub fn decode(text: &str) -> Option<Self> {
        if text.len() > MAX_HEX_CHARS {
            return None;
        }
        let mut bytes = hex::decode(text).ok()?;
        let key = *bytes.first()?;
        bytes.iter_mut().for_each(|byte| *byte ^= key);
        let mut rest = bytes.get(1..bytes.len().checked_sub(4)?)?;
        let mut certificate = Self::default();
        while !rest.is_empty() {
            let tag = varint(&mut rest)?;
            let skipped = match tag & 7 {
                0 => {
                    let value = varint(&mut rest)?;
                    match tag >> 3 {
                        2 => certificate.item_id = value,
                        3 => certificate.defindex = value,
                        4 => certificate.paint_index = value,
                        7 => certificate.wear_bits = value,
                        8 => certificate.seed = value,
                        _ => {}
                    }
                    0
                }
                1 => 8,
                2 => {
                    let length = usize::try_from(varint(&mut rest)?).ok()?;
                    if tag >> 3 == STICKER {
                        let spot = sticker_spot(rest.get(..length)?)?;
                        certificate.stickers.push(spot);
                    }
                    length
                }
                5 => 4,
                _ => return None,
            };
            rest = rest.get(skipped..)?;
        }
        Some(certificate)
    }

    pub fn wear(&self) -> Option<f32> {
        u32::try_from(self.wear_bits).ok().map(f32::from_bits)
    }
}

fn sticker_spot(mut rest: &[u8]) -> Option<StickerSpot> {
    let mut spot = StickerSpot::default();
    while !rest.is_empty() {
        let tag = varint(&mut rest)?;
        let skipped = match tag & 7 {
            0 => {
                let value = varint(&mut rest)?;
                if tag >> 3 == 1 {
                    spot.slot = value.try_into().ok()?;
                }
                0
            }
            1 => 8,
            2 => usize::try_from(varint(&mut rest)?).ok()?,
            5 => {
                let value = f32::from_le_bytes(rest.get(..4)?.try_into().ok()?);
                let value = f64::from(Some(value).filter(|value| value.is_finite())?);
                match tag >> 3 {
                    3 => spot.wear = value,
                    5 => spot.rotation = value,
                    7 => spot.x = value,
                    8 => spot.y = value,
                    _ => {}
                }
                4
            }
            _ => return None,
        };
        rest = rest.get(skipped..)?;
    }
    Some(spot)
}

fn varint(rest: &mut &[u8]) -> Option<u64> {
    let mut value = 0;
    for shift in (0..64).step_by(7) {
        let (byte, tail) = rest.split_first()?;
        *rest = tail;
        value |= u64::from(byte & 127) << shift;
        if *byte < 128 {
            return Some(value);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    #[test]
    fn decodes_the_two_real_certificates() {
        let green_apple = Certificate::decode(
            "8292341A3B70DE9A89A22480AA80B286BA6A6E1F6E81C26180EA010202028EF2860B8E4C98",
        )
        .unwrap();
        assert_eq!(
            (
                green_apple.item_id,
                green_apple.defindex,
                green_apple.paint_index,
                green_apple.seed
            ),
            (24936074294, 11, 294, 355)
        );
        assert_eq!(green_apple.wear(), Some(0.066_143_81));

        let storm = Certificate::decode(
            "6B7BDCC9EEECA16A73634B0F436A5B6F539BFE919E682BC56903E8EBEBEB671B7332B429B2",
        )
        .unwrap();
        assert_eq!(
            (storm.item_id, storm.defindex, storm.paint_index, storm.seed),
            (54238728503, 8, 100, 302)
        );
        assert_eq!(storm.wear(), Some(0.372_153_76));
    }

    #[test]
    fn stickers_keep_their_order_wear_and_place() {
        let wear = |certificate: &Certificate| -> Vec<_> {
            let stickers = certificate.stickers.iter();
            stickers.map(|spot| spot.wear as f32).collect()
        };
        let scraped = Certificate::decode(
            "0010D5FBA3D5CA011807209A0228053004389CFDEFF10340BC02620A08001098081D00000000620A08011086151D28D63A3F620A080210A4101D00000000620A0803108D011D00000000728CF640",
        )
        .unwrap();
        assert_eq!((scraped.item_id, scraped.seed), (54_402_809_301, 316));
        assert_eq!(wear(&scraped), [0.0, 0.729_830_27, 0.0, 0.0]);
        let placed = Certificate::decode(
            "0010B5AAA0EACB011807209A022805300438D0A6DBF50340ED04620A080010BE021D00000000620A080110BE021D00000000620A080210BE021D00000000620A080310BE021D000000006219080210B4441D0000803F2D000087423DA4975C3D455410A23DA2011C080010121D000000003DA2C1EB4045414A4B3F4D1B67BE3F50AFC4011FA90FD2",
        )
        .unwrap();
        assert_eq!(wear(&placed), [0.0, 0.0, 0.0, 0.0, 1.0]);
        let slots: Vec<_> = placed.stickers.iter().map(|spot| spot.slot).collect();
        assert_eq!(slots, [0, 1, 2, 3, 2]);
        assert_eq!(placed.stickers[0], StickerSpot::default());
        let moved = placed.stickers[4];
        assert_eq!((moved.rotation, moved.wear), (67.5, 1.0));
        assert!((moved.x - 0.053_85).abs() < 1e-4 && (moved.y - 0.079_13).abs() < 1e-4);
    }

    #[test]
    fn rejects_damaged_certificates() {
        for text in [
            "",
            "zz",
            "00",
            "00000000",
            "8292341A",
            "00108000000000",
            "00FFFFFFFFFFFFFFFFFFFFFF7F00000000",
            "00620A08001000000000",
        ] {
            assert_eq!(Certificate::decode(text), None, "{text}");
        }
        assert_eq!(Certificate::decode(&"00".repeat(MAX_HEX_CHARS)), None);
    }

    proptest! {
        #[test]
        fn random_bytes_never_panic(bytes in proptest::collection::vec(any::<u8>(), 0..200), text in ".*") {
            Certificate::decode(&hex::encode(bytes));
            Certificate::decode(&text);
        }
    }
}

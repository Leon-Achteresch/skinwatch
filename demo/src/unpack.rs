use std::io::{self, Read};

use crate::DemoError;

const LARGEST: u64 = 1_500_000_000;

fn read(packed: impl Read) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    packed.take(LARGEST + 1).read_to_end(&mut bytes)?;
    Ok(bytes)
}

pub fn unpack_stream(packed: impl Read, largest: u64) -> Result<Vec<u8>, DemoError> {
    let mut bytes = Vec::new();
    let packed = bzip2_rs::DecoderReader::new(packed);
    match packed.take(largest + 1).read_to_end(&mut bytes) {
        Ok(size) if size as u64 <= largest => Ok(bytes),
        _ => Err(DemoError::Damaged),
    }
}

pub fn unpack(bytes: Vec<u8>) -> Result<Vec<u8>, DemoError> {
    let unpacked = match bytes.get(..4) {
        Some([b'B', b'Z', b'h', _]) => read(bzip2_rs::DecoderReader::new(&bytes[..])),
        Some([0x1f, 0x8b, ..]) => read(flate2::read::MultiGzDecoder::new(&bytes[..])),
        Some([0x28, 0xb5, 0x2f, 0xfd]) => ruzstd::decoding::StreamingDecoder::new(&bytes[..])
            .map_err(|_| io::ErrorKind::InvalidData.into())
            .and_then(read),
        _ => return Ok(bytes),
    };
    match unpacked {
        Ok(unpacked) if unpacked.len() as u64 <= LARGEST => Ok(unpacked),
        _ => Err(DemoError::Damaged),
    }
}

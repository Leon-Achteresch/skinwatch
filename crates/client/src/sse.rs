use serde_json::Value;

const MAX_EVENT_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug, PartialEq, Eq)]
pub struct TooLarge;

#[derive(Default)]
pub struct Parser {
    line: Vec<u8>,
    name: String,
    data: Vec<u8>,
}

impl Parser {
    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<(String, Value)>, TooLarge> {
        let mut events = Vec::new();
        for part in chunk.split_inclusive(|byte| *byte == b'\n') {
            if self.line.len() + self.data.len() + part.len() > MAX_EVENT_BYTES {
                return Err(TooLarge);
            }
            self.line.extend_from_slice(part);
            if self.line.ends_with(b"\n") {
                events.extend(self.finish_line());
            }
        }
        Ok(events)
    }

    fn finish_line(&mut self) -> Option<(String, Value)> {
        let line = std::mem::take(&mut self.line);
        let line = line.strip_suffix(b"\n").unwrap_or(&line);
        let line = line.strip_suffix(b"\r").unwrap_or(line);
        if line.is_empty() {
            let (name, data) = (
                std::mem::take(&mut self.name),
                std::mem::take(&mut self.data),
            );
            return Some((name, serde_json::from_slice(&data).ok()?));
        }
        let split = line.iter().position(|byte| *byte == b':');
        let (field, value) = line.split_at(split.unwrap_or(line.len()));
        let value = value.strip_prefix(b":").unwrap_or(value);
        let value = value.strip_prefix(b" ").unwrap_or(value);
        match field {
            b"event" => self.name = String::from_utf8_lossy(value).into_owned(),
            b"data" => {
                if !self.data.is_empty() {
                    self.data.push(b'\n');
                }
                self.data.extend_from_slice(value);
            }
            _ => {}
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn events_survive_every_chunk_border() {
        let text = ": ping\n\nevent: alert\ndata: {\"a\":\ndata: \"€\"}\nid: 7\n\nevent:prices-updated\r\ndata:null\r\n\r\n".as_bytes();
        let expected = vec![
            ("alert".to_owned(), json!({ "a": "€" })),
            ("prices-updated".to_owned(), Value::Null),
        ];
        for size in 1..=text.len() {
            let mut parser = Parser::default();
            let events: Vec<_> = text
                .chunks(size)
                .flat_map(|chunk| parser.push(chunk).unwrap())
                .collect();
            assert_eq!(events, expected, "{size}");
        }
    }

    #[test]
    fn a_broken_event_is_skipped() {
        let events = Parser::default()
            .push(b"event: a\ndata: {\n\nevent: b\ndata: 1\n\n")
            .unwrap();
        assert_eq!(events, vec![("b".to_owned(), json!(1))]);
    }

    #[test]
    fn endless_lines_and_events_are_refused() {
        let line = vec![b'a'; MAX_EVENT_BYTES + 1];
        assert_eq!(Parser::default().push(&line), Err(TooLarge));
        let mut parser = Parser::default();
        let row = [b"data:".as_slice(), &[b'1'; 1024], b"\n"].concat();
        assert!((0..=MAX_EVENT_BYTES / 1024).any(|_| parser.push(&row).is_err()));
    }
}

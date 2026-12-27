use skinwatch_core::types::UnixMs;
use subtle::ConstantTimeEq;

const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_LENGTH: usize = 12;
const VALID_MS: UnixMs = 5 * 60 * 1000;

#[derive(Default)]
pub struct Pairings {
    active: Option<Active>,
}

struct Active {
    code: String,
    expires_at: UnixMs,
}

impl Pairings {
    pub fn create(&mut self, now: UnixMs) -> Result<(String, UnixMs), getrandom::Error> {
        let mut random = [0_u8; CODE_LENGTH];
        getrandom::fill(&mut random)?;
        let code: String = random
            .iter()
            .map(|byte| char::from(ALPHABET[usize::from(byte % 32)]))
            .collect();
        let shown = format!("{}-{}-{}", &code[..4], &code[4..8], &code[8..]);
        let expires_at = now + VALID_MS;
        self.active = Some(Active { code, expires_at });
        Ok((shown, expires_at))
    }

    pub fn redeem(&mut self, input: &str, now: UnixMs) -> bool {
        let given = normalize(input);
        let valid = self.active.as_ref().is_some_and(|active| {
            bool::from(active.code.as_bytes().ct_eq(given.as_bytes())) && now < active.expires_at
        });
        if valid {
            self.active = None;
        }
        valid
    }
}

fn normalize(input: &str) -> String {
    input
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|letter| match letter.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            other => other,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code_works_once_and_forgives_typing_differences() {
        let mut pairings = Pairings::default();
        let (code, expires_at) = pairings.create(0).unwrap();
        assert_eq!(expires_at, VALID_MS);
        assert_eq!(code.len(), 14);
        let typed = code
            .to_lowercase()
            .replace('-', " ")
            .replace('0', "o")
            .replace('1', "l");
        assert!(pairings.redeem(&typed, 1));
        assert!(!pairings.redeem(&code, 1));
    }

    #[test]
    fn code_expires_after_five_minutes_and_a_new_one_replaces_it() {
        let mut pairings = Pairings::default();
        let (first, _) = pairings.create(0).unwrap();
        assert!(!pairings.redeem(&first, VALID_MS));
        let (second, _) = pairings.create(0).unwrap();
        assert!(!pairings.redeem(&first, 1));
        assert!(pairings.redeem(&second, VALID_MS - 1));
    }
}

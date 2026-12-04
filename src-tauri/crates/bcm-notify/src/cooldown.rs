use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Default)]
pub struct CooldownGuard {
    slots: Mutex<HashMap<String, Instant>>,
}

impl CooldownGuard {
    pub fn new() -> Self {
        Self {
            slots: Mutex::new(HashMap::new()),
        }
    }

    pub fn try_acquire(&self, key: &str, cooldown: Duration) -> Result<(), u64> {
        if cooldown.is_zero() {
            return Ok(());
        }
        let now = Instant::now();
        let mut guard = self
            .slots
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        if let Some(&last_fired) = guard.get(key) {
            let elapsed = now.saturating_duration_since(last_fired);
            if elapsed < cooldown {
                let remaining = (cooldown - elapsed).as_secs().max(1);
                return Err(remaining);
            }
        }

        guard.insert(key.to_string(), now);
        Ok(())
    }

    pub fn release(&self, key: &str) {
        let mut guard = self
            .slots
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        guard.remove(key);
    }
}

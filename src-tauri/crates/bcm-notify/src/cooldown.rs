use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Default)]
pub struct CooldownGuard {
    slots: Mutex<HashMap<String, (Instant, Duration)>>,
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

        if let Some(&(last_fired, _)) = guard.get(key) {
            let elapsed = now.saturating_duration_since(last_fired);
            if elapsed < cooldown {
                let remaining = (cooldown - elapsed).as_secs().max(1);
                return Err(remaining);
            }
        }

        if guard.len() >= 128 {
            guard.retain(|_, &mut (last_fired, entry_cd)| {
                now.saturating_duration_since(last_fired) < entry_cd
            });
            while guard.len() >= 256 {
                if let Some(oldest_key) = guard
                    .iter()
                    .min_by_key(|(_, &(last_fired, _))| last_fired)
                    .map(|(k, _)| k.clone())
                {
                    guard.remove(&oldest_key);
                } else {
                    break;
                }
            }
        }

        guard.insert(key.to_string(), (now, cooldown));
        Ok(())
    }

    pub fn release(&self, key: &str) {
        let mut guard = self
            .slots
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        guard.remove(key);
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.slots
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_cooldown_guard_prunes_expired_entries() {
        let guard = CooldownGuard::new();
        for i in 0..140 {
            assert!(guard
                .try_acquire(&format!("k-{i}"), Duration::from_millis(100))
                .is_ok());
        }
        std::thread::sleep(Duration::from_millis(150));
        assert!(guard
            .try_acquire("fresh", Duration::from_secs(60))
            .is_ok());
        assert!(
            guard.len() < 128,
            "expired cooldown entries must be pruned, got {}",
            guard.len()
        );
    }
}

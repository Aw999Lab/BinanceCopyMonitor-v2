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
        self.try_acquire_at(key, cooldown, Instant::now())
    }

    pub(crate) fn try_acquire_at(
        &self,
        key: &str,
        cooldown: Duration,
        now: Instant,
    ) -> Result<(), u64> {
        if cooldown.is_zero() {
            return Ok(());
        }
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
        let t0 = Instant::now();
        for i in 0..140 {
            assert!(guard
                .try_acquire_at(&format!("k-{i}"), Duration::from_secs(10), t0)
                .is_ok());
        }
        assert_eq!(guard.len(), 140);

        // Advance deterministic clock past cooldown without wall-clock sleep jitter
        let t1 = t0 + Duration::from_secs(10);
        assert!(guard
            .try_acquire_at("fresh", Duration::from_secs(60), t1)
            .is_ok());
        assert_eq!(
            guard.len(),
            1,
            "expired cooldown entries must be pruned, got {}",
            guard.len()
        );
    }

    #[test]
    fn test_cooldown_guard_enforces_remaining_and_release() {
        let guard = CooldownGuard::new();
        let t0 = Instant::now();

        assert_eq!(
            guard.try_acquire_at("phone", Duration::from_secs(30), t0),
            Ok(())
        );
        assert_eq!(
            guard.try_acquire_at("phone", Duration::from_secs(30), t0 + Duration::from_secs(5)),
            Err(25)
        );
        assert_eq!(
            guard.try_acquire_at("phone", Duration::from_secs(30), t0 + Duration::from_secs(30)),
            Ok(())
        );

        guard.release("phone");
        assert_eq!(
            guard.try_acquire_at("phone", Duration::from_secs(30), t0 + Duration::from_secs(31)),
            Ok(())
        );
    }

    #[test]
    fn test_cooldown_guard_evicts_oldest_when_unexpired_entries_exceed_cap() {
        let guard = CooldownGuard::new();
        let t0 = Instant::now();
        for i in 0..260u64 {
            let ts = t0 + Duration::from_millis(i);
            assert!(guard
                .try_acquire_at(&format!("hot-{i}"), Duration::from_secs(600), ts)
                .is_ok());
        }
        assert!(
            guard.len() <= 256,
            "unexpired entries must stay capped at 256, got {}",
            guard.len()
        );
        // Oldest keys should have been evicted while newest remain in cooldown
        assert_eq!(
            guard.try_acquire_at("hot-0", Duration::from_secs(600), t0 + Duration::from_secs(1)),
            Ok(())
        );
        assert!(guard
            .try_acquire_at("hot-259", Duration::from_secs(600), t0 + Duration::from_secs(1))
            .is_err());
    }
}

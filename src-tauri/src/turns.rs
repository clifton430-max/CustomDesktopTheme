//! Some old parts of macOS keep one shared state for the whole program. Writing a folder icon and running
//! AppleScript both use them, and doing both at once leaves damaged icons. Whoever needs them takes a turn.

use std::{
    sync::{Mutex, MutexGuard, TryLockError},
    time::{Duration, Instant},
};

static SHARED: Mutex<()> = Mutex::new(());

/// None when someone else kept it for the whole time.
pub fn take(limit: Duration) -> Option<MutexGuard<'static, ()>> {
    let until = Instant::now() + limit;
    loop {
        match SHARED.try_lock() {
            Ok(turn) => return Some(turn),
            Err(TryLockError::Poisoned(e)) => return Some(e.into_inner()),
            Err(TryLockError::WouldBlock) if Instant::now() > until => return None,
            Err(TryLockError::WouldBlock) => std::thread::sleep(Duration::from_millis(10)),
        }
    }
}

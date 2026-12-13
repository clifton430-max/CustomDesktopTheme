//! Tells macOS that something the person asked for is running, so it isn't slowed down or put to
//! sleep while no window is visible. Resting the desktop never touches this kind of work.

#[cfg(target_os = "macos")]
pub struct Awake(objc2::rc::Retained<objc2::runtime::ProtocolObject<dyn objc2::runtime::NSObjectProtocol>>);

// SAFETY: the token is opaque and only handed back to NSProcessInfo, which may be used from any thread.
#[cfg(target_os = "macos")]
unsafe impl Send for Awake {}

#[cfg(target_os = "macos")]
impl Awake {
    /// Lasts until it's dropped. `long` also keeps the Mac from falling asleep by itself.
    pub fn new(long: bool) -> Self {
        use objc2_foundation::{NSActivityOptions, NSProcessInfo, NSString};
        let kind = if long { NSActivityOptions::UserInitiated } else { NSActivityOptions::UserInitiatedAllowingIdleSystemSleep };
        Self(NSProcessInfo::processInfo().beginActivityWithOptions_reason(kind, &NSString::from_str("Working on something you asked for")))
    }
}

#[cfg(target_os = "macos")]
impl Drop for Awake {
    fn drop(&mut self) {
        // SAFETY: this is the token that beginActivity returned, ended once.
        unsafe { objc2_foundation::NSProcessInfo::processInfo().endActivity(&self.0) }
    }
}

#[cfg(not(target_os = "macos"))]
pub struct Awake;

#[cfg(not(target_os = "macos"))]
impl Awake {
    pub fn new(_: bool) -> Self {
        Self
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    #[test]
    fn macos_knows_about_the_work_until_it_ends() {
        let listed = || {
            let out = std::process::Command::new("pmset").args(["-g", "assertions"]).output().unwrap();
            String::from_utf8_lossy(&out.stdout).lines().any(|l| l.contains(&format!("pid {}(", std::process::id())) && l.contains("Working on something"))
        };
        let awake = super::Awake::new(true);
        assert!(listed());
        drop(awake);
        assert!(!listed());
    }
}

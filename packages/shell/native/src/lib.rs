//! Holds the OS's shutdown or logout while the daemon drains, on Windows
//! (packages/shell/src/sessionEnd.ts).  Windows waits for an app that
//! refuses its query only while one of the app's windows has a block
//! reason, which only the thread that made the window can set, so the
//! shell calls these on its main thread with its listener window's handle,
//! as `BrowserWindow.getNativeWindowHandle()` gives it.

use napi::bindgen_prelude::Buffer;
use napi_derive::napi;

#[cfg(windows)]
fn window(handle: &[u8]) -> napi::Result<windows::Win32::Foundation::HWND> {
    let bytes: [u8; std::mem::size_of::<isize>()] = handle
        .try_into()
        .map_err(|_| napi::Error::from_reason("not a window handle"))?;
    Ok(windows::Win32::Foundation::HWND(
        isize::from_ne_bytes(bytes) as *mut core::ffi::c_void,
    ))
}

/// Says why the session can't end yet, shown on Windows' "preventing
/// shutdown" screen; whether Windows took it.
#[napi]
pub fn block_shutdown(handle: Buffer, reason: String) -> napi::Result<bool> {
    #[cfg(windows)]
    {
        let reason = windows::core::HSTRING::from(reason);
        let hwnd = window(&handle)?;
        Ok(unsafe { windows::Win32::System::Shutdown::ShutdownBlockReasonCreate(hwnd, &reason) }
            .is_ok())
    }
    #[cfg(not(windows))]
    {
        let _ = (handle, reason);
        Ok(false)
    }
}

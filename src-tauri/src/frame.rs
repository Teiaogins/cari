//! Dark native title bar and crisp title-bar and taskbar icons.
//! The frame stays Windows' own, so dragging, snapping and the window buttons are native.

/// The top colour of each background in `src/style.css` (`--frame`).
pub fn color(background: &str) -> Option<(u8, u8, u8)> {
    match background {
        "midnight" => Some((0x06, 0x0a, 0x18)),
        "mist" => Some((0x03, 0x10, 0x13)),
        "dusk" => Some((0x0e, 0x07, 0x18)),
        "black" => Some((0x00, 0x00, 0x00)),
        _ => None,
    }
}

#[cfg(target_os = "windows")]
mod native {
    use windows_sys::Win32::{
        Foundation::HWND,
        Graphics::Dwm::{
            DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR,
        },
        System::LibraryLoader::GetModuleHandleW,
        UI::{
            HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi},
            Shell::SetCurrentProcessExplicitAppUserModelID,
            WindowsAndMessaging::{
                LoadImageW, SendMessageW, ICON_BIG, ICON_SMALL, IMAGE_ICON, LR_SHARED, SM_CXICON,
                SM_CXSMICON, WM_SETICON,
            },
        },
    };

    /// Tauri embeds the application icon under this resource number.
    const APP_ICON: usize = 32512;

    /// Matches the ID on the installer's shortcuts, so the taskbar uses their icon and pins.
    pub fn set_app_id() {
        let id: Vec<u16> = "com.cari.player\0".encode_utf16().collect();
        unsafe { SetCurrentProcessExplicitAppUserModelID(id.as_ptr()) };
    }

    pub fn set_icons(window: isize) {
        let window = window as HWND;
        unsafe {
            let module = GetModuleHandleW(std::ptr::null());
            let dpi = GetDpiForWindow(window);
            for (kind, metric) in [(ICON_SMALL, SM_CXSMICON), (ICON_BIG, SM_CXICON)] {
                let size = GetSystemMetricsForDpi(metric, dpi);
                let icon = LoadImageW(
                    module,
                    APP_ICON as *const u16,
                    IMAGE_ICON,
                    size,
                    size,
                    LR_SHARED,
                );
                if !icon.is_null() {
                    SendMessageW(window, WM_SETICON, kind as usize, icon as isize);
                }
            }
        }
    }

    /// Windows 11 colours the frame. Windows 10 ignores this and keeps its plain dark title bar.
    pub fn set_color(window: isize, (r, g, b): (u8, u8, u8)) {
        let pack = |r: u8, g: u8, b: u8| u32::from_le_bytes([r, g, b, 0]);
        let lift = |v: u8| v.saturating_add(24);
        let window = window as HWND;
        for (attribute, value) in [
            (DWMWA_CAPTION_COLOR, pack(r, g, b)),
            (DWMWA_BORDER_COLOR, pack(lift(r), lift(g), lift(b))),
            (DWMWA_TEXT_COLOR, pack(0xc4, 0xcf, 0xe8)),
        ] {
            unsafe {
                DwmSetWindowAttribute(window, attribute as u32, (&raw const value).cast(), 4);
            }
        }
    }
}
#[cfg(target_os = "windows")]
pub use native::*;

#[cfg(test)]
mod tests {
    #[test]
    fn frame_colors_match_the_stylesheet() {
        let css = include_str!("../../src/style.css");
        for name in ["midnight", "mist", "dusk", "black"] {
            let (r, g, b) = super::color(name).unwrap();
            let rule = css.split(&format!(".app.{name} {{")).nth(1).unwrap();
            let rule = rule.split('}').next().unwrap();
            assert!(
                rule.contains(&format!("--frame: #{r:02x}{g:02x}{b:02x};")),
                "{name}"
            );
        }
        assert!(super::color("white").is_none());
    }
}

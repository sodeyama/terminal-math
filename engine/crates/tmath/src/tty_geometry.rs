//! Terminal cell geometry for `tmath mod-render`, read from the tty of the
//! nearest ancestor process that has one.
//!
//! Claude Code starts a mod's subprocess in a new session with pipes for
//! stdio, so `tmath` has no controlling terminal and `/dev/tty` fails. The
//! Claude Code process itself still runs on the terminal: its tty reports
//! the window size in cells and pixels through `TIOCGWINSZ`. The device is
//! opened read-only, non-blocking, and without becoming a controlling
//! terminal, and nothing is ever read from or written to it (AT-M-204).
//!
//! Finding the ancestor's tty: Linux reads `/proc/<pid>/stat` and the
//! `/proc/<pid>/fd/{0,1,2}` links; macOS has no `/proc` and the crate denies
//! `unsafe`, so it asks `/bin/ps` with a fixed argument vector and an empty
//! environment (about 2 ms). The mod calls this once per session and again
//! after a resize, then sends the measured cell back in later requests.

use std::path::{Path, PathBuf};

use tmath_render::{CellBox, MAX_CELL_PX};

/// How many ancestors to walk before giving up.
const MAX_ANCESTORS: usize = 4;

/// A tty window size as `TIOCGWINSZ` reports it.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct WindowSize {
    pub rows: u16,
    pub cols: u16,
    pub width_px: u16,
    pub height_px: u16,
}

/// The process and device lookups the resolver needs, so tests can fake
/// them (no real terminal is required to test the resolver).
pub trait GeometryProbe {
    /// The current process's parent.
    fn parent_of_self(&self) -> Option<u32>;
    /// `pid`'s parent and, when it has one, its terminal device path.
    fn process_tty(&self, pid: u32) -> Option<(u32, Option<PathBuf>)>;
    /// The window size of a terminal device.
    fn window_size(&self, tty: &Path) -> Option<WindowSize>;
    /// An environment variable of this process.
    fn env(&self, name: &str) -> Option<String>;
}

/// Resolves the cell box in device pixels from the nearest ancestor tty.
pub fn resolve_cell(probe: &dyn GeometryProbe) -> Option<CellBox> {
    let mut pid = probe.parent_of_self()?;
    for _ in 0..MAX_ANCESTORS {
        if pid <= 1 {
            return None;
        }
        let (parent, tty) = probe.process_tty(pid)?;
        if let Some(tty) = tty {
            let size = probe.window_size(&tty)?;
            return cell_from(size, device_pixel_ratio(probe));
        }
        pid = parent;
    }
    None
}

fn cell_from(size: WindowSize, dpr: u32) -> Option<CellBox> {
    if size.cols == 0 || size.rows == 0 || size.width_px == 0 || size.height_px == 0 {
        return None;
    }
    let per_cell = |px: u16, cells: u16| {
        let value = (f64::from(px) / f64::from(cells)).round() as u32 * dpr;
        (1..=MAX_CELL_PX).contains(&value).then_some(value)
    };
    Some(CellBox {
        width_px: per_cell(size.width_px, size.cols)?,
        height_px: per_cell(size.height_px, size.rows)?,
    })
}

/// Inside tmux the pane's pixel size can come back in logical points;
/// `TMATH_DPR` (1-4) corrects it, with the same rule `tmath agent-viewer`
/// uses: ignored outside tmux and outside its range.
fn device_pixel_ratio(probe: &dyn GeometryProbe) -> u32 {
    if probe.env("TMUX").is_none_or(|value| value.is_empty()) {
        return 1;
    }
    probe
        .env("TMATH_DPR")
        .and_then(|value| value.trim().parse::<u32>().ok())
        .filter(|value| (1..=4).contains(value))
        .unwrap_or(1)
}

/// The real probe for macOS and Linux.
pub struct SystemProbe;

impl GeometryProbe for SystemProbe {
    fn parent_of_self(&self) -> Option<u32> {
        rustix::process::getppid().map(|pid| pid.as_raw_nonzero().get().unsigned_abs())
    }

    fn process_tty(&self, pid: u32) -> Option<(u32, Option<PathBuf>)> {
        process_tty_impl(pid)
    }

    fn window_size(&self, tty: &Path) -> Option<WindowSize> {
        use rustix::fs::{Mode, OFlags};
        // Only terminal device nodes, never an arbitrary path.
        if !is_tty_device_path(tty) {
            return None;
        }
        let fd = rustix::fs::open(
            tty,
            OFlags::RDONLY | OFlags::NOCTTY | OFlags::NONBLOCK | OFlags::CLOEXEC,
            Mode::empty(),
        )
        .ok()?;
        let size = rustix::termios::tcgetwinsize(&fd).ok()?;
        Some(WindowSize {
            rows: size.ws_row,
            cols: size.ws_col,
            width_px: size.ws_xpixel,
            height_px: size.ws_ypixel,
        })
    }

    fn env(&self, name: &str) -> Option<String> {
        std::env::var(name).ok()
    }
}

fn is_tty_device_path(path: &Path) -> bool {
    let text = path.to_string_lossy();
    (text.starts_with("/dev/ttys") || text.starts_with("/dev/pts/") || text.starts_with("/dev/tty"))
        && !text.contains("..")
        && text != "/dev/tty"
}

#[cfg(target_os = "linux")]
fn process_tty_impl(pid: u32) -> Option<(u32, Option<PathBuf>)> {
    let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    // Fields after the parenthesized command name: state ppid pgrp ...
    let after_comm = stat.rsplit_once(')')?.1;
    let parent = after_comm.split_whitespace().nth(1)?.parse::<u32>().ok()?;
    let tty = (0..=2).find_map(|fd| {
        let target = std::fs::read_link(format!("/proc/{pid}/fd/{fd}")).ok()?;
        is_tty_device_path(&target).then_some(target)
    });
    Some((parent, tty))
}

#[cfg(target_os = "macos")]
fn process_tty_impl(pid: u32) -> Option<(u32, Option<PathBuf>)> {
    let output = std::process::Command::new("/bin/ps")
        .args(["-o", "ppid=,tty=", "-p", &pid.to_string()])
        .env_clear()
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output()
        .ok()?;
    parse_ps_line(&String::from_utf8_lossy(&output.stdout))
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn process_tty_impl(_pid: u32) -> Option<(u32, Option<PathBuf>)> {
    None
}

/// Parses `ps -o ppid=,tty=` output such as `80024 ttys013` or `80024 ??`.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn parse_ps_line(line: &str) -> Option<(u32, Option<PathBuf>)> {
    let mut fields = line.split_whitespace();
    let parent = fields.next()?.parse::<u32>().ok()?;
    let tty = fields
        .next()
        .filter(|name| {
            name.starts_with("tty") && name[3..].bytes().all(|b| b.is_ascii_alphanumeric())
        })
        .map(|name| PathBuf::from(format!("/dev/{name}")));
    Some((parent, tty))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    struct FakeProbe {
        parent: u32,
        processes: HashMap<u32, (u32, Option<&'static str>)>,
        sizes: HashMap<&'static str, WindowSize>,
        env: HashMap<&'static str, &'static str>,
    }

    impl GeometryProbe for FakeProbe {
        fn parent_of_self(&self) -> Option<u32> {
            Some(self.parent)
        }
        fn process_tty(&self, pid: u32) -> Option<(u32, Option<PathBuf>)> {
            self.processes
                .get(&pid)
                .map(|(parent, tty)| (*parent, tty.map(PathBuf::from)))
        }
        fn window_size(&self, tty: &Path) -> Option<WindowSize> {
            self.sizes.get(tty.to_str()?).copied()
        }
        fn env(&self, name: &str) -> Option<String> {
            self.env.get(name).map(|value| (*value).to_owned())
        }
    }

    fn size(cols: u16, rows: u16, width_px: u16, height_px: u16) -> WindowSize {
        WindowSize {
            rows,
            cols,
            width_px,
            height_px,
        }
    }

    fn probe() -> FakeProbe {
        FakeProbe {
            parent: 300,
            // tmath <- 300 (no tty) <- 200 (Claude Code on ttys013) <- 1
            processes: HashMap::from([(300, (200, None)), (200, (1, Some("/dev/ttys013")))]),
            sizes: HashMap::from([("/dev/ttys013", size(260, 83, 3640, 2490))]),
            env: HashMap::new(),
        }
    }

    #[test]
    fn walks_up_to_the_first_ancestor_with_a_tty() {
        let cell = resolve_cell(&probe()).expect("resolved");
        assert_eq!((cell.width_px, cell.height_px), (14, 30));
    }

    #[test]
    fn tmux_logical_pixels_are_corrected_by_tmath_dpr() {
        let mut probe = probe();
        probe
            .sizes
            .insert("/dev/ttys013", size(260, 83, 1820, 1245));
        probe.env.insert("TMUX", "/tmp/tmux-501/default,1,0");
        probe.env.insert("TMATH_DPR", "2");
        let cell = resolve_cell(&probe).expect("resolved");
        assert_eq!((cell.width_px, cell.height_px), (14, 30));
    }

    #[test]
    fn tmath_dpr_is_ignored_outside_tmux_and_out_of_range() {
        let mut probe = probe();
        probe
            .sizes
            .insert("/dev/ttys013", size(260, 83, 1820, 1245));
        probe.env.insert("TMATH_DPR", "2");
        assert_eq!(resolve_cell(&probe).map(|c| c.width_px), Some(7));
        probe.env.insert("TMUX", "x");
        probe.env.insert("TMATH_DPR", "9");
        assert_eq!(resolve_cell(&probe).map(|c| c.width_px), Some(7));
    }

    #[test]
    fn missing_pixel_sizes_and_ttyless_chains_fall_back() {
        let mut no_pixels = probe();
        no_pixels.sizes.insert("/dev/ttys013", size(260, 83, 0, 0));
        assert_eq!(resolve_cell(&no_pixels), None);

        let mut no_tty = probe();
        no_tty.processes.insert(200, (1, None));
        assert_eq!(resolve_cell(&no_tty), None);
    }

    #[test]
    fn parses_ps_output_and_refuses_non_tty_names() {
        assert_eq!(
            parse_ps_line("80024 ttys013\n"),
            Some((80024, Some(PathBuf::from("/dev/ttys013"))))
        );
        assert_eq!(parse_ps_line("80024 ??\n"), Some((80024, None)));
        assert_eq!(parse_ps_line("80024 ../x\n"), Some((80024, None)));
        assert_eq!(parse_ps_line(""), None);
    }

    #[test]
    fn only_terminal_device_paths_are_opened() {
        assert!(is_tty_device_path(Path::new("/dev/ttys013")));
        assert!(is_tty_device_path(Path::new("/dev/pts/4")));
        assert!(!is_tty_device_path(Path::new("/dev/tty")));
        assert!(!is_tty_device_path(Path::new("/etc/passwd")));
        assert!(!is_tty_device_path(Path::new("/dev/pts/../sda")));
    }
}

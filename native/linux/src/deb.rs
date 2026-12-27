//! Pemasangan pembaruan .deb. `install_package` dijalankan SEBAGAI ROOT oleh
//! `jejak-update-helper` (lewat pkexec). Proses apa pun di sesi pengguna bisa memanggilnya,
//! jadi argumen tak dipercaya: berkas disalin ke folder milik root dulu, lalu SALINAN itu
//! diverifikasi (tanda tangan, nama paket, arsitektur, versi naik) sebelum dipasang.

use crate::l10n::l;
use crate::minisign::PublicKey;
use std::fs::{DirBuilder, File, OpenOptions, Permissions};
use std::io::Read;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};

pub const INSTALL_DIR: &str = "/usr/lib/jejak";
pub const HELPER: &str = "/usr/lib/jejak/jejak-update-helper";
pub const DPKG_LIST: &str = "/var/lib/dpkg/info/jejak.list";
pub const WORK_PARENT: &str = "/var/cache";

// Kode keluar pembantu; 126 dan 127 sengaja dihindari (milik pkexec).
pub const EXIT_SIGNATURE: i32 = 20;
pub const EXIT_PACKAGE: i32 = 21;
pub const EXIT_APT: i32 = 22;

const MAX_PACKAGE: u64 = 1 << 30;

/// Pemasangan dari .deb: berkas ada di folder sistem DAN paketnya tercatat di dpkg.
pub fn is_deb_install(install_dir: &Path, dpkg_list: &Path) -> bool {
    install_dir == Path::new(INSTALL_DIR) && dpkg_list.is_file()
}

/// Arsitektur Debian untuk biner ini.
pub fn arch() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        "amd64"
    }
}

/// Hasil satu perintah sistem.
pub struct Ran {
    pub ok: bool,
    pub stdout: String,
    pub stderr: String,
}

pub struct Helper<'a> {
    pub pubkey: &'a str,
    /// Folder milik root tempat folder salinan dibuat.
    pub work_parent: &'a Path,
    pub arch: &'a str,
    /// Menjalankan (program berjalur absolut, argumen).
    pub run: &'a dyn Fn(&str, &[&str]) -> std::io::Result<Ran>,
}

pub type Failure = (i32, String);

/// Menjalankan perintah dengan lingkungan bersih.
pub fn system_run(program: &str, args: &[&str]) -> std::io::Result<Ran> {
    let out = std::process::Command::new(program)
        .args(args)
        .env_clear()
        .env("PATH", "/usr/sbin:/usr/bin:/sbin:/bin")
        .env("DEBIAN_FRONTEND", "noninteractive")
        .env("LC_ALL", "C")
        .stdin(std::process::Stdio::null())
        .output()?;
    Ok(Ran {
        ok: out.status.success(),
        stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
    })
}

/// Folder salinan; selalu dihapus saat keluar dari lingkup, juga bila gagal.
struct Scratch(PathBuf);

impl Scratch {
    fn create(parent: &Path) -> std::io::Result<Scratch> {
        let name = crate::token::generate().map_err(std::io::Error::other)?;
        let dir = parent.join(format!("jejak-update-{name}"));
        DirBuilder::new().mode(0o755).create(&dir)?; // gagal bila sudah ada
        let scratch = Scratch(dir);
        // _apt harus bisa membaca; jangan bergantung pada umask.
        std::fs::set_permissions(&scratch.0, Permissions::from_mode(0o755))?;
        Ok(scratch)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Menyalin sumber tanpa mengikuti symlink; hanya berkas biasa berukuran wajar.
fn copy_source(source: &Path, dest: &Path) -> std::io::Result<()> {
    let invalid = || std::io::Error::from(std::io::ErrorKind::InvalidInput);
    // O_NONBLOCK: FIFO tak boleh menggantung proses root.
    let file: File = OpenOptions::new().read(true).custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK).open(source)?;
    let meta = file.metadata()?;
    if !meta.is_file() || meta.len() > MAX_PACKAGE {
        return Err(invalid());
    }
    let mut out = OpenOptions::new().write(true).create_new(true).mode(0o644).open(dest)?;
    out.set_permissions(Permissions::from_mode(0o644))?;
    if std::io::copy(&mut file.take(MAX_PACKAGE + 1), &mut out)? > MAX_PACKAGE {
        return Err(invalid());
    }
    Ok(())
}

/// Baris terakhir yang berguna dari galat apt (utamakan baris "E:").
fn last_line(text: &str) -> String {
    let lines = || text.lines().map(str::trim).filter(|x| !x.is_empty());
    lines().filter(|x| x.starts_with("E:")).last().or_else(|| lines().last()).unwrap_or("").to_string()
}

pub fn install_package(h: &Helper, source: &Path, signature: &str) -> Result<(), Failure> {
    let rejected = |m: String| (EXIT_SIGNATURE, m);
    let unreadable = || rejected(l("sign.read", "berkas unduhan tak bisa dibaca", &[]));
    let mismatch = || (EXIT_PACKAGE, l("deb.mismatch", "paket pembaruan tak cocok (nama, arsitektur, atau versi)", &[]));

    let key = PublicKey::from_base64(h.pubkey).map_err(rejected)?;
    let scratch = Scratch::create(h.work_parent).map_err(|e| (EXIT_APT, e.to_string()))?;
    let copy = scratch.0.join("jejak.deb");
    copy_source(source, &copy).map_err(|_| unreadable())?;
    key.verify_file(&copy, signature).map_err(rejected)?;

    let copy_text = copy.to_str().ok_or_else(unreadable)?;
    let output = |program: &str, args: &[&str]| match (h.run)(program, args) {
        Ok(r) if r.ok => Ok(r.stdout.trim().to_string()),
        _ => Err(mismatch()),
    };
    let field = |name: &str| output("/usr/bin/dpkg-deb", &["--field", copy_text, name]);
    if field("Package")? != "jejak" || field("Architecture")? != h.arch {
        return Err(mismatch());
    }
    let next = field("Version")?;
    let installed = output("/usr/bin/dpkg-query", &["-W", "-f=${Version}", "jejak"])?;
    if next.is_empty() || installed.is_empty() {
        return Err(mismatch());
    }
    output("/usr/bin/dpkg", &["--compare-versions", &next, "gt", &installed])?;

    let apt = ["install", "-y", "--no-install-recommends", "-o", "DPkg::Lock::Timeout=60", copy_text];
    match (h.run)("/usr/bin/apt-get", &apt) {
        Ok(r) if r.ok => Ok(()),
        Ok(r) => Err((EXIT_APT, last_line(&r.stderr))),
        Err(e) => Err((EXIT_APT, e.to_string())),
    }
}

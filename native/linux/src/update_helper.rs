//! `jejak-update-helper <berkas.deb> <tanda-tangan-base64>`: dijalankan sebagai root lewat
//! pkexec untuk memasang pembaruan .deb. Aturannya ada di `jejak_desktop::deb`.

use jejak_desktop::deb;
use std::path::Path;

fn main() {
    // Skrip paket yang dijalankan apt tak boleh mewarisi umask pemanggil.
    unsafe { libc::umask(0o022) };
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [package, signature] = args.as_slice() else {
        eprintln!("jejak-update-helper <deb> <signature>");
        std::process::exit(deb::EXIT_SIGNATURE);
    };
    // Kunci publik HANYA yang tertanam saat build; tak ada override dari lingkungan.
    let helper = deb::Helper {
        pubkey: option_env!("JEJAK_UPDATE_PUBKEY").unwrap_or(""),
        work_parent: Path::new(deb::WORK_PARENT),
        arch: deb::arch(),
        run: &deb::system_run,
    };
    if let Err((code, message)) = deb::install_package(&helper, Path::new(package), signature) {
        eprintln!("{message}");
        std::process::exit(code);
    }
}

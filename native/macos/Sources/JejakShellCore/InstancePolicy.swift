import Foundation

/// Kebijakan isolasi instans untuk uji lokal bersama aplikasi terpasang.
///
/// Pada pemakaian biasa (`JEJAK_DEBUG != "1"`), pemeriksaan satu instans selalu
/// mencocokkan berdasarkan bundle id sehingga hanya ada satu Jejak yang berjalan.
/// Dengan `JEJAK_DEBUG=1` dan `JEJAK_ISOLATED=1`, pencocokan dibatasi ke path
/// bundel yang sama dan data WebKit/posisi jendela dibuat tidak persisten agar
/// Jejak terpasang dan datanya di `~/Library` tak tersentuh saat uji.
public enum InstancePolicy {
  public struct Candidate: Equatable, Sendable {
    public let pid: Int32
    public let bundlePath: String?

    public init(pid: Int32, bundlePath: String?) {
      self.pid = pid
      self.bundlePath = bundlePath
    }
  }

  /// True bila mode isolasi uji aktif (hanya berlaku bersama `JEJAK_DEBUG=1`).
  public static func isIsolated(env: [String: String] = ProcessInfo.processInfo.environment) -> Bool {
    env["JEJAK_DEBUG"] == "1" && env["JEJAK_ISOLATED"] == "1"
  }

  /// Memilih PID instans lain yang harus difokuskan, atau `nil` bila boleh lanjut.
  ///
  /// Bila `isolated` false (bawaan pengguna), instans pertama dengan PID berbeda
  /// dipilih. Bila `isolated` true, hanya instans dari path bundel yang sama yang
  /// dianggap duplikat.
  public static func existingInstancePID(
    selfPID: Int32,
    selfBundlePath: String?,
    candidates: [Candidate],
    isolated: Bool
  ) -> Int32? {
    let target = selfBundlePath.map { URL(fileURLWithPath: $0).standardizedFileURL.path }
    return candidates.first { calon in
      guard calon.pid != selfPID else { return false }
      guard isolated else { return true }
      guard let target, let jalur = calon.bundlePath else { return false }
      return URL(fileURLWithPath: jalur).standardizedFileURL.path == target
    }?.pid
  }

  /// Menghapus query dan fragmen dari URL untuk log debug agar token `?t=` tak bocor.
  public static func redactedURLForLog(_ url: String) -> String {
    guard var komponen = URLComponents(string: url) else { return "<url>" }
    komponen.query = nil
    komponen.fragment = nil
    return komponen.string ?? "<url>"
  }
}

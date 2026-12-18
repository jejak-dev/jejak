import Darwin
import WebKit
#if canImport(JejakShellCore)
import JejakShellCore
#endif

/// Pengambil statistik proses untuk perintah jembatan `desktop_stats`.
///
/// Memori memakai `ri_phys_footprint` dari `proc_pid_rusage` (angka yang sama
/// dengan `footprint`), bukan RSS. CPU dihitung dari selisih
/// `ri_user_time + ri_system_time` antara dua panggilan; satuannya mach
/// absolute time sehingga dikonversi dengan `mach_timebase_info`.
@MainActor
final class ProcessMonitor {
  private var tracker = ProcessCPUTracker()
  private let timebase: mach_timebase_info_data_t

  init() {
    var tb = mach_timebase_info_data_t()
    mach_timebase_info(&tb)
    timebase = tb
  }

  /// Balasan `desktop_stats`: `{ processes: [...] }`. Proses yang tak bisa
  /// dibaca (sudah berhenti, pid tak ada) tidak dikirim.
  func snapshot(serverPID: pid_t?, webPID: pid_t?) -> [String: Any] {
    var calon: [(String, pid_t)] = [("shell", getpid())]
    if let s = serverPID, s > 0 { calon.append(("server", s)) }
    if let w = webPID, w > 0 { calon.append(("web", w)) }
    var entri: [ProcessStatEntry] = []
    for (peran, pid) in calon {
      guard let ru = Self.rusage(pid),
            let cpu = nanodetik(ru.ri_user_time &+ ru.ri_system_time),
            let dinding = nanodetik(mach_absolute_time())
      else { continue }
      let persen = tracker.percent(pid: pid, sample: ProcessCPUSample(cpuNanos: cpu, wallNanos: dinding))
      entri.append(ProcessStatEntry(
        role: peran, pid: pid,
        memoryMb: ProcessStats.megabytes(fromBytes: ru.ri_phys_footprint),
        cpuPercent: persen))
    }
    tracker.retain(only: Set(entri.map(\.pid)))
    return ["processes": entri.map(\.json)]
  }

  private func nanodetik(_ tik: UInt64) -> UInt64? {
    ProcessStats.nanoseconds(fromMachTicks: tik, numer: timebase.numer, denom: timebase.denom)
  }

  private static func rusage(_ pid: pid_t) -> rusage_info_v4? {
    var info = rusage_info_v4()
    let hasil = withUnsafeMutablePointer(to: &info) { p in
      p.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) { proc_pid_rusage(pid, RUSAGE_INFO_V4, $0) }
    }
    return hasil == 0 ? info : nil
  }

  /// Pid proses WebContent milik webview lewat properti privat
  /// `_webProcessIdentifier`; `nil` bila tak tersedia atau 0.
  static func webProcessID(of webView: WKWebView) -> pid_t? {
    let kunci = "_webProcessIdentifier"
    guard webView.responds(to: NSSelectorFromString(kunci)),
          let n = webView.value(forKey: kunci) as? NSNumber
    else { return nil }
    let pid = n.int32Value
    return pid > 0 ? pid : nil
  }
}

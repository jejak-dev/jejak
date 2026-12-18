import Foundation

/// Satu sampel waktu CPU proses (user + system) dan waktu dinding, keduanya
/// dalam nanodetik. Dibuat target app dari `proc_pid_rusage` dan jam mach.
public struct ProcessCPUSample: Sendable, Equatable {
  public let cpuNanos: UInt64
  public let wallNanos: UInt64

  public init(cpuNanos: UInt64, wallNanos: UInt64) {
    self.cpuNanos = cpuNanos
    self.wallNanos = wallNanos
  }
}

/// Logika murni statistik proses untuk perintah jembatan `desktop_stats`.
/// Pemanggilan `proc_pid_rusage` tetap di target app.
public enum ProcessStats {
  /// Peran proses yang dilaporkan, berurutan seperti di balasan jembatan.
  public static let roles = ["shell", "server", "web"]

  /// Byte ke MB (1 MB = 1024 × 1024 byte, sama dengan `footprint`), satu desimal.
  public static func megabytes(fromBytes bytes: UInt64) -> Double {
    rounded(Double(bytes) / 1_048_576)
  }

  /// Satuan mach absolute time ke nanodetik memakai `mach_timebase_info`
  /// (di arm64 satuannya bukan nanodetik). `nil` bila timebase tak sah.
  public static func nanoseconds(fromMachTicks ticks: UInt64, numer: UInt32, denom: UInt32) -> UInt64? {
    guard numer > 0, denom > 0 else { return nil }
    if numer == denom { return ticks }
    let (kali, luap) = ticks.multipliedReportingOverflow(by: UInt64(numer))
    if !luap { return kali / UInt64(denom) }
    let hasil = Double(ticks) * Double(numer) / Double(denom)
    guard hasil.isFinite, hasil < Double(UInt64.max) else { return nil }
    return UInt64(hasil)
  }

  /// Persen satu inti antara dua sampel (bisa lebih dari 100). `nil` bila
  /// waktu dinding tak maju atau waktu CPU mundur (mis. pid dipakai ulang).
  public static func cpuPercent(previous: ProcessCPUSample, current: ProcessCPUSample) -> Double? {
    guard current.wallNanos > previous.wallNanos, current.cpuNanos >= previous.cpuNanos else { return nil }
    let cpu = Double(current.cpuNanos - previous.cpuNanos)
    let dinding = Double(current.wallNanos - previous.wallNanos)
    let persen = cpu / dinding * 100
    guard persen.isFinite, persen >= 0 else { return nil }
    return rounded(persen)
  }

  /// Dibulatkan ke satu desimal.
  public static func rounded(_ nilai: Double) -> Double {
    (nilai * 10).rounded() / 10
  }
}

/// Menyimpan sampel CPU sebelumnya per pid. Panggilan pertama untuk sebuah
/// pid menghasilkan `nil`; sampel baru selalu disimpan, juga saat hasilnya `nil`.
public struct ProcessCPUTracker: Sendable {
  private var previous: [Int32: ProcessCPUSample] = [:]

  public init() {}

  public mutating func percent(pid: Int32, sample: ProcessCPUSample) -> Double? {
    defer { previous[pid] = sample }
    guard let lama = previous[pid] else { return nil }
    return ProcessStats.cpuPercent(previous: lama, current: sample)
  }

  /// Membuang sampel pid yang tak lagi dilaporkan (proses berhenti atau diganti).
  public mutating func retain(only pids: Set<Int32>) {
    previous = previous.filter { pids.contains($0.key) }
  }

  public var trackedPIDs: Set<Int32> { Set(previous.keys) }
}

/// Satu entri balasan `desktop_stats`.
public struct ProcessStatEntry: Sendable, Equatable {
  public let role: String
  public let pid: Int32
  public let memoryMb: Double
  public let cpuPercent: Double?

  public init(role: String, pid: Int32, memoryMb: Double, cpuPercent: Double?) {
    self.role = role
    self.pid = pid
    self.memoryMb = memoryMb
    self.cpuPercent = cpuPercent
  }

  /// Bentuk JSON jembatan; `cpuPercent` kosong menjadi `null` (NSNull).
  public var json: [String: Any] {
    [
      "role": role,
      "pid": Int(pid),
      "memoryMb": memoryMb,
      "cpuPercent": cpuPercent.map { $0 as Any } ?? NSNull(),
      "memorySource": "footprint",
    ]
  }
}

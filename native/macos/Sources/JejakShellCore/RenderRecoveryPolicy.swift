import Foundation

/// Kebijakan pemulihan saat proses render (`WebContent`) mati tiba-tiba.
///
/// Memberi jeda bertahap (0 dtk, 1, 2, 4, … sampai `maxDelay`) dan membatasi
/// jumlah percobaan muat ulang dalam jendela waktu (`windowSeconds`) agar
/// crash berulang tidak memicu putaran muat ulang tanpa batas. Hitungan
/// direset setelah halaman stabil cukup lama (`stableSeconds`) atau secara
/// manual saat pengguna menekan Coba lagi / Muat Ulang.
public struct RenderRecoveryPolicy: Sendable {
  public enum Decision: Equatable, Sendable {
    case reload(delay: TimeInterval, attempt: Int)
    case giveUp(attempts: Int)
  }

  public let windowSeconds: TimeInterval
  public let stableSeconds: TimeInterval
  public let maxAttempts: Int
  public let baseDelay: TimeInterval
  public let maxDelay: TimeInterval

  private var terminations: [TimeInterval] = []
  private var loadFinishedAt: TimeInterval?

  public init(
    windowSeconds: TimeInterval = 60,
    stableSeconds: TimeInterval = 30,
    maxAttempts: Int = 3,
    baseDelay: TimeInterval = 1,
    maxDelay: TimeInterval = 30
  ) {
    self.windowSeconds = max(1, windowSeconds)
    self.stableSeconds = max(1, stableSeconds)
    self.maxAttempts = max(0, maxAttempts)
    self.baseDelay = max(0, baseDelay)
    self.maxDelay = max(0, maxDelay)
  }

  /// Jumlah kematian proses render yang tercatat dalam jendela aktif.
  public var recentTerminationCount: Int { terminations.count }

  /// Mencatat waktu halaman selesai dimuat sebagai awal masa stabil.
  public mutating func recordLoadFinished(at now: TimeInterval) {
    loadFinishedAt = now
  }

  /// Mereset hitungan bila halaman sudah stabil sekurang-kurangnya `stableSeconds`.
  /// Mengembalikan `true` bila memang ada hitungan yang dibersihkan.
  @discardableResult
  public mutating func resetIfStable(at now: TimeInterval) -> Bool {
    guard let finished = loadFinishedAt, now - finished >= stableSeconds else {
      return false
    }
    let adaRiwayat = !terminations.isEmpty
    terminations.removeAll()
    return adaRiwayat
  }

  /// Mereset seluruh hitungan (dipanggil saat pengguna menekan Coba lagi / Muat Ulang).
  public mutating func reset() {
    terminations.removeAll()
    loadFinishedAt = nil
  }

  /// Mencatat kematian proses render pada waktu `now` (detik monotonik) dan
  /// mengembalikan keputusan: muat ulang (segera atau tertunda) atau berhenti.
  public mutating func recordTermination(at now: TimeInterval) -> Decision {
    if let finished = loadFinishedAt, now - finished >= stableSeconds {
      terminations.removeAll()
    }
    loadFinishedAt = nil

    // Buang catatan di luar jendela waktu (atau dari waktu lebih baru bila jam mundur).
    terminations.removeAll { ts in ts > now || (now - ts) >= windowSeconds }
    terminations.append(now)

    let jumlah = terminations.count
    if jumlah > maxAttempts {
      return .giveUp(attempts: jumlah)
    }
    return .reload(delay: delay(forAttempt: jumlah), attempt: jumlah)
  }

  /// Jeda muat ulang untuk percobaan ke-`attempt` (1 = segera/0 dtk, 2 = baseDelay,
  /// 3 = 2×baseDelay, 4 = 4×baseDelay, …, dibatasi `maxDelay`).
  public func delay(forAttempt attempt: Int) -> TimeInterval {
    guard attempt >= 2 else { return 0 }
    var jeda = min(maxDelay, baseDelay)
    if attempt > 2 {
      for _ in 2..<attempt {
        jeda = min(maxDelay, jeda * 2)
        if jeda >= maxDelay { break }
      }
    }
    return jeda
  }
}

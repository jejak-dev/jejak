import Foundation

/// Suntingan berkas yang belum disimpan, dilaporkan halaman lewat
/// `desktop_suntingan`. WKWebView mengabaikan `beforeunload`, jadi cangkang yang
/// bertanya sebelum memuat ulang atau keluar.
public struct UnsavedEdits: Equatable, Sendable {
  /// Semua suntingan yang belum disimpan; hilang bila aplikasi keluar.
  public let total: Int
  /// Bagian `total` yang tidak selamat dari muat ulang halaman.
  public let lostOnReload: Int

  public static let none = UnsavedEdits(total: 0, lostOnReload: 0)

  public init(total: Int, lostOnReload: Int) {
    self.total = max(0, total)
    self.lostOnReload = min(max(0, lostOnReload), self.total)
  }

  /// `nil` bila bentuk argumennya salah.
  public init?(args: [String: Any]?) {
    guard let total = args?["total"] as? Int, let hilang = args?["hilang"] as? Int else { return nil }
    self.init(total: total, lostOnReload: hilang)
  }

  public var asksBeforeQuit: Bool { total > 0 }
  public var asksBeforeReload: Bool { lostOnReload > 0 }
}

import Foundation

/// Pilihan suara notifikasi untuk payload `plugin:notification|notify`.
public enum NotificationSound: Equatable, Sendable {
  /// Senyap (bawaan): sama seperti `tauri-plugin-notification` saat `sound` tak diisi.
  case none
  /// Suara bawaan sistem (`sound: "default"`).
  case defaultSound
  /// Nama suara sistem/bundel yang diminta eksplisit (mis. `"Ping"`).
  case named(String)
}

/// Kebijakan penentuan suara notifikasi pada jembatan `plugin:notification|notify`.
///
/// Shim Tauri (`src-tauri/shim/notification.js`) hanya mengirim `{ title, body }`
/// tanpa `sound` karena bunyi dikelola klien lewat WebAudio. Agar setara dengan
/// `tauri-plugin-notification`, suara hanya dipasang bila `sound` diminta secara
/// eksplisit berupa string tak kosong dan `silent` tidak bernilai `true`.
public enum NotificationPolicy {
  public static func sound(from options: [String: Any]) -> NotificationSound {
    if isTrueBool(options["silent"]) {
      return .none
    }
    guard let raw = options["sound"] as? String else {
      return .none
    }
    let nama = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !nama.isEmpty else { return .none }
    if nama.lowercased() == "default" {
      return .defaultSound
    }
    return .named(nama)
  }

  /// True hanya untuk nilai boolean `true` asli (bukan angka `1` yang ter-bridge).
  private static func isTrueBool(_ value: Any?) -> Bool {
    guard let num = value as? NSNumber else { return false }
    return CFGetTypeID(num) == CFBooleanGetTypeID() && num.boolValue
  }
}

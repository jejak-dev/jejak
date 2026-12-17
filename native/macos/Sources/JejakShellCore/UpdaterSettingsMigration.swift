import Foundation

/// Penyimpanan kunci-nilai ringan untuk pengaturan pembaru (dipenuhi `UserDefaults`
/// pada pemakaian normal dan `MemoryDefaultsStore` pada mode isolasi/tes).
public protocol UpdaterDefaultsStore: AnyObject {
  func object(forKey defaultName: String) -> Any?
  func bool(forKey defaultName: String) -> Bool
  func string(forKey defaultName: String) -> String?
  func set(_ value: Any?, forKey defaultName: String)
}

extension UserDefaults: UpdaterDefaultsStore {}

/// Penyimpanan pengaturan pembaru di memori agar mode isolasi dan tes tidak
/// menyentuh `~/Library/Preferences`.
public final class MemoryDefaultsStore: UpdaterDefaultsStore {
  private var values: [String: Any] = [:]

  public init() {}

  public func object(forKey defaultName: String) -> Any? {
    values[defaultName]
  }

  public func bool(forKey defaultName: String) -> Bool {
    (values[defaultName] as? Bool) ?? false
  }

  public func string(forKey defaultName: String) -> String? {
    values[defaultName] as? String
  }

  public func set(_ value: Any?, forKey defaultName: String) {
    if let value {
      values[defaultName] = value
    } else {
      values.removeValue(forKey: defaultName)
    }
  }
}

/// Nilai sah yang terbaca dari `desktop.json` milik cangkang Tauri.
public struct LegacyUpdaterSettings: Equatable, Sendable {
  public let autoCheck: Bool?
  public let channel: String?

  public init(autoCheck: Bool?, channel: String?) {
    self.autoCheck = autoCheck
    self.channel = channel
  }
}

/// Migrasi satu kali pengaturan pembaru dari `desktop.json` (Tauri) ke `UserDefaults` (Swift).
///
/// Tauri menyimpan pengaturan di `app.path().app_config_dir().join("desktop.json")`
/// (`src-tauri/src/lib.rs` dan `NAMA_BERKAS` di `src-tauri/src/updater.rs`). Pada macOS,
/// `dirs::config_dir()` menunjuk `~/Library/Application Support`, sehingga lokasinya
/// `~/Library/Application Support/<bundle-id>/desktop.json`.
///
/// Migrasi hanya membaca (tidak mengubah atau menghapus berkas Tauri), hanya menyalin
/// nilai yang sah, dan tidak pernah menimpa nilai yang sudah ada di `UserDefaults`.
public enum UpdaterSettingsMigration {
  public static let legacyFileName = "desktop.json"
  public static let autoCheckKey = "updater.autoCheck"
  public static let channelKey = "updater.channel"
  public static let migratedKey = "updater.migratedFromTauri"

  private struct RawPayload: Decodable {
    let autoCheck: Bool?
    let channel: String?

    private enum CodingKeys: String, CodingKey {
      case autoCheck, channel
    }

    init(from decoder: Decoder) throws {
      let c = try decoder.container(keyedBy: CodingKeys.self)
      // Decode per bidang secara ketat: JSONDecoder menolak angka/string untuk Bool,
      // dan kegagalan satu bidang tidak membuang bidang lain yang sah.
      autoCheck = try? c.decode(Bool.self, forKey: .autoCheck)
      channel = try? c.decode(String.self, forKey: .channel)
    }
  }

  /// Lokasi baku `desktop.json` milik Tauri di macOS.
  public static func defaultLegacyFileURL(
    bundleID: String = Updater.bundleID,
    applicationSupportDirectory: URL? = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
  ) -> URL? {
    applicationSupportDirectory?
      .appendingPathComponent(bundleID, isDirectory: true)
      .appendingPathComponent(legacyFileName, isDirectory: false)
  }

  /// Lokasi berkas Tauri dengan penimpa debug `JEJAK_TAURI_CONFIG` (hanya bila
  /// `JEJAK_DEBUG=1`). Pada mode isolasi tanpa penimpa, kembalikan `nil` agar
  /// uji terisolasi tidak membaca lokasi asli di `~/Library`.
  public static func legacyFileURL(
    env: [String: String] = ProcessInfo.processInfo.environment,
    bundleID: String = Updater.bundleID,
    applicationSupportDirectory: URL? = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
  ) -> URL? {
    if env["JEJAK_DEBUG"] == "1", let timpa = env["JEJAK_TAURI_CONFIG"], !timpa.isEmpty {
      return URL(fileURLWithPath: (timpa as NSString).expandingTildeInPath, isDirectory: false)
    }
    if InstancePolicy.isIsolated(env: env) {
      return nil
    }
    return defaultLegacyFileURL(bundleID: bundleID, applicationSupportDirectory: applicationSupportDirectory)
  }

  /// Mem-parse isi `desktop.json` dan menyaring hanya nilai yang sah.
  /// Mengembalikan `nil` bila JSON rusak atau tak ada satu pun bidang sah.
  public static func parse(_ data: Data) -> LegacyUpdaterSettings? {
    guard let raw = try? JSONDecoder().decode(RawPayload.self, from: data) else {
      return nil
    }
    let kanalSah = raw.channel.flatMap { UpdaterSettings.isValid(channel: $0) ? $0 : nil }
    guard raw.autoCheck != nil || kanalSah != nil else {
      return nil
    }
    return LegacyUpdaterSettings(autoCheck: raw.autoCheck, channel: kanalSah)
  }

  /// Membaca `desktop.json` dari disk secara read-only; berkas hilang/rusak -> `nil`.
  public static func load(from url: URL) -> LegacyUpdaterSettings? {
    guard let data = try? Data(contentsOf: url) else {
      return nil
    }
    return parse(data)
  }

  /// Menyalin nilai sah dari `desktop.json` ke `store` satu kali bila `store` belum
  /// memiliki pengaturan pembaru. Berkas sumber tidak pernah diubah atau dihapus.
  /// Mengembalikan `true` bila minimal satu nilai sah berhasil disalin.
  @discardableResult
  public static func migrateIfNeeded(into store: UpdaterDefaultsStore, from url: URL) -> Bool {
    if store.bool(forKey: migratedKey) {
      return false
    }
    let punyaAutoCheck = store.object(forKey: autoCheckKey) != nil
    let punyaChannel = store.object(forKey: channelKey) != nil
    guard !punyaAutoCheck && !punyaChannel else {
      store.set(true, forKey: migratedKey)
      return false
    }
    let warisan = load(from: url)
    if let warisan {
      if let autoCheck = warisan.autoCheck {
        store.set(autoCheck, forKey: autoCheckKey)
      }
      if let channel = warisan.channel {
        store.set(channel, forKey: channelKey)
      }
    }
    store.set(true, forKey: migratedKey)
    return warisan != nil
  }
}

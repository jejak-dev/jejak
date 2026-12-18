import Foundation

/// Logika murni dikte (`dikte_*`) dan Bacakan (`bacakan*`). Pemanggilan
/// Speech/AVFoundation tetap di target app; di sini hanya pemetaan dan aturan
/// yang bisa dites tanpa mikrofon.
public enum SpeechPolicy {
  /// Nama event halaman untuk hasil dikte.
  public static let dictationEventName = "jejak-dikte"
  /// Nama event halaman untuk status Bacakan.
  public static let speakEventName = "jejak-bacakan"
  /// Dikte dihentikan bila tak ada hasil baru selama ini (detik).
  public static let silenceLimitSeconds: TimeInterval = 60
  /// Bahasa bawaan bila halaman tak mengirim atau mengirim nilai rusak.
  public static let defaultLocale = "id-ID"

  /// Wilayah bawaan untuk kode bahasa tanpa wilayah yang tak bisa ditebak
  /// dari kodenya sendiri (mis. "en" bukan "en-EN").
  private static let regionFor: [String: String] = [
    "id": "ID", "en": "US", "ja": "JP", "ko": "KR", "zh": "CN", "ms": "MY",
    "jv": "ID", "su": "ID", "ar": "SA", "hi": "IN", "vi": "VN", "sv": "SE",
    "da": "DK", "nb": "NO", "uk": "UA", "cs": "CZ", "el": "GR", "he": "IL",
  ]

  /// Locale BCP-47 untuk permintaan halaman: "id" → "id-ID", "en_us" → "en-US",
  /// "en-GB" tetap. Nilai kosong atau berisi karakter aneh menjadi bawaan.
  public static func localeIdentifier(for lang: String?) -> String {
    let mentah = (lang ?? "").trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "_", with: "-")
    let bagian = mentah.split(separator: "-", omittingEmptySubsequences: false).map(String.init)
    guard let bahasa = bagian.first?.lowercased(), (2...3).contains(bahasa.count),
          bahasa.allSatisfy({ $0.isASCII && $0.isLetter })
    else { return defaultLocale }
    if bagian.count == 1 {
      return "\(bahasa)-\(regionFor[bahasa] ?? bahasa.uppercased())"
    }
    let wilayah = bagian[1]
    guard bagian.count == 2, (2...3).contains(wilayah.count),
          wilayah.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber) })
    else { return defaultLocale }
    return "\(bahasa)-\(wilayah.uppercased())"
  }

  /// Status izin gabungan untuk `dikte_status`. Nilai mentah mengikuti enum
  /// Apple: `SFSpeechRecognizerAuthorizationStatus` (0 belum, 1 ditolak,
  /// 2 dibatasi, 3 diizinkan) dan `AVAuthorizationStatus` (0 belum,
  /// 1 dibatasi, 2 ditolak, 3 diizinkan). Penolakan menang atas pembatasan,
  /// pembatasan atas "belum ditanya"; "granted" hanya bila keduanya diizinkan.
  public static func permission(speechStatus: Int, microphoneStatus: Int) -> String {
    let speech: String
    switch speechStatus {
    case 1: speech = "denied"
    case 2: speech = "restricted"
    case 3: speech = "granted"
    default: speech = "undetermined"
    }
    let mic: String
    switch microphoneStatus {
    case 1: mic = "restricted"
    case 2: mic = "denied"
    case 3: mic = "granted"
    default: mic = "undetermined"
    }
    for nilai in ["denied", "restricted", "undetermined"] where speech == nilai || mic == nilai {
      return nilai
    }
    return "granted"
  }

  /// Balasan `dikte_status`.
  public static func statusJSON(available: Bool, onDevice: Bool, permission: String) -> [String: Any] {
    ["tersedia": available && onDevice, "onDevice": onDevice, "izin": permission]
  }

  /// Galat pengenal yang tidak perlu dilaporkan ke pengguna: tak ada suara
  /// (kAFAssistantErrorDomain 1110) dan pembatalan (216, 301, atau
  /// `SFSpeechErrorDomain` 1 / `NSUserCancelledError`).
  public static func isSilentError(domain: String, code: Int) -> Bool {
    switch domain {
    case "kAFAssistantErrorDomain": return [1110, 216, 301, 203].contains(code)
    case "SFSpeechErrorDomain": return code == 1
    case NSCocoaErrorDomain: return code == NSUserCancelledError
    default: return false
    }
  }

  /// Skrip `window.dispatchEvent(new CustomEvent(nama, { detail }))`. Detail
  /// diserialisasi `JSONSerialization` (bukan rangkaian string), lalu U+2028
  /// dan U+2029 di-escape agar aman di mesin JS lama. `nil` bila detail tak
  /// bisa dijadikan JSON.
  public static func eventScript(name: String, detail: [String: Any]) -> String? {
    guard JSONSerialization.isValidJSONObject(detail),
          let data = try? JSONSerialization.data(withJSONObject: detail, options: [.sortedKeys]),
          let json = String(data: data, encoding: .utf8),
          let namaData = try? JSONSerialization.data(withJSONObject: [name], options: []),
          let namaJSON = String(data: namaData, encoding: .utf8)
    else { return nil }
    let aman = { (s: String) in
      s.replacingOccurrences(of: "\u{2028}", with: "\\u2028").replacingOccurrences(of: "\u{2029}", with: "\\u2029")
    }
    // `namaJSON` berupa `["nama"]`; ambil elemen pertamanya lewat indeks.
    return "window.dispatchEvent(new CustomEvent(\(aman(namaJSON))[0], { detail: \(aman(json)) }));"
  }
}

/// Satu event dikte untuk halaman (`jejak-dikte`).
public enum DictationEvent: Equatable, Sendable {
  case interim(String)
  case final(String)
  case error(String)
  case finished

  /// `detail` event: `{ jenis, teks?, pesan?, sesi }`.
  public func detail(session: UInt64) -> [String: Any] {
    var d: [String: Any] = ["sesi": Int(session)]
    switch self {
    case .interim(let teks): d["jenis"] = "sementara"; d["teks"] = teks
    case .final(let teks): d["jenis"] = "final"; d["teks"] = teks
    case .error(let pesan): d["jenis"] = "galat"; d["pesan"] = pesan
    case .finished: d["jenis"] = "selesai"
    }
    return d
  }

  public func script(session: UInt64) -> String? {
    SpeechPolicy.eventScript(name: SpeechPolicy.dictationEventName, detail: detail(session: session))
  }
}

/// Satu event Bacakan untuk halaman (`jejak-bacakan`).
public enum SpeakEvent: String, Sendable {
  case started = "mulai"
  case finished = "selesai"
  case cancelled = "batal"

  public func detail(id: UInt64) -> [String: Any] {
    ["jenis": rawValue, "id": Int(id)]
  }

  public func script(id: UInt64) -> String? {
    SpeechPolicy.eventScript(name: SpeechPolicy.speakEventName, detail: detail(id: id))
  }
}

/// Pelacak ucapan Bacakan. `AVSpeechSynthesizer` di macOS melaporkan
/// `didFinish` (bukan `didCancel`) untuk ucapan yang dihentikan
/// `stopSpeaking`, jadi penghentian dicatat sendiri: ucapan yang ditandai
/// `cancelAll` selalu berakhir `batal`, dan `mulai`-nya yang terlambat tak
/// dilaporkan.
public struct SpeakTracker<Key: Hashable & Sendable>: Sendable {
  private var entries: [Key: (id: UInt64, cancelled: Bool)] = [:]

  public init() {}

  public var isEmpty: Bool { entries.isEmpty }

  public mutating func register(_ key: Key, id: UInt64) {
    entries[key] = (id, false)
  }

  /// Menandai semua ucapan yang belum berakhir sebagai dibatalkan.
  public mutating func cancelAll() {
    for k in entries.keys { entries[k]?.cancelled = true }
  }

  /// Event untuk halaman dari callback delegate; `nil` bila kunci tak dikenal
  /// atau `mulai` milik ucapan yang sudah dibatalkan. `selesai`/`batal`
  /// menghapus kunci.
  public mutating func resolve(_ key: Key, _ event: SpeakEvent) -> (id: UInt64, event: SpeakEvent)? {
    guard let e = entries[key] else { return nil }
    if event == .started { return e.cancelled ? nil : (e.id, .started) }
    entries[key] = nil
    return (e.id, e.cancelled ? .cancelled : event)
  }
}

/// Aturan satu sesi dikte: `begin` memberi nomor sesi baru atau `nil` bila
/// masih ada sesi; `end` hanya menutup sesi dengan nomor yang sama, supaya
/// callback sesi lama tak menutup sesi baru.
public struct DictationSessionGate: Sendable {
  public private(set) var active: UInt64?
  private var next: UInt64 = 1

  public init() {}

  public var isActive: Bool { active != nil }

  public mutating func begin() -> UInt64? {
    guard active == nil else { return nil }
    let id = next
    next += 1
    active = id
    return id
  }

  /// `true` bila sesi `id` memang yang aktif dan kini ditutup.
  @discardableResult
  public mutating func end(_ id: UInt64) -> Bool {
    guard active == id else { return false }
    active = nil
    return true
  }
}

/// Pemecah hasil `SFSpeechRecognizer` menjadi event sementara/final.
///
/// Transkrip satu tugas pengenalan bersifat kumulatif, tetapi pengenal di
/// perangkat menandai akhir ucapan (ada `speechRecognitionMetadata`) dan di
/// macOS baru bisa memulai transkrip dari awal setelah jeda. Setiap akhir
/// ucapan menjadi satu `final`; hasil berikutnya dipotong dari awalan yang
/// sudah final bila transkrip masih kumulatif.
public struct DictationSegmenter: Sendable {
  private var committed = ""

  public init() {}

  public mutating func consume(text: String, isFinal: Bool, endOfUtterance: Bool) -> DictationEvent? {
    var segmen = text
    if !committed.isEmpty, text.hasPrefix(committed) {
      segmen = String(text.dropFirst(committed.count))
    } else if !committed.isEmpty, !isFinal, !endOfUtterance {
      // Transkrip dimulai ulang setelah jeda: acuan lama tak berlaku lagi.
      committed = ""
    }
    segmen = segmen.trimmingCharacters(in: .whitespacesAndNewlines)
    if isFinal || endOfUtterance {
      committed = text
      return segmen.isEmpty ? nil : .final(segmen)
    }
    return segmen.isEmpty ? nil : .interim(segmen)
  }
}

/// Pengawas diam: kedaluwarsa bila tak ada aktivitas selama `limit` detik.
public struct SilenceWatch: Sendable {
  public let limit: TimeInterval
  private var last: TimeInterval

  public init(limit: TimeInterval = SpeechPolicy.silenceLimitSeconds, startedAt: TimeInterval) {
    self.limit = limit
    self.last = startedAt
  }

  public mutating func record(activityAt waktu: TimeInterval) {
    if waktu > last { last = waktu }
  }

  public func isExpired(now: TimeInterval) -> Bool { now - last >= limit }

  /// Sisa detik sebelum kedaluwarsa (tak pernah negatif).
  public func remaining(now: TimeInterval) -> TimeInterval { max(0, limit - (now - last)) }
}

/// Satu suara terpasang. `quality` mengikuti `AVSpeechSynthesisVoiceQuality`
/// (1 default, 2 enhanced, 3 premium).
public struct VoiceCandidate: Sendable, Equatable {
  public let identifier: String
  public let name: String
  public let language: String
  public let quality: Int

  public init(identifier: String, name: String, language: String, quality: Int) {
    self.identifier = identifier
    self.name = name
    self.language = language
    self.quality = quality
  }
}

public enum VoicePicker {
  /// Suara terbaik untuk `lang`: locale sama persis didahulukan, lalu bahasa
  /// sama; di tiap kelompok premium > enhanced > default. Seri diputus urutan
  /// identifier agar hasil stabil. `nil` bila tak ada suara bahasa itu.
  public static func best(for lang: String, among voices: [VoiceCandidate]) -> VoiceCandidate? {
    let locale = SpeechPolicy.localeIdentifier(for: lang).lowercased()
    let bahasa = locale.split(separator: "-").first.map(String.init) ?? locale
    func norm(_ s: String) -> String { s.replacingOccurrences(of: "_", with: "-").lowercased() }
    func skor(_ v: VoiceCandidate) -> (Int, Int)? {
      let l = norm(v.language)
      if l == locale { return (1, v.quality) }
      if l == bahasa || l.hasPrefix(bahasa + "-") { return (0, v.quality) }
      return nil
    }
    return voices
      .compactMap { v in skor(v).map { (v, $0) } }
      .max { a, b in
        if a.1 != b.1 { return a.1 < b.1 }
        return a.0.identifier > b.0.identifier
      }?.0
  }

  /// Suara terpasang untuk bahasa `lang` (bahasa sama, wilayah apa pun),
  /// kualitas tertinggi lebih dulu, lalu nama dan identifier agar urutan stabil.
  public static func forLanguage(_ lang: String, among voices: [VoiceCandidate]) -> [VoiceCandidate] {
    let locale = SpeechPolicy.localeIdentifier(for: lang).lowercased()
    let bahasa = locale.split(separator: "-").first.map(String.init) ?? locale
    return voices
      .filter {
        let l = $0.language.replacingOccurrences(of: "_", with: "-").lowercased()
        return l == bahasa || l.hasPrefix(bahasa + "-")
      }
      .sorted { a, b in
        if a.quality != b.quality { return a.quality > b.quality }
        if a.name != b.name { return a.name < b.name }
        return a.identifier < b.identifier
      }
  }

  /// Suara pilihan pengguna bila masih terpasang; selain itu suara terbaik
  /// untuk `lang` (pilihan yang sudah dihapus dari Mac tak membuat Bacakan gagal).
  public static func choose(preferred: String?, for lang: String, among voices: [VoiceCandidate]) -> VoiceCandidate? {
    if let id = preferred, !id.isEmpty, let v = voices.first(where: { $0.identifier == id }) {
      return v
    }
    return best(for: lang, among: voices)
  }

  /// Nama kualitas untuk halaman: 3 premium, 2 enhanced, lainnya default.
  public static func qualityName(_ q: Int) -> String {
    switch q {
    case 3: return "premium"
    case 2: return "enhanced"
    default: return "default"
    }
  }
}

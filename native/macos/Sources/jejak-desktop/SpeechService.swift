import AVFoundation
#if canImport(JejakShellCore)
import JejakShellCore
#endif

/// Bacakan native untuk perintah jembatan `bacakan_status`, `bacakan`, dan
/// `bacakan_berhenti` memakai `AVSpeechSynthesizer`. Hanya satu ucapan pada
/// satu waktu: ucapan baru menghentikan ucapan lama. Status dikirim ke halaman
/// sebagai event `jejak-bacakan` `{ jenis: mulai|selesai|batal, id }`.
@MainActor
final class SpeechService: NSObject, AVSpeechSynthesizerDelegate {
  /// Menjalankan skrip di halaman; diisi Bridge.
  var kirimSkrip: (String) -> Void = { _ in }
  /// Catatan debug (tanpa isi teks).
  var catat: (String) -> Void = { _ in }

  private let synth = AVSpeechSynthesizer()
  private var berikut: UInt64 = 1
  private var pelacak = SpeakTracker<ObjectIdentifier>()
  /// Objek ucapan yang belum berakhir ikut disimpan supaya alamatnya (kunci
  /// pelacak) tak dipakai ulang ucapan baru sebelum event lama diproses.
  private var ucapan: [ObjectIdentifier: AVSpeechUtterance] = [:]

  struct Galat: Error, CustomStringConvertible { let description: String }

  override init() {
    super.init()
    synth.delegate = self
  }

  /// Balasan `bacakan_status`: `{ tersedia, suara, kualitas }` untuk bahasa itu.
  func status(lang: String?) -> [String: Any] {
    let v = suaraTerbaik(SpeechPolicy.localeIdentifier(for: lang))
    return [
      "tersedia": true,
      "suara": v?.name ?? NSNull(),
      "kualitas": v.map { Self.namaKualitas($0.quality) } ?? NSNull(),
    ]
  }

  /// Mengucapkan `teks`; ucapan yang sedang berjalan dihentikan lebih dulu
  /// (halaman menerima `batal` untuknya). Balasan `{ id, suara }`.
  func bacakan(teks: String?, lang: String?) throws -> [String: Any] {
    let bersih = (teks ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    guard !bersih.isEmpty else { throw Galat(description: L("speak.empty", "Tidak ada teks untuk dibacakan.")) }
    hentikanSemua()
    let kode = SpeechPolicy.localeIdentifier(for: lang)
    let u = AVSpeechUtterance(string: bersih)
    u.voice = suaraTerbaik(kode).flatMap { AVSpeechSynthesisVoice(identifier: $0.identifier) }
      ?? AVSpeechSynthesisVoice(language: kode)
    let id = berikut
    berikut += 1
    pelacak.register(ObjectIdentifier(u), id: id)
    ucapan[ObjectIdentifier(u)] = u
    synth.speak(u)
    catat("bacakan \(id) \(kode) suara \(u.voice?.name ?? "-") (\(bersih.count) karakter)")
    return ["id": Int(id), "suara": u.voice?.name ?? NSNull()]
  }

  func berhenti() {
    hentikanSemua()
  }

  // MARK: - Internal

  /// Ucapan yang sedang berjalan atau mengantre berakhir `batal`.
  private func hentikanSemua() {
    guard !pelacak.isEmpty || synth.isSpeaking || synth.isPaused else { return }
    pelacak.cancelAll()
    synth.stopSpeaking(at: .immediate)
  }

  private func suaraTerbaik(_ kode: String) -> VoiceCandidate? {
    let calon = AVSpeechSynthesisVoice.speechVoices().map {
      VoiceCandidate(identifier: $0.identifier, name: $0.name, language: $0.language, quality: $0.quality.rawValue)
    }
    return VoicePicker.best(for: kode, among: calon)
  }

  private static func namaKualitas(_ q: Int) -> String {
    switch q {
    case 3: return "premium"
    case 2: return "enhanced"
    default: return "default"
    }
  }

  private func lapor(_ ev: SpeakEvent, _ kunci: ObjectIdentifier) {
    guard let hasil = pelacak.resolve(kunci, ev) else { return }
    if hasil.event != .started { ucapan[kunci] = nil }
    catat("bacakan \(hasil.id) \(hasil.event.rawValue)")
    if let js = hasil.event.script(id: hasil.id) { kirimSkrip(js) }
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
    let kunci = ObjectIdentifier(utterance)
    Task { @MainActor in self.lapor(.started, kunci) }
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    let kunci = ObjectIdentifier(utterance)
    Task { @MainActor in self.lapor(.finished, kunci) }
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    let kunci = ObjectIdentifier(utterance)
    Task { @MainActor in self.lapor(.cancelled, kunci) }
  }
}

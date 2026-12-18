import Foundation

@testable import JejakShellCore

struct SpeechPolicyTests {
  func pemilihanLocale() {
    expect(SpeechPolicy.localeIdentifier(for: "id") == "id-ID")
    expect(SpeechPolicy.localeIdentifier(for: "en") == "en-US")
    expect(SpeechPolicy.localeIdentifier(for: "fr") == "fr-FR")
    expect(SpeechPolicy.localeIdentifier(for: "ja") == "ja-JP")
    expect(SpeechPolicy.localeIdentifier(for: "id-ID") == "id-ID")
    expect(SpeechPolicy.localeIdentifier(for: "en-GB") == "en-GB")
    expect(SpeechPolicy.localeIdentifier(for: "en_us") == "en-US")
    expect(SpeechPolicy.localeIdentifier(for: " ID ") == "id-ID")
    expect(SpeechPolicy.localeIdentifier(for: "es-419") == "es-419")
    // Kosong, nil, atau rusak: bawaan id-ID.
    expect(SpeechPolicy.localeIdentifier(for: nil) == "id-ID")
    expect(SpeechPolicy.localeIdentifier(for: "") == "id-ID")
    expect(SpeechPolicy.localeIdentifier(for: "x") == "id-ID")
    expect(SpeechPolicy.localeIdentifier(for: "id-ID-x-foo") == "id-ID")
    expect(SpeechPolicy.localeIdentifier(for: "<script>") == "id-ID")
    expect(SpeechPolicy.localeIdentifier(for: "en-\"US") == "id-ID")
  }

  func pemetaanIzin() {
    // Keduanya diizinkan.
    expect(SpeechPolicy.permission(speechStatus: 3, microphoneStatus: 3) == "granted")
    // Belum ditanya.
    expect(SpeechPolicy.permission(speechStatus: 0, microphoneStatus: 0) == "undetermined")
    expect(SpeechPolicy.permission(speechStatus: 3, microphoneStatus: 0) == "undetermined")
    expect(SpeechPolicy.permission(speechStatus: 0, microphoneStatus: 3) == "undetermined")
    // Enum Apple berbeda urutan: speech 1 = ditolak, mikrofon 1 = dibatasi.
    expect(SpeechPolicy.permission(speechStatus: 1, microphoneStatus: 3) == "denied")
    expect(SpeechPolicy.permission(speechStatus: 3, microphoneStatus: 2) == "denied")
    expect(SpeechPolicy.permission(speechStatus: 2, microphoneStatus: 3) == "restricted")
    expect(SpeechPolicy.permission(speechStatus: 3, microphoneStatus: 1) == "restricted")
    // Penolakan menang atas pembatasan dan belum ditanya.
    expect(SpeechPolicy.permission(speechStatus: 2, microphoneStatus: 2) == "denied")
    expect(SpeechPolicy.permission(speechStatus: 0, microphoneStatus: 2) == "denied")
    expect(SpeechPolicy.permission(speechStatus: 0, microphoneStatus: 1) == "restricted")
    // Nilai tak dikenal dianggap belum ditanya.
    expect(SpeechPolicy.permission(speechStatus: 99, microphoneStatus: 3) == "undetermined")
  }

  func bentukStatus() {
    let s = SpeechPolicy.statusJSON(available: true, onDevice: true, permission: "granted")
    expect(s["tersedia"] as? Bool == true)
    expect(s["onDevice"] as? Bool == true)
    expect(s["izin"] as? String == "granted")
    // Tanpa pengenalan di perangkat, dikte native tak ditawarkan.
    let t = SpeechPolicy.statusJSON(available: true, onDevice: false, permission: "undetermined")
    expect(t["tersedia"] as? Bool == false)
    expect(t["onDevice"] as? Bool == false)
    expect(SpeechPolicy.statusJSON(available: false, onDevice: true, permission: "denied")["tersedia"] as? Bool == false)
  }

  func susunanDetail() {
    let a = DictationEvent.interim("halo").detail(session: 7)
    expect(a["jenis"] as? String == "sementara")
    expect(a["teks"] as? String == "halo")
    expect(a["sesi"] as? Int == 7)
    expect(a["pesan"] == nil)
    let b = DictationEvent.final("halo dunia").detail(session: 7)
    expect(b["jenis"] as? String == "final")
    expect(b["teks"] as? String == "halo dunia")
    let c = DictationEvent.error("mikrofon tak ada").detail(session: 2)
    expect(c["jenis"] as? String == "galat")
    expect(c["pesan"] as? String == "mikrofon tak ada")
    expect(c["teks"] == nil)
    let d = DictationEvent.finished.detail(session: 2)
    expect(d["jenis"] as? String == "selesai")
    expect(d.count == 2)
    let e = SpeakEvent.started.detail(id: 4)
    expect(e["jenis"] as? String == "mulai")
    expect(e["id"] as? Int == 4)
    expect(SpeakEvent.finished.rawValue == "selesai")
    expect(SpeakEvent.cancelled.rawValue == "batal")
  }

  func skripEventAman() throws {
    let jahat = "a\"); alert(1); (\"\\ \n</script>\u{2028}\u{2029}'`${x}"
    let js = try require(DictationEvent.final(jahat).script(session: 1))
    expect(js.hasPrefix("window.dispatchEvent(new CustomEvent([\"jejak-dikte\"][0], { detail: {"))
    expect(js.hasSuffix("} }));"))
    // Tak ada karakter pemisah baris mentah dan tanda kutip tak lolos.
    expect(!js.contains("\u{2028}"))
    expect(!js.contains("\u{2029}"))
    expect(!js.contains("\n"))
    expect(js.contains("\\u2028"))
    expect(!js.contains("a\"); alert"))
    // Bagian detail adalah JSON sah yang memulihkan teks aslinya.
    let awal = try require(js.range(of: "{ detail: "))
    let akhir = try require(js.range(of: " }));", options: .backwards))
    let json = String(js[awal.upperBound..<akhir.lowerBound])
      .replacingOccurrences(of: "\\u2028", with: "\u{2028}")
      .replacingOccurrences(of: "\\u2029", with: "\u{2029}")
    let obj = try require(try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
    expect(obj["teks"] as? String == jahat)
    expect(obj["jenis"] as? String == "final")
    let bacakan = try require(SpeakEvent.finished.script(id: 3))
    expect(bacakan.contains("[\"jejak-bacakan\"][0]"))
    expect(bacakan.contains("\"jenis\":\"selesai\""))
  }

  func aturanSatuSesi() {
    var g = DictationSessionGate()
    expect(!g.isActive)
    let a = g.begin()
    expect(a == 1)
    expect(g.isActive)
    // Sesi kedua ditolak selama sesi pertama hidup.
    expect(g.begin() == nil)
    // Nomor sesi lain tak bisa menutup sesi aktif.
    expect(!g.end(99))
    expect(g.isActive)
    expect(g.end(1))
    expect(!g.isActive)
    // Menutup dua kali tak berefek.
    expect(!g.end(1))
    let b = g.begin()
    expect(b == 2)
    // Callback sesi lama tak menutup sesi baru.
    expect(!g.end(1))
    expect(g.active == 2)
  }

  func pemecahHasil() {
    var s = DictationSegmenter()
    expect(s.consume(text: "halo", isFinal: false, endOfUtterance: false) == .interim("halo"))
    expect(s.consume(text: "halo dunia", isFinal: false, endOfUtterance: false) == .interim("halo dunia"))
    expect(s.consume(text: "halo dunia", isFinal: false, endOfUtterance: true) == .final("halo dunia"))
    // Transkrip kumulatif: awalan yang sudah final dipotong.
    expect(s.consume(text: "halo dunia apa", isFinal: false, endOfUtterance: false) == .interim("apa"))
    expect(s.consume(text: "halo dunia apa kabar", isFinal: false, endOfUtterance: true) == .final("apa kabar"))
    // isFinal setelah akhir ucapan dengan teks sama tak menggandakan.
    expect(s.consume(text: "halo dunia apa kabar", isFinal: true, endOfUtterance: false) == nil)

    // Transkrip dimulai ulang setelah jeda (perilaku macOS baru).
    var r = DictationSegmenter()
    expect(r.consume(text: "satu dua", isFinal: false, endOfUtterance: true) == .final("satu dua"))
    expect(r.consume(text: "tiga", isFinal: false, endOfUtterance: false) == .interim("tiga"))
    expect(r.consume(text: "tiga empat", isFinal: true, endOfUtterance: false) == .final("tiga empat"))
    // Hasil kosong tak menghasilkan event.
    var k = DictationSegmenter()
    expect(k.consume(text: "  ", isFinal: false, endOfUtterance: false) == nil)
    expect(k.consume(text: "", isFinal: true, endOfUtterance: false) == nil)
  }

  func batasDiam() {
    expect(SpeechPolicy.silenceLimitSeconds == 60)
    var w = SilenceWatch(startedAt: 100)
    expect(!w.isExpired(now: 159.9))
    expect(w.isExpired(now: 160))
    expect(w.remaining(now: 130) == 30)
    w.record(activityAt: 150)
    expect(!w.isExpired(now: 200))
    expect(w.isExpired(now: 210))
    // Waktu mundur diabaikan.
    w.record(activityAt: 10)
    expect(w.remaining(now: 150) == 60)
    expect(w.remaining(now: 999) == 0)
  }

  func galatDiam() {
    expect(SpeechPolicy.isSilentError(domain: "kAFAssistantErrorDomain", code: 1110))
    expect(SpeechPolicy.isSilentError(domain: "kAFAssistantErrorDomain", code: 216))
    expect(SpeechPolicy.isSilentError(domain: "kAFAssistantErrorDomain", code: 301))
    expect(SpeechPolicy.isSilentError(domain: NSCocoaErrorDomain, code: NSUserCancelledError))
    expect(!SpeechPolicy.isSilentError(domain: "kAFAssistantErrorDomain", code: 1700))
    expect(!SpeechPolicy.isSilentError(domain: "NSOSStatusErrorDomain", code: 1110))
  }

  func pelacakBacakan() {
    var t = SpeakTracker<Int>()
    expect(t.isEmpty)
    t.register(10, id: 1)
    expect(!t.isEmpty)
    // Ucapan biasa: mulai lalu selesai.
    expect(t.resolve(10, .started)?.event == .started)
    expect(t.resolve(10, .started)?.id == 1)
    let a = t.resolve(10, .finished)
    expect(a?.id == 1 && a?.event == .finished)
    expect(t.isEmpty)
    // Kunci tak dikenal atau sudah berakhir diabaikan.
    expect(t.resolve(10, .finished) == nil)
    expect(t.resolve(99, .started) == nil)
    // Dihentikan: macOS melapor didFinish, halaman tetap menerima batal.
    t.register(20, id: 2)
    expect(t.resolve(20, .started)?.event == .started)
    t.cancelAll()
    let b = t.resolve(20, .finished)
    expect(b?.id == 2 && b?.event == .cancelled)
    // Ucapan baru setelah penghentian tak ikut batal.
    t.register(30, id: 3)
    t.cancelAll()
    t.register(40, id: 4)
    // mulai milik ucapan yang sudah dibatalkan tak dilaporkan.
    expect(t.resolve(30, .started) == nil)
    expect(t.resolve(30, .cancelled)?.event == .cancelled)
    expect(t.resolve(40, .started)?.event == .started)
    expect(t.resolve(40, .finished)?.event == .finished)
    expect(t.isEmpty)
  }

  func pemilihanSuara() {
    let suara = [
      VoiceCandidate(identifier: "com.apple.voice.compact.id-ID.Damayanti", name: "Damayanti", language: "id-ID", quality: 1),
      VoiceCandidate(identifier: "com.apple.voice.enhanced.id-ID.Damayanti", name: "Damayanti (Enhanced)", language: "id-ID", quality: 2),
      VoiceCandidate(identifier: "com.apple.voice.premium.en-US.Zoe", name: "Zoe", language: "en-US", quality: 3),
      VoiceCandidate(identifier: "com.apple.voice.compact.en-US.Samantha", name: "Samantha", language: "en-US", quality: 1),
      VoiceCandidate(identifier: "com.apple.voice.enhanced.en-GB.Daniel", name: "Daniel", language: "en-GB", quality: 2),
    ]
    // Enhanced menang atas default untuk bahasa yang sama.
    expect(VoicePicker.best(for: "id-ID", among: suara)?.name == "Damayanti (Enhanced)")
    expect(VoicePicker.best(for: "id", among: suara)?.name == "Damayanti (Enhanced)")
    // Premium menang atas enhanced dan default.
    expect(VoicePicker.best(for: "en-US", among: suara)?.name == "Zoe")
    // Locale persis didahulukan sebelum kualitas.
    expect(VoicePicker.best(for: "en-GB", among: suara)?.name == "Daniel")
    // Tanpa locale persis: bahasa sama dengan kualitas tertinggi.
    expect(VoicePicker.best(for: "en-AU", among: suara)?.name == "Zoe")
    // Bahasa tak terpasang.
    expect(VoicePicker.best(for: "ja-JP", among: suara) == nil)
    // Daftar per bahasa: kualitas tertinggi dulu, bahasa lain disaring.
    let daftarEn = VoicePicker.forLanguage("en-US", among: suara).map(\.name)
    expect(daftarEn == ["Zoe", "Daniel", "Samantha"])
    expect(VoicePicker.forLanguage("id", among: suara).map(\.name) == ["Damayanti (Enhanced)", "Damayanti"])
    expect(VoicePicker.forLanguage("ja-JP", among: suara).isEmpty)
    // Pilihan pengguna yang terpasang dipakai walau ada yang lebih baik.
    expect(VoicePicker.choose(preferred: "com.apple.voice.compact.id-ID.Damayanti", for: "id-ID", among: suara)?.name == "Damayanti")
    // Pilihan yang sudah tak terpasang atau kosong jatuh ke suara terbaik.
    expect(VoicePicker.choose(preferred: "com.apple.voice.premium.id-ID.Hilang", for: "id-ID", among: suara)?.name == "Damayanti (Enhanced)")
    expect(VoicePicker.choose(preferred: "", for: "id-ID", among: suara)?.name == "Damayanti (Enhanced)")
    expect(VoicePicker.choose(preferred: nil, for: "id-ID", among: suara)?.name == "Damayanti (Enhanced)")
    expect(VoicePicker.qualityName(3) == "premium")
    expect(VoicePicker.qualityName(2) == "enhanced")
    expect(VoicePicker.qualityName(1) == "default")
    // Format garis bawah juga dikenali.
    let garis = [VoiceCandidate(identifier: "x", name: "X", language: "id_ID", quality: 1)]
    expect(VoicePicker.best(for: "id-ID", among: garis)?.name == "X")
    // Premium vs default di bahasa sama.
    let dua = [
      VoiceCandidate(identifier: "a", name: "Biasa", language: "id-ID", quality: 1),
      VoiceCandidate(identifier: "b", name: "Premium", language: "id-ID", quality: 3),
    ]
    expect(VoicePicker.best(for: "id-ID", among: dua)?.name == "Premium")
  }
}

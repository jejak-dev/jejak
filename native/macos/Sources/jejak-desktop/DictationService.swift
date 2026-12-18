import AVFoundation
import Speech
#if canImport(JejakShellCore)
import JejakShellCore
#endif

/// Dikte native untuk perintah jembatan `dikte_status`, `dikte_mulai`, dan
/// `dikte_berhenti`. Audio diambil lewat `AVAudioEngine` dan dikenali
/// `SFSpeechRecognizer` dengan `requiresOnDeviceRecognition`: audio tak pernah
/// dikirim ke server Apple. Hasil dikirim ke halaman sebagai event
/// `jejak-dikte` (skrip disusun `DictationEvent` di inti).
@MainActor
final class DictationService {
  /// Menjalankan skrip di halaman; diisi ContentController.
  var kirimSkrip: (String) -> Void = { _ in }
  /// Catatan debug (tanpa isi transkrip).
  var catat: (String) -> Void = { _ in }

  private var gate = DictationSessionGate()
  private var engine: AVAudioEngine?
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var recognizer: SFSpeechRecognizer?
  private var segmenter = DictationSegmenter()
  private var watch: SilenceWatch?
  private var tugasDiam: Task<Void, Never>?
  private var tugasAkhir: Task<Void, Never>?

  struct Galat: Error, CustomStringConvertible { let description: String }

  /// Balasan `dikte_status`. Tidak meminta izin apa pun.
  func status(lang: String?) -> [String: Any] {
    let r = SFSpeechRecognizer(locale: Locale(identifier: SpeechPolicy.localeIdentifier(for: lang)))
    let izin = SpeechPolicy.permission(
      speechStatus: SFSpeechRecognizer.authorizationStatus().rawValue,
      microphoneStatus: AVCaptureDevice.authorizationStatus(for: .audio).rawValue)
    return SpeechPolicy.statusJSON(
      available: r?.isAvailable ?? false, onDevice: r?.supportsOnDeviceRecognition ?? false, permission: izin)
  }

  /// Memulai satu sesi dikte. Izin pengenalan ucapan dan mikrofon diminta di
  /// sini saat pertama kali. Balasan `{ sesi, locale }`; event membawa `sesi`.
  func mulai(lang: String?) async throws -> [String: Any] {
    guard !gate.isActive else { throw Galat(description: L("dictation.busy", "Dikte sedang berjalan.")) }
    let kode = SpeechPolicy.localeIdentifier(for: lang)
    guard let r = SFSpeechRecognizer(locale: Locale(identifier: kode)) else {
      throw Galat(description: L("dictation.unsupported", "Bahasa %@ tidak didukung pengenal suara macOS.", kode))
    }
    // Wajib di perangkat; jangan diam-diam beralih ke server Apple.
    guard r.supportsOnDeviceRecognition else {
      throw Galat(description: L(
        "dictation.no_on_device",
        "Pengenalan suara di perangkat untuk %@ tidak tersedia di Mac ini, jadi dikte tidak dijalankan (audio tidak dikirim ke server).",
        kode))
    }
    try await mintaIzin()
    guard r.isAvailable else {
      throw Galat(description: L("dictation.unavailable", "Pengenal suara macOS sedang tidak tersedia."))
    }
    // Izin bisa lama; sesi lain mungkin sudah dimulai sementara itu.
    guard let sesi = gate.begin() else { throw Galat(description: L("dictation.busy", "Dikte sedang berjalan.")) }
    do {
      try jalankan(r, sesi: sesi)
    } catch {
      bersihkan()
      gate.end(sesi)
      throw Galat(description: L("dictation.start_failed", "Dikte gagal dimulai: %@", error.localizedDescription))
    }
    catat("dikte mulai sesi \(sesi) \(kode)")
    return ["sesi": Int(sesi), "locale": kode]
  }

  /// Berhenti dengan rapi: audio ditutup, hasil terakhir masih dikirim, lalu
  /// `selesai`. Bila pengenal tak menutup tugas dalam 3 detik, sesi dibatalkan.
  func berhenti() {
    guard let sesi = gate.active else { return }
    hentikanAudio()
    request?.endAudio()
    tugasAkhir?.cancel()
    tugasAkhir = Task { [weak self] in
      try? await Task.sleep(nanoseconds: 3_000_000_000)
      guard !Task.isCancelled, let self, self.gate.active == sesi else { return }
      self.task?.cancel()
      self.selesai(sesi)
    }
  }

  /// Berhenti seketika (jendela ditutup, halaman dimuat ulang, proses render
  /// mati). Hasil yang belum final dibuang.
  func batalkan(alasan: String) {
    guard let sesi = gate.active else { return }
    catat("dikte dibatalkan sesi \(sesi): \(alasan)")
    task?.cancel()
    selesai(sesi)
  }

  // MARK: - Internal

  private func mintaIzin() async throws {
    var s = SFSpeechRecognizer.authorizationStatus()
    if s == .notDetermined {
      s = await withCheckedContinuation { c in
        SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) }
      }
    }
    switch s {
    case .authorized: break
    case .restricted:
      throw Galat(description: L("dictation.speech_restricted", "Pengenalan ucapan dibatasi di Mac ini."))
    default:
      throw Galat(description: L(
        "dictation.speech_denied",
        "Izin pengenalan ucapan ditolak. Ubah di Pengaturan Sistem › Privasi & Keamanan › Pengenalan Ucapan."))
    }
    var m = AVCaptureDevice.authorizationStatus(for: .audio)
    if m == .notDetermined {
      m = await AVCaptureDevice.requestAccess(for: .audio) ? .authorized : .denied
    }
    switch m {
    case .authorized: break
    case .restricted:
      throw Galat(description: L("dictation.mic_restricted", "Akses mikrofon dibatasi di Mac ini."))
    default:
      throw Galat(description: L(
        "dictation.mic_denied",
        "Izin mikrofon ditolak. Ubah di Pengaturan Sistem › Privasi & Keamanan › Mikrofon."))
    }
  }

  private func jalankan(_ r: SFSpeechRecognizer, sesi: UInt64) throws {
    let req = SFSpeechAudioBufferRecognitionRequest()
    req.shouldReportPartialResults = true
    req.requiresOnDeviceRecognition = true
    req.taskHint = .dictation
    if #available(macOS 13.0, *) { req.addsPunctuation = true }
    let eng = AVAudioEngine()
    let format = eng.inputNode.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0 else {
      throw Galat(description: L("dictation.no_mic", "Mikrofon tidak ditemukan."))
    }
    Self.pasangTap(eng.inputNode, format: format, request: req)
    eng.prepare()
    try eng.start()
    engine = eng
    request = req
    recognizer = r
    segmenter = DictationSegmenter()
    task = Self.mulaiTugas(r, request: req) { [weak self] hasil in
      self?.terima(sesi: sesi, hasil)
    }
    watch = SilenceWatch(startedAt: ProcessInfo.processInfo.systemUptime)
    jadwalkanDiam(sesi)
  }

  /// Hasil mentah pengenal yang sudah dipindah dari antrean Speech.
  struct Hasil: Sendable {
    var teks: String?
    var isFinal: Bool
    var akhirUcapan: Bool
    var galat: (domain: String, code: Int, pesan: String)?
  }

  /// Blok tap berjalan di thread audio: dibuat di luar MainActor.
  nonisolated private static func pasangTap(
    _ input: AVAudioInputNode, format: AVAudioFormat, request: SFSpeechAudioBufferRecognitionRequest
  ) {
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
      request.append(buffer)
    }
  }

  /// Callback Speech datang di antrean sembarang; nilainya disalin lalu
  /// dikirim ke MainActor.
  nonisolated private static func mulaiTugas(
    _ r: SFSpeechRecognizer, request: SFSpeechAudioBufferRecognitionRequest,
    terima: @escaping @MainActor (Hasil) -> Void
  ) -> SFSpeechRecognitionTask {
    r.recognitionTask(with: request) { hasil, galat in
      var h = Hasil(teks: hasil?.bestTranscription.formattedString, isFinal: hasil?.isFinal ?? false, akhirUcapan: false)
      if #available(macOS 11.3, *) { h.akhirUcapan = hasil?.speechRecognitionMetadata != nil }
      if let ns = galat as NSError? { h.galat = (ns.domain, ns.code, ns.localizedDescription) }
      let salinan = h
      Task { @MainActor in terima(salinan) }
    }
  }

  private func terima(sesi: UInt64, _ h: Hasil) {
    guard gate.active == sesi else { return }
    if let teks = h.teks {
      watch?.record(activityAt: ProcessInfo.processInfo.systemUptime)
      if let ev = segmenter.consume(text: teks, isFinal: h.isFinal, endOfUtterance: h.akhirUcapan) {
        kirim(ev, sesi: sesi)
      }
    }
    if let g = h.galat {
      if !SpeechPolicy.isSilentError(domain: g.domain, code: g.code) {
        catat("dikte galat sesi \(sesi): \(g.domain) \(g.code)")
        kirim(.error(L("dictation.failed", "Dikte berhenti: %@", g.pesan)), sesi: sesi)
      }
      selesai(sesi)
    } else if h.isFinal {
      selesai(sesi)
    }
  }

  private func jadwalkanDiam(_ sesi: UInt64) {
    tugasDiam?.cancel()
    tugasDiam = Task { [weak self] in
      while !Task.isCancelled {
        guard let self, self.gate.active == sesi, let w = self.watch else { return }
        let sekarang = ProcessInfo.processInfo.systemUptime
        if w.isExpired(now: sekarang) {
          self.catat("dikte sesi \(sesi) berhenti: diam \(Int(w.limit)) detik")
          self.kirim(.error(L("dictation.silence", "Dikte berhenti karena tidak ada suara selama %@ detik.", "\(Int(w.limit))")), sesi: sesi)
          self.berhenti()
          return
        }
        let tunggu = w.remaining(now: sekarang) + 0.1
        try? await Task.sleep(nanoseconds: UInt64(tunggu * 1_000_000_000))
      }
    }
  }

  private func kirim(_ ev: DictationEvent, sesi: UInt64) {
    if let js = ev.script(session: sesi) { kirimSkrip(js) }
  }

  private func selesai(_ sesi: UInt64) {
    guard gate.end(sesi) else { return }
    bersihkan()
    catat("dikte selesai sesi \(sesi)")
    kirim(.finished, sesi: sesi)
  }

  private func hentikanAudio() {
    guard let eng = engine else { return }
    eng.stop()
    eng.inputNode.removeTap(onBus: 0)
    engine = nil
  }

  private func bersihkan() {
    hentikanAudio()
    tugasDiam?.cancel(); tugasDiam = nil
    tugasAkhir?.cancel(); tugasAkhir = nil
    task = nil
    request = nil
    recognizer = nil
    watch = nil
  }
}

import Foundation

@testable import JejakShellCore

struct ReadyLineTests {
  func barisSahDibaca() throws {
    let info = try require(
      try ReadyLine.parse(#"JEJAK_READY {"port":51234,"host":"127.0.0.1","version":"0.0.1"}"#))
    expect(info == ReadyInfo(port: 51234, host: "127.0.0.1", version: "0.0.1"))
  }
  func barisBiasaDiabaikan() throws {
    let a = try ReadyLine.parse("server mendengarkan"); expect(a == nil)
    let b = try ReadyLine.parse(#"JEJAK_READYX {"port":1}"#); expect(b == nil)
  }
  func tanpaPayloadGalat() {
    expectThrows { try ReadyLine.parse("JEJAK_READY") }
    expectThrows { try ReadyLine.parse("JEJAK_READY   ") }
  }
  func jsonRusakGalat() {
    expectThrows { try ReadyLine.parse("JEJAK_READY {rusak") }
    expectThrows { try ReadyLine.parse(#"JEJAK_READY {"host":"x"}"#) }
  }
  func portDiLuarRentangGalat() {
    expectThrows { try ReadyLine.parse(#"JEJAK_READY {"port":0}"#) }
    expectThrows { try ReadyLine.parse(#"JEJAK_READY {"port":70000}"#) }
    expectThrows { try ReadyLine.parse(#"JEJAK_READY {"port":true}"#) }
  }
  func bawaanHostDanVersi() throws {
    let info = try require(try ReadyLine.parse(#"JEJAK_READY {"port":8}"#))
    expect(info.host == "127.0.0.1" && info.version == "")
  }
}

struct TokenTests {
  func tokenDibuatSah() throws {
    let t = try DesktopToken.generate()
    expect(DesktopToken.isValid(t))
    expect(t.count == 43)
    let t2 = try DesktopToken.generate(); expect(t2 != t)
  }
  func tokenTakSah() {
    expect(!DesktopToken.isValid("pendek"))
    expect(!DesktopToken.isValid(String(repeating: "a", count: 31)))
    expect(!DesktopToken.isValid(String(repeating: "a", count: 31) + "+"))
    expect(DesktopToken.isValid(String(repeating: "a", count: 32)))
  }
}

struct NavigationTests {
  func enterURL() {
    expect(NavigationPolicy.enterURL(port: 5, token: "abc") == "http://127.0.0.1:5/__desktop/enter?t=abc")
  }
  func daftarPutih() {
    expect(NavigationPolicy.isAllowedNavigation("http://127.0.0.1:5000/x", port: 5000))
    expect(!NavigationPolicy.isAllowedNavigation("http://127.0.0.1:5001/", port: 5000))
    expect(!NavigationPolicy.isAllowedNavigation("http://localhost:5000/", port: 5000))
    expect(!NavigationPolicy.isAllowedNavigation("https://127.0.0.1:5000/", port: 5000))
    expect(!NavigationPolicy.isAllowedNavigation("https://example.com", port: 5000))
    expect(!NavigationPolicy.isAllowedNavigation("file:///etc/passwd", port: 5000))
    expect(!NavigationPolicy.isAllowedNavigation("http://127.0.0.1:5000/", port: 0))
  }
  func tautanEksternal() {
    expect(NavigationPolicy.externalOpenTarget("https://example.com/a", port: 5000) == "https://example.com/a")
    expect(NavigationPolicy.externalOpenTarget("http://127.0.0.1:5000/a", port: 5000) == nil)
    expect(NavigationPolicy.externalOpenTarget("javascript:alert(1)", port: 5000) == nil)
    expect(NavigationPolicy.externalOpenTarget("file:///etc/hosts", port: 5000) == nil)
    expect(NavigationPolicy.externalOpenTarget("mailto:a@b.c", port: 5000) == nil)
  }
}

struct RingBufferTests {
  func menyimpan200Terakhir() {
    let b = LineRingBuffer(capacity: 200)
    for i in 0..<250 { b.append("baris \(i)") }
    expect(b.snapshot.count == 200)
    expect(b.snapshot.first == "baris 50")
    expect(b.snapshot.last == "baris 249")
  }
}

struct SidecarProcessTests {
  func skrip(_ isi: String) throws -> (URL, URL) {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("jejak-test-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let url = dir.appendingPathComponent("jejak")
    try isi.write(to: url, atomically: true, encoding: .utf8)
    try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: url.path)
    return (dir, url)
  }

  func siapLaluStopMematikanGrup() async throws {
    let (dir, bin) = try skrip(
      """
      #!/bin/bash
      sleep 300 &
      echo $! > "$(dirname "$0")/anak.pid"
      echo 'JEJAK_READY {"port":1234,"host":"127.0.0.1","version":"0.0.0"}'
      cat >/dev/null
      wait
      """)
    defer { try? FileManager.default.removeItem(at: dir) }
    let p = SidecarProcess()
    expect(p.processID == nil)
    try p.start(binary: bin, token: try DesktopToken.generate())
    let info = try await p.waitReady(timeout: 10)
    expect(info.port == 1234)
    let pidSidecar = try require(p.processID)
    expect(pidSidecar > 0 && kill(pidSidecar, 0) == 0)
    let pidAnak = pid_t(
      try String(contentsOf: dir.appendingPathComponent("anak.pid"), encoding: .utf8)
        .trimmingCharacters(in: .whitespacesAndNewlines))!
    expect(kill(pidAnak, 0) == 0)
    p.stop()
    usleep(300_000)
    expect(!p.isRunning)
    expect(p.processID == nil)
    expect(kill(pidAnak, 0) != 0)  // anak ikut mati lewat kill grup
    p.stop()  // idempoten
  }

  func berhentiSebelumSiapMembawaStderr() async throws {
    let (dir, bin) = try skrip("#!/bin/bash\necho 'rusak parah' >&2\nexit 3\n")
    defer { try? FileManager.default.removeItem(at: dir) }
    let p = SidecarProcess()
    try p.start(binary: bin, token: try DesktopToken.generate())
    do {
      _ = try await p.waitReady(timeout: 10)
      fail("seharusnya galat")
    } catch {
      expect("\(error)".contains("berhenti sebelum siap"))
      expect("\(error)".contains("rusak parah"))
    }
  }

  func timeout() async throws {
    let (dir, bin) = try skrip("#!/bin/bash\ncat >/dev/null\n")
    defer { try? FileManager.default.removeItem(at: dir) }
    let p = SidecarProcess()
    try p.start(binary: bin, token: try DesktopToken.generate())
    do {
      _ = try await p.waitReady(timeout: 1)
      fail("seharusnya timeout")
    } catch {
      expect("\(error)".contains("tak siap"))
    }
    p.stop()
  }

  func tokenTidakBocorKeStderr() async throws {
    let (dir, bin) = try skrip(
      "#!/bin/bash\n[ -n \"$JEJAK_DESKTOP_TOKEN\" ] && echo 'JEJAK_READY {\"port\":9}'\ncat >/dev/null\n")
    defer { try? FileManager.default.removeItem(at: dir) }
    let p = SidecarProcess()
    try p.start(binary: bin, token: try DesktopToken.generate())
    let i9 = try await p.waitReady(timeout: 10); expect(i9.port == 9)
    p.stop()
  }

  /// Opsional: sidecar asli. Lewati bila binary tak ada.
  func sidecarAsli() async throws {
    let bin = URL(fileURLWithPath: "../../src-tauri/binaries/jejak-aarch64-apple-darwin", relativeTo: URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()).standardized
    guard FileManager.default.isExecutableFile(atPath: bin.path) else { return }
    let home = FileManager.default.temporaryDirectory.appendingPathComponent("jejak-home-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: home) }
    let token = try DesktopToken.generate()
    let p = SidecarProcess()
    try p.start(binary: bin, token: token, extraEnv: ["JEJAK_HOME": home.path])
    let info = try await p.waitReady(timeout: 30)
    var req = URLRequest(url: URL(string: NavigationPolicy.enterURL(port: info.port, token: token))!)
    req.httpShouldHandleCookies = false
    final class Tanpa: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
      func urlSession(_ s: URLSession, task: URLSessionTask, willPerformHTTPRedirection r: HTTPURLResponse,
        newRequest: URLRequest) async -> URLRequest? { nil }
    }
    let (_, resp) = try await URLSession(configuration: .ephemeral, delegate: Tanpa(), delegateQueue: nil).data(for: req)
    let http = try require(resp as? HTTPURLResponse)
    expect(http.statusCode == 302)
    expect(http.value(forHTTPHeaderField: "Set-Cookie") != nil)
    p.stop()
    expect(!p.isRunning)
  }
}

struct LokalisasiTests {
  func gantiArgumen() {
    expect(L("tak.ada", "a %@ b %@", "1", "2") == "a 1 b 2")
    expect(L("tak.ada", "100%", "x") == "100%")
    expect(L("tak.ada", "polos") == "polos")
    expect(L("tak.ada", "nilai %@", "50% lagi") == "nilai 50% lagi")
  }
}

struct KesetaraanBundelTests {
  private func akarMacos() -> URL {
    URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .deletingLastPathComponent()
  }

  func entitlementsSamaDenganTauri() throws {
    let macos = akarMacos()
    let swift = try require(NSDictionary(contentsOf: macos.appendingPathComponent("Entitlements.plist")))
    let tauri = try require(
      NSDictionary(contentsOf: macos.appendingPathComponent("../../src-tauri/Entitlements.plist").standardized))
    expect(swift.isEqual(tauri))
  }

  func infoPlistSetaraDenganTauri() throws {
    let macos = akarMacos()
    let buildApp = try String(contentsOf: macos.appendingPathComponent("scripts/build-app.sh"), encoding: .utf8)
    let tauriInfo = try require(
      NSDictionary(contentsOf: macos.appendingPathComponent("../../src-tauri/Info.plist").standardized) as? [String: Any])
    let mic = try require(tauriInfo["NSMicrophoneUsageDescription"] as? String)
    expect(buildApp.contains("<key>NSMicrophoneUsageDescription</key><string>\(mic)</string>"))

    let confURL = macos.appendingPathComponent("../../src-tauri/tauri.conf.json").standardized
    let conf = try require(try JSONSerialization.jsonObject(with: Data(contentsOf: confURL)) as? [String: Any])
    let bundle = try require(conf["bundle"] as? [String: Any])
    expect(bundle["category"] as? String == "DeveloperTool")
    expect(buildApp.contains("<key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>"))
  }

  /// Dikte native: Info.plist wajib menjelaskan pengenalan ucapan (tanpanya
  /// `requestAuthorization` menghentikan aplikasi), dan entitlement hardened
  /// runtime untuk mikrofon tetap ada.
  func izinDikteNative() throws {
    let macos = akarMacos()
    let buildApp = try String(contentsOf: macos.appendingPathComponent("scripts/build-app.sh"), encoding: .utf8)
    expect(buildApp.contains("<key>NSSpeechRecognitionUsageDescription</key><string>"))
    expect(buildApp.contains("-framework Speech"))
    expect(buildApp.contains("-framework AVFoundation"))
    expect(buildApp.contains("--options runtime"))
    let ent = try require(NSDictionary(contentsOf: macos.appendingPathComponent("Entitlements.plist")))
    expect(ent["com.apple.security.device.audio-input"] as? Bool == true)
  }

  func ukuranMinimumJendelaSetaraDenganTauri() throws {
    let macos = akarMacos()
    let libRs = try String(
      contentsOf: macos.appendingPathComponent("../../src-tauri/src/lib.rs").standardized,
      encoding: .utf8)
    let appDelegate = try String(
      contentsOf: macos.appendingPathComponent("Sources/jejak-desktop/AppDelegate.swift"),
      encoding: .utf8)
    expect(libRs.contains(".min_inner_size(900.0, 600.0)"))
    expect(appDelegate.contains("w.contentMinSize = NSSize(width: 900, height: 600)"))
    expect(!appDelegate.contains(".minSize ="))
  }
}

struct InstancePolicyTests {
  func isolasiHanyaDenganDebug() {
    expect(!InstancePolicy.isIsolated(env: [:]))
    expect(!InstancePolicy.isIsolated(env: ["JEJAK_ISOLATED": "1"]))
    expect(!InstancePolicy.isIsolated(env: ["JEJAK_DEBUG": "1"]))
    expect(!InstancePolicy.isIsolated(env: ["JEJAK_DEBUG": "0", "JEJAK_ISOLATED": "1"]))
    expect(InstancePolicy.isIsolated(env: ["JEJAK_DEBUG": "1", "JEJAK_ISOLATED": "1"]))
  }

  func pilihanInstansBawaanDanTerisolasi() {
    let daftar = [
      InstancePolicy.Candidate(pid: 100, bundlePath: "/Applications/Jejak.app"),
      InstancePolicy.Candidate(pid: 200, bundlePath: "/tmp/uji/Jejak.app"),
      InstancePolicy.Candidate(pid: 300, bundlePath: "/tmp/uji/Jejak.app/"),
    ]
    // Bawaan pengguna: cocokkan semua instans dengan PID berbeda (termasuk /Applications).
    expect(InstancePolicy.existingInstancePID(
      selfPID: 200, selfBundlePath: "/tmp/uji/Jejak.app", candidates: daftar, isolated: false) == 100)
    // Mode isolasi: abaikan /Applications, cocokkan bundel uji yang sama.
    expect(InstancePolicy.existingInstancePID(
      selfPID: 200, selfBundlePath: "/tmp/uji/Jejak.app", candidates: daftar, isolated: true) == 300)
    // Mode isolasi tanpa duplikat di path yang sama: boleh jalan walau /Applications aktif.
    let hanyaAsli = [
      InstancePolicy.Candidate(pid: 100, bundlePath: "/Applications/Jejak.app"),
      InstancePolicy.Candidate(pid: 200, bundlePath: "/tmp/uji/Jejak.app"),
    ]
    expect(InstancePolicy.existingInstancePID(
      selfPID: 200, selfBundlePath: "/tmp/uji/Jejak.app", candidates: hanyaAsli, isolated: true) == nil)
  }

  func sensorQueryPadaLogURL() {
    expect(InstancePolicy.redactedURLForLog("http://127.0.0.1:51234/__desktop/enter?t=RAHASIA#frag")
      == "http://127.0.0.1:51234/__desktop/enter")
    expect(InstancePolicy.redactedURLForLog("http://127.0.0.1:51234/") == "http://127.0.0.1:51234/")
  }
}

struct RenderRecoveryPolicyTests {
  func urutanJedaDanBatas() {
    var p = RenderRecoveryPolicy()
    // Kematian 1..3 dalam 60 detik: muat ulang segera (0 dtk), 1 dtk, 2 dtk.
    expect(p.recordTermination(at: 100) == .reload(delay: 0, attempt: 1))
    expect(p.recordTermination(at: 102) == .reload(delay: 1, attempt: 2))
    expect(p.recordTermination(at: 106) == .reload(delay: 2, attempt: 3))
    // Kematian ke-4 (> 3 kali dalam 60 detik): berhenti dan tampilkan layar galat.
    expect(p.recordTermination(at: 112) == .giveUp(attempts: 4))
    expect(p.recentTerminationCount == 4)

    // Pertumbuhan eksponensial dibatasi maxDelay (0, 1, 2, 4, 8, 10, 10).
    var bertingkat = RenderRecoveryPolicy(windowSeconds: 120, stableSeconds: 60, maxAttempts: 7, baseDelay: 1, maxDelay: 10)
    expect(bertingkat.recordTermination(at: 1) == .reload(delay: 0, attempt: 1))
    expect(bertingkat.recordTermination(at: 2) == .reload(delay: 1, attempt: 2))
    expect(bertingkat.recordTermination(at: 3) == .reload(delay: 2, attempt: 3))
    expect(bertingkat.recordTermination(at: 4) == .reload(delay: 4, attempt: 4))
    expect(bertingkat.recordTermination(at: 5) == .reload(delay: 8, attempt: 5))
    expect(bertingkat.recordTermination(at: 6) == .reload(delay: 10, attempt: 6))
    expect(bertingkat.recordTermination(at: 7) == .reload(delay: 10, attempt: 7))
    expect(bertingkat.recordTermination(at: 8) == .giveUp(attempts: 8))
  }

  func resetLewatJendelaWaktu() {
    var p = RenderRecoveryPolicy(windowSeconds: 60, stableSeconds: 30, maxAttempts: 3)
    expect(p.recordTermination(at: 10) == .reload(delay: 0, attempt: 1))
    expect(p.recordTermination(at: 20) == .reload(delay: 1, attempt: 2))
    expect(p.recordTermination(at: 30) == .reload(delay: 2, attempt: 3))
    // Di t=71, kematian t=10 sudah lewat 60 detik (tersisa t=20, t=30 + baru = 3).
    expect(p.recordTermination(at: 71) == .reload(delay: 2, attempt: 3))
    // Di t=200, seluruh riwayat lama sudah lewat 60 detik -> mulai dari 1 lagi (segera).
    expect(p.recordTermination(at: 200) == .reload(delay: 0, attempt: 1))
  }

  func resetSetelahStabil() {
    var p = RenderRecoveryPolicy(windowSeconds: 60, stableSeconds: 30, maxAttempts: 3)
    expect(p.recordTermination(at: 10) == .reload(delay: 0, attempt: 1))
    expect(p.recordTermination(at: 12) == .reload(delay: 1, attempt: 2))
    p.recordLoadFinished(at: 14)
    // Belum cukup stabil (baru 20 detik sejak selesai muat): tak direset.
    expect(!p.resetIfStable(at: 34))
    expect(p.recentTerminationCount == 2)
    // Sudah 30 detik stabil sejak t=14: direset.
    expect(p.resetIfStable(at: 44))
    expect(p.recentTerminationCount == 0)
    // Kematian berikutnya di t=45 (masih dalam 60 dtk dari t=10) dihitung percobaan 1 lagi.
    expect(p.recordTermination(at: 45) == .reload(delay: 0, attempt: 1))

    // Juga direset otomatis oleh recordTermination bila masa stabil sudah tercapai.
    expect(p.recordTermination(at: 46) == .reload(delay: 1, attempt: 2))
    p.recordLoadFinished(at: 48)
    expect(p.recordTermination(at: 78) == .reload(delay: 0, attempt: 1))
  }

  func resetManual() {
    var p = RenderRecoveryPolicy()
    expect(p.recordTermination(at: 10) == .reload(delay: 0, attempt: 1))
    expect(p.recordTermination(at: 11) == .reload(delay: 1, attempt: 2))
    expect(p.recordTermination(at: 12) == .reload(delay: 2, attempt: 3))
    expect(p.recordTermination(at: 13) == .giveUp(attempts: 4))
    // Pengguna menekan Coba lagi / Muat Ulang -> hitungan kembali bersih.
    p.reset()
    expect(p.recentTerminationCount == 0)
    expect(p.recordTermination(at: 14) == .reload(delay: 0, attempt: 1))
  }
}

struct NotificationPolicyTests {
  func tanpaSoundSenyap() {
    // Bentuk payload baku dari src-tauri/shim/notification.js: tanpa sound.
    expect(NotificationPolicy.sound(from: ["title": "Selesai", "body": "Uji"]) == .none)
    expect(NotificationPolicy.sound(from: [:]) == .none)
    expect(NotificationPolicy.sound(from: ["title": "Selesai", "silent": false]) == .none)
    expect(NotificationPolicy.sound(from: ["title": "Selesai", "sound": ""]) == .none)
    expect(NotificationPolicy.sound(from: ["title": "Selesai", "sound": "   \n"]) == .none)
    expect(NotificationPolicy.sound(from: ["title": "Selesai", "sound": NSNull()]) == .none)
    expect(NotificationPolicy.sound(from: ["title": "Selesai", "sound": true]) == .none)
  }

  func silentMenekanSound() {
    expect(NotificationPolicy.sound(from: ["title": "Selesai", "sound": "default", "silent": true]) == .none)
    expect(NotificationPolicy.sound(from: ["title": "Selesai", "sound": "Ping", "silent": true]) == .none)
  }

  func soundEksplisitDipakai() {
    expect(NotificationPolicy.sound(from: ["title": "Selesai", "sound": "default"]) == .defaultSound)
    expect(NotificationPolicy.sound(from: ["title": "Selesai", "sound": "Default"]) == .defaultSound)
    expect(NotificationPolicy.sound(from: ["title": "Selesai", "sound": "  DEFAULT "]) == .defaultSound)
    expect(NotificationPolicy.sound(from: ["title": "Selesai", "sound": "Ping"]) == .named("Ping"))
    expect(NotificationPolicy.sound(from: ["title": "Selesai", "sound": "Glass", "silent": false]) == .named("Glass"))
    // Angka 1 bukan boolean true untuk silent.
    expect(NotificationPolicy.sound(from: ["title": "Selesai", "sound": "Ping", "silent": 1]) == .named("Ping"))
  }
}

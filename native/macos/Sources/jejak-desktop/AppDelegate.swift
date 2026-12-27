import AppKit
#if canImport(JejakShellCore)
import JejakShellCore
#endif

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
  private var window: NSWindow?
  private let updates = UpdateController()
  private lazy var content = ContentController(updates: updates)
  private var sidecar: SidecarProcess?
  private var sinyal: [DispatchSourceSignal] = []
  private var sedangKeluar = false
  /// Pengguna sudah menyetujui, atau proses diminta berhenti lewat sinyal.
  private var keluarTanpaTanya = false
  private let env = ProcessInfo.processInfo.environment
  private var isolated: Bool { InstancePolicy.isIsolated(env: env) }

  func applicationDidFinishLaunching(_ notification: Notification) {
    if fokuskanInstanceLain() { exit(0) }
    pasangMenu()
    buatJendela()
    content.onRetry = { [weak self] in self?.luncurkan() }
    content.serverPID = { [weak self] in self?.sidecar?.processID }
    pasangSinyal()
    NSApp.activate(ignoringOtherApps: true)
    updates.onRestart = { [weak self] bundel in self?.mulaiUlangUntukPembaruan(bundel) }
    if !isolated { updates.startAutoCheck() }
    updates.startSelfTestIfRequested()
    luncurkan()
  }

  /// Menjadwalkan pembukaan bundel baru SETELAH proses ini keluar (instance
  /// tunggal akan menolak bila yang lama masih hidup), lalu keluar.
  private func mulaiUlangUntukPembaruan(_ bundel: URL) {
    guard keluarTanpaTanya || content.bolehKeluar() else { return }
    keluarTanpaTanya = true
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/bin/sh")
    p.arguments = Updater.relaunchArguments(pid: ProcessInfo.processInfo.processIdentifier, bundle: bundel)
    p.standardInput = FileHandle.nullDevice
    p.standardOutput = FileHandle.nullDevice
    p.standardError = FileHandle.nullDevice
    do { try p.run() } catch { return }
    NSApp.terminate(nil)
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

  /// Menutup sidecar di luar main thread supaya UI tak membeku saat keluar.
  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    guard sedangKeluar || keluarTanpaTanya || content.bolehKeluar() else { return .terminateCancel }
    content.hentikanSuara(alasan: "aplikasi keluar")
    guard let sidecar, !sedangKeluar else { return .terminateNow }
    sedangKeluar = true
    catatDebug("menghentikan sidecar dan keluar")
    DispatchQueue.global().async {
      sidecar.stop()
      // Saat terminateLater AppKit menunggu di mode run loop modal; blok
      // `DispatchQueue.main.async` tak jalan di sana dan keluar akan macet.
      RunLoop.main.perform(inModes: [.common, .default, .modalPanel, .eventTracking]) {
        NSApp.reply(toApplicationShouldTerminate: true)
      }
      CFRunLoopWakeUp(CFRunLoopGetMain())
    }
    return .terminateLater
  }

  // MARK: - Instance tunggal

  /// Bila instance lain sudah berjalan, fokuskan dan kembalikan true.
  private func fokuskanInstanceLain() -> Bool {
    guard let id = Bundle.main.bundleIdentifier else { return false }
    let saya = ProcessInfo.processInfo.processIdentifier
    let jalan = NSRunningApplication.runningApplications(withBundleIdentifier: id)
    let calon = jalan.map {
      InstancePolicy.Candidate(pid: $0.processIdentifier, bundlePath: $0.bundleURL?.path)
    }
    guard let pidLain = InstancePolicy.existingInstancePID(
      selfPID: saya,
      selfBundlePath: Bundle.main.bundleURL.path,
      candidates: calon,
      isolated: isolated
    ), let lain = jalan.first(where: { $0.processIdentifier == pidLain }) else {
      return false
    }
    catatDebug("instans lain sudah berjalan (pid \(pidLain)), keluar")
    lain.activate()
    return true
  }

  // MARK: - Jendela

  private func buatJendela() {
    let w = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1280, height: 820),
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered, defer: false)
    w.title = "Jejak"
    w.contentViewController = content
    w.contentMinSize = NSSize(width: 900, height: 600)
    w.isReleasedWhenClosed = false
    w.delegate = self
    if isolated {
      w.center()
    } else {
      if !w.setFrameUsingName("JejakMain") { w.center() }
      w.setFrameAutosaveName("JejakMain")
    }
    w.makeKeyAndOrderFront(nil)
    window = w
  }

  /// Menutup jendela terakhir berarti keluar, jadi ditanya sebelum jendelanya hilang.
  func windowShouldClose(_ sender: NSWindow) -> Bool {
    guard keluarTanpaTanya || content.bolehKeluar() else { return false }
    keluarTanpaTanya = true
    return true
  }

  // MARK: - Sidecar

  private func luncurkan() {
    content.showSplash(L("splash.starting", "Memulai Jejak…"))
    let lama = sidecar
    let baru = SidecarProcess()
    sidecar = baru
    Task.detached { [weak self] in
      lama?.stop()
      do {
        let folder = Bundle.main.executableURL?.deletingLastPathComponent()
          ?? URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
        let biner = try BinaryLocator.locate(executableFolder: folder)
        let token = try DesktopToken.generate()
        try baru.start(binary: biner, token: token)
        let info = try await baru.waitReady()
        await MainActor.run { self?.siap(info: info, token: token, proses: baru) }
      } catch {
        let rincian = "\(error)"
        await MainActor.run { self?.gagal(L("error.start_failed", "Jejak tak bisa dimulai"), rincian) }
      }
    }
  }

  private func siap(info: ReadyInfo, token: String, proses: SidecarProcess) {
    guard proses === sidecar else { return }
    catatDebug("sidecar siap di \(NavigationPolicy.loopback):\(info.port)")
    proses.onUnexpectedExit { [weak self] kode in
      let ringkas = proses.stderr.summary()
      Task { @MainActor in
        self?.gagal(L("error.server_exited", "Server Jejak berhenti tiba-tiba (kode %@)", "\(kode)"), ringkas)
      }
    }
    content.showWeb(port: info.port, enterURL: NavigationPolicy.enterURL(port: info.port, token: token))
  }

  private func gagal(_ judul: String, _ rincian: String) {
    let ringkas = rincian.split(whereSeparator: \.isNewline).first.map(String.init) ?? ""
    catatDebug("layar galat: \(judul) | \(ringkas)")
    content.showFailure(title: judul, detail: rincian)
  }

  private func catatDebug(_ pesan: String) {
    guard env["JEJAK_DEBUG"] == "1" else { return }
    FileHandle.standardError.write(Data("jejak-desktop: \(pesan)\n".utf8))
  }

  // MARK: - Sinyal

  private func pasangSinyal() {
    for sig in [SIGTERM, SIGINT] {
      signal(sig, SIG_IGN)
      let src = DispatchSource.makeSignalSource(signal: sig, queue: .main)
      src.setEventHandler { [weak self] in
        self?.keluarTanpaTanya = true
        NSApp.terminate(nil)
      }
      src.resume()
      sinyal.append(src)
    }
  }

  // MARK: - Aksi menu

  @objc func muatUlang(_ sender: Any?) { content.reload() }
  @objc func perbesar(_ sender: Any?) { content.zoom(by: 0.1) }
  @objc func perkecil(_ sender: Any?) { content.zoom(by: -0.1) }
  @objc func ukuranAsli(_ sender: Any?) { content.zoomReset() }
}

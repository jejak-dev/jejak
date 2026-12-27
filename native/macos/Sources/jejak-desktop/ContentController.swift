import AppKit
import WebKit
#if canImport(JejakShellCore)
import JejakShellCore
#endif

/// Mengganti isi jendela: splash, layar galat, atau WKWebView.
@MainActor
final class ContentController: NSViewController {
  var onRetry: (() -> Void)?
  private var webView: WKWebView?
  private let bridge: Bridge
  private let downloads = DownloadController()
  let updates: UpdateController

  init(updates: UpdateController) {
    self.updates = updates
    self.bridge = Bridge(updates: updates)
    super.init(nibName: nil, bundle: nil)
    bridge.webPID = { [weak self] in self?.webView.flatMap(ProcessMonitor.webProcessID(of:)) }
    bridge.dikte.catat = { [weak self] in self?.catatDebug($0) }
    bridge.bacakan.catat = { [weak self] in self?.catatDebug($0) }
  }

  /// Menghentikan dikte dan Bacakan (mis. aplikasi akan keluar).
  func hentikanSuara(alasan: String) {
    bridge.hentikanSuara(alasan: alasan)
  }

  override func viewWillDisappear() {
    super.viewWillDisappear()
    bridge.hentikanSuara(alasan: "jendela ditutup")
  }

  /// Sumber pid sidecar untuk `desktop_stats`.
  var serverPID: () -> pid_t? {
    get { bridge.serverPID }
    set { bridge.serverPID = newValue }
  }

  required init?(coder: NSCoder) { fatalError("tak dipakai") }
  private var port: UInt16 = 0
  private var splashView: NSView?
  private var failureView: NSView?
  private var ringkasanGalat = ""
  private var renderRecovery = RenderRecoveryPolicy()
  private var tugasMuatUlang: Task<Void, Never>?
  private var tugasStabil: Task<Void, Never>?
  private var galatRender = false
  private var ujiStatistikJalan = false
  private var ujiSuaraJalan = false

  override func loadView() {
    view = NSView(frame: NSRect(x: 0, y: 0, width: 1280, height: 820))
    view.wantsLayer = true
  }

  // MARK: - Keadaan

  func showSplash(_ teks: String) {
    bridge.hentikanSuara(alasan: "halaman diganti layar mulai")
    batalkanPemulihanRender()
    galatRender = false
    bersihkanOverlay()
    let spin = NSProgressIndicator()
    spin.style = .spinning
    spin.startAnimation(nil)
    let label = NSTextField(labelWithString: teks)
    label.textColor = .secondaryLabelColor
    let stack = NSStackView(views: [spin, label])
    stack.orientation = .vertical
    stack.spacing = 12
    pasangOverlay(stack, simpan: \.splashView)
  }

  func showFailure(title: String, detail: String) {
    bridge.hentikanSuara(alasan: "halaman diganti layar galat")
    batalkanPemulihanRender()
    galatRender = false
    bersihkanOverlay()
    ringkasanGalat = "\(title)\n\n\(detail)"
    let judul = NSTextField(labelWithString: title)
    judul.font = .boldSystemFont(ofSize: 18)
    let teks = NSTextView()
    teks.string = detail.isEmpty ? L("error.no_output", "(tak ada keluaran dari server)") : detail
    teks.isEditable = false
    teks.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
    let gulung = NSScrollView()
    gulung.documentView = teks
    gulung.hasVerticalScroller = true
    gulung.borderType = .lineBorder
    gulung.translatesAutoresizingMaskIntoConstraints = false
    gulung.widthAnchor.constraint(equalToConstant: 620).isActive = true
    gulung.heightAnchor.constraint(equalToConstant: 260).isActive = true
    let coba = NSButton(title: L("button.retry", "Coba lagi"), target: self, action: #selector(cobaLagi))
    coba.keyEquivalent = "\r"
    let salin = NSButton(title: L("button.copy", "Salin"), target: self, action: #selector(salinGalat))
    let baris = NSStackView(views: [coba, salin])
    baris.spacing = 8
    let stack = NSStackView(views: [judul, gulung, baris])
    stack.orientation = .vertical
    stack.spacing = 14
    pasangOverlay(stack, simpan: \.failureView)
  }

  func showWeb(port: UInt16, enterURL: String) {
    batalkanPemulihanRender()
    renderRecovery.reset()
    galatRender = false
    bersihkanOverlay()
    self.port = port
    bridge.port = port
    let wv = webView ?? buatWebView()
    webView = wv
    wv.isHidden = false
    if let url = URL(string: enterURL) { wv.load(URLRequest(url: url)) }
  }

  func reload() {
    batalkanPemulihanRender()
    renderRecovery.reset()
    if galatRender {
      galatRender = false
      pulihkanWebView()
      return
    }
    webView?.reload()
  }

  /// Bertanya sebelum aplikasi keluar bila ada suntingan berkas yang belum
  /// disimpan. `true` berarti boleh keluar.
  func bolehKeluar() -> Bool {
    guard bridge.suntingan.asksBeforeQuit else { return true }
    return tanyaBuang(
      rincian: L("unsaved.quit_detail", "%@ suntingan berkas belum disimpan dan hilang bila Jejak ditutup.",
                 "\(bridge.suntingan.total)"),
      tombol: L("unsaved.quit", "Keluar dan buang"))
  }

  private func bolehMuatUlang() -> Bool {
    guard bridge.suntingan.asksBeforeReload else { return true }
    return tanyaBuang(
      rincian: L("unsaved.reload_detail",
                 "Suntingan berkas rahasia (mis. .env) atau yang sangat besar tidak disalin, jadi hilang saat halaman dimuat ulang."),
      tombol: L("unsaved.reload", "Muat ulang dan buang"))
  }

  private func tanyaBuang(rincian: String, tombol: String) -> Bool {
    let a = NSAlert()
    a.alertStyle = .warning
    a.messageText = L("unsaved.title", "Buang suntingan yang belum disimpan?")
    a.informativeText = rincian
    // Batal lebih dulu supaya menjadi tombol bawaan (Return).
    a.addButton(withTitle: L("button.cancel", "Batal"))
    a.addButton(withTitle: tombol).hasDestructiveAction = true
    return a.runModal() == .alertSecondButtonReturn
  }

  func zoom(by delta: CGFloat) {
    guard let wv = webView else { return }
    wv.pageZoom = min(3, max(0.5, wv.pageZoom + delta))
  }
  func zoomReset() { webView?.pageZoom = 1 }

  // MARK: - Internal

  @objc private func cobaLagi() {
    if galatRender {
      batalkanPemulihanRender()
      renderRecovery.reset()
      galatRender = false
      pulihkanWebView()
      return
    }
    renderRecovery.reset()
    onRetry?()
  }
  @objc private func salinGalat() {
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(ringkasanGalat, forType: .string)
  }

  fileprivate func batalkanPemulihanRender() {
    tugasMuatUlang?.cancel(); tugasMuatUlang = nil
    tugasStabil?.cancel(); tugasStabil = nil
  }

  private func pulihkanWebView() {
    guard let wv = webView, let url = wv.url, url.path != "/__desktop/enter" else {
      onRetry?()
      return
    }
    bersihkanOverlay()
    wv.isHidden = false
    catatDebug("memuat ulang halaman atas permintaan pengguna \(InstancePolicy.redactedURLForLog(url.absoluteString))")
    wv.reload()
  }

  fileprivate func tampilkanGalatRender(attempts: Int) {
    let judul = L("error.render_crashed", "Halaman Jejak berhenti berulang kali")
    let rincian = L(
      "error.render_crashed_detail",
      "Proses tampilan berhenti %@ kali dalam %@ detik terakhir. Tekan Coba lagi atau Muat Ulang untuk membuka halaman kembali.",
      "\(attempts)", "\(Int(renderRecovery.windowSeconds))"
    )
    showFailure(title: judul, detail: rincian)
    galatRender = true
  }

  private func bersihkanOverlay() {
    splashView?.removeFromSuperview(); splashView = nil
    failureView?.removeFromSuperview(); failureView = nil
    webView?.isHidden = true
  }

  private func pasangOverlay(_ v: NSView, simpan: ReferenceWritableKeyPath<ContentController, NSView?>) {
    v.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(v)
    NSLayoutConstraint.activate([
      v.centerXAnchor.constraint(equalTo: view.centerXAnchor),
      v.centerYAnchor.constraint(equalTo: view.centerYAnchor),
    ])
    self[keyPath: simpan] = v
  }

  private func buatWebView() -> WKWebView {
    let env = ProcessInfo.processInfo.environment
    let config = WKWebViewConfiguration()
    config.websiteDataStore = InstancePolicy.isIsolated(env: env)
      ? .nonPersistent()
      : .default()  // persisten: cookie sesi 30 hari bertahan
    bridge.pasang(di: config.userContentController)
    let wv = JejakWebView(frame: view.bounds, configuration: config)
    // Event dikte dan Bacakan dikirim ke dunia halaman (sama dengan listener klien).
    bridge.kirimSkrip = { [weak wv] js in wv?.evaluateJavaScript(js, completionHandler: nil) }
    wv.autoresizingMask = [.width, .height]
    wv.navigationDelegate = self
    wv.uiDelegate = self
    wv.allowsBackForwardNavigationGestures = false
    if #available(macOS 13.3, *) {
      wv.isInspectable = env["JEJAK_DEBUG"] == "1"
    }
    view.addSubview(wv, positioned: .below, relativeTo: nil)
    return wv
  }

  fileprivate func catatDebug(_ pesan: String) {
    guard ProcessInfo.processInfo.environment["JEJAK_DEBUG"] == "1" else { return }
    FileHandle.standardError.write(Data("jejak-desktop: \(pesan)\n".utf8))
  }

  /// Debug (`JEJAK_DEBUG=1 JEJAK_STATS_SELFTEST=1`): setelah halaman aplikasi
  /// dimuat, halaman memanggil `desktop_stats` dua kali lewat jembatan yang
  /// sama dengan klien web, lalu hasilnya dicatat ke stderr.
  fileprivate func ujiStatistikBilaDiminta(_ wv: WKWebView) {
    let env = ProcessInfo.processInfo.environment
    guard env["JEJAK_DEBUG"] == "1", env["JEJAK_STATS_SELFTEST"] == "1", !ujiStatistikJalan,
          let url = wv.url, url.path != "/__desktop/enter" else { return }
    ujiStatistikJalan = true
    let js = """
    const a = await window.__TAURI_INTERNALS__.invoke("desktop_stats");
    await new Promise((r) => setTimeout(r, 3000));
    const b = await window.__TAURI_INTERNALS__.invoke("desktop_stats");
    return JSON.stringify([a, b]);
    """
    Task { [weak self, weak wv] in
      guard let wv else { return }
      do {
        let hasil = try await wv.callAsyncJavaScript(js, arguments: [:], in: nil, contentWorld: .page)
        self?.catatDebug("desktop_stats \(hasil.map { "\($0)" } ?? "null")")
      } catch {
        self?.catatDebug("desktop_stats gagal: \(error)")
      }
    }
  }

  /// Debug (`JEJAK_DEBUG=1 JEJAK_SPEECH_SELFTEST=1`): setelah halaman aplikasi
  /// dimuat, halaman memanggil `dikte_status` dan `bacakan_status`, lalu
  /// `bacakan` (satu kalimat sampai selesai, ucapan yang diganti ucapan baru,
  /// dan ucapan yang dihentikan `bacakan_berhenti`). Event `jejak-bacakan`
  /// yang diterima listener halaman dicatat ke stderr. Tidak memanggil
  /// `dikte_mulai`, jadi tak ada permintaan izin mikrofon.
  fileprivate func ujiSuaraBilaDiminta(_ wv: WKWebView) {
    let env = ProcessInfo.processInfo.environment
    guard env["JEJAK_DEBUG"] == "1", env["JEJAK_SPEECH_SELFTEST"] == "1", !ujiSuaraJalan,
          let url = wv.url, url.path != "/__desktop/enter" else { return }
    ujiSuaraJalan = true
    let js = """
    const inv = window.__TAURI_INTERNALS__.invoke;
    const t0 = performance.now();
    const ev = [];
    window.addEventListener("jejak-bacakan", (e) => ev.push({ ...e.detail, ms: Math.round(performance.now() - t0) }));
    const tunggu = async (id, jenis) => {
      for (let i = 0; i < 200; i++) {
        if (ev.some((x) => x.id === id && x.jenis === jenis)) return true;
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    };
    const dikte = await inv("dikte_status", { lang: "id" });
    const status = await inv("bacakan_status", { lang: "id-ID" });
    const a = await inv("bacakan", { teks: "Halo, ini uji Bacakan dari Jejak.", lang: "id-ID" });
    const aSelesai = await tunggu(a.id, "selesai");
    const b = await inv("bacakan", { teks: "Kalimat panjang ini sengaja dipotong oleh ucapan berikutnya sebelum selesai dibacakan.", lang: "id-ID" });
    await tunggu(b.id, "mulai");
    const c = await inv("bacakan", { teks: "Ucapan pengganti.", lang: "id-ID" });
    const cSelesai = await tunggu(c.id, "selesai");
    const d = await inv("bacakan", { teks: "Kalimat ini dihentikan dengan tombol Berhenti.", lang: "id-ID" });
    await tunggu(d.id, "mulai");
    await inv("bacakan_berhenti");
    const dBatal = await tunggu(d.id, "batal");
    let kosong = null;
    try { await inv("bacakan", { teks: "   " }); } catch (e) { kosong = String(e && e.message || e); }
    return JSON.stringify({ dikte_status: dikte, bacakan_status: status, ids: [a.id, b.id, c.id, d.id],
      aSelesai, cSelesai, dBatal, kosong, events: ev });
    """
    Task { [weak self, weak wv] in
      guard let wv else { return }
      do {
        let hasil = try await wv.callAsyncJavaScript(js, arguments: [:], in: nil, contentWorld: .page)
        self?.catatDebug("uji suara \(hasil.map { "\($0)" } ?? "null")")
      } catch {
        self?.catatDebug("uji suara gagal: \(error)")
      }
    }
  }

  fileprivate func bukaEksternal(_ url: String) {
    if let target = NavigationPolicy.externalOpenTarget(url, port: port), let u = URL(string: target) {
      NSWorkspace.shared.open(u)
    }
  }
}

extension ContentController: WKNavigationDelegate {
  func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
               decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    let url = navigationAction.request.url?.absoluteString ?? ""
    // Tautan `a[download]` (ekspor Design: blob/data URL; berkas dari server).
    if navigationAction.shouldPerformDownload, DownloadPolicy.isAllowedSource(url, port: port) {
      decisionHandler(.download)
    } else if NavigationPolicy.isAllowedNavigation(url, port: port) {
      // Berlaku untuk menu Muat Ulang maupun `location.reload()` dari halaman.
      let muatUlang = navigationAction.navigationType == .reload
        && navigationAction.targetFrame?.isMainFrame == true
      decisionHandler(muatUlang && !bolehMuatUlang() ? .cancel : .allow)
    } else {
      bukaEksternal(url)
      decisionHandler(.cancel)
    }
  }

  /// Respons `Content-Disposition: attachment` atau yang tak bisa ditampilkan
  /// disimpan sebagai berkas, bukan dibuka di webview.
  func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
               decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
    let disposisi = (navigationResponse.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")
    let unduh = DownloadPolicy.shouldDownload(
      mimeType: navigationResponse.response.mimeType,
      canShowMIMEType: navigationResponse.canShowMIMEType,
      contentDisposition: disposisi)
    decisionHandler(unduh ? .download : .allow)
  }

  func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
    downloads.window = view.window
    downloads.track(download)
  }

  func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
    downloads.window = view.window
    downloads.track(download)
  }

  func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
    // Halaman dimuat ulang atau berpindah: halaman lama tak lagi mendengar.
    bridge.hentikanSuara(alasan: "halaman dimuat ulang")
  }

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    // Halaman lama sudah pergi; halaman baru melapor lagi saat dimulai.
    bridge.suntingan = .none
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    if let u = webView.url?.absoluteString {
      catatDebug("halaman dimuat: \(InstancePolicy.redactedURLForLog(u))")
    }
    ujiStatistikBilaDiminta(webView)
    ujiSuaraBilaDiminta(webView)
    let sekarang = ProcessInfo.processInfo.systemUptime
    renderRecovery.recordLoadFinished(at: sekarang)
    tugasStabil?.cancel()
    let tunggu = renderRecovery.stableSeconds
    tugasStabil = Task { [weak self] in
      try? await Task.sleep(nanoseconds: UInt64(tunggu * 1_000_000_000))
      guard !Task.isCancelled, let self else { return }
      self.tugasStabil = nil
      if self.renderRecovery.resetIfStable(at: ProcessInfo.processInfo.systemUptime) {
        self.catatDebug("halaman stabil \(Int(tunggu)) detik, hitungan pemulihan render direset")
      }
    }
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    bridge.hentikanSuara(alasan: "proses render mati")
    bridge.suntingan = .none
    // Abaikan bila webview sedang tersembunyi (splash atau layar galat aktif).
    guard !webView.isHidden else { return }
    // Proses render mati (mis. kehabisan memori): muat ulang dengan jeda
    // bertahap dan batas percobaan agar tidak berputar tanpa henti.
    batalkanPemulihanRender()
    let target = webView.url.map { InstancePolicy.redactedURLForLog($0.absoluteString) } ?? "-"
    let sekarang = ProcessInfo.processInfo.systemUptime
    switch renderRecovery.recordTermination(at: sekarang) {
    case .reload(let jeda, let percobaan):
      if jeda <= 0 {
        catatDebug("proses render mati (percobaan \(percobaan)/\(renderRecovery.maxAttempts)), memuat ulang segera \(target)")
        webView.reload()
      } else {
        let detik = Int(jeda.rounded())
        catatDebug("proses render mati (percobaan \(percobaan)/\(renderRecovery.maxAttempts)), menunda \(detik) detik sebelum memuat ulang \(target)")
        tugasMuatUlang = Task { [weak self, weak webView] in
          try? await Task.sleep(nanoseconds: UInt64(jeda * 1_000_000_000))
          guard !Task.isCancelled, let self, let webView, !webView.isHidden else { return }
          self.tugasMuatUlang = nil
          self.catatDebug("memuat ulang proses render (percobaan \(percobaan)/\(self.renderRecovery.maxAttempts)) \(target)")
          webView.reload()
        }
      }
    case .giveUp(let jumlah):
      catatDebug("proses render mati \(jumlah) kali dalam \(Int(renderRecovery.windowSeconds)) detik, batas terlampaui; menampilkan layar galat")
      tampilkanGalatRender(attempts: jumlah)
    }
  }
}

extension ContentController: WKUIDelegate {
  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
               for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let url = navigationAction.request.url?.absoluteString { bukaEksternal(url) }
    return nil
  }

  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
    let a = NSAlert(); a.messageText = message; a.runModal(); completionHandler()
  }

  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    let a = NSAlert(); a.messageText = message
    a.addButton(withTitle: L("button.ok", "OK")); a.addButton(withTitle: L("button.cancel", "Batal"))
    completionHandler(a.runModal() == .alertFirstButtonReturn)
  }

  func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
               defaultText: String?, initiatedByFrame frame: WKFrameInfo,
               completionHandler: @escaping (String?) -> Void) {
    let a = NSAlert(); a.messageText = prompt
    a.addButton(withTitle: L("button.ok", "OK")); a.addButton(withTitle: L("button.cancel", "Batal"))
    let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
    field.stringValue = defaultText ?? ""
    a.accessoryView = field
    completionHandler(a.runModal() == .alertFirstButtonReturn ? field.stringValue : nil)
  }

  func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    let p = NSOpenPanel()
    p.allowsMultipleSelection = parameters.allowsMultipleSelection
    p.canChooseDirectories = parameters.allowsDirectories
    p.canChooseFiles = true
    p.begin { r in completionHandler(r == .OK ? p.urls : nil) }
  }

  /// Mikrofon (dikte) hanya untuk halaman Jejak di loopback.
  func webView(_ webView: WKWebView,
               requestMediaCapturePermissionFor origin: WKSecurityOrigin,
               initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
               decisionHandler: @escaping (WKPermissionDecision) -> Void) {
    let ok = origin.protocol == "http" && origin.host == NavigationPolicy.loopback
      && origin.port == Int(port)
    decisionHandler(ok ? .grant : .deny)
  }
}


/// WKWebView tanpa menu navigasi bawaan (Back/Reload/Forward) di klik kanan.
/// Item penyuntingan (Copy, Paste, dst.) tetap ada; bila tak ada sisa, menu tak muncul.
final class JejakWebView: WKWebView {
  private static let dibuang: Set<String> = [
    "WKMenuItemIdentifierGoBack", "WKMenuItemIdentifierGoForward", "WKMenuItemIdentifierReload",
  ]

  override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) {
    super.willOpenMenu(menu, with: event)
    for item in menu.items where Self.dibuang.contains(item.identifier?.rawValue ?? "") {
      menu.removeItem(item)
    }
    while let last = menu.items.last, last.isSeparatorItem { menu.removeItem(last) }
    while let first = menu.items.first, first.isSeparatorItem { menu.removeItem(first) }
  }
}

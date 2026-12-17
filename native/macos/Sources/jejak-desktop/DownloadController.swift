import AppKit
import WebKit
#if canImport(JejakShellCore)
import JejakShellCore
#endif

/// Menyimpan unduhan webview (`WKDownload`) ke folder Unduhan: nama bersih dan
/// unik dari `DownloadPolicy`, lalu berkasnya ditampilkan di Finder.
@MainActor
final class DownloadController: NSObject, WKDownloadDelegate {
  /// Jendela untuk lembar galat; tanpa jendela, galat tampil sebagai dialog.
  weak var window: NSWindow?
  private let env = ProcessInfo.processInfo.environment
  /// Nama dan tujuan per unduhan yang sedang berjalan.
  private var berjalan: [ObjectIdentifier: (nama: String, tujuan: URL?)] = [:]

  func track(_ download: WKDownload) {
    download.delegate = self
    berjalan[ObjectIdentifier(download)] = (nama: "", tujuan: nil)
  }

  private var folder: URL {
    let bawaan = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
      ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Downloads", isDirectory: true)
    return DownloadPolicy.destinationDirectory(env: env, defaultDirectory: bawaan)
  }

  func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
    let id = ObjectIdentifier(download)
    let dir = folder
    let fm = FileManager.default
    do {
      try fm.createDirectory(at: dir, withIntermediateDirectories: true)
    } catch {
      berjalan[id] = nil
      catatDebug("folder unduhan tak bisa dibuat: \(dir.path): \(error)")
      tampilkanGalat(nama: DownloadPolicy.sanitizedName(suggestedFilename), alasan: error.localizedDescription)
      completionHandler(nil)
      return
    }
    let nama = DownloadPolicy.uniqueName(for: suggestedFilename) {
      fm.fileExists(atPath: dir.appendingPathComponent($0).path)
    }
    let tujuan = dir.appendingPathComponent(nama, isDirectory: false)
    berjalan[id] = (nama: nama, tujuan: tujuan)
    completionHandler(tujuan)
  }

  func downloadDidFinish(_ download: WKDownload) {
    guard let info = berjalan.removeValue(forKey: ObjectIdentifier(download)), let tujuan = info.tujuan else { return }
    catatDebug("unduhan selesai: \(tujuan.path)")
    NSWorkspace.shared.activateFileViewerSelecting([tujuan])
  }

  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    guard let info = berjalan.removeValue(forKey: ObjectIdentifier(download)) else { return }
    if let tujuan = info.tujuan { try? FileManager.default.removeItem(at: tujuan) }
    catatDebug("unduhan gagal: \(info.nama): \(error)")
    if (error as NSError).domain == NSURLErrorDomain && (error as NSError).code == NSURLErrorCancelled { return }
    tampilkanGalat(nama: info.nama, alasan: error.localizedDescription)
  }

  private func tampilkanGalat(nama: String, alasan: String) {
    let a = NSAlert()
    a.alertStyle = .warning
    a.messageText = L("download.failed", "Unduhan gagal")
    a.informativeText = nama.isEmpty
      ? alasan
      : L("download.failed_detail", "%@ tak bisa disimpan: %@", nama, alasan)
    a.addButton(withTitle: L("button.ok", "OK"))
    if let window, window.isVisible {
      a.beginSheetModal(for: window)
    } else {
      a.runModal()
    }
  }

  private func catatDebug(_ pesan: String) {
    guard env["JEJAK_DEBUG"] == "1" else { return }
    FileHandle.standardError.write(Data("jejak-desktop: \(pesan)\n".utf8))
  }
}

import Foundation
@testable import JejakShellCore

struct DownloadPolicyTests {
  func namaBersih() {
    expect(DownloadPolicy.sanitizedName("laporan-abc.md") == "laporan-abc.md")
    expect(DownloadPolicy.sanitizedName("desain halaman.png") == "desain halaman.png")
    expect(DownloadPolicy.sanitizedName("../../etc/passwd") == "_._etc_passwd")
    expect(DownloadPolicy.sanitizedName("a/b\\c:d.txt") == "a_b_c_d.txt")
    expect(DownloadPolicy.sanitizedName("..") == "unduhan")
    expect(DownloadPolicy.sanitizedName("") == "unduhan")
    expect(DownloadPolicy.sanitizedName("   ") == "unduhan")
    expect(DownloadPolicy.sanitizedName(".bashrc") == "bashrc")
    expect(DownloadPolicy.sanitizedName("nama..md") == "nama.md")
    expect(DownloadPolicy.sanitizedName("baris\nbaru\u{0}.txt") == "baris_baru_.txt")
    expect(DownloadPolicy.sanitizedName("berkas.") == "berkas")
    expect(DownloadPolicy.sanitizedName("Résumé ✓.pdf") == "Résumé ✓.pdf")
    for contoh in ["../x", "a/../b", "/", "..", "....", "x/..", "\\..\\"] {
      let n = DownloadPolicy.sanitizedName(contoh)
      expect(!n.isEmpty && !n.contains("/") && !n.contains("..") && !n.hasPrefix("."))
    }
  }

  func namaPanjangDipotong() {
    let n = DownloadPolicy.sanitizedName(String(repeating: "é", count: 300) + ".html")
    expect(n.utf8.count <= DownloadPolicy.maxNameBytes)
    expect(n.hasSuffix(".html"))
  }

  func namaUnik() {
    let ada: Set<String> = ["laporan.md", "laporan (1).md", "foto", "arsip.tar.gz"]
    expect(DownloadPolicy.uniqueName(for: "baru.md") { ada.contains($0) } == "baru.md")
    expect(DownloadPolicy.uniqueName(for: "laporan.md") { ada.contains($0) } == "laporan (2).md")
    expect(DownloadPolicy.uniqueName(for: "foto") { ada.contains($0) } == "foto (1)")
    expect(DownloadPolicy.uniqueName(for: "arsip.tar.gz") { ada.contains($0) } == "arsip.tar (1).gz")
    // Nama dibersihkan sebelum diperiksa.
    expect(DownloadPolicy.uniqueName(for: "../laporan.md") { ada.contains($0) } == "_laporan.md")
    expect(DownloadPolicy.uniqueName(for: "") { $0 == "unduhan" } == "unduhan (1)")
  }

  func namaUnikDiDisk() throws {
    let folder = FileManager.default.temporaryDirectory
      .appendingPathComponent("jejak-unduh-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    let ada = { (n: String) in FileManager.default.fileExists(atPath: folder.appendingPathComponent(n).path) }
    for _ in 0..<3 {
      let n = DownloadPolicy.uniqueName(for: "desain.html", exists: ada)
      try Data("x".utf8).write(to: folder.appendingPathComponent(n))
    }
    let isi = try FileManager.default.contentsOfDirectory(atPath: folder.path).sorted()
    expect(isi == ["desain (1).html", "desain (2).html", "desain.html"])
  }

  func keputusanRespons() {
    let unduh = DownloadPolicy.shouldDownload
    expect(unduh("text/markdown", true, "attachment; filename=\"laporan.md\""))
    expect(unduh("text/html", true, "Attachment"))
    expect(unduh("text/html", true, "  attachment  ;filename=x.html"))
    expect(unduh("application/zip", false, nil))
    expect(unduh("application/octet-stream", false, "inline"))
    expect(!unduh("text/html", true, nil))
    expect(!unduh("text/html", true, "inline; filename=\"attachment.html\""))
    expect(!unduh("text/html", true, "attachmentx"))
    expect(!unduh("image/png", true, ""))
    expect(!unduh(nil, false, nil))
  }

  func sumberTautanUnduh() {
    let p: UInt16 = 5000
    expect(DownloadPolicy.isAllowedSource("http://127.0.0.1:5000/api/sessions/a/report.md?download=1", port: p))
    expect(DownloadPolicy.isAllowedSource("blob:http://127.0.0.1:5000/0b9c-uuid", port: p))
    expect(DownloadPolicy.isAllowedSource("data:image/png;base64,AAAA", port: p))
    expect(!DownloadPolicy.isAllowedSource("blob:http://127.0.0.1:5001/0b9c-uuid", port: p))
    expect(!DownloadPolicy.isAllowedSource("blob:https://example.com/0b9c-uuid", port: p))
    expect(!DownloadPolicy.isAllowedSource("https://example.com/berkas.zip", port: p))
    expect(!DownloadPolicy.isAllowedSource("file:///etc/passwd", port: p))
    expect(!DownloadPolicy.isAllowedSource("http://127.0.0.1:5000/x", port: 0))
  }

  func folderTujuan() {
    let bawaan = URL(fileURLWithPath: "/Users/x/Downloads", isDirectory: true)
    let d = DownloadPolicy.destinationDirectory
    expect(d([:], bawaan) == bawaan)
    expect(d(["JEJAK_DOWNLOAD_DIR": "/tmp/uji"], bawaan) == bawaan)
    expect(d(["JEJAK_DEBUG": "1"], bawaan) == bawaan)
    expect(d(["JEJAK_DEBUG": "1", "JEJAK_DOWNLOAD_DIR": ""], bawaan) == bawaan)
    expect(d(["JEJAK_DEBUG": "0", "JEJAK_DOWNLOAD_DIR": "/tmp/uji"], bawaan) == bawaan)
    expect(d(["JEJAK_DEBUG": "1", "JEJAK_DOWNLOAD_DIR": "/tmp/uji"], bawaan).path == "/tmp/uji")
  }
}

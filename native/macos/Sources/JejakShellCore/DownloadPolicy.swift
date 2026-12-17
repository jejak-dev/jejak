import Foundation

/// Keputusan unduhan webview utama: kapan navigasi atau respons menjadi unduhan,
/// dan nama berkas tujuan yang aman. Murni, tanpa WebKit, supaya bisa dites.
public enum DownloadPolicy {
  /// Nama berkas bila saran kosong atau habis dibersihkan.
  public static var fallbackName: String { L("download.default_name", "unduhan") }

  /// Batas panjang nama (byte UTF-8), menyisakan ruang untuk akhiran " (n)".
  static let maxNameBytes = 200

  /// Sumber tautan `a[download]` yang boleh diunduh: halaman Jejak sendiri,
  /// blob URL milik halaman Jejak, dan data URL. Selain itu tetap mengikuti
  /// daftar putih navigasi (tautan luar dibuka di browser).
  public static func isAllowedSource(_ url: String, port: UInt16) -> Bool {
    if NavigationPolicy.isLocalAppURL(url, port: port) { return true }
    let kecil = url.lowercased()
    if kecil.hasPrefix("data:") { return true }
    if kecil.hasPrefix("blob:") {
      return NavigationPolicy.isLocalAppURL(String(url.dropFirst("blob:".count)), port: port)
    }
    return false
  }

  /// True bila respons harus disimpan sebagai berkas, bukan ditampilkan:
  /// `Content-Disposition: attachment`, atau MIME yang tak bisa ditampilkan webview.
  public static func shouldDownload(mimeType: String?, canShowMIMEType: Bool, contentDisposition: String?) -> Bool {
    if isAttachment(contentDisposition) { return true }
    if canShowMIMEType { return false }
    // Respons tanpa MIME (mis. muatan internal) bukan unduhan.
    return !(mimeType ?? "").trimmingCharacters(in: .whitespaces).isEmpty
  }

  /// True bila jenis disposisi (token sebelum `;`) adalah `attachment`.
  public static func isAttachment(_ contentDisposition: String?) -> Bool {
    guard let nilai = contentDisposition else { return false }
    let jenis = nilai.split(separator: ";", maxSplits: 1, omittingEmptySubsequences: false).first ?? ""
    return jenis.trimmingCharacters(in: .whitespaces).lowercased() == "attachment"
  }

  /// Nama saran yang aman sebagai satu komponen path: tanpa pemisah folder,
  /// tanpa `..`, tanpa karakter kendali, tidak diawali titik, tidak kosong.
  public static func sanitizedName(_ saran: String) -> String {
    var nama = String(saran.unicodeScalars.map { s -> Character in
      if s == "/" || s == "\\" || s == ":" || s.properties.generalCategory == .control { return "_" }
      return Character(s)
    })
    while nama.contains("..") { nama = nama.replacingOccurrences(of: "..", with: ".") }
    nama = nama.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: ".")))
    nama = potong(nama)
    return nama.isEmpty ? fallbackName : nama
  }

  /// Nama bersih yang belum dipakai di folder tujuan: `nama.ext`, lalu
  /// `nama (1).ext`, `nama (2).ext`, ... `exists` memeriksa nama di folder.
  public static func uniqueName(for saran: String, exists: (String) -> Bool) -> String {
    let nama = sanitizedName(saran)
    if !exists(nama) { return nama }
    let (dasar, ekstensi) = pisahEkstensi(nama)
    for n in 1...9_999 {
      let calon = "\(dasar) (\(n))\(ekstensi)"
      if !exists(calon) { return calon }
    }
    return "\(dasar) (\(UUID().uuidString))\(ekstensi)"
  }

  /// Folder tujuan: `JEJAK_DOWNLOAD_DIR` hanya berlaku bersama `JEJAK_DEBUG=1`
  /// (untuk uji, seperti penimpa pembaru); selain itu folder Unduhan pengguna.
  public static func destinationDirectory(env: [String: String], defaultDirectory: URL) -> URL {
    if env["JEJAK_DEBUG"] == "1", let timpa = env["JEJAK_DOWNLOAD_DIR"], !timpa.isEmpty {
      return URL(fileURLWithPath: (timpa as NSString).expandingTildeInPath, isDirectory: true)
    }
    return defaultDirectory
  }

  /// `("laporan", ".md")`; nama tanpa titik atau berawalan titik tanpa ekstensi.
  static func pisahEkstensi(_ nama: String) -> (String, String) {
    guard let titik = nama.lastIndex(of: "."), titik != nama.startIndex,
      nama.index(after: titik) != nama.endIndex
    else { return (nama, "") }
    return (String(nama[..<titik]), String(nama[titik...]))
  }

  /// Memotong nama yang terlalu panjang dengan tetap menjaga ekstensinya.
  static func potong(_ nama: String) -> String {
    guard nama.utf8.count > maxNameBytes else { return nama }
    var (dasar, ekstensi) = pisahEkstensi(nama)
    if ekstensi.utf8.count > maxNameBytes / 2 { ekstensi = "" }
    while !dasar.isEmpty && dasar.utf8.count + ekstensi.utf8.count > maxNameBytes { dasar.removeLast() }
    return dasar + ekstensi
  }
}

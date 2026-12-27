import Foundation

@testable import JejakShellCore

struct UnsavedEditsTests {
  func kapanBertanya() {
    expect(!UnsavedEdits.none.asksBeforeQuit)
    expect(!UnsavedEdits.none.asksBeforeReload)
    // Suntingan biasa selamat dari muat ulang, tetapi tidak dari keluar.
    let biasa = UnsavedEdits(total: 2, lostOnReload: 0)
    expect(biasa.asksBeforeQuit)
    expect(!biasa.asksBeforeReload)
    let rahasia = UnsavedEdits(total: 2, lostOnReload: 1)
    expect(rahasia.asksBeforeQuit)
    expect(rahasia.asksBeforeReload)
  }

  func masukanDariHalaman() {
    expect(UnsavedEdits(args: ["total": 3, "hilang": 1]) == UnsavedEdits(total: 3, lostOnReload: 1))
    expect(UnsavedEdits(args: nil) == nil)
    expect(UnsavedEdits(args: ["total": "3", "hilang": 1]) == nil)
    expect(UnsavedEdits(args: ["total": -1, "hilang": 5]) == UnsavedEdits.none)
  }
}

import Foundation

@testable import JejakShellCore

struct ProcessStatsTests {
  func byteKeMB() {
    expect(ProcessStats.megabytes(fromBytes: 0) == 0)
    expect(ProcessStats.megabytes(fromBytes: 1_048_576) == 1)
    expect(ProcessStats.megabytes(fromBytes: 27_682_406) == 26.4)  // 26,4 MB
    expect(ProcessStats.megabytes(fromBytes: 1_048_576 * 713 + 52_429) == 713.1)
  }

  func konversiMachTimebase() {
    // Intel: 1/1 (sudah nanodetik).
    expect(ProcessStats.nanoseconds(fromMachTicks: 1_000, numer: 1, denom: 1) == 1_000)
    // Apple silicon: 125/3, satu tik ≈ 41,67 ns.
    expect(ProcessStats.nanoseconds(fromMachTicks: 24_000_000, numer: 125, denom: 3) == 1_000_000_000)
    // Timebase tak sah.
    expect(ProcessStats.nanoseconds(fromMachTicks: 10, numer: 125, denom: 0) == nil)
    expect(ProcessStats.nanoseconds(fromMachTicks: 10, numer: 0, denom: 3) == nil)
    // Perkalian meluap tetap memberi hasil mendekati.
    let besar = UInt64.max / 100
    let ns = ProcessStats.nanoseconds(fromMachTicks: besar, numer: 125, denom: 3)
    expect(ns != nil)
    if let ns { expect(ns > besar) }
  }

  func cpuDariDuaSampel() {
    let a = ProcessCPUSample(cpuNanos: 1_000_000_000, wallNanos: 10_000_000_000)
    // 0,5 detik CPU dalam 5 detik dinding = 10%.
    let b = ProcessCPUSample(cpuNanos: 1_500_000_000, wallNanos: 15_000_000_000)
    expect(ProcessStats.cpuPercent(previous: a, current: b) == 10)
    // Lebih dari satu inti: 3 detik CPU dalam 2 detik = 150%.
    let c = ProcessCPUSample(cpuNanos: 4_500_000_000, wallNanos: 17_000_000_000)
    expect(ProcessStats.cpuPercent(previous: b, current: c) == 150)
    // Diam.
    let d = ProcessCPUSample(cpuNanos: 4_500_000_000, wallNanos: 18_000_000_000)
    expect(ProcessStats.cpuPercent(previous: c, current: d) == 0)
    // Pembulatan satu desimal: 1/3 detik dalam 1 detik.
    let e = ProcessCPUSample(cpuNanos: 4_833_333_333, wallNanos: 19_000_000_000)
    expect(ProcessStats.cpuPercent(previous: d, current: e) == 33.3)
  }

  func sampelTakSahJadiNil() {
    let a = ProcessCPUSample(cpuNanos: 2_000, wallNanos: 10_000)
    // Waktu dinding sama atau mundur.
    expect(ProcessStats.cpuPercent(previous: a, current: ProcessCPUSample(cpuNanos: 3_000, wallNanos: 10_000)) == nil)
    expect(ProcessStats.cpuPercent(previous: a, current: ProcessCPUSample(cpuNanos: 3_000, wallNanos: 9_000)) == nil)
    // Waktu CPU mundur (pid dipakai proses lain).
    expect(ProcessStats.cpuPercent(previous: a, current: ProcessCPUSample(cpuNanos: 1_000, wallNanos: 20_000)) == nil)
  }

  func pelacakPerPid() {
    var t = ProcessCPUTracker()
    let p1a = ProcessCPUSample(cpuNanos: 0, wallNanos: 1_000_000_000)
    let p1b = ProcessCPUSample(cpuNanos: 100_000_000, wallNanos: 2_000_000_000)
    // Panggilan pertama: null.
    expect(t.percent(pid: 10, sample: p1a) == nil)
    expect(t.percent(pid: 10, sample: p1b) == 10)
    // Pid lain punya riwayat sendiri.
    expect(t.percent(pid: 20, sample: p1b) == nil)
    // Sampel mundur memberi nil tetapi tetap disimpan sebagai acuan baru.
    let mundur = ProcessCPUSample(cpuNanos: 50_000_000, wallNanos: 3_000_000_000)
    expect(t.percent(pid: 10, sample: mundur) == nil)
    let lanjut = ProcessCPUSample(cpuNanos: 250_000_000, wallNanos: 4_000_000_000)
    expect(t.percent(pid: 10, sample: lanjut) == 20)
    // Pid yang tak lagi dilaporkan dibuang; kembali mulai dari null.
    t.retain(only: [20])
    expect(t.trackedPIDs == [20])
    expect(t.percent(pid: 10, sample: ProcessCPUSample(cpuNanos: 300_000_000, wallNanos: 5_000_000_000)) == nil)
  }

  func bentukJSON() {
    let pertama = ProcessStatEntry(role: "web", pid: 3, memoryMb: 245.1, cpuPercent: nil).json
    expect(pertama["role"] as? String == "web")
    expect(pertama["pid"] as? Int == 3)
    expect(pertama["memoryMb"] as? Double == 245.1)
    expect(pertama["cpuPercent"] is NSNull)
    expect(pertama["memorySource"] as? String == "footprint")
    let kedua = ProcessStatEntry(role: "shell", pid: 1, memoryMb: 26.4, cpuPercent: 0.8).json
    expect(kedua["cpuPercent"] as? Double == 0.8)
    // Serialisasi JSON menghasilkan null, bukan kunci hilang.
    if let data = try? JSONSerialization.data(withJSONObject: ["processes": [pertama]]),
       let teks = String(data: data, encoding: .utf8) {
      expect(teks.contains("\"cpuPercent\":null"))
    } else {
      fail("gagal serialisasi")
    }
    expect(ProcessStats.roles == ["shell", "server", "web"])
  }
}

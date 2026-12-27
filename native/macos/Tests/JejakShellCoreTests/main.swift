// Titik masuk harness uji mini (swift-testing tak serasi dengan toolchain CLT).
import Foundation

await run("ReadyLineTests.barisSahDibaca") { try await ReadyLineTests().barisSahDibaca() }
await run("ReadyLineTests.barisBiasaDiabaikan") { try await ReadyLineTests().barisBiasaDiabaikan() }
await run("ReadyLineTests.tanpaPayloadGalat") { try await ReadyLineTests().tanpaPayloadGalat() }
await run("ReadyLineTests.jsonRusakGalat") { try await ReadyLineTests().jsonRusakGalat() }
await run("ReadyLineTests.portDiLuarRentangGalat") { try await ReadyLineTests().portDiLuarRentangGalat() }
await run("ReadyLineTests.bawaanHostDanVersi") { try await ReadyLineTests().bawaanHostDanVersi() }
await run("TokenTests.tokenDibuatSah") { try await TokenTests().tokenDibuatSah() }
await run("TokenTests.tokenTakSah") { try await TokenTests().tokenTakSah() }
await run("NavigationTests.enterURL") { try await NavigationTests().enterURL() }
await run("NavigationTests.daftarPutih") { try await NavigationTests().daftarPutih() }
await run("NavigationTests.tautanEksternal") { try await NavigationTests().tautanEksternal() }
await run("RingBufferTests.menyimpan200Terakhir") { try await RingBufferTests().menyimpan200Terakhir() }
await run("SidecarProcessTests.siapLaluStopMematikanGrup") { try await SidecarProcessTests().siapLaluStopMematikanGrup() }
await run("SidecarProcessTests.berhentiSebelumSiapMembawaStderr") { try await SidecarProcessTests().berhentiSebelumSiapMembawaStderr() }
await run("SidecarProcessTests.timeout") { try await SidecarProcessTests().timeout() }
await run("SidecarProcessTests.tokenTidakBocorKeStderr") { try await SidecarProcessTests().tokenTidakBocorKeStderr() }
await run("SidecarProcessTests.sidecarAsli") { try await SidecarProcessTests().sidecarAsli() }

await run("LokalisasiTests.gantiArgumen") { try await LokalisasiTests().gantiArgumen() }
await run("KesetaraanBundelTests.entitlementsSamaDenganTauri") { try await KesetaraanBundelTests().entitlementsSamaDenganTauri() }
await run("KesetaraanBundelTests.infoPlistSetaraDenganTauri") { try await KesetaraanBundelTests().infoPlistSetaraDenganTauri() }
await run("KesetaraanBundelTests.izinDikteNative") { try KesetaraanBundelTests().izinDikteNative() }
await run("KesetaraanBundelTests.ukuranMinimumJendelaSetaraDenganTauri") { try KesetaraanBundelTests().ukuranMinimumJendelaSetaraDenganTauri() }
await run("InstancePolicyTests.isolasiHanyaDenganDebug") { try await InstancePolicyTests().isolasiHanyaDenganDebug() }
await run("InstancePolicyTests.pilihanInstansBawaanDanTerisolasi") { try await InstancePolicyTests().pilihanInstansBawaanDanTerisolasi() }
await run("InstancePolicyTests.sensorQueryPadaLogURL") { try await InstancePolicyTests().sensorQueryPadaLogURL() }
await run("RenderRecoveryPolicyTests.urutanJedaDanBatas") { RenderRecoveryPolicyTests().urutanJedaDanBatas() }
await run("RenderRecoveryPolicyTests.resetLewatJendelaWaktu") { RenderRecoveryPolicyTests().resetLewatJendelaWaktu() }
await run("RenderRecoveryPolicyTests.resetSetelahStabil") { RenderRecoveryPolicyTests().resetSetelahStabil() }
await run("RenderRecoveryPolicyTests.resetManual") { RenderRecoveryPolicyTests().resetManual() }
await run("NotificationPolicyTests.tanpaSoundSenyap") { NotificationPolicyTests().tanpaSoundSenyap() }
await run("NotificationPolicyTests.silentMenekanSound") { NotificationPolicyTests().silentMenekanSound() }
await run("NotificationPolicyTests.soundEksplisitDipakai") { NotificationPolicyTests().soundEksplisitDipakai() }
await run("Blake2bTests.vektorResmi") { try await Blake2bTests().vektorResmi() }
await run("Blake2bTests.streaming") { try await Blake2bTests().streamingSamaDenganSekaliJalan() }
await run("Blake2bTests.blokJamak") { try await Blake2bTests().vektorBlokJamak() }
await run("MinisignTests.sah") { try await MinisignTests().berkasSahLolos() }
await run("MinisignTests.berkasDiubah") { try await MinisignTests().berkasDiubahDitolak() }
await run("MinisignTests.kunciLain") { try await MinisignTests().kunciLainDitolak() }
await run("MinisignTests.trustedComment") { try await MinisignTests().trustedCommentDiubahDitolak() }
await run("MinisignTests.masukanRusak") { try await MinisignTests().masukanRusakDitolak() }
await run("MinisignTests.dariDisk") { try await MinisignTests().berkasDariDisk() }
await run("SemverTests.urutan") { try await SemverTests().urutan() }
await run("SemverTests.tidakSah") { try await SemverTests().tidakSah() }
await run("UpdaterTests.periksaMenemukanVersiBaru") { try await UpdaterTests().periksaMenemukanVersiBaru() }
await run("UpdaterTests.versiSamaAtauLebihBaruTakDitawarkan") { try await UpdaterTests().versiSamaAtauLebihBaruTakDitawarkan() }
await run("UpdaterTests.tanpaArtefakNativeDiabaikan") { try await UpdaterTests().tanpaArtefakNativeDiabaikan() }
await run("UpdaterTests.pasangPenuhMenggantiBundel") { try await UpdaterTests().pasangPenuhMenggantiBundel() }
await run("UpdaterTests.tandaTanganSalahDitolakDanBundelUtuh") { try await UpdaterTests().tandaTanganSalahDitolakDanBundelUtuh() }
await run("UpdaterTests.aplikasiLainDitolak") { try await UpdaterTests().aplikasiLainDitolak() }
await run("UpdaterTests.idLamaNativeDitolak") { try await UpdaterTests().idLamaNativeDitolak() }
await run("UpdaterTests.bundleIDSamaDenganTauri") { try await UpdaterTests().bundleIDSamaDenganTauri() }
await run("UpdaterTests.versiArsipTakSesuaiManifestDitolak") { try await UpdaterTests().versiArsipTakSesuaiManifestDitolak() }
await run("UpdaterTests.pasangTanpaPemeriksaanDitolak") { try await UpdaterTests().pasangTanpaPemeriksaanDitolak() }
await run("UpdaterTests.httpTanpaOverrideDitolak") { try await UpdaterTests().httpTanpaOverrideDitolak() }
await run("UpdaterTests.kanalTakDikenal") { try await UpdaterTests().kanalTakDikenal() }
await run("UpdaterTests.arsipTakAmanDitolak") { try await UpdaterTests().arsipTakAmanDitolak() }
await run("UpdaterTests.argumenMulaiUlang") { try await UpdaterTests().argumenMulaiUlang() }
await run("PengaturanPembaruTests.kanalBawaan") { try await PengaturanPembaruTests().kanalBawaan() }
await run("PengaturanPembaruTests.transisiStatus") { try await PengaturanPembaruTests().transisiStatus() }
await run("PengaturanPembaruTests.manifestRusak") { try await PengaturanPembaruTests().manifestRusak() }
await run("MigrasiPengaturanPembaruTests.parseNilaiSahDanTakSah") { MigrasiPengaturanPembaruTests().parseNilaiSahDanTakSah() }
await run("MigrasiPengaturanPembaruTests.migrasiBerkasSahSekaliDanUtuh") { try MigrasiPengaturanPembaruTests().migrasiBerkasSahSekaliDanUtuh() }
await run("MigrasiPengaturanPembaruTests.migrasiTidakMenimpaNilaiYangSudahAda") { try MigrasiPengaturanPembaruTests().migrasiTidakMenimpaNilaiYangSudahAda() }
await run("MigrasiPengaturanPembaruTests.migrasiBerkasHilangRusakDanKanalTakDikenal") { try MigrasiPengaturanPembaruTests().migrasiBerkasHilangRusakDanKanalTakDikenal() }
await run("MigrasiPengaturanPembaruTests.lokasiBerkasSesuaiTauriDanPenimpaDebug") { try MigrasiPengaturanPembaruTests().lokasiBerkasSesuaiTauriDanPenimpaDebug() }
await run("DownloadPolicyTests.namaBersih") { try await DownloadPolicyTests().namaBersih() }
await run("DownloadPolicyTests.namaPanjangDipotong") { try await DownloadPolicyTests().namaPanjangDipotong() }
await run("DownloadPolicyTests.namaUnik") { try await DownloadPolicyTests().namaUnik() }
await run("DownloadPolicyTests.namaUnikDiDisk") { try await DownloadPolicyTests().namaUnikDiDisk() }
await run("DownloadPolicyTests.keputusanRespons") { try await DownloadPolicyTests().keputusanRespons() }
await run("DownloadPolicyTests.sumberTautanUnduh") { try await DownloadPolicyTests().sumberTautanUnduh() }
await run("DownloadPolicyTests.folderTujuan") { try await DownloadPolicyTests().folderTujuan() }
await run("ProcessStatsTests.byteKeMB") { ProcessStatsTests().byteKeMB() }
await run("ProcessStatsTests.konversiMachTimebase") { ProcessStatsTests().konversiMachTimebase() }
await run("ProcessStatsTests.cpuDariDuaSampel") { ProcessStatsTests().cpuDariDuaSampel() }
await run("ProcessStatsTests.sampelTakSahJadiNil") { ProcessStatsTests().sampelTakSahJadiNil() }
await run("ProcessStatsTests.pelacakPerPid") { ProcessStatsTests().pelacakPerPid() }
await run("ProcessStatsTests.bentukJSON") { ProcessStatsTests().bentukJSON() }
await run("SpeechPolicyTests.pemilihanLocale") { SpeechPolicyTests().pemilihanLocale() }
await run("SpeechPolicyTests.pemetaanIzin") { SpeechPolicyTests().pemetaanIzin() }
await run("SpeechPolicyTests.bentukStatus") { SpeechPolicyTests().bentukStatus() }
await run("SpeechPolicyTests.susunanDetail") { SpeechPolicyTests().susunanDetail() }
await run("SpeechPolicyTests.skripEventAman") { try SpeechPolicyTests().skripEventAman() }
await run("SpeechPolicyTests.aturanSatuSesi") { SpeechPolicyTests().aturanSatuSesi() }
await run("SpeechPolicyTests.pemecahHasil") { SpeechPolicyTests().pemecahHasil() }
await run("SpeechPolicyTests.batasDiam") { SpeechPolicyTests().batasDiam() }
await run("SpeechPolicyTests.galatDiam") { SpeechPolicyTests().galatDiam() }
await run("SpeechPolicyTests.pelacakBacakan") { SpeechPolicyTests().pelacakBacakan() }
await run("SpeechPolicyTests.pemilihanSuara") { SpeechPolicyTests().pemilihanSuara() }
await run("UnsavedEditsTests.kapanBertanya") { UnsavedEditsTests().kapanBertanya() }
await run("UnsavedEditsTests.masukanDariHalaman") { UnsavedEditsTests().masukanDariHalaman() }

finish()

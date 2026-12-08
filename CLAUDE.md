# Fairuz Enterprise — aturan repo

Kumpulan game dan tool HTML buatan Fairuz (Fairuz Enterprise, TikTok @_fyruz1). Setiap game ada di foldernya sendiri dan bisa langsung dimainkan lewat GitHub Pages.

## Kredit: wajib, selalu

Setiap game atau tool baru, dan setiap pembaruan besar pada game yang sudah ada, harus menyertakan kredit Fairuz Enterprise. Ikuti format yang sudah dipakai game-game di repo ini:

1. **Intro / layar pembuka:** "FAIRUZ ENTERPRISE" + "mempersembahkan".
2. **Menu utama:** "DIKEMBANGKAN OLEH FAIRUZ ENTERPRISE" + "© 2026 · <Nama Game> v<versi>".
3. **Layar Kredit** (tombol di menu), berisi:
   - Ide, konsep & desain: Fairuz
   - Produksi: Fairuz Enterprise
   - Pemrograman / seni / audio: Dibuat bersama Claude (AI dari Anthropic)
   - Musik & efek suara: sumbernya (mis. disintesis dengan Web Audio)
   - Huruf: nama font + lisensinya
   - Teknologi / pustaka pihak ketiga: nama + pemegang hak cipta + lisensinya
   - Ikuti: TikTok @_fyruz1
   - Penutup "Terima kasih telah bermain." dan "© 2026 FAIRUZ ENTERPRISE"
4. **HTML:** `<meta name="author" content="Fairuz Enterprise">` dan `<title><Nama Game> - Fairuz Enterprise</title>`.
5. **Lisensi pihak ketiga:** catatan lisensi (mis. MIT) jangan dibuang saat build/minify.
6. **README game:** bagian "Kredit" dengan isi yang sama.

## Menambah game baru

- Taruh game di folder sendiri, dengan `index.html` yang bisa langsung dimainkan.
- Tambahkan kartu di `index.html` root dan baris di tabel "Daftar Game" pada `README.md` root.
- Kalau game dibuat APK: file di `apk/<folder-game>.apk`, ikon 128×128 di `apk/icons/<folder-game>.png`, lalu tambahkan kartu di bagian "Download APK" `index.html` dan baris di tabel "Download APK" `README.md`.

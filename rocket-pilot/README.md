# Rocket Pilot

**Versi 1.2** · © 2026 Fairuz Enterprise

Game pertarungan pesawat luar angkasa 3D low-poly (militer-futuristik) di orbit Bumi, dibangun dari *Rocket Pilot Master GDD*.
Build ini berupa web game (Three.js) yang jalan di Chrome Android dan desktop, ditambah server LAN kecil tanpa dependensi untuk multiplayer lewat Wi‑Fi.

## Menjalankan

```bash
npm install
npm run build     # menghasilkan dist/
npm start         # server LAN: http://<ip-anda>:8080 (+ https di 8443)
```

Buka alamat yang dicetak server di HP/PC yang terhubung ke Wi‑Fi yang sama.

## Mabar (multiplayer Wi‑Fi)

**Cukup pakai HP (APK 1.2 ke atas), tanpa laptop:**

1. Semua HP tersambung ke **Wi‑Fi yang sama**, atau ke **hotspot** salah satu HP.
2. Host membuka **Multiplayer** → pilih mode → **Create Room**. HP host sekarang jadi server; biarkan Rocket Pilot tetap terbuka.
3. Teman membuka **Multiplayer**; room host muncul sendiri di daftar → ketuk (atau ketik kode 4 hurufnya).
   - Room tidak muncul? Ketuk *Room not showing? Type address* lalu ketik alamat yang tampil di layar host (misalnya `192.168.43.1`).
   - Teman tanpa APK: buka `http://<alamat-host>:8080` di Chrome.
4. Host menekan **Start Match**.

**Dengan komputer sebagai server** (juga untuk versi browser): `npm start` di folder `rocket-pilot` (pertama kali `npm install`), lalu buka alamat yang dicetak (`http://192.168.1.20:8080`) di Chrome, atau ketik alamat itu di APK lewat *Type address*.

Halaman https (misalnya GitHub Pages) tidak bisa menyambung ke server Wi‑Fi; pakai APK atau alamat `http://` dari server.

- **Main langsung tanpa install**: buka `rocket-pilot/dist/` di GitHub Pages repo ini (mode offline vs AI; untuk mabar pakai APK atau server komputer).
- **APK Android**: [`apk/rocket-pilot.apk`](../apk/rocket-pilot.apk) (Android 5.0+). Layar penuh landscape, tanpa browser dan tanpa internet, berisi semua mode offline melawan AI. Tombol Kembali sekali membuka menu jeda, dua kali keluar. Mulai versi 1.2, APK bisa mabar langsung antar HP: satu HP jadi host, tanpa laptop (lihat *Mabar* di atas). File APK di folder `apk/` masih versi 1.1 sampai dibangun ulang dengan kunci rilis.

- **Gyroscope di Android** butuh HTTPS: buka `https://<ip-host>:8443` lalu terima peringatan sertifikat sekali saja (sertifikat self-signed dibuat otomatis lewat `openssl` di `server/cert/`).
- **Offline/tanpa server**: `dist/rocket-pilot-standalone.html` bisa dibuka langsung. Semua mode offline (FFA dan Team melawan AI, Practice, Free Flight) jalan.
- Bisa di-*install* sebagai aplikasi (PWA) dari menu Chrome → *Add to Home screen*; layar otomatis landscape + fullscreen.

## Membangun APK

Proyek Android ada di `android/` (Gradle, tanpa library tambahan). Isinya pembungkus WebView yang sama dengan APK Fairuz Enterprise lainnya; game diambil dari `dist/rocket-pilot-standalone.html`.

- **Di GitHub:** tab *Actions* → *Rocket Pilot APK* → *Run workflow*. Setelah selesai, APK ada di bagian *Artifacts* pada halaman run. Workflow ini juga jalan otomatis di setiap pull request yang mengubah `rocket-pilot/`.
- **Di komputer** (Android Studio atau JDK 17 + Android SDK):
  ```bash
  npm install && npm run build      # game dulu
  cd android && ./gradlew assembleRelease
  ```
  Hasilnya di `android/app/build/outputs/apk/release/`.
- **Tanda tangan:** APK rilis harus ditandatangani dengan kunci `rocket-pilot-release.p12` (alias `rocketpilot`) supaya bisa dipasang menimpa versi sebelumnya. Kunci ini **tidak** disimpan di repo. Di komputer: salin `android/keystore.properties.example` menjadi `android/keystore.properties` lalu isi. Di GitHub: tambahkan secrets `ROCKET_PILOT_KEYSTORE_BASE64` (isi file `.p12` dalam base64) dan `ROCKET_PILOT_KEYSTORE_PASSWORD`. Tanpa kunci, workflow membuat APK debug untuk dites saja.
- **Versi APK:** naikkan `versionCode` dan `versionName` di `android/app/build.gradle` setiap rilis.

## Isi game (sesuai GDD)

| Fitur | Status |
|---|---|
| Penerbangan Newtonian 6DOF: momentum, inersia, Flight Assist Full/Partial/Manual/Custom, tanpa batas rotasi, tanpa tombol auto-manuver | ✔ |
| Kontrol: gyroscope (sensitivitas, kalibrasi, invert, deadzone, on/off) + kontrol sentuh penuh (dua stick, throttle, semua tombol); keyboard/mouse di PC | ✔ |
| Kamera first person (kokpit) dan third person, bisa ganti kapan saja | ✔ |
| HUD lengkap: kecepatan, akselerasi, ketinggian, heading, fuel, energy, hull, shield, radar, target + jarak, status senjata, penanda kawan/lawan/station. Bisa diatur posisi/ukuran/opacity/sembunyi, preset, layout FP dan TP terpisah | ✔ |
| Penanda musuh tidak tembus rintangan dan jaraknya terbatas | ✔ |
| Mode: Free For All (maks 20), Team Battle (10 v 10), Practice Arena, Free Flight | ✔ |
| LAN Wi‑Fi: buat room, kode room, LAN discovery, join lewat IP, lobby + status ready, host = otoritas | ✔ |
| 10 pesawat gratis dengan statistik sama, siluet berbeda | ✔ |
| Station: Central Hangar, Maintenance (Repair All gratis), Docking Bay, Control Room, Observation Deck, banyak slot peluncuran, validasi spawn aman, safe zone | ✔ |
| Senjata: Homing Rocket, Guided Missile, Infinite Ammo Gun (heat); loadout bebas dengan batas berat yang memengaruhi performa | ✔ |
| Shield 10 (peluru −1, misil −10), Hull, meledak → spectator → hitung mundur 15 detik → Revive → respawn di Station | ✔ |
| Proteksi 5 detik setelah keluar Station (berakhir jika menyerang, terlihat oleh pemain lain) | ✔ |
| Match maks 15 menit, kondisi menang per mode, intro pemain, layar hasil (eliminasi/death/assist/damage/survival/rank) | ✔ |
| Main menu dengan pertempuran di latar, Hangar, galeri Spacecraft, Settings | ✔ |
| Audio prosedural (mesin, senjata, peringatan, ledakan, musik) + pengaturan volume | ✔ |
| Grafik Low/Medium/High | ✔ |

## Kontrol sentuh (HP)

Semua aksi bisa dilakukan tanpa keyboard, dan dua stick bisa dipakai bersamaan dengan tombol lain (multi-touch). Setiap tombol punya ikon, nama fungsi, dan status langsung, misalnya `SAFE ZONE`, `OVERHEAT`, `LOCK 60%`, `LOCKED`, sisa amunisi, atau nama target. Tombol yang sedang tidak bisa dipakai tampil redup beserta alasannya. Di Free Flight, tombol senjata disembunyikan.

Saat pertama kali terbang di HP, muncul **panduan kontrol bernomor**: setiap kontrol disorot dan diberi label penjelasan. Panduan ini bisa dibuka lagi lewat **Menu → Touch controls guide**.

| Kontrol | Fungsi |
|---|---|
| **AIM** (jempol kiri) | stick mengambang: hidung naik/turun + belok (atau roll, lihat Settings) |
| **STRAFE** (jempol kanan) | stick mengambang: geser kiri/kanan, naik/turun (RCS) |
| **THROTTLE** (slider kiri) | naik = lebih cepat, zona **REV** = mundur |
| **STOP** | throttle ke 0% |
| **ROLL** ⟲ ⟳ | putar kiri/kanan (jadi **YAW** ◀ ▶ kalau stick diset ke roll) |
| **GUN** | tahan untuk menembak; bar = panas gun |
| **ROCKET / MISSILE** | arahkan target ke depan sampai `LOCKED`, lalu tap untuk meluncurkan |
| **SWITCH** | ganti rocket ↔ missile (label menunjukkan senjata berikutnya) |
| **TARGET** | pilih musuh berikutnya (label menunjukkan target sekarang) |
| **BOOST** | tahan untuk dorongan ekstra, tanpa batas (tidak memakai fuel/energy) |
| Bar atas | MENU · CAMERA (3RD/1ST) · ASSIST (FULL/PART/OFF) · SCORE · GYRO (ON/OFF) · GYRO CENTER |

Di **Settings → Controls → Touch controls** bisa diatur:
- sumbu horizontal stick (yaw atau roll)
- sensitivitas dan kurva respons stick, invert stick
- stick RCS on/off dan kekuatannya
- ukuran tombol dan getar saat tombol ditekan
- tombol untuk menampilkan panduan lagi di penerbangan berikutnya

## Kontrol PC

| Tombol | Fungsi |
|---|---|
| W / S | throttle naik/turun (di bawah nol = retro), X = throttle nol |
| Mouse (klik layar untuk lock) atau panah | pitch / yaw |
| A / D | roll |
| Q / E, R / F | RCS geser kiri/kanan, naik/turun |
| Shift | boost |
| Spasi / klik kiri | gun |
| V / klik kanan | rocket/misil (tahan untuk lock) |
| Z, T | ganti senjata, ganti target |
| C, G | ganti kamera, ganti Flight Assist |
| H | dock (dalam hangar), Tab = skor, Esc = pause, Y = kalibrasi gyro |

## Nilai yang bisa diatur (TBD di GDD)

Semua keputusan yang di GDD masih TBD ada di `src/config.js` dan ditandai komentar `TBD`: Hull max dan damage per senjata, aturan overflow shield→hull, component damage (visual/gameplay), jumlah nyawa, heat gun, batas berat loadout, damage tabrakan/atmosfer/batas arena, durasi intro, dan lainnya. Sebagian juga bisa diubah per room di menu Play/Multiplayer → *Provisional rules*. Ubah nilainya lalu jalankan `npm run build`.

## Struktur

```
src/config.js    semua angka gameplay (provisional)     src/host.js    otoritas match (host)
src/flight.js    fisika 6DOF + flight assist             src/client.js  prediksi, interpolasi, kamera
src/world.js     Bumi, Station, asteroid, debris, NPC    src/ai.js      pilot AI dan drone latihan
src/ships.js     10 pesawat low-poly prosedural          src/net.js     relay WebSocket, link lokal
src/hud.js       HUD + editor layout                     src/ui.js      menu, hangar, lobby, hasil
src/input.js     gyro, sentuh, keyboard, mouse           src/audio.js   suara & musik WebAudio
server/server.js server LAN (static + WebSocket relay + UDP discovery + HTTPS)
android/.../LanServer.java  server yang sama di dalam APK (HP jadi host)
src/icon.svg     ikon game & APK (dirender ke src/icons/*.png)
android/         proyek Android untuk APK (lihat "Membangun APK")
```

## Kredit

- **Ide, konsep & desain game (GDD):** Fairuz
- **Produksi:** Fairuz Enterprise · TikTok [@_fyruz1](https://www.tiktok.com/@_fyruz1)
- **Pemrograman, model 3D & efek:** dibuat bersama Claude (AI dari Anthropic)
- **Musik & efek suara:** disintesis langsung dengan Web Audio
- **Huruf:** Oxanium (Google Fonts, SIL Open Font License)
- **Pustaka:** [three.js](https://threejs.org) © 2010-2024 three.js authors, MIT License (catatan lisensinya ikut di dalam build)

Credit tampil di dalam game pada tiga tempat: intro "FAIRUZ ENTERPRISE mempersembahkan", baris "DIKEMBANGKAN OLEH FAIRUZ ENTERPRISE" di menu utama, dan layar **Credits**.

© 2026 Fairuz Enterprise. Hak cipta dilindungi.

## Riwayat versi

- **1.2** (Desember 2026): **mabar cukup pakai HP**: APK punya server multiplayer sendiri (`android/.../LanServer.java`, protokol sama dengan `server/server.js`), jadi HP host cukup menekan Create Room dan room-nya otomatis muncul di HP teman lewat Wi‑Fi atau hotspot. Multiplayer juga dibuat lebih simpel. Layar Multiplayer kini satu alur: tersambung ke server, lalu ketuk room teman (atau ketik kodenya) atau buat room sendiri dengan aturan dasar saja (aturan lain di *More rules*). Lobby menampilkan kode room besar dan langkah bergabung untuk teman, tanpa tombol Ready yang membingungkan. APK dan halaman standalone bisa tersambung ke server cukup dengan mengetik alamatnya, dan pesan error memakai bahasa yang jelas.
- **1.1** (Desember 2026): boost tanpa batas. Boost tidak lagi memakai fuel atau energy dan tetap bisa dipakai walaupun keduanya habis; selama boost ditahan, mesin utama juga tidak memakai fuel. Atur di `src/config.js` (`boostUnlimited`).
- **1.0** (Desember 2026): rilis final. Semua fitur dari GDD di atas, kontrol sentuh penuh dengan panduan di layar, multiplayer LAN, dan kredit Fairuz Enterprise. Tersedia juga sebagai APK Android dengan ikon baru.

## Batasan yang perlu diketahui

- Engine di GDD masih TBD; game ini memakai web (Three.js) agar langsung bisa dimainkan di Android tanpa store. Logika game dipisah dari rendering sehingga bisa dipindah ke engine lain.
- Host dalam LAN adalah perangkat yang membuat room (browser-nya menjalankan simulasi); server Node hanya meneruskan pesan. Jika host keluar, match berakhir (sesuai GDD).
- Model, efek, dan musik dibuat secara prosedural sebagai placeholder art.

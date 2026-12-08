# Rocket Pilot

Game pertarungan pesawat luar angkasa 3D low-poly (militer-futuristik) di orbit Bumi, dibangun dari *Rocket Pilot Master GDD*.
Build ini berupa web game (Three.js) yang jalan di Chrome Android dan desktop, ditambah server LAN kecil tanpa dependensi untuk multiplayer lewat Wi‑Fi.

## Menjalankan

```bash
npm install
npm run build     # menghasilkan dist/
npm start         # server LAN: http://<ip-anda>:8080 (+ https di 8443)
```

Buka alamat yang dicetak server di HP/PC yang terhubung ke Wi‑Fi yang sama.

- **Main langsung tanpa install**: buka `rocket-pilot/dist/` di GitHub Pages repo ini (mode offline vs AI; multiplayer LAN tetap butuh `npm start` di salah satu perangkat).

- **Gyroscope di Android** butuh HTTPS: buka `https://<ip-host>:8443` lalu terima peringatan sertifikat sekali saja (sertifikat self-signed dibuat otomatis lewat `openssl` di `server/cert/`).
- **Offline/tanpa server**: `dist/rocket-pilot-standalone.html` bisa dibuka langsung. Semua mode offline (FFA dan Team melawan AI, Practice, Free Flight) jalan; multiplayer LAN butuh server.
- Bisa di-*install* sebagai aplikasi (PWA) dari menu Chrome → *Add to Home screen*; layar otomatis landscape + fullscreen.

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

Semua aksi bisa dilakukan tanpa keyboard. Dua stick bisa dipakai bersamaan dengan tombol lain (multi-touch).

| Kontrol | Fungsi |
|---|---|
| Area **AIM** (jempol kiri) | stick mengambang: pitch + yaw (atau pitch + roll, lihat Settings) |
| Area **RCS** (jempol kanan) | stick mengambang: strafe kiri/kanan, naik/turun |
| Slider kiri | throttle; bagian bawah (oranye) = mundur/retro |
| STOP | throttle nol |
| ⟲ ⟳ | roll (berubah jadi ◀ ▶ = yaw kalau stick diset ke roll) |
| FIRE / MSL | gun / rocket-misil (tahan untuk lock) |
| BOOST, WPN, TGT | boost, ganti senjata, ganti target |
| Bar atas | II menu · CAM kamera · FA flight assist · SCORE · GYRO on/off · CTR kalibrasi tengah gyro |

Di **Settings → Controls → Touch controls** bisa diatur: sumbu horizontal stick (yaw/roll), sensitivitas dan kurva respons stick, invert, stick RCS on/off dan kekuatannya, ukuran tombol, dan getar saat tombol ditekan.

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

## Nilai sementara (TBD)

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
```

## Batasan yang perlu diketahui

- Engine di GDD masih TBD; prototipe ini memakai web (Three.js) agar langsung bisa dimainkan di Android tanpa store. Logika game dipisah dari rendering sehingga bisa dipindah ke engine lain.
- Host dalam LAN adalah perangkat yang membuat room (browser-nya menjalankan simulasi); server Node hanya meneruskan pesan. Jika host keluar, match berakhir (sesuai GDD).
- Model, efek, dan musik dibuat secara prosedural sebagai placeholder art.

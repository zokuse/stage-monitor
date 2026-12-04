# Flow Setup & Operasional StageMonitor (FOH MA2 + SG105E + Backstage Node 8)

Panduan setup khusus untuk rig 4-IP dengan **StageMonitor berjalan di laptop terpisah (`2.0.0.3`)**, **TP-Link TL-SG105E (`2.0.0.1`)**, **grandMA2 onPC + Command Wing (`2.0.0.2`)**, dan **Art-Net Node 8-port Backstage (`2.0.0.4`)**.

---

## 1. Topologi & IP Plan

```mermaid
flowchart LR
  SW["TP-Link TL-SG105E (2.0.0.1 · FOH Switch)"]
  MA2["grandMA2 onPC + Command Wing (2.0.0.2 · FOH)"]
  MON["Laptop StageMonitor (2.0.0.3 · FOH / THIS PC)"]
  NODE["Art-Net Node 8-Port (2.0.0.4 · Backstage)"]

  SW -- "Port 1" --> MA2
  SW -- "Port 2" --> MON
  SW -- "Port 3 (Trunk)" --> NODE
```

| Port Switch | Device | IP Address | Subnet Mask | Gateway | Peran di Jaringan |
|---|---|---|---|---|---|
| *(Switch Mgmt)* | **TP-Link TL-SG105E** (5-port) | `2.0.0.1` | `255.0.0.0` (`/8`) | *(kosong)* | Core switch FOH (Ping-monitored + Web UI) |
| **Port 1** | **grandMA2 onPC + Command Wing** | `2.0.0.2` | `255.0.0.0` (`/8`) | *(kosong)* | Lighting console / Art-Net source |
| **Port 2** | **Laptop StageMonitor** (`THIS PC`) | `2.0.0.3` | `255.0.0.0` (`/8`) | *(kosong)* | Dedicated monitor (nol konflik UDP `6454`) |
| **Port 3** | **Art-Net Node 8-Port** (Backstage) | `2.0.0.4` | `255.0.0.0` (`/8`) | *(kosong)* | Output DMX 8 port (`P1`–`P8`) di panggung |

> **Catatan Subnet Mask:** Standar Art-Net `2.x` memakai `255.0.0.0` (`/8`). Jika semua alat memakai `255.255.255.0` (`/24`), itu juga aman — yang wajib adalah **keempat device memakai subnet mask yang sama** agar tidak muncul peringatan *Mask mismatch*.

---

## 2. Setting Switch (`http://2.0.0.1`) & Mode Art-Net MA2

### Setting Web UI TP-Link TL-SG105E
Buka `http://2.0.0.1` (bisa langsung lewat tombol **Web UI** di StageMonitor) dan pastikan:
- **Broadcast Storm Control = OFF** — agar 8 universe Art-Net tidak terkena limit/drop paket.
- **Port Mirroring = OFF** — **jangan** menyalakan Port Mirroring ke Port 2 (`2.0.0.3`), karena:
  1. Windows membuang paket unicast milik IP `2.0.0.4` sebelum masuk ke socket UDP StageMonitor (hanya sniffer seperti Wireshark yang membacanya).
  2. Port tujuan mirroring pada TL-SG105E dapat mengganggu komunikasi ping dan akses Web UI normal dari laptop `2.0.0.3`.
- **IGMP Snooping = OFF** — penting jika suatu saat memakai sACN multicast tanpa IGMP querier khusus.

### Mode Output Art-Net di grandMA2 onPC (`2.0.0.2`)
- **Direkomendasikan — Art-Net Broadcast:**
  - Beban 8 universe hanya sekitar ~350 paket/detik (~1,6 Mbps dari kapasitas Gigabit 1.000 Mbps), sangat ringan dan aman di switch khusus lighting ini.
  - Laptop `2.0.0.3` otomatis membaca **semua data**: ping & latency `.1`/`.2`/`.4`, status 8 port `P1`–`P8` dari `.4`, serta live **Hz refresh rate**, **universe aktif**, dan **sequence drop** dari `.2`.
- **Alternatif — Art-Net Unicast ke `2.0.0.4`:**
  - Tetap biarkan **Port Mirroring = OFF**.
  - StageMonitor di `2.0.0.3` tetap memantau ping 3 detik, latency/packet loss semua alat, dan status 8 port `P1`–`P8` lewat `ArtPollReply` dari `2.0.0.4` (hanya angka Hz `ArtDMX` dari `2.0.0.2` yang tidak terbaca).

---

## 3. Tahap 1 — Setup Layout Pertama Kali di StageMonitor (`2.0.0.3`)

*(Cukup dikerjakan **sekali** saat load-in / pre-pro; layout tersimpan otomatis di Show aktif.)*

1. Buka StageMonitor di laptop **`2.0.0.3`**.
2. Di tab **Setup**:
   - Pilih adapter Ethernet **`2.0.0.3`**.
   - Centang **`Auto-start check on launch with this adapter`**.
   - Klik **`Start Check`** → dalam beberapa detik `2.0.0.1`, `2.0.0.2`, `2.0.0.3`, dan `2.0.0.4` otomatis terdeteksi.
3. Masuk ke tab **Signal Map** → klik **`Edit Layout`** di pojok kiri atas toolbar untuk membuka sidebar kiri (**Hardware Library**):
   - **Zones (opsional):** klik `+ FOH Zone` dan `+ Stage Zone` (rename menjadi `Backstage`).
   - **Tambah Switch ke Rack Ringkas (`1U`):**
     - Di bagian **19" Racks**, klik **`+1U`** (pas untuk 1 switch tanpa slot kosong).
     - Di bagian **Network Switches**, klik **`TP-Link TL-SG105E`** (`5p · Ping`).
     - Di **Inspector**, pada **Linked IP** pilih/isi **`2.0.0.1`**.
     - Kartu standalone `2.0.0.1` otomatis menyatu ke unit rack `TL-SG105E`, dan status IP di rack membaca **ping online/offline** (hijau saat reachable).
   - **Rapikan Kartu & Label:**
     - Taruh rack `TL-SG105E`, kartu `2.0.0.2` (rename: `grandMA2 onPC`), dan `2.0.0.3` (`Monitor PC`) di area **FOH**.
     - Taruh kartu `2.0.0.4` (rename: `Backstage Node 8`) di area **Backstage** — ke-8 port **`P1`–`P8`** langsung terlihat sebagai pill di kartu.
   - **Wiring Kabel Manual:** klik **`Wire Cable`** (atau drag bulatan handle di kiri/kanan kartu & unit):
     - Bisa sambung langsung dari unit **`TL-SG105E`** (atau ke `P1`/`P2`/`P3` sebagai dokumentasi patch saja):
     - **SG105E (Port 1)** → **`2.0.0.2` (`grandMA2 onPC`)**
     - **SG105E (Port 2)** → **`2.0.0.3` (`Monitor PC`)**
     - **SG105E (Port 3)** → **`2.0.0.4` (`Backstage Node 8`)**
     - *(Catatan: Karena TL-SG105E non-SNMP, warna hijau/merah kabel mengikuti status ping IP tiap perangkat, bukan sensor pindah port fisik di switch.)*
4. Klik **`Done Editing`**, lalu masuk ke tab **Shows** untuk mengganti nama show aktif (misalnya **`Standard MA2 Rig`**).

---

## 4. Tahap 2 — Line Check / Sebelum Pintu Buka (30 Detik)

1. Nyalakan session dan output Art-Net dari **grandMA2 onPC (`2.0.0.2`)**.
2. Cek sekilas di **Signal Map**:
   - Rack **`TL-SG105E` (`2.0.0.1`)** hijau.
   - **`2.0.0.2` (`grandMA2 onPC`)** hijau dengan status `Art-Net` + Hz aktif.
   - **`2.0.0.4` (`Backstage Node 8`)** hijau dengan seluruh port **`P1`–`P8`** sesuai universe patch.
3. Jika perlu cek setting switch atau ubah patch Node 8, klik unit/kartunya → tekan tombol **Web UI** (`http://2.0.0.1` atau `http://2.0.0.4`).
4. Klik **`Lock Baseline`** di toolbar Signal Map agar StageMonitor mengunci daftar perangkat & universe normal sebelum show dimulai.

---

## 5. Tahap 3 — Showtime & Troubleshooting Cepat

1. Pastikan ikon **Speaker (Alert Sound)** di topbar **ON**.
2. Klik **`Show Mode`** (tampilan penuh Signal Map + banner status besar `ALL SYSTEMS OK`).
3. Panduan membaca gangguan saat show berjalan:

| Kondisi di Layar StageMonitor (`2.0.0.3`) | Kemungkinan Penyebab & Langkah Cek Tercepat |
|---|---|
| **`2.0.0.4` merah**, `.1` & `.2` hijau | Kabel trunk FOH → Backstage putus/ketarik, atau power/unit Node 8 backstage bermasalah. |
| **`2.0.0.2` merah** / **`Art-Net stopped`**, `.1` & `.4` hijau | PC grandMA2 hang, kabel Port 1 lepas, atau output Art-Net / session di MA2 mati. |
| **`.1`, `.2`, `.4` serentak merah semua** | Power adaptor TP-Link SG105E mati, atau kabel LAN Port 2 di laptop `2.0.0.3` lepas. |
| **Semua hijau, tapi latency `.4` naik / `% loss` > 0%** | Kabel ke backstage mulai bermasalah (konektor RJ45 kendor, terlalu panjang, atau interferensi) sebelum sempat putus total. |
| **Alert `Rogue / Unknown Device`** (saat Baseline Lock aktif) | Ada perangkat asing baru terhubung ke switch/jaringan lighting. |

---

## 6. Rutinitas Gig Berikutnya (30 Detik)

1. Colok kabel ke **TL-SG105E** sesuai Port 1 (`2.0.0.2`), Port 2 (`2.0.0.3`), dan Port 3 (`2.0.0.4`).
2. Nyalakan laptop **`2.0.0.3`** dan buka **StageMonitor** (auto-scan adapter `2.0.0.3` & auto-load show **`Standard MA2 Rig`**).
3. Pastikan semua unit hijau dan Art-Net MA2 aktif (re-lock Baseline bila ada perubahan patch universe).
4. Aktifkan **`Show Mode`**.

// ===== PENGATURAN (ganti sesuai usahamu) =====
const CONFIG = {
  whatsapp: "1234567",           // CONTOH, ganti nomor WA bot, awali 62 (tanpa +)
  telepon: "+6285716899601",
  pusatPeta: [-6.2, 106.8166],   // Jakarta
  urlRute: "https://router.project-osrm.org/route/v1/driving",
  urlCari: "https://nominatim.openstreetmap.org/search",
  urlBalik: "https://nominatim.openstreetmap.org/reverse",
  faktorJalan: 1.3,              // jarak garis lurus -> perkiraan jarak jalan
  biayaMalam: 0,                 // isi 0.25 untuk +25% pukul 22.00 - 05.00
  biayaKecelakaan: 0,            // isi nominal kalau ada biaya tambahan
};

// Acuan tarif pengiriman Lalamove (bukan tarif derek resmi), cek berkala.
// dasar = tarif awal, sudah termasuk jarak "gratisKm".
// tarif = [batas km, harga per km], dihitung bertingkat.
const LAYANAN = {
  motor: { nama: "Derek Motor", dasar: 95000,  gratisKm: 5, tarif: [[25, 3800], [120, 4000], [Infinity, 4400]], derek: true }, // Pick Up Bak
  mobil: { nama: "Derek Mobil", armada: "Truk Bak", dasar: 224000, gratisKm: 2, tarif: [[Infinity, 4200]], derek: true },                         // Truk Bak
  truk:  { nama: "Derek Truk",  dasar: 384000, gratisKm: 2, tarif: [[Infinity, 5000]], derek: true },                         // muatan 5 ton
  // Layanan di bawah tidak ada di Lalamove: harga contoh
  aki:   { nama: "Jumper Aki",  dasar: 100000, gratisKm: 0, tarif: [], derek: false },
  ban:   { nama: "Ganti Ban",   dasar: 80000,  gratisKm: 0, tarif: [], derek: false },
  bbm:   { nama: "Antar BBM",   dasar: 75000,  gratisKm: 0, tarif: [], derek: false },
};

const $ = (s) => document.querySelector(s);
const form = $("#orderForm");
const rupiah = (n) => "Rp" + Math.round(n).toLocaleString("id-ID");

// ===== Kontak =====
document.querySelectorAll(".js-call").forEach((a) => (a.href = "tel:" + CONFIG.telepon));
document.querySelectorAll(".js-wa").forEach((a) => {
  a.href = `https://wa.me/${CONFIG.whatsapp}?text=${encodeURIComponent("Halo, saya butuh bantuan derek.")}`;
  a.target = "_blank";
  a.rel = "noopener";
});
Object.entries(LAYANAN).forEach(([key, l]) => $("#layananSelect").add(new Option(l.nama, key)));
$("#layananSelect").value = "mobil";

// ===== Data sementara =====
// Tidak disimpan: tutup atau refresh web, semua kosong lagi.
let user = null;
let riwayat = [];
// Bersihkan data yang tersimpan dari versi lama
try {
  Object.keys(localStorage)
    .filter((k) => k === "dc_user" || k.startsWith("dc_riwayat_"))
    .forEach((k) => localStorage.removeItem(k));
} catch {}

// ===== Angka total berjalan =====
let totalTampil = 0, frame;
function animasiTotal(target) {
  cancelAnimationFrame(frame);
  const awal = totalTampil, mulai = performance.now();
  const jalan = (t) => {
    const p = Math.min(1, Math.max(0, (t - mulai) / 450));
    totalTampil = awal + (target - awal) * (1 - (1 - p) ** 3);
    $("#total").textContent = rupiah(totalTampil);
    if (p < 1) frame = requestAnimationFrame(jalan);
  };
  frame = requestAnimationFrame(jalan);
}

// ===== Estimasi biaya =====
function hitung() {
  const l = LAYANAN[form.layanan.value];
  // Layanan di tempat tidak perlu tujuan & jarak
  $("#tujuanBox").classList.toggle("hidden", !l.derek);
  $('[data-mode="tujuan"]').classList.toggle("hidden", !l.derek);
  form.tujuan.disabled = form.jarak.disabled = !l.derek;

  const km = l.derek ? Math.max(0, Number(form.jarak.value) || 0) : 0;
  const rincianJarak = [];
  let bawah = l.gratisKm, biayaJarak = 0;
  for (const [batas, harga] of l.tarif) {
    const jauh = Math.min(km, batas) - bawah;
    if (jauh > 0) {
      biayaJarak += jauh * harga;
      rincianJarak.push([`${jauh.toFixed(1)} km × ${rupiah(harga)}`, jauh * harga]);
    }
    bawah = batas;
  }
  const kecelakaan = form.kondisi.value === "Kecelakaan" ? CONFIG.biayaKecelakaan : 0;
  const jam = (form.jadwal.value ? new Date(form.jadwal.value) : new Date()).getHours();
  const malam = jam >= 22 || jam < 5 ? (l.dasar + biayaJarak) * CONFIG.biayaMalam : 0;
  const total = l.dasar + biayaJarak + kecelakaan + malam;

  const baris = [[l.derek ? `Tarif dasar (${l.gratisKm} km pertama)` : "Tarif dasar", l.dasar]];
  if (l.armada) baris[0][0] = `Tarif dasar ${l.armada} (${l.gratisKm} km pertama)`;
  if (l.derek && !km) baris.push(["Jarak: tandai titik antar di peta", 0]);
  baris.push(...rincianJarak);
  if (kecelakaan) baris.push(["Penanganan kecelakaan", kecelakaan]);
  if (malam) baris.push(["Tambahan malam", malam]);

  $("#rincian").replaceChildren(...baris.map(([label, nilai]) => {
    const div = document.createElement("div");
    const dt = document.createElement("dt");
    const dd = document.createElement("dd");
    dt.textContent = label;
    dd.textContent = rupiah(nilai);
    div.append(dt, dd);
    return div;
  }));
  animasiTotal(total);
  return { l, km, total };
}
form.addEventListener("input", hitung);
form.addEventListener("change", hitung);

// ===== Peta =====
let map, garis, mode = null; // null = peta terkunci
const pin = { jemput: null, tujuan: null };
let urutan = 0, menghitung = false;
const info = (teks) => ($("#info").textContent = teks);

function jarakKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

const NAMA = { jemput: "Jemput", tujuan: "Antar" };

function setMode(m) {
  mode = m;
  document.querySelectorAll("#seg button").forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
  terapkanKunci();
}

// Peta hanya bisa diubah saat pengguna sedang memilih titik
function terapkanKunci() {
  $("#mapBox").classList.toggle("locked-map", !mode);
  $("#confirmPin").classList.toggle("hidden", !mode || !pin[mode]);
  if (mode) $("#confirmPin").textContent = `✓ Pakai titik ${NAMA[mode]} ini`;
  if (!map) return;
  [map.dragging, map.touchZoom, map.scrollWheelZoom, map.doubleClickZoom]
    .forEach((fitur) => fitur[mode ? "enable" : "disable"]());
  Object.entries(pin).forEach(([jenis, p]) => {
    if (p && p.dragging) p.dragging[mode === jenis ? "enable" : "disable"]();
  });
}

function initMap() {
  if (map || !window.L) {
    if (!window.L) $("#map").textContent = "Peta gagal dimuat. Isi alamat dan jarak manual.";
    return;
  }
  map = L.map("map", { zoomControl: false, preferCanvas: true, maxZoom: 20 }).setView(CONFIG.pusatPeta, 12);
  const jalan = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    { maxZoom: 20, maxNativeZoom: 19, attribution: "&copy; OpenStreetMap" }).addTo(map);
  const satelit = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    { maxZoom: 20, maxNativeZoom: 19, attribution: "Tiles &copy; Esri" });
  L.control.layers({ "Jalan": jalan, "Satelit": satelit }).addTo(map);
  L.control.zoom({ position: "bottomright" }).addTo(map);
  map.on("click", (e) => {
    if (!mode) return;
    simpanUndo(mode);
    taruh(mode, e.latlng);
  });
  terapkanKunci();
}

function ikon(jenis) {
  return L.divIcon({ className: "", iconSize: [0, 0], iconAnchor: [0, 0],
    html: `<div class="pin ${jenis}">${jenis === "jemput" ? "JEMPUT" : "ANTAR"}</div>` });
}

// Pasang / pindahkan pin. isiAlamat=false jika alamat sudah diketahui.
function taruh(jenis, latlng, isiAlamat = true) {
  if (!map) return;
  if (pin[jenis]) pin[jenis].setLatLng(latlng);
  else {
    pin[jenis] = L.marker(latlng, { draggable: true, icon: ikon(jenis) }).addTo(map);
    pin[jenis].on("dragstart", () => simpanUndo(jenis));
    pin[jenis].on("dragend", () => {
      if (jenis === "jemput") hapusAkurasi();
      balikAlamat(jenis);
      updateRute();
    });
  }
  if (jenis === "jemput") hapusAkurasi();
  if (isiAlamat) balikAlamat(jenis);
  terapkanKunci();
  updateRute();
}

// ===== Undo titik peta =====
const riwayatPin = [];
// Panggil SEBELUM pin diubah
function simpanUndo(jenis) {
  const p = pin[jenis];
  riwayatPin.push({ jenis, latlng: p ? L.latLng(p.getLatLng()) : null, alamat: form[jenis].value });
  if (riwayatPin.length > 20) riwayatPin.shift();
  $("#undoPin").classList.remove("hidden");
}
function undoPin() {
  const lama = riwayatPin.pop();
  if (!lama) return;
  const { jenis, latlng, alamat } = lama;
  berhentiGps();
  if (jenis === "jemput") hapusAkurasi();
  nomorAlamat[jenis]++; // batalkan pencarian alamat yang masih jalan
  form[jenis].value = alamat;
  if (latlng) {
    pin[jenis].setLatLng(latlng);
    map.panTo(latlng);
  } else if (pin[jenis]) {
    pin[jenis].remove();
    pin[jenis] = null;
  }
  $("#undoPin").classList.toggle("hidden", !riwayatPin.length);
  terapkanKunci();
  kosongkanJarak();
  info(latlng ? `Titik ${NAMA[jenis]} dikembalikan ke posisi sebelumnya.` : `Titik ${NAMA[jenis]} dibatalkan.`);
  updateRute();
}
$("#undoPin").addEventListener("click", undoPin);

// Koordinat -> alamat
const nomorAlamat = { jemput: 0, tujuan: 0 };
async function balikAlamat(jenis) {
  const p = pin[jenis].getLatLng(), input = form[jenis], n = ++nomorAlamat[jenis];
  input.value = `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`;
  try {
    const res = await fetch(`${CONFIG.urlBalik}?format=json&zoom=18&accept-language=id&lat=${p.lat}&lon=${p.lng}`, { signal: AbortSignal.timeout(8000) });
    const data = await res.json();
    if (n === nomorAlamat[jenis] && data.display_name) input.value = data.display_name;
  } catch { /* tetap pakai koordinat */ }
}

// Alamat -> daftar pilihan
async function cari(jenis) {
  const q = form[jenis].value.trim(), list = $("#hasil-" + jenis);
  list.replaceChildren();
  if (!map || q.length < 3) return info("Ketik minimal 3 huruf, lalu tekan Cari.");
  info("Mencari alamat...");
  try {
    const c = map.getCenter();
    const kotak = [c.lng - 0.5, c.lat + 0.5, c.lng + 0.5, c.lat - 0.5].join(",");
    const res = await fetch(`${CONFIG.urlCari}?format=json&limit=8&addressdetails=1&countrycodes=id&accept-language=id&viewbox=${kotak}&q=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(8000) });
    const data = await res.json();
    if (!data.length) return info("Tidak ketemu. Ketuk langsung di peta.");
    info("Pilih alamat yang paling tepat:");
    list.replaceChildren(...data.map((d) => {
      const li = document.createElement("li"), b = document.createElement("button");
      b.type = "button";
      b.textContent = d.display_name;
      b.onclick = () => {
        simpanUndo(jenis);
        nomorAlamat[jenis]++;
        form[jenis].value = d.display_name;
        list.replaceChildren();
        const p = L.latLng(Number(d.lat), Number(d.lon));
        map.setView(p, 17);
        setMode(jenis);
        taruh(jenis, p, false);
        info("Geser pin kalau kurang pas, lalu tekan tombol Pakai titik.");
      };
      li.append(b);
      return li;
    }));
  } catch {
    info("Pencarian gagal. Ketuk langsung di peta.");
  }
}

function kosongkanJarak() {
  urutan++;
  menghitung = false;
  form.jarak.value = "";
  if (garis) { garis.remove(); garis = null; }
  hitung();
}

async function updateRute() {
  const nomor = ++urutan;
  if (garis) { garis.remove(); garis = null; }
  if (!pin.jemput || !pin.tujuan || !LAYANAN[form.layanan.value].derek) return;
  const a = pin.jemput.getLatLng(), b = pin.tujuan.getLatLng();
  menghitung = true;
  form.jarak.value = "";
  hitung();
  info("Menghitung rute jalan...");
  let titik = [a, b], km, sumber;
  try {
    const res = await fetch(`${CONFIG.urlRute}/${a.lng},${a.lat};${b.lng},${b.lat}?overview=full&geometries=geojson`, { signal: AbortSignal.timeout(8000) });
    const data = await res.json();
    if (data.code !== "Ok") throw new Error(data.code);
    km = data.routes[0].distance / 1000;
    titik = data.routes[0].geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    sumber = "rute jalan";
  } catch {
    km = jarakKm(a, b) * CONFIG.faktorJalan;
    sumber = "perkiraan";
  }
  if (nomor !== urutan) return;
  garis = L.polyline(titik, { color: "#d9b874", weight: 6 }).addTo(map);
  map.fitBounds(garis.getBounds(), { padding: [45, 45] });
  menghitung = false;
  form.jarak.value = Math.max(0.1, km).toFixed(1);
  const { total } = hitung();
  info(`${form.jarak.value} km (${sumber}) · Estimasi ${rupiah(total)}`);
}

// ===== GPS akurat =====
let lingkaran, pantau, batasWaktu;
function hapusAkurasi() { if (lingkaran) { lingkaran.remove(); lingkaran = null; } }
function berhentiGps() {
  if (pantau !== undefined) navigator.geolocation.clearWatch(pantau);
  pantau = undefined;
  clearTimeout(batasWaktu);
  $("#gpsBtn").classList.remove("cari");
  $("#gpsText").textContent = "Lokasi Saya (GPS)";
}

// Browser akan meminta izin lokasi. GPS HP tetap harus dinyalakan pelanggan.
function ambilLokasi() {
  if (!window.isSecureContext) return info("GPS hanya jalan di alamat https. Upload web ke hosting dulu.");
  if (!navigator.geolocation) return info("Browser ini tidak mendukung GPS.");
  berhentiGps();
  let terbaik;
  $("#gpsBtn").classList.add("cari");
  $("#gpsText").textContent = "Mencari lokasi...";
  info("Izinkan akses lokasi kalau diminta.");

  const selesai = () => {
    berhentiGps();
    if (!terbaik) return info("Lokasi belum ketemu. Pastikan GPS HP menyala, lalu coba lagi.");
    const { latitude, longitude, accuracy } = terbaik;
    const p = { lat: latitude, lng: longitude };
    if (map) {
      map.setView(p, accuracy < 50 ? 18 : 16);
      setMode("jemput");
      simpanUndo("jemput");
      taruh("jemput", p);
      lingkaran = L.circle(p, { radius: accuracy, color: "#d9b874", weight: 1, fillOpacity: 0.12 }).addTo(map);
    } else form.jemput.value = `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
    info(`Lokasi ditemukan, akurasi ±${Math.round(accuracy)} m.` + (accuracy > 50 ? " Kurang akurat, geser pin ke posisi yang pas." : " Cek pin, lalu tekan Pakai titik."));
  };

  pantau = navigator.geolocation.watchPosition(
    ({ coords }) => {
      if (!terbaik || coords.accuracy < terbaik.accuracy) terbaik = coords;
      if (terbaik.accuracy <= 10) selesai();
      else $("#gpsText").textContent = `Mempertajam lokasi ±${Math.round(terbaik.accuracy)} m`;
    },
    (err) => {
      if (err.code === 1) {
        berhentiGps();
        info("Izin lokasi ditolak. Buka pengaturan situs di browser, izinkan Lokasi, lalu coba lagi.");
      }
    },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
  );
  batasWaktu = setTimeout(selesai, 20000);
}

$("#gpsBtn").addEventListener("click", ambilLokasi);
$("#seg").addEventListener("click", (e) => {
  const m = e.target.dataset.mode;
  if (!m) return;
  setMode(m);
  if (map) {
    besarkanPeta(true);
    if (pin[m]) setTimeout(() => map.panTo(pin[m].getLatLng()), 100);
  }
  info(`Ketuk peta untuk titik ${NAMA[m]}, lalu tekan Pakai titik.`);
});
$("#confirmPin").addEventListener("click", () => {
  const sudah = mode;
  setMode(null);
  besarkanPeta(false);
  const perluAntar = sudah === "jemput" && !pin.tujuan && LAYANAN[form.layanan.value].derek;
  info(perluAntar ? "Titik jemput tersimpan. Sekarang tekan Pilih titik antar."
    : `Titik ${NAMA[sudah]} tersimpan. Peta terkunci.`);
});
document.querySelectorAll("[data-cari]").forEach((b) => (b.onclick = () => cari(b.dataset.cari)));
["jemput", "tujuan"].forEach((jenis) => {
  form[jenis].addEventListener("input", () => nomorAlamat[jenis]++);
  form[jenis].addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); cari(jenis); }
  });
});
function besarkanPeta(besar) {
  $("#mapBox").classList.toggle("full", besar);
  document.body.classList.toggle("locked", besar);
  $("#expand").textContent = besar ? "Selesai" : "Perbesar";
  if (map) setTimeout(() => map.invalidateSize(), 80);
}
$("#expand").addEventListener("click", () => besarkanPeta(!$("#mapBox").classList.contains("full")));
form.layanan.addEventListener("change", () => {
  if (!LAYANAN[form.layanan.value].derek && mode === "tujuan") setMode(null);
  if (pin.tujuan) {
    if (LAYANAN[form.layanan.value].derek) { pin.tujuan.addTo(map); updateRute(); }
    else { pin.tujuan.remove(); kosongkanJarak(); }
  }
});
form.jarak.addEventListener("input", () => { urutan++; menghitung = false; });

function resetPeta() {
  berhentiGps();
  hapusAkurasi();
  ["jemput", "tujuan"].forEach((jenis) => {
    nomorAlamat[jenis]++;
    if (pin[jenis]) pin[jenis].remove();
    pin[jenis] = null;
    form[jenis].value = "";
    $("#hasil-" + jenis).replaceChildren();
  });
  riwayatPin.length = 0;
  $("#undoPin").classList.add("hidden");
  setMode(null);
  kosongkanJarak();
  info("Tekan Pilih titik jemput dulu.");
}
$("#resetMap").addEventListener("click", resetPeta);

// ===== Form 3 langkah =====
const steps = [...document.querySelectorAll(".step")];
const tabs = [...document.querySelectorAll("#tabs li")];
let langkah = 0;
function keLangkah(n) {
  langkah = n;
  steps.forEach((s, i) => s.classList.toggle("active", i === n));
  tabs.forEach((t, i) => t.classList.toggle("on", i <= n));
  $("#prevBtn").classList.toggle("hidden", n === 0);
  $("#nextBtn").textContent = n === steps.length - 1 ? "Kirim via WhatsApp" : "Lanjut";
  if (n === 1) { initMap(); if (map) setTimeout(() => map.invalidateSize(), 80); }
}
function valid(i) {
  const salah = [...steps[i].querySelectorAll("input, select, textarea")].find((el) => !el.checkValidity());
  if (!salah) return true;
  keLangkah(i);
  salah.reportValidity();
  return false;
}
$("#prevBtn").addEventListener("click", () => keLangkah(langkah - 1));
keLangkah(0);

form.addEventListener("submit", (e) => {
  e.preventDefault();
  if (menghitung) return; // tunggu rute selesai agar harga tidak salah
  if (langkah < steps.length - 1) {
    if (valid(langkah)) keLangkah(langkah + 1);
    return;
  }
  if (!steps.every((_, i) => valid(i))) return;
  const { l, km, total } = hitung();
  const d = Object.fromEntries(new FormData(form));
  const id = "DRK-" + Date.now().toString().slice(-6);
  const peta = (pin) => {
    const p = pin.getLatLng();
    return `https://maps.google.com/?q=${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
  };

  const pesan = [
    `*ORDER DEREK ${id}*`,
    `Nama: ${d.nama}`,
    `No. HP: ${d.hp}`,
    `Layanan: ${l.nama}`,
    l.armada && `Armada: ${l.armada}`,
    `Kondisi: ${d.kondisi}`,
    `Kendaraan: ${d.kendaraan}`,
    `Jemput: ${d.jemput}`,
    pin.jemput && `Peta jemput: ${peta(pin.jemput)}`,
    l.derek && `Antar ke: ${d.tujuan}`,
    l.derek && pin.tujuan && `Peta antar: ${peta(pin.tujuan)}`,
    l.derek && `Jarak: ${km} km`,
    `Jadwal: ${d.jadwal ? d.jadwal.replace("T", " ") : "Sekarang"}`,
    d.catatan && `Catatan: ${d.catatan}`,
    `Estimasi: ${rupiah(total)}`,
  ].filter(Boolean).join("\n");

  window.open(`https://wa.me/${CONFIG.whatsapp}?text=${encodeURIComponent(pesan)}`, "_blank", "noopener");

  const item = { id, layanan: l.nama, jemput: d.jemput, total, waktu: new Date().toLocaleString("id-ID") };
  riwayat = [item, ...riwayat].slice(0, 20);
  tampilRiwayat();
});

hitung();
tampilRiwayat();


// ===== Riwayat & dashboard =====
function tampilRiwayat() {
  const data = riwayat;
  const teks = (x) => `${x.id} · ${x.layanan} · ${x.jemput} · ${rupiah(x.total)} · ${x.waktu}`;
  $("#history").replaceChildren(...(data.length ? data.map(teks) : ["Belum ada order."]).map((t) => {
    const li = document.createElement("li");
    li.textContent = t;
    return li;
  }));
  $("#statJumlah").textContent = data.length;
  $("#statTotal").textContent = rupiah(data.reduce((s, x) => s + x.total, 0));
  $("#statAkhir").textContent = data.length ? teks(data[0]) : "Belum ada order.";
}
$("#clearHistory").addEventListener("click", () => {
  if (confirm("Hapus semua riwayat?")) { riwayat = []; tampilRiwayat(); }
});

// ===== Pindah halaman =====
const VIEWS = ["dashboard", "order", "riwayat", "bantuan"];
function tampilView() {
  if ($("#mapBox").classList.contains("full")) besarkanPeta(false);
  const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "dashboard";
  VIEWS.forEach((x) => $("#view-" + x).classList.toggle("active", x === v));
  document.querySelectorAll(".tabs-nav a").forEach((a) => a.classList.toggle("on", a.dataset.view === v));
  scrollTo({ top: 0, behavior: "instant" });
  if (v === "order" && langkah === 1 && map) setTimeout(() => map.invalidateSize(), 80);
}
addEventListener("hashchange", tampilView);

function bukaOrder(layanan, n) {
  form.layanan.value = layanan;
  form.layanan.dispatchEvent(new Event("change", { bubbles: true }));
  keLangkah(n);
  location.hash = "order";
}
document.querySelectorAll(".tile").forEach((t) => (t.onclick = () => bukaOrder(t.dataset.svc, 0)));
$("#sos").addEventListener("click", () => {
  bukaOrder(form.layanan.value, 1);
  setTimeout(ambilLokasi, 200);
});

// ===== Login =====
function masuk() {
  $("#login").hidden = true;
  document.body.classList.remove("locked");
  form.nama.value = user.nama;
  form.hp.value = user.hp;
  const jam = new Date().getHours();
  $("#salam").textContent = "Selamat " + (jam < 11 ? "pagi" : jam < 15 ? "siang" : jam < 18 ? "sore" : "malam");
  $("#userName").textContent = user.nama;
  tampilRiwayat();
  tampilView();
}
$("#loginForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  if (!d.nama.trim()) return;
  user = { nama: d.nama.trim(), hp: d.hp };
  location.hash = "dashboard";
  masuk();
});
$("#logout").addEventListener("click", () => {
  location.hash = "";
  location.reload();
});

// Selalu mulai dari awal: kosongkan isian yang diingat browser
history.replaceState(null, "", location.pathname + location.search);
form.reset();
$("#loginForm").reset();
$("#layananSelect").value = "mobil";
// Kalau halaman dibuka lagi lewat tombol Back, muat ulang
addEventListener("pageshow", (e) => { if (e.persisted) location.reload(); });

// Layar logo, lalu login
setTimeout(() => {
  $("#splash").classList.add("out");
  $("#login").hidden = false;
}, 2000);
hitung();

// ===== Efek =====
const tenang = matchMedia("(prefers-reduced-motion: reduce)").matches;
document.addEventListener("pointerdown", (e) => {
  const b = e.target.closest(".btn, .tile");
  if (!b || tenang) return;
  const r = b.getBoundingClientRect(), s = document.createElement("i");
  s.className = "ripple";
  s.style.left = e.clientX - r.left + "px";
  s.style.top = e.clientY - r.top + "px";
  b.append(s);
  setTimeout(() => s.remove(), 600);
});
document.querySelectorAll(".tile").forEach((c) => c.addEventListener("pointermove", (e) => {
  const r = c.getBoundingClientRect();
  c.style.setProperty("--x", e.clientX - r.left + "px");
  c.style.setProperty("--y", e.clientY - r.top + "px");
}));
if (!tenang && matchMedia("(pointer: fine)").matches) {
  let tunggu = false, ev;
  addEventListener("pointermove", (e) => {
    ev = e;
    if (tunggu) return;
    tunggu = true;
    requestAnimationFrame(() => {
      tunggu = false;
      if (!$("#view-dashboard").classList.contains("active")) return;
      const x = ev.clientX / innerWidth - 0.5, y = ev.clientY / innerHeight - 0.5;
      $("#stage").style.transform = `perspective(900px) rotateY(${x * 10}deg) rotateX(${-y * 6}deg)`;
    });
  }, { passive: true });
}

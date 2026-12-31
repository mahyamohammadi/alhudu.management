import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";

import {
  getAuth,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

import {
  getFirestore,
  collection,
  getDocs,
  doc,
  getDoc,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDZ-NCetZ4D7QR-wv4JKhKM4JV7JkPeI54",
  authDomain: "al-hudu-management.firebaseapp.com",
  projectId: "al-hudu-management",
  storageBucket: "al-hudu-management.firebasestorage.app",
  messagingSenderId: "1045649803744",
  appId: "1:1045649803744:web:bc6ead0755d196c020c385"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);

let role = "";
let sellers = [];
let records = [];
let accountingSales = [];
let trendChart = null;
let compareChart = null;
let commissionReport = null;
let commissionPreview = [];
let loaded = false;
let monthPending = false;
let monthRequest = 0;
let exportBusy = false;

const $ = id => document.getElementById(id);

const today = () => {
  const d = new Date();
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Dubai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(d).map(x => [x.type, x.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
};

const monthNow = () => today().slice(0, 7);

const selectedMonth = () =>
  $("reportMonth").value || monthNow();

const num = v => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const money = v =>
  "AED " + num(v).toLocaleString("en-AE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

const esc = v =>
  String(v ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));

const admin = () => role === "admin";

const sum = (rows, key) =>
  rows.reduce((a, r) => a + num(r[key]), 0);

const validDate = d =>
  /^\d{4}-\d{2}-\d{2}$/.test(d) &&
  Number.isFinite(Date.parse(d + "T12:00:00Z")) &&
  new Date(d + "T12:00:00Z").toISOString().slice(0, 10) === d;


// COMMISSION RULES

function getCommissionRate(storeSales) {
  if (storeSales >= 900000) return 0.45;
  if (storeSales >= 600000) return 0.40;
  return 0.35;
}


// USER PROFILE

async function profile(user) {
  const s = await getDoc(doc(db, "user", user.uid));

  if (!s.exists()) {
    throw Error("User profile not found");
  }

  role = String(s.data().role || "").toLowerCase();

  if (!["admin", "viewer"].includes(role)) {
    throw Error("Access denied");
  }

  sessionStorage.setItem("alhuduRole", role);
}


// LOAD DATA

async function load() {
  const [a, b, c] = await Promise.all([
    getDocs(collection(db, "staffMembers")),
    getDocs(collection(db, "staffDailySales")),
    getDocs(collection(db, "sales"))
  ]);

  sellers = a.docs.map(x => ({
    ...x.data(),
    id: x.id
  })).sort((x, y) =>
    String(x.name || "").localeCompare(String(y.name || ""))
  );

  records = b.docs.map(x => ({
    ...x.data(),
    id: x.id
  })).sort((x, y) =>
    String(y.date || "").localeCompare(String(x.date || ""))
  );

  accountingSales = c.docs.map(x => ({
    ...x.data(),
    id: x.id
  }));

  await loadCommissionReport();

  loaded = true;
  render();
}


async function loadCommissionReport() {
  const month = selectedMonth();
  const request = ++monthRequest;

  monthPending = true;
  commissionReport = null;

  try {
    const snap = await getDoc(
      doc(db, "sellerCommissionReports", month)
    );

    if (
      request === monthRequest &&
      selectedMonth() === month
    ) {
      commissionReport = snap.exists()
        ? snap.data()
        : null;
    }
  } finally {
    if (request === monthRequest) {
      monthPending = false;
    }
  }
}


// SELLER LIST

function renderSellers() {
  const daily = $("dailySeller").value;
  const history = $("historySeller").value;

  $("sellerList").innerHTML = sellers.length
    ? sellers.map(s => `
      <div class="seller-row">

        <div>
          <b>${esc(s.name)}</b>
          ${s.active === false
            ? '<span class="muted">(Inactive)</span>'
            : ''}
        </div>

        ${admin() ? `
          <div class="seller-actions">
            <button data-action="edit-seller"
              data-id="${esc(s.id)}">
              Edit
            </button>

            <button class="secondary"
              data-action="toggle-seller"
              data-id="${esc(s.id)}">
              ${s.active === false ? "Activate" : "Deactivate"}
            </button>
          </div>
        ` : ""}

      </div>
    `).join("")
    : '<p class="muted">No sellers added yet.</p>';

  const active = sellers.filter(s => s.active !== false);

  $("dailySeller").innerHTML =
    '<option value="">Select seller</option>' +
    active.map(s => `
      <option value="${esc(s.id)}">
        ${esc(s.name)}
      </option>
    `).join("");

  $("historySeller").innerHTML =
    '<option value="">All Sellers</option>' +
    sellers.map(s => `
      <option value="${esc(s.id)}">
        ${esc(s.name)}
        ${s.active === false ? "(Inactive)" : ""}
      </option>
    `).join("");

  if (active.some(s => s.id === daily)) {
    $("dailySeller").value = daily;
  }

  if (sellers.some(s => s.id === history)) {
    $("historySeller").value = history;
  }
}


// MONTHLY TOTALS

function getSellerTotals(month) {
  const totals = new Map();

  sellers.forEach(s => {
    totals.set(s.id, {
      id: s.id,
      name: s.name || "Unknown",
      amount: 0,
      days: 0,
      active: s.active !== false
    });
  });

  const monthRows = records.filter(r =>
    String(r.date || "").startsWith(month)
  );

  monthRows.forEach(r => {
    const key = r.sellerId || r.sellerName || "unknown";

    if (!totals.has(key)) {
      totals.set(key, {
        id: key,
        name: r.sellerName || "Unknown",
        amount: 0,
        days: 0,
        active: false
      });
    }

    const t = totals.get(key);

    t.amount += num(r.amount);
    t.days++;
  });

  return {
    monthRows,
    ranking: [...totals.values()].sort(
      (a, b) => b.amount - a.amount
    )
  };
}


function getStoreMonthlySales(month) {
  return accountingSales
    .filter(s => String(s.date || "").startsWith(month))
    .reduce((total, s) => {
      const amount =
        s.total !== undefined && s.total !== null
          ? num(s.total)
          : num(s.cash) + num(s.card);

      return total + amount;
    }, 0);
}


function buildCommission(month) {
  const rate = getCommissionRate(
    getStoreMonthlySales(month)
  );

  const { ranking } = getSellerTotals(month);

  return ranking.map(s => ({
    sellerId: s.id,
    sellerName: s.name,
    personalSales: s.amount,
    days: s.days,
    active: s.active,
    rate,
    commission: Number(
      (s.amount * rate / 100).toFixed(2)
    )
  }));
}


function getDisplayedCommissionRows() {
  return commissionReport
    ? commissionReport.sellers || []
    : commissionPreview;
}


function renderCommission() {
  const month = selectedMonth();

  const storeTotal = commissionReport
    ? num(commissionReport.storeTotal)
    : getStoreMonthlySales(month);

  const rate = commissionReport
    ? num(commissionReport.rate)
    : getCommissionRate(storeTotal);

  const rows = getDisplayedCommissionRows();

  $("commissionStatus").innerHTML = commissionReport
    ? `
      <b>Saved Monthly Report</b><br>
      Month: ${esc(month)}<br>
      Saved: ${esc(commissionReport.savedAt || "-")}
    `
    : `
      <b>Preview · Not Saved</b><br>
      Month: ${esc(month)}<br>
      Calculate and save the monthly report.
    `;

  $("commissionSummary").innerHTML = `
    <div class="seller-grid">

      <div class="seller-kpi">
        <span>Accounting Store Sales</span>
        <b>${money(storeTotal)}</b>
      </div>

      <div class="seller-kpi">
        <span>Commission Rate</span>
        <b class="commission-rate">
          ${rate.toFixed(2)}%
        </b>
      </div>

      <div class="seller-kpi">
        <span>Total Seller Commission</span>
        <b>${money(sum(rows, "commission"))}</b>
      </div>

    </div>
  `;

  $("commissionTable").innerHTML = rows.length
    ? `
      <table class="seller-table">
        <thead>
          <tr>
            <th>Seller</th>
            <th>Personal Sales</th>
            <th>Rate</th>
            <th>Commission</th>
            <th>PDF</th>
          </tr>
        </thead>

        <tbody>
          ${rows.map(s => `
            <tr>
              <td>
                <b>${esc(s.sellerName)}</b>
                ${s.active === false
                  ? '<br><small class="muted">Inactive</small>'
                  : ''}
              </td>

              <td>${money(s.personalSales)}</td>
              <td>${num(s.rate).toFixed(2)}%</td>
              <td><b>${money(s.commission)}</b></td>

              <td>
                <div class="pdf-actions">

                  <button
                    data-action="download-commission"
                    data-id="${esc(s.sellerId)}">
                    Download PDF
                  </button>

                  <button class="share-pdf"
                    data-action="share-commission"
                    data-id="${esc(s.sellerId)}">
                    Share PDF
                  </button>

                </div>
              </td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    `
    : '<p class="muted">No seller records.</p>';

  $("saveCommission").style.display =
    admin() ? "inline-block" : "none";
}


// MAIN RENDER

function render() {
  renderSellers();

  const month = selectedMonth();
  const filter = $("historySeller").value || "";

  const { monthRows, ranking } = getSellerTotals(month);

  $("kpiTotal").textContent =
    money(sum(monthRows, "amount"));

  $("kpiSellers").textContent =
    sellers.filter(s => s.active !== false).length;

  $("kpiDays").textContent = monthRows.length;

  $("kpiTop").textContent =
    ranking.length && ranking[0].amount
      ? ranking[0].name
      : "—";

  $("sellerRanking").innerHTML = ranking.length
    ? ranking.map((s, i) => `
      <div class="seller-row">
        <span>
          <b>${i + 1}. ${esc(s.name)}</b>
          ${s.active ? "" : "<small>Inactive</small>"}
          <br>
          <small class="muted">
            ${s.days} recorded day(s)
          </small>
        </span>
        <b>${money(s.amount)}</b>
      </div>
    `).join("")
    : "<p>No sellers yet.</p>";

  const filtered = monthRows.filter(r =>
    !filter || r.sellerId === filter
  );

  $("dailyHistory").innerHTML = filtered.length
    ? `
      <div style="overflow-x:auto">

        <table class="seller-table">

          <thead>
            <tr>
              <th>Date</th>
              <th>Seller</th>
              <th>Sales</th>
              ${admin() ? "<th>Actions</th>" : ""}
            </tr>
          </thead>

          <tbody>
            ${filtered.map(r => `
              <tr>
                <td>${esc(r.date)}</td>
                <td>${esc(r.sellerName || "Unknown")}</td>
                <td>${money(r.amount)}</td>

                ${admin() ? `
                  <td>
                    <button data-action="edit-daily"
                      data-id="${esc(r.id)}">
                      Edit
                    </button>

                    <button class="danger"
                      data-action="delete-daily"
                      data-id="${esc(r.id)}">
                      Delete
                    </button>
                  </td>
                ` : ""}

              </tr>
            `).join("")}
          </tbody>

        </table>

      </div>
    `
    : '<p class="muted">No daily records.</p>';

  const dayMap = new Map();

  monthRows.forEach(r =>
    dayMap.set(
      r.date,
      (dayMap.get(r.date) || 0) + num(r.amount)
    )
  );

  const days = [...dayMap.keys()].sort();

  if (trendChart) trendChart.destroy();

  trendChart = new Chart($("sellerTrend"), {
    type: "line",
    data: {
      labels: days,
      datasets: [{
        label: "Total Seller Sales (AED)",
        data: days.map(d => dayMap.get(d)),
        borderColor: "#b58a45",
        backgroundColor: "#b58a4522",
        fill: true,
        tension: 0.3
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: { y: { beginAtZero: true } }
    }
  });

  if (compareChart) compareChart.destroy();

  compareChart = new Chart($("sellerCompare"), {
    type: "bar",
    data: {
      labels: ranking.map(s => s.name),
      datasets: [{
        label: "Sales (AED)",
        data: ranking.map(s => s.amount),
        backgroundColor: "#b58a45"
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false }
      },
      scales: { y: { beginAtZero: true } }
    }
  });

  commissionPreview = buildCommission(month);

  renderCommission();
}
// ADD SELLER

$("addSeller").onclick = async () => {
  if (!admin()) return alert("Admin access required.");

  const name = $("sellerName").value.trim();

  if (!name) return alert("Enter seller name.");

  if (sellers.some(s =>
    s.active !== false &&
    String(s.name).toLowerCase() === name.toLowerCase()
  )) {
    return alert("Seller already exists.");
  }

  try {
    await addDoc(collection(db, "staffMembers"), {
      name,
      active: true,
      createdAt: new Date().toISOString()
    });

    $("sellerName").value = "";

    await load();

  } catch (e) {
    alert("Could not add seller: " + e.message);
  }
};


// EDIT SELLER

async function editSeller(id) {
  if (!admin()) return;

  const s = sellers.find(x => x.id === id);

  if (!s) return;

  const name = prompt("Seller name:", s.name || "");

  if (name === null) return;

  if (!name.trim()) {
    return alert("Name cannot be empty.");
  }

  try {
    await updateDoc(doc(db, "staffMembers", id), {
      name: name.trim(),
      updatedAt: new Date().toISOString()
    });

    await load();

  } catch (e) {
    alert(e.message);
  }
}


// ACTIVATE / DEACTIVATE

async function toggleSeller(id) {
  if (!admin()) return;

  const s = sellers.find(x => x.id === id);

  if (!s) return;

  const active = s.active === false;

  if (!confirm(
    `${active ? "Activate" : "Deactivate"} ${s.name}?`
  )) return;

  try {
    await updateDoc(doc(db, "staffMembers", id), {
      active,
      updatedAt: new Date().toISOString()
    });

    await load();

  } catch (e) {
    alert(e.message);
  }
}


// SAVE DAILY SALES

$("saveDailySales").onclick = async () => {
  if (!admin()) return alert("Admin access required.");

  const id = $("dailySeller").value;
  const date = $("dailySalesDate").value;
  const raw = $("dailySalesAmount").value;
  const amount = Number(raw);

  const seller = sellers.find(s =>
    s.id === id && s.active !== false
  );

  if (
    !seller ||
    !validDate(date) ||
    raw === "" ||
    !Number.isFinite(amount) ||
    amount < 0
  ) {
    return alert("Select a seller, date and valid amount.");
  }

  try {
    await setDoc(
      doc(db, "staffDailySales", `${id}_${date}`),
      {
        sellerId: id,
        sellerName: seller.name,
        date,
        amount,
        updatedAt: new Date().toISOString()
      }
    );

    $("dailySalesAmount").value = "";

    await load();

    alert("Daily sales saved.");

  } catch (e) {
    alert("Could not save sales: " + e.message);
  }
};


// EDIT DAILY SALES

async function editDaily(id) {
  if (!admin()) return;

  const r = records.find(x => x.id === id);

  if (!r) return;

  const date = prompt(
    "Sales date (YYYY-MM-DD):",
    r.date || ""
  );

  if (date === null) return;

  if (!validDate(date)) {
    return alert("Invalid date.");
  }

  const val = prompt(
    "Total sales amount (AED):",
    String(r.amount ?? 0)
  );

  if (val === null) return;

  const amount = Number(val);

  if (
    !val.trim() ||
    !Number.isFinite(amount) ||
    amount < 0
  ) {
    return alert("Invalid amount.");
  }

  if (!r.sellerId) {
    return alert("This record has no seller ID.");
  }

  const newId = `${r.sellerId}_${date}`;

  if (
    newId !== id &&
    records.some(x => x.id === newId) &&
    !confirm("A record already exists on this date. Replace it?")
  ) return;

  try {
    const { id: oldId, ...data } = r;

    const batch = writeBatch(db);

    batch.set(
      doc(db, "staffDailySales", newId),
      {
        ...data,
        date,
        amount,
        updatedAt: new Date().toISOString()
      }
    );

    if (newId !== id) {
      batch.delete(doc(db, "staffDailySales", id));
    }

    await batch.commit();

    await load();

  } catch (e) {
    alert("Could not edit record: " + e.message);
  }
}


// DELETE DAILY SALES

async function deleteDaily(id) {
  if (!admin()) return;

  const r = records.find(x => x.id === id);

  if (
    !r ||
    !confirm(
      `Delete ${r.sellerName || "seller"} sales for ${r.date}?`
    )
  ) return;

  try {
    await deleteDoc(doc(db, "staffDailySales", id));

    await load();

  } catch (e) {
    alert(e.message);
  }
}


// SAVE MONTHLY COMMISSION

$("saveCommission").onclick = async () => {
  if (!admin()) return alert("Admin access required.");

  if (!loaded || monthPending) {
    return alert("Please wait until data has loaded.");
  }

  const month = selectedMonth();
  const button = $("saveCommission");

  button.disabled = true;

  try {
    await load();

    if (selectedMonth() !== month) {
      return alert("Month changed. Please try again.");
    }

    if (!confirm(
      commissionReport
        ? `Update saved commission report for ${month}?`
        : `Save commission report for ${month}?`
    )) return;

    const rows = buildCommission(month);

    const storeTotal = getStoreMonthlySales(month);

    const rate = getCommissionRate(storeTotal);

    const dailySales = records
      .filter(r =>
        String(r.date || "").startsWith(month)
      )
      .map(r => ({
        sellerId: String(r.sellerId || ""),
        sellerName: String(r.sellerName || "Unknown"),
        date: String(r.date || ""),
        amount: num(r.amount)
      }));

    const now = new Date().toISOString();

    const report = {
      month,
      storeTotal,
      rate,
      sellers: rows,
      dailySales,
      savedAt: now,
      updatedAt: now
    };

    await setDoc(
      doc(db, "sellerCommissionReports", month),
      report
    );

    if (selectedMonth() === month) {
      commissionReport = report;
      render();
    }

    alert("Monthly report saved successfully.");

  } catch (e) {
    alert("Could not save commission: " + e.message);

  } finally {
    button.disabled = false;
  }
};


// REFRESH COMMISSION

$("refreshCommission").onclick = async () => {
  if (monthPending) return;

  const button = $("refreshCommission");

  button.disabled = true;

  try {
    await load();

    commissionReport = null;

    render();

  } catch (e) {
    alert(e.message);

  } finally {
    button.disabled = false;
  }
};


// DAILY RECORDS

function getDailyRows(
  sellerId,
  sellerName,
  month,
  source = records
) {
  return source.filter(r =>
    (
      r.sellerId === sellerId ||
      (!r.sellerId && r.sellerName === sellerName)
    ) &&
    String(r.date || "").startsWith(month)
  ).sort((a, b) =>
    String(a.date || "").localeCompare(String(b.date || ""))
  );
}


// PDF DESIGN

const P = {
  gold: "#876633",
  line: "#e9dcc3",
  cream: "#faf6ed",
  text: "#443a2d",
  muted: "#82766a",
  accent: "#b58a45"
};

const PAGE = {
  w: 210,
  h: 297,
  left: 14,
  right: 196,
  bottom: 280,
  content: 182
};

const cleanName = v =>
  String(v || "Seller")
    .replace(/[^\p{L}\p{N}._-]+/gu, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 70) || "Seller";

const fullDate = () =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dubai",
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date());


function reportMonthLabel(month) {
  if (!/^\d{4}-\d{2}$/.test(month)) return month;

  return new Date(month + "-01T12:00:00Z")
    .toLocaleDateString("en-GB", {
      month: "long",
      year: "numeric",
      timeZone: "UTC"
    });
}


function newPdf(title, month) {
  if (!window.jspdf?.jsPDF) {
    throw Error("PDF library did not load. Reload the page.");
  }

  const pdf = new window.jspdf.jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
    compress: true
  });

  pdf.setProperties({
    title,
    author: "AL HUDU",
    subject: "Seller Management"
  });

  const out = {
    pdf,
    title,
    month,
    y: 0
  };

  header(out);

  return out;
}


function font(pdf, size = 10, color = P.text, bold = false) {
  pdf.setFont("helvetica", bold ? "bold" : "normal");
  pdf.setFontSize(size);
  pdf.setTextColor(color);
}


function header(out) {
  const d = out.pdf;

  d.setFillColor(P.cream);
  d.rect(0, 0, 210, 31, "F");

  font(d, 22, P.gold, true);
  d.text("AL HUDU", 14, 14);

  font(d, 9, P.muted);
  d.text("ACCOUNTING & MANAGEMENT", 14, 21);

  font(d, 10, P.gold, true);
  d.text(
    reportMonthLabel(out.month),
    196,
    15,
    { align: "right" }
  );

  d.setDrawColor(P.line);
  d.line(14, 31, 196, 31);

  out.y = 40;
}


function addPage(out) {
  out.pdf.addPage();
  header(out);
}


function ensure(out, height) {
  if (out.y + height > PAGE.bottom) {
    addPage(out);
  }
}


function heading(out, title, caption = "") {
  const d = out.pdf;

  ensure(out, 18);

  font(d, 19, P.gold, true);

  const lines = d.splitTextToSize(
    String(title),
    PAGE.content
  ).slice(0, 3);

  d.text(lines, 14, out.y + 5);

  out.y += lines.length * 7 + 3;

  if (caption) {
    font(d, 9, P.muted);

    const notes = d.splitTextToSize(
      caption,
      PAGE.content
    );

    d.text(notes, 14, out.y + 2);

    out.y += notes.length * 4 + 4;
  }
}


function section(out, title) {
  ensure(out, 12);

  font(out.pdf, 12, P.gold, true);

  out.pdf.text(title, 14, out.y + 4);

  out.y += 9;
}


function cards(out, items) {
  const d = out.pdf;
  const w = 89;
  const h = 18;

  for (let i = 0; i < items.length; i += 2) {
    ensure(out, h + 3);

    items.slice(i, i + 2).forEach(([label, value], j) => {
      const x = 14 + j * 93;

      d.setFillColor(P.cream);
      d.setDrawColor(P.line);

      d.roundedRect(
        x, out.y, w, h, 2, 2, "FD"
      );

      font(d, 8, P.muted);

      d.text(String(label), x + 4, out.y + 5);

      font(d, 12, P.gold, true);

      if (d.getTextWidth(String(value)) > w - 8) {
        d.setFontSize(9);
      }

      d.text(
        String(value),
        x + 4,
        out.y + 12,
        { maxWidth: w - 8 }
      );
    });

    out.y += h + 3;
  }

  out.y += 2;
}


function highlight(out, label, value) {
  ensure(out, 22);

  const d = out.pdf;

  d.setFillColor(P.cream);
  d.setDrawColor(P.accent);

  d.roundedRect(
    14, out.y, 182, 18, 2, 2, "FD"
  );

  font(d, 9, P.gold, true);

  d.text(label, 20, out.y + 10);

  font(d, 16, P.gold, true);

  d.text(value, 190, out.y + 11, {
    align: "right"
  });

  out.y += 23;
}


function note(out, text) {
  const d = out.pdf;

  font(d, 8, P.muted);

  const lines = d.splitTextToSize(
    String(text),
    PAGE.content
  );

  ensure(out, lines.length * 4 + 4);

  font(d, 8, P.muted);

  d.text(lines, 14, out.y + 3);

  out.y += lines.length * 4 + 4;
}


// DAILY SALES GRAPH

function dailyChart(out, rows, title = "Daily Sales Chart") {
  const map = new Map();

  rows.forEach(r =>
    map.set(
      r.date,
      (map.get(r.date) || 0) + num(r.amount)
    )
  );

  const data = [...map]
    .sort(([a], [b]) => String(a).localeCompare(String(b)))
    .map(([date, amount]) => ({ date, amount }));

  if (!data.length) {
    note(out, "No daily sales data available.");
    return;
  }

  ensure(out, 59);

  const d = out.pdf;
  const x = 14;
  const y = out.y;
  const w = 182;
  const h = 55;

  d.setDrawColor(P.line);

  d.roundedRect(x, y, w, h, 2, 2, "S");

  font(d, 10, P.gold, true);

  d.text(title, x + 4, y + 6);

  const l = x + 25;
  const r = x + w - 7;
  const t = y + 12;
  const b = y + h - 9;

  const max = Math.max(
    1,
    ...data.map(a => a.amount)
  );

  for (let i = 0; i <= 4; i++) {
    const yy = b - (b - t) * i / 4;

    d.setDrawColor(P.line);
    d.setLineWidth(0.15);
    d.line(l, yy, r, yy);

    font(d, 6.5, P.muted);

    d.text(
      Math.round(max * i / 4).toLocaleString("en-US"),
      l - 2,
      yy + 1,
      { align: "right" }
    );
  }

  const points = data.map((a, i) => ({
    x: data.length === 1
      ? (l + r) / 2
      : l + (r - l) * i / (data.length - 1),

    y: b - (b - t) * a.amount / max,

    date: a.date
  }));

  d.setDrawColor(P.accent);

  d.setLineWidth(0.55);

  points.forEach((p, i) => {
    if (i) {
      d.line(
        points[i - 1].x,
        points[i - 1].y,
        p.x,
        p.y
      );
    }
  });

  const interval = Math.max(
    1, Math.ceil(points.length / 15)
  );

  points.forEach((p, i) => {
    d.setFillColor(P.accent);

    d.circle(p.x, p.y, 0.8, "F");

    if (i % interval === 0 || i === points.length - 1) {
      font(d, 6.5, P.muted);

      d.text(
        String(p.date).slice(8),
        p.x,
        b + 4,
        { align: "center" }
      );
    }
  });

  out.y += h + 5;
}


// PDF TABLE

function table(out, columns, rows, totalRow = null) {
  const d = out.pdf;

  const totalWidth = columns.reduce(
    (n, c) => n + c.width, 0
  );

  const widths = columns.map(c =>
    PAGE.content * c.width / totalWidth
  );

  function headerRow() {
    d.setFillColor(P.cream);
    d.rect(14, out.y, PAGE.content, 8, "F");

    let x = 14;

    columns.forEach((c, i) => {
      font(d, 8, P.gold, true);

      d.text(
        c.text,
        c.right ? x + widths[i] - 2 : x + 2,
        out.y + 5,
        {
          align: c.right ? "right" : "left",
          maxWidth: widths[i] - 4
        }
      );

      x += widths[i];
    });

    out.y += 8;
  }

  ensure(out, 16);

  headerRow();

  function drawRow(row, strong = false) {
    font(d, 8, P.text, strong);

    const lines = columns.map((c, i) =>
      d.splitTextToSize(
        String(row[i] ?? ""),
        widths[i] - 4
      )
    );

    const h = Math.max(
      7,
      ...lines.map(v => v.length * 3.5 + 3)
    );

    if (out.y + h > PAGE.bottom) {
      addPage(out);
      headerRow();
    }

    if (strong) {
      d.setFillColor(P.cream);
      d.rect(14, out.y, PAGE.content, h, "F");
    }

    let x = 14;

    columns.forEach((c, i) => {
      font(d, 8, strong ? P.gold : P.text, strong);

      d.text(
        lines[i],
        c.right ? x + widths[i] - 2 : x + 2,
        out.y + 4,
        {
          align: c.right ? "right" : "left"
        }
      );

      x += widths[i];
    });

    d.setDrawColor(P.line);

    d.setLineWidth(0.15);

    d.line(
      14, out.y + h,
      196, out.y + h
    );

    out.y += h;
  }

  rows.forEach(r => drawRow(r));

  if (totalRow) drawRow(totalRow, true);

  out.y += 4;
}


function dailyTable(out, rows) {
  section(out, "Daily Sales Details");

  if (!rows.length) {
    note(out, "No daily sales recorded.");
    return;
  }

  table(
    out,
    [
      { text: "Date", width: 47 },
      { text: "Day", width: 57 },
      { text: "Sales Amount", width: 78, right: true }
    ],
    rows.map(r => [
      r.date,

      validDate(r.date)
        ? new Date(r.date + "T12:00:00Z")
            .toLocaleDateString("en-US", {
              weekday: "long",
              timeZone: "UTC"
            })
        : "",

      money(r.amount)
    ]),
    [
      "Total Daily Sales",
      "",
      money(sum(rows, "amount"))
    ]
  );
}
// COMMISSION PDF DATA

function commissionContext() {
  if (!loaded || monthPending) {
    throw Error("Please wait until data has loaded.");
  }

  const month = selectedMonth();

  const saved = commissionReport;

  return {
    month,

    rows: getDisplayedCommissionRows(),

    storeTotal: saved
      ? num(saved.storeTotal)
      : getStoreMonthlySales(month),

    rate: saved
      ? num(saved.rate)
      : getCommissionRate(getStoreMonthlySales(month)),

    dailySource:
      saved && Array.isArray(saved.dailySales)
        ? saved.dailySales
        : records,

    saved: !!saved,

    legacy: !!saved && !Array.isArray(saved.dailySales)
  };
}


// INDIVIDUAL SELLER PDF PAGE

function sellerCommissionPage(out, s, ctx) {
  heading(
    out,
    s.sellerName,
    ctx.saved
      ? "Saved Monthly Commission Report"
      : "Monthly Commission Preview"
  );

  const rows = getDailyRows(
    s.sellerId,
    s.sellerName,
    ctx.month,
    ctx.dailySource
  );

  cards(out, [
    [
      "Report Month",
      reportMonthLabel(ctx.month)
    ],

    [
      "Store Monthly Sales",
      money(ctx.storeTotal)
    ],

    [
      "Personal Sales",
      money(s.personalSales)
    ],

    [
      "Commission Rate",
      num(s.rate).toFixed(2) + "%"
    ],

    [
      "Recorded Sales Days",
      String(s.days ?? rows.length)
    ],

    [
      "Daily Sales Total",
      money(sum(rows, "amount"))
    ]
  ]);

  highlight(
    out,
    "FINAL COMMISSION",
    money(s.commission)
  );

  if (ctx.legacy) {
    note(
      out,
      "This older saved report contains saved commission amounts. Daily details reflect current recorded sales."
    );
  }

  dailyChart(out, rows);

  dailyTable(out, rows);
}


// FINALIZE PDF

function finish(out, filename) {
  const d = out.pdf;

  const pages = d.getNumberOfPages();

  const stamp = fullDate();

  for (let i = 1; i <= pages; i++) {
    d.setPage(i);

    d.setDrawColor(P.line);

    d.line(14, 283, 196, 283);

    font(d, 7, P.muted);

    d.text(
      "AL HUDU | Abu Dhabi - Shamkhah",
      14,
      287
    );

    d.text(
      "Generated: " + stamp,
      14,
      291
    );

    d.text(
      `Page ${i} / ${pages}`,
      196,
      291,
      { align: "right" }
    );
  }

  return {
    blob: d.output("blob"),
    filename
  };
}


// INDIVIDUAL COMMISSION PDF

function individualCommissionPdf(id) {
  const ctx = commissionContext();

  const s = ctx.rows.find(x =>
    String(x.sellerId) === String(id)
  );

  if (!s) {
    throw Error("Seller report not found.");
  }

  const out = newPdf(
    `AL HUDU Commission - ${s.sellerName} - ${ctx.month}`,
    ctx.month
  );

  sellerCommissionPage(out, s, ctx);

  return finish(
    out,
    `ALHUDU_Commission_${cleanName(s.sellerName)}_${ctx.month}.pdf`
  );
}


// ALL SELLERS COMMISSION PDF

function allCommissionPdf() {
  const ctx = commissionContext();

  if (!ctx.rows.length) {
    throw Error("No commission records available.");
  }

  const out = newPdf(
    `AL HUDU All Sellers Commission - ${ctx.month}`,
    ctx.month
  );

  heading(
    out,
    "Monthly Commission",
    ctx.saved
      ? "Saved Monthly Report"
      : "Commission Preview"
  );

  cards(out, [
    [
      "Report Month",
      reportMonthLabel(ctx.month)
    ],

    [
      "Store Sales",
      money(ctx.storeTotal)
    ],

    [
      "Commission Rate",
      ctx.rate.toFixed(2) + "%"
    ],

    [
      "Total Commission",
      money(sum(ctx.rows, "commission"))
    ]
  ]);

  section(out, "Seller Commission Summary");

  table(
    out,
    [
      {
        text: "Seller",
        width: 54
      },
      {
        text: "Personal Sales",
        width: 48,
        right: true
      },
      {
        text: "Rate",
        width: 25,
        right: true
      },
      {
        text: "Commission",
        width: 55,
        right: true
      }
    ],

    ctx.rows.map(s => [
      s.sellerName,
      money(s.personalSales),
      num(s.rate).toFixed(2) + "%",
      money(s.commission)
    ]),

    [
      "Total",
      money(sum(ctx.rows, "personalSales")),
      "",
      money(sum(ctx.rows, "commission"))
    ]
  );

  ctx.rows.forEach(s => {
    addPage(out);

    sellerCommissionPage(out, s, ctx);
  });

  return finish(
    out,
    `ALHUDU_All_Sellers_Commission_${ctx.month}.pdf`
  );
}


// SELLER COMPARISON GRAPH

function comparisonChart(out, ranking) {
  if (!ranking.length) {
    note(out, "No seller sales records.");
    return;
  }

  const d = out.pdf;

  const max = Math.max(
    1,
    ...ranking.map(r => num(r.amount))
  );

  section(out, "Seller Comparison");

  ranking.forEach(r => {
    ensure(out, 10);

    font(d, 8, P.text);

    const label = d.splitTextToSize(
      String(r.name),
      48
    )[0];

    d.text(label, 14, out.y + 4);

    d.setFillColor(P.cream);

    d.rect(64, out.y, 84, 5, "F");

    d.setFillColor(P.accent);

    d.rect(
      64,
      out.y,
      84 * Math.max(0, num(r.amount)) / max,
      5,
      "F"
    );

    font(d, 8, P.gold, true);

    d.text(
      money(r.amount),
      196,
      out.y + 4,
      { align: "right" }
    );

    out.y += 9;
  });

  out.y += 3;
}


// MONTHLY SALES PDF

function salesPdf() {
  if (!loaded || monthPending) {
    throw Error("Please wait until data has loaded.");
  }

  const month = selectedMonth();

  const filter = $("historySeller").value;

  const {
    monthRows,
    ranking
  } = getSellerTotals(month);

  const selected = ranking.find(
    s => s.id === filter
  );

  if (filter && !selected) {
    throw Error("Selected seller not found.");
  }

  const out = newPdf(
    `AL HUDU Sales Report - ${month}`,
    month
  );

  if (selected) {
    const rows = getDailyRows(
      selected.id,
      selected.name,
      month
    );

    heading(
      out,
      selected.name,
      "Monthly Sales Report"
    );

    cards(out, [
      [
        "Report Month",
        reportMonthLabel(month)
      ],

      [
        "Personal Sales",
        money(selected.amount)
      ],

      [
        "Recorded Sales Days",
        String(selected.days)
      ],

      [
        "Daily Sales Average",
        money(
          selected.days
            ? selected.amount / selected.days
            : 0
        )
      ]
    ]);

    dailyChart(out, rows);

    dailyTable(out, rows);

  } else {
    heading(
      out,
      "Seller Sales Report",
      "Monthly Sales Overview"
    );

    cards(out, [
      [
        "Report Month",
        reportMonthLabel(month)
      ],

      [
        "Total Seller Sales",
        money(sum(monthRows, "amount"))
      ],

      [
        "Active Sellers",
        String(
          sellers.filter(s => s.active !== false).length
        )
      ],

      [
        "Recorded Sales Days",
        String(monthRows.length)
      ]
    ]);

    dailyChart(
      out,
      monthRows,
      "Total Daily Sales"
    );

    comparisonChart(out, ranking);

    section(out, "Seller Ranking");

    table(
      out,
      [
        {
          text: "Seller",
          width: 87
        },

        {
          text: "Recorded Days",
          width: 35,
          right: true
        },

        {
          text: "Personal Sales",
          width: 60,
          right: true
        }
      ],

      ranking.map(s => [
        s.name,
        String(s.days),
        money(s.amount)
      ]),

      [
        "Total",
        "",
        money(sum(monthRows, "amount"))
      ]
    );

    ranking.forEach(s => {
      addPage(out);

      heading(
        out,
        s.name,
        "Monthly Sales Details"
      );

      cards(out, [
        [
          "Personal Sales",
          money(s.amount)
        ],

        [
          "Recorded Sales Days",
          String(s.days)
        ]
      ]);

      const rows = getDailyRows(
        s.id,
        s.name,
        month
      );

      dailyChart(out, rows);

      dailyTable(out, rows);
    });
  }

  return finish(
    out,
    `ALHUDU_Sales_${selected
      ? cleanName(selected.name)
      : "All_Sellers"}_${month}.pdf`
  );
}


// REAL PDF DOWNLOAD

function pdfStatus(message) {
  $("pdfStatus").textContent = message;
}


function downloadPdf(blob, filename) {
  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");

  a.href = url;
  a.download = filename;
  a.style.display = "none";

  document.body.appendChild(a);

  a.click();

  a.remove();

  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60000);
}


// SHARE ACTUAL PDF FILE

async function exportPdf(factory, action) {
  if (exportBusy) return;

  exportBusy = true;

  try {
    const {
      blob,
      filename
    } = factory();

    if (action === "download") {
      downloadPdf(blob, filename);

      pdfStatus(
        "PDF download requested: " + filename
      );

      return;
    }

    const file = new File(
      [blob],
      filename,
      {
        type: "application/pdf"
      }
    );

    const shareData = {
      files: [file]
    };

    if (
      typeof navigator.share !== "function" ||
      typeof navigator.canShare !== "function" ||
      !navigator.canShare(shareData)
    ) {
      pdfStatus(
        "File sharing unavailable. Download PDF and share from Files."
      );

      alert(
        "This browser does not support PDF file sharing. Use Download PDF, then share the file from Files."
      );

      return;
    }

    await navigator.share(shareData);

    pdfStatus(
      "PDF handed to the system share sheet."
    );

  } catch (e) {
    if (e.name === "AbortError") {
      pdfStatus("Sharing cancelled.");
      return;
    }

    pdfStatus("PDF export was not completed.");

    alert(
      "PDF error: " + e.message +
      "\nIf sharing fails, use Download PDF."
    );

  } finally {
    exportBusy = false;
  }
}


// INDIVIDUAL PDF BUTTONS

$("commissionTable").addEventListener("click", e => {
  const b = e.target.closest(
    "button[data-action]"
  );

  if (!b) return;

  const id = b.dataset.id;

  if (b.dataset.action === "download-commission") {
    exportPdf(
      () => individualCommissionPdf(id),
      "download"
    );
  }

  if (b.dataset.action === "share-commission") {
    exportPdf(
      () => individualCommissionPdf(id),
      "share"
    );
  }
});


// SELLER MANAGEMENT BUTTONS

$("sellerList").addEventListener("click", e => {
  const b = e.target.closest(
    "button[data-action]"
  );

  if (!b) return;

  if (b.dataset.action === "edit-seller") {
    editSeller(b.dataset.id);
  }

  if (b.dataset.action === "toggle-seller") {
    toggleSeller(b.dataset.id);
  }
});


// DAILY SALES BUTTONS

$("dailyHistory").addEventListener("click", e => {
  const b = e.target.closest(
    "button[data-action]"
  );

  if (!b) return;

  if (b.dataset.action === "edit-daily") {
    editDaily(b.dataset.id);
  }

  if (b.dataset.action === "delete-daily") {
    deleteDaily(b.dataset.id);
  }
});


// ALL SELLERS PDF BUTTONS

$("printAllCommission").onclick = () => {
  exportPdf(
    allCommissionPdf,
    "download"
  );
};


$("shareAllCommission").onclick = () => {
  exportPdf(
    allCommissionPdf,
    "share"
  );
};


// SALES REPORT BUTTONS

$("printSellerReport").onclick = () => {
  exportPdf(
    salesPdf,
    "download"
  );
};


$("shareSellerReport").onclick = () => {
  exportPdf(
    salesPdf,
    "share"
  );
};


// MONTH CHANGE

$("reportMonth").onchange = async () => {
  try {
    await loadCommissionReport();

    render();

  } catch (e) {
    alert(
      "Could not load monthly report: " + e.message
    );
  }
};


$("historySeller").onchange = render;


// VIEWER MODE

function applyViewerMode() {
  if (admin()) return;

  [
    "sellerName",
    "dailySeller",
    "dailySalesDate",
    "dailySalesAmount"
  ].forEach(id => {
    $(id).disabled = true;
  });

  [
    "addSeller",
    "saveDailySales",
    "saveCommission"
  ].forEach(id => {
    $(id).style.display = "none";
  });
}


// START APPLICATION

$("reportMonth").value = monthNow();

$("dailySalesDate").value = today();

onAuthStateChanged(auth, async user => {
  if (!user) {
    location.replace("login.html");
    return;
  }

  try {
    await profile(user);

    applyViewerMode();

    await load();

  } catch (e) {
    alert(
      "Seller Management access error: " + e.message
    );
  }
});

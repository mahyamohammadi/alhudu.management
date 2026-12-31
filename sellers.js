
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
  deleteDoc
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

const $ = id => document.getElementById(id);

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
};

const monthNow = () => today().slice(0,7);

const num = v => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const money = v =>
  "AED " + num(v).toLocaleString(undefined,{
    minimumFractionDigits:2,
    maximumFractionDigits:2
  });

const esc = v =>
  String(v ?? "").replace(/[&<>"']/g,c=>({
    "&":"&amp;",
    "<":"&lt;",
    ">":"&gt;",
    '"':"&quot;",
    "'":"&#39;"
  }[c]));

const admin = () => role === "admin";


// ========================================
// COMMISSION RULES
// ========================================

function getCommissionRate(storeSales) {

  if (storeSales >= 900000) {
    return 0.45;
  }

  if (storeSales >= 600000) {
    return 0.40;
  }

  return 0.35;
}


// ========================================
// USER PROFILE
// ========================================

async function profile(user) {

  const s = await getDoc(doc(db,"user",user.uid));

  if (!s.exists()) {
    throw Error("User profile not found");
  }

  role = String(s.data().role || "").toLowerCase();

  if (!["admin","viewer"].includes(role)) {
    throw Error("This account has no access to Seller Management");
  }

  sessionStorage.setItem("alhuduRole",role);
}


// ========================================
// LOAD DATA
// ========================================

async function load() {

  const [a,b,c] = await Promise.all([

    getDocs(collection(db,"staffMembers")),

    getDocs(collection(db,"staffDailySales")),

    getDocs(collection(db,"sales"))

  ]);

  sellers = a.docs.map(x=>({
    id:x.id,
    ...x.data()
  })).sort((x,y)=>
    String(x.name||"").localeCompare(String(y.name||""))
  );

  records = b.docs.map(x=>({
    id:x.id,
    ...x.data()
  })).sort((x,y)=>
    String(y.date||"").localeCompare(String(x.date||""))
  );

  accountingSales = c.docs.map(x=>({
    id:x.id,
    ...x.data()
  }));

  await loadCommissionReport();

  render();
}


// ========================================
// LOAD SAVED MONTHLY COMMISSION
// ========================================

async function loadCommissionReport() {

  const month = $("reportMonth").value || monthNow();

  const snap = await getDoc(
    doc(db,"sellerCommissionReports",month)
  );

  commissionReport = snap.exists()
    ? snap.data()
    : null;
}


// ========================================
// SELLER LIST
// ========================================

function renderSellers() {

  const list = $("sellerList");

  list.innerHTML = sellers.length

    ? sellers.map(s=>`
      <div class="seller-row">
        <div>
          <b>${esc(s.name)}</b>
          ${s.active===false
            ? '<span class="muted">(Inactive)</span>'
            : ''}
        </div>

        ${admin()?`
          <div class="seller-actions">
            <button onclick="window.editSeller('${esc(s.id)}')">Edit</button>

            <button class="secondary"
              onclick="window.toggleSeller('${esc(s.id)}')">
              ${s.active===false?'Activate':'Deactivate'}
            </button>
          </div>
        `:''}
      </div>
    `).join("")

    : '<p class="muted">No sellers added yet.</p>';

  const active = sellers.filter(s=>s.active!==false);

  $("dailySeller").innerHTML =
    '<option value="">Select seller</option>' +
    active.map(s=>`
      <option value="${esc(s.id)}">${esc(s.name)}</option>
    `).join("");

  $("historySeller").innerHTML =
    '<option value="">All Sellers</option>' +
    sellers.map(s=>`
      <option value="${esc(s.id)}">
        ${esc(s.name)}${s.active===false?' (Inactive)':''}
      </option>
    `).join("");
}


// ========================================
// MONTHLY SELLER TOTALS
// ========================================

function getSellerTotals(month) {

  const totals = new Map();

  sellers.forEach(s=>{

    totals.set(s.id,{
      id:s.id,
      name:s.name || "Unknown",
      amount:0,
      days:0,
      active:s.active!==false
    });

  });

  const monthRows = records.filter(r=>
    String(r.date||"").startsWith(month)
  );

  monthRows.forEach(r=>{

    const key = r.sellerId || r.sellerName || "unknown";

    if (!totals.has(key)) {

      totals.set(key,{
        id:key,
        name:r.sellerName || "Unknown",
        amount:0,
        days:0,
        active:false
      });

    }

    const t = totals.get(key);

    t.amount += num(r.amount);
    t.days++;

  });

  return {
    monthRows,
    ranking:[...totals.values()].sort((a,b)=>b.amount-a.amount)
  };
}


// ========================================
// ACCOUNTING SALES TOTAL
// ========================================

function getStoreMonthlySales(month) {

  return accountingSales
    .filter(s=>String(s.date||"").startsWith(month))
    .reduce((sum,s)=>{

      // Use accounting total, with cash + card fallback
      const total = s.total !== undefined && s.total !== null
        ? num(s.total)
        : num(s.cash) + num(s.card);

      return sum + total;

    },0);

}


// ========================================
// BUILD COMMISSION PREVIEW
// ========================================

function buildCommission(month) {

  const storeTotal = getStoreMonthlySales(month);

  const rate = getCommissionRate(storeTotal);

  const {ranking} = getSellerTotals(month);

  return ranking.map(s=>({

    sellerId:s.id,

    sellerName:s.name,

    personalSales:s.amount,

    days:s.days,

    active:s.active,

    rate,

    commission:Number(
      (s.amount * rate / 100).toFixed(2)
    )

  }));

}


// ========================================
// RENDER COMMISSION
// ========================================

function renderCommission() {

  const month = $("reportMonth").value || monthNow();

  const storeTotal = commissionReport
    ? num(commissionReport.storeTotal)
    : getStoreMonthlySales(month);

  const rate = commissionReport
    ? num(commissionReport.rate)
    : getCommissionRate(storeTotal);

  const rows = commissionReport
    ? commissionReport.sellers || []
    : commissionPreview;

  $("commissionStatus").innerHTML = commissionReport

    ? `
      <b>Saved Monthly Report</b><br>
      Month: ${esc(month)}<br>
      Saved: ${esc(commissionReport.savedAt || "-")}<br>
      This is a saved snapshot. It will not change automatically.
    `

    : `
      <b>Preview · Not Saved</b><br>
      Month: ${esc(month)}<br>
      Calculate and save to preserve this month's commission report.
    `;

  $("commissionSummary").innerHTML = `
    <div class="seller-grid">

      <div class="seller-kpi">
        <span>Accounting Store Sales</span>
        <b>${money(storeTotal)}</b>
      </div>

      <div class="seller-kpi">
        <span>Commission Rate</span>
        <b class="commission-rate">${rate.toFixed(2)}%</b>
      </div>

      <div class="seller-kpi">
        <span>Total Seller Commission</span>
        <b>${money(rows.reduce((sum,s)=>sum+num(s.commission),0))}</b>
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
          ${rows.map(s=>`
            <tr>
              <td>
                <b>${esc(s.sellerName)}</b>
                ${s.active===false
                  ? '<br><small class="muted">Inactive</small>'
                  : ''}
              </td>

              <td>${money(s.personalSales)}</td>

              <td>${num(s.rate).toFixed(2)}%</td>

              <td><b>${money(s.commission)}</b></td>

              <td>
                <button
                  onclick="window.printSellerCommission('${esc(s.sellerId)}')">
                  PDF
                </button>
              </td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    `

    : '<p class="muted">No seller records for this month.</p>';

  $("saveCommission").style.display =
    admin() ? "inline-block" : "none";

}


// ========================================
// MAIN RENDER
// ========================================

function render() {

  renderSellers();

  const month = $("reportMonth").value || monthNow();

  const filter = $("historySeller").value || "";

  const {monthRows,ranking} = getSellerTotals(month);

  const total = monthRows.reduce((sum,r)=>sum+num(r.amount),0);

  $("kpiTotal").textContent = money(total);

  $("kpiSellers").textContent =
    sellers.filter(s=>s.active!==false).length;

  $("kpiDays").textContent = monthRows.length;

  $("kpiTop").textContent =
    ranking.length && ranking[0].amount
      ? ranking[0].name
      : "—";

  $("sellerRanking").innerHTML = ranking.length

    ? ranking.map((s,i)=>`
      <div class="seller-row">
        <span>
          <b>${i+1}. ${esc(s.name)}</b>
          ${s.active?'':'<small class="muted">Inactive</small>'}
          <br>
          <small class="muted">${s.days} recorded day(s)</small>
        </span>
        <b>${money(s.amount)}</b>
      </div>
    `).join("")

    : '<p>No sellers yet.</p>';

  const filtered = records.filter(r=>
    String(r.date||"").startsWith(month) &&
    (!filter || r.sellerId===filter)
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
              ${admin()?'<th>Actions</th>':''}
            </tr>
          </thead>

          <tbody>
            ${filtered.map(r=>`
              <tr>
                <td>${esc(r.date)}</td>
                <td>${esc(r.sellerName||"Unknown")}</td>
                <td>${money(r.amount)}</td>

                ${admin()?`
                  <td>
                    <button onclick="window.editDaily('${esc(r.id)}')">Edit</button>
                    <button class="danger" onclick="window.deleteDaily('${esc(r.id)}')">Delete</button>
                  </td>
                `:''}
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `

    : '<p class="muted">No daily records for this filter.</p>';

  // Trend chart
  const dayMap = new Map();

  monthRows.forEach(r=>
    dayMap.set(r.date,(dayMap.get(r.date)||0)+num(r.amount))
  );

  const days = [...dayMap.keys()].sort();

  if (trendChart) trendChart.destroy();

  trendChart = new Chart($("sellerTrend"),{
    type:"line",
    data:{
      labels:days,
      datasets:[{
        label:"Total Seller Sales (AED)",
        data:days.map(d=>dayMap.get(d)),
        borderColor:"#b58a45",
        backgroundColor:"#b58a4522",
        fill:true,
        tension:.3
      }]
    },
    options:{
      responsive:true,
      maintainAspectRatio:false,
      scales:{y:{beginAtZero:true}}
    }
  });

  // Comparison chart
  if (compareChart) compareChart.destroy();

  compareChart = new Chart($("sellerCompare"),{
    type:"bar",
    data:{
      labels:ranking.map(x=>x.name),
      datasets:[{
        label:"Sales (AED)",
        data:ranking.map(x=>x.amount),
        backgroundColor:"#b58a45"
      }]
    },
    options:{
      responsive:true,
      maintainAspectRatio:false,
      plugins:{legend:{display:false}},
      scales:{y:{beginAtZero:true}}
    }
  });

  commissionPreview = buildCommission(month);

  renderCommission();

}


// ========================================
// ADD SELLER
// ========================================

$("addSeller").onclick = async()=>{

  if (!admin()) return alert("Admin access required.");

  const name = $("sellerName").value.trim();

  if (!name) return alert("Enter seller name.");

  if (sellers.some(s=>
    s.active!==false &&
    String(s.name).toLowerCase()===name.toLowerCase()
  )) {
    return alert("Seller already exists.");
  }

  try {

    await addDoc(collection(db,"staffMembers"),{
      name,
      active:true,
      createdAt:new Date().toISOString()
    });

    $("sellerName").value="";

    await load();

  } catch(e) {

    alert("Could not add seller: "+e.message);

  }

};


// ========================================
// EDIT SELLER
// ========================================

window.editSeller = async id=>{

  if (!admin()) return;

  const s = sellers.find(x=>x.id===id);

  if (!s) return;

  const name = prompt("Seller name:",s.name||"");

  if (name===null) return;

  if (!name.trim()) return alert("Name cannot be empty.");

  try {

    await updateDoc(doc(db,"staffMembers",id),{
      name:name.trim(),
      updatedAt:new Date().toISOString()
    });

    await load();

  } catch(e) {

    alert(e.message);

  }

};


// ========================================
// ACTIVATE / DEACTIVATE
// ========================================

window.toggleSeller = async id=>{

  if (!admin()) return;

  const s = sellers.find(x=>x.id===id);

  if (!s) return;

  const active = s.active===false;

  if (!confirm(
    `${active?'Activate':'Deactivate'} ${s.name}? Historical sales will be preserved.`
  )) return;

  try {

    await updateDoc(doc(db,"staffMembers",id),{
      active,
      updatedAt:new Date().toISOString()
    });

    await load();

  } catch(e) {

    alert(e.message);

  }

};


// ========================================
// SAVE DAILY SALES
// ========================================

$("saveDailySales").onclick = async()=>{

  if (!admin()) return alert("Admin access required.");

  const id = $("dailySeller").value;

  const date = $("dailySalesDate").value;

  const raw = $("dailySalesAmount").value;

  const amount = Number(raw);

  const seller = sellers.find(s=>
    s.id===id && s.active!==false
  );

  if (
    !seller ||
    !date ||
    raw==="" ||
    !Number.isFinite(amount) ||
    amount<0
  ) {
    return alert("Select a seller, date and valid amount.");
  }

  try {

    await setDoc(doc(db,"staffDailySales",`${id}_${date}`),{
      sellerId:id,
      sellerName:seller.name,
      date,
      amount,
      updatedAt:new Date().toISOString()
    });

    $("dailySalesAmount").value="";

    await load();

    alert("Daily sales saved.");

  } catch(e) {

    alert("Could not save sales: "+e.message);

  }

};


// ========================================
// EDIT DAILY SALES
// ========================================

window.editDaily = async id=>{

  if (!admin()) return;

  const r = records.find(x=>x.id===id);

  if (!r) return;

  const date = prompt("Sales date (YYYY-MM-DD):",r.date||"");

  if (date===null) return;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return alert("Invalid date format.");
  }

  const val = prompt("Total sales amount (AED):",String(r.amount??0));

  if (val===null) return;

  const amount = Number(val);

  if (!Number.isFinite(amount)||amount<0) {
    return alert("Invalid amount.");
  }

  const newId = `${r.sellerId}_${date}`;

  try {

    if (newId!==id) {
      await deleteDoc(doc(db,"staffDailySales",id));
    }

    const {id:oldId,...data} = r;

    await setDoc(doc(db,"staffDailySales",newId),{
      ...data,
      date,
      amount,
      updatedAt:new Date().toISOString()
    });

    await load();

  } catch(e) {

    alert("Could not edit record: "+e.message);

  }

};


// ========================================
// DELETE DAILY SALES
// ========================================

window.deleteDaily = async id=>{

  if (!admin()) return;

  const r = records.find(x=>x.id===id);

  if (
    !r ||
    !confirm(`Delete ${r.sellerName||"seller"} sales for ${r.date}?`)
  ) return;

  try {

    await deleteDoc(doc(db,"staffDailySales",id));

    await load();

  } catch(e) {

    alert(e.message);

  }

};


// ========================================
// SAVE MONTHLY COMMISSION SNAPSHOT
// ========================================

$("saveCommission").onclick = async()=>{

  if (!admin()) return alert("Admin access required.");

  const month = $("reportMonth").value || monthNow();

  const rows = buildCommission(month);

  const storeTotal = getStoreMonthlySales(month);

  const rate = getCommissionRate(storeTotal);

  const existing = await getDoc(
    doc(db,"sellerCommissionReports",month)
  );

  if (existing.exists()) {

    if (!confirm(
      `A commission report for ${month} already exists. Update the saved snapshot with current sales data?`
    )) return;

  } else {

    if (!confirm(
      `Save commission report for ${month}? This will preserve the current figures as a monthly snapshot.`
    )) return;

  }

  try {

    const now = new Date().toISOString();

    await setDoc(
      doc(db,"sellerCommissionReports",month),
      {
        month,
        storeTotal,
        rate,
        sellers:rows,
        savedAt:now,
        updatedAt:now
      }
    );

    commissionReport = {
      month,
      storeTotal,
      rate,
      sellers:rows,
      savedAt:now,
      updatedAt:now
    };

    render();

    alert("Monthly commission report saved successfully.");

  } catch(e) {

    alert("Could not save commission report: "+e.message);

  }

};


// ========================================
// REFRESH PREVIEW
// ========================================

$("refreshCommission").onclick = async()=>{

  const month = $("reportMonth").value || monthNow();

  commissionPreview = buildCommission(month);

  commissionReport = null;

  await loadCommissionReport();

  render();

};


// ========================================
// PRINT / PDF GENERATOR
// ========================================

function printDocument(title,content) {

  const w = window.open("","_blank");

  if (!w) {
    alert("Please allow pop-ups to print PDF reports.");
    return;
  }

  w.document.open();

  w.document.write(`
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8">
      <title>${esc(title)}</title>

      <style>
        body{
          font-family:Arial,sans-serif;
          padding:35px;
          color:#443a2d;
        }
        .header{
          text-align:center;
          border-bottom:2px solid #c4a16a;
          padding-bottom:18px;
          margin-bottom:25px;
        }
        .header h1{
          color:#876633;
          letter-spacing:3px;
        }
        .header p{
          color:#888;
        }
        .summary{
          background:#faf6ed;
          border:1px solid #e9dcc3;
          padding:15px;
          border-radius:10px;
          margin-bottom:20px;
          line-height:2;
        }
        table{
          width:100%;
          border-collapse:collapse;
          margin-top:20px;
        }
        th,td{
          padding:12px;
          border-bottom:1px solid #e9dcc3;
          text-align:left;
        }
        th{
          background:#faf6ed;
          color:#876633;
        }
        .amount{
          color:#876633;
          font-weight:bold;
        }
        .footer{
          margin-top:45px;
          text-align:center;
          color:#999;
          font-size:12px;
        }
        @media print{
          body{padding:15px}
        }
      </style>
    </head>

    <body>

      <div class="header">
        <h1>AL HUDU</h1>
        <p>Seller Commission Report</p>
      </div>

      ${content}

      <div class="footer">
        AL HUDU · Abu Dhabi - Shamkhah
        <br>
        Generated: ${new Date().toLocaleString()}
      </div>

      <script>
        window.onload=function(){
          setTimeout(function(){
            window.print();
          },500);
        };
      <\/script>

    </body>
    </html>
  `);

  w.document.close();

}


// ========================================
// GET CURRENT DISPLAYED COMMISSION ROWS
// ========================================

function getDisplayedCommissionRows() {

  return commissionReport
    ? commissionReport.sellers || []
    : commissionPreview;

}


// ========================================
// INDIVIDUAL SELLER PDF
// ========================================

window.printSellerCommission = id=>{

  const month = $("reportMonth").value || monthNow();

  const rows = getDisplayedCommissionRows();

  const s = rows.find(x=>x.sellerId===id);

  if (!s) return alert("Seller report not found.");

  const storeTotal = commissionReport
    ? num(commissionReport.storeTotal)
    : getStoreMonthlySales(month);

  const content = `
    <h2>${esc(s.sellerName)}</h2>

    <div class="summary">
      <b>Report Month:</b> ${esc(month)}<br>
      <b>Store Monthly Sales:</b> ${money(storeTotal)}<br>
      <b>Commission Rate:</b> ${num(s.rate).toFixed(2)}%<br>
      <b>Personal Sales:</b> ${money(s.personalSales)}<br>
      <b>Recorded Sales Days:</b> ${num(s.days)}
    </div>

    <h2 class="amount">
      Final Commission: ${money(s.commission)}
    </h2>
  `;

  printDocument(
    `AL HUDU Commission ${s.sellerName} ${month}`,
    content
  );

};


// ========================================
// ALL SELLERS PDF
// ========================================

$("printAllCommission").onclick = ()=>{

  const month = $("reportMonth").value || monthNow();

  const rows = getDisplayedCommissionRows();

  if (!rows.length) {
    return alert("No commission records available.");
  }

  const storeTotal = commissionReport
    ? num(commissionReport.storeTotal)
    : getStoreMonthlySales(month);

  const rate = commissionReport
    ? num(commissionReport.rate)
    : getCommissionRate(storeTotal);

  const grandTotal = rows.reduce(
    (sum,s)=>sum+num(s.commission),
    0
  );

  const content = `

    <div class="summary">
      <b>Month:</b> ${esc(month)}<br>
      <b>Store Monthly Sales:</b> ${money(storeTotal)}<br>
      <b>Commission Rate:</b> ${rate.toFixed(2)}%<br>
      <b>Total Commission:</b> ${money(grandTotal)}
    </div>

    <table>
      <thead>
        <tr>
          <th>Seller</th>
          <th>Personal Sales</th>
          <th>Rate</th>
          <th>Commission</th>
        </tr>
      </thead>

      <tbody>
        ${rows.map(s=>`
          <tr>
            <td>${esc(s.sellerName)}</td>
            <td>${money(s.personalSales)}</td>
            <td>${num(s.rate).toFixed(2)}%</td>
            <td class="amount">${money(s.commission)}</td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;

  printDocument(
    `AL HUDU All Seller Commissions ${month}`,
    content
  );

};


// ========================================
// MONTH CHANGE
// ========================================

$("reportMonth").onchange = async()=>{

  await loadCommissionReport();

  render();

};

$("historySeller").onchange = render;


// ========================================
// PRINT SALES REPORT
// ========================================

$("printSellerReport").onclick = ()=>window.print();


// ========================================
// VIEWER MODE
// ========================================

function applyViewerMode() {

  if (admin()) return;

  [
    "sellerName",
    "dailySeller",
    "dailySalesDate",
    "dailySalesAmount"
  ].forEach(id=>{
    $(id).disabled=true;
  });

  [
    "addSeller",
    "saveDailySales"
  ].forEach(id=>{
    $(id).style.display="none";
  });

}


// ========================================
// START
// ========================================

$("reportMonth").value = monthNow();

$("dailySalesDate").value = today();

$("refreshCommission").onclick = async()=>{

  await loadCommissionReport();

  commissionPreview = buildCommission(
    $("reportMonth").value || monthNow()
  );

  render();

};


onAuthStateChanged(auth,async user=>{

  if (!user) {
    location.replace("login.html");
    return;
  }

  try {

    await profile(user);

    applyViewerMode();

    await load();

  } catch(e) {

    alert("Seller Management access error: "+e.message);

  }

});

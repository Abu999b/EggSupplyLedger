const { MongoClient, ObjectId } = require("mongodb");
const crypto = require("crypto");

const TRAY = 30;
const SECRET = process.env.AUTH_SECRET || "";
let CFG = { price: 0, kmpl: {}, km: {} }; // petrol settings, refreshed on every request
const ROLES = ["admin", "investor", "marketer", "delivery"];

// ---------- db (one cached connection per serverless instance) ----------
async function db() {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is not set");
  if (!SECRET) throw new Error("AUTH_SECRET is not set");
  if (!global._eggDb)
    global._eggDb = new MongoClient(process.env.MONGODB_URI).connect().then(async (c) => {
      const d = c.db(process.env.MONGODB_DB || "eggledger");
      await d.collection("users").createIndex({ username: 1 }, { unique: true });
      await d.collection("tx").createIndex({ at: -1 });
      return d;
    });
  return global._eggDb;
}

// ---------- auth ----------
const hash = (pw) => { const s = crypto.randomBytes(16).toString("hex"); return s + ":" + crypto.scryptSync(pw, s, 32).toString("hex"); };
const verify = (pw, h) => { const [s, k] = String(h).split(":"); return crypto.timingSafeEqual(Buffer.from(k, "hex"), crypto.scryptSync(pw, s, 32)); };
const mac = (b) => crypto.createHmac("sha256", SECRET).update(b).digest("base64url");
const sign = (o) => { const b = Buffer.from(JSON.stringify(o)).toString("base64url"); return b + "." + mac(b); };
const unsign = (t) => {
  const [b, s] = String(t).split(".");
  if (!b || !s || s.length !== mac(b).length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(mac(b)))) return null;
  const o = JSON.parse(Buffer.from(b, "base64url"));
  return o.exp > Date.now() ? o : null;
};

// ---------- helpers ----------
const round2 = (n) => Math.round(n * 100) / 100;
const fail = (m, code = 400) => { const e = new Error(m); e.code = code; throw e; };
const num = (v, n) => { const x = Number(v); if (v === "" || v == null || !isFinite(x)) fail(`${n} must be a number`); return x; };
function parseEggs(str) {
  const s = String(str ?? "").replace(/\s/g, "").toLowerCase();
  if (!s) fail("Quantity is required");
  let total = 0;
  for (const tok of s.split("+")) {
    let m;
    if ((m = tok.match(/^(\d+(?:\.\d+)?)t$/))) total += Number(m[1]) * TRAY;
    else if ((m = tok.match(/^(\d+)$/))) total += Number(m[1]);
    else fail(`Can't read "${tok}". Use 3t, 45 or 7t+3`);
  }
  if (!Number.isInteger(total) || total <= 0) fail("Quantity must be a whole number of eggs above 0");
  return total;
}
const blank = () => ({ delivered: [], eggs: 0, deliveries: 0, marketing: 0, investment: 0, trips: 0 });

// Everything is derived from the entry log, so voiding an entry fixes all totals.
// Delivery cost uses FIFO: the oldest stock lot is used up first.
function summarize(txs) {
  const S = { eggs: 0, trays: 0, company: 0, profit: 0, spent: 0, stockValue: 0, scrap: 0, expenses: 0, petrolInc: 0, salaries: 0, profitPaid: 0, traysSpent: 0, bikes: {}, loans: {}, by: {}, cust: {}, calc: {}, assets: {}, petrol: {} };
  const u = (n) => (S.by[n] ??= blank());
  const cu = (n) => (S.cust[n] ??= { eggs: 0, sold: 0, paid: 0, back: 0, given: 0, profit: 0, deliveries: 0, first: null, last: null });
  const lots = [];
  const pet = (b, id, a) => { const p = (S.petrol[b] ??= { inc: 0, paid: 0, items: [] }); p.inc += a; p.items.push([id, a]); S.petrolInc += a; };
  const take = (n) => { let need = n, cogs = 0; while (need > 0 && lots.length) { const l = lots[0], k = Math.min(l.n, need); cogs += k * l.c; l.n -= k; need -= k; if (l.n <= 0) lots.shift(); } return cogs; };
  const list = txs.filter((t) => !t.void).sort((a, b) => (a.type === "opening" ? 0 : 1) - (b.type === "opening" ? 0 : 1) || new Date(a.at) - new Date(b.at));
  for (const t of list) {
    if (t.type === "opening") {
      S.eggs += t.eggs || 0; S.trays += t.trays || 0; S.company += t.company || 0;
      if (t.eggs) lots.push({ n: t.eggs, c: t.eggCost || 0 });
      for (const [b, n] of Object.entries(t.bikeCounts || {})) S.bikes[b] = (S.bikes[b] || 0) + n;
      if (t.by) {
        const x = u(t.by);
        for (const q of t.delivered || []) { x.delivered.push(q); x.eggs += parseEggs(q); }
        x.marketing += t.marketing || 0; x.investment += t.investment || 0; x.trips += t.trips || 0;
      }
    } else if (t.type === "stockin") {
      S.eggs += t.eggs; S.company -= t.paid || 0; S.spent += t.paid || 0; u(t.by).trips++;
      const sp = round2(((t.km || 0) * 2 * CFG.price) / (CFG.kmpl[t.bike] || 40));
      S.calc[String(t._id)] = { petrol: sp, km: t.km || 0 };
      if (sp && t.bike) pet(t.bike, String(t._id), sp);
      lots.push({ n: t.eggs, c: (t.paid || 0) / t.eggs });
    } else if (t.type === "delivery") {
      const cogs = take(t.eggs);
      const profit = round2(t.soldAt - cogs);
      const km = CFG.km[t.customer] ?? t.km ?? 0, petrol = round2((km * 2 * CFG.price) / (CFG.kmpl[t.bike] || 40));
      S.calc[String(t._id)] = { profit, cogs: round2(cogs), petrol, km };
      S.eggs -= t.eggs; S.profit += profit; S.company += t.soldAt;
      if (petrol) pet(t.bike, String(t._id), petrol);
      S.bikes[t.bike] = (S.bikes[t.bike] || 0) + 1;
      const x = u(t.by); x.delivered.push(t.qty); x.eggs += t.eggs; x.deliveries++;
      const c = cu(t.customer); c.eggs += t.eggs; c.sold += t.soldAt; c.paid += t.received || 0; c.back += t.traysBack || 0; c.given += t.traysGiven ?? t.eggs / TRAY; c.profit += profit; c.deliveries++;
      if (!c.first || t.at < c.first) c.first = t.at;
      c.last = t.at;
    } else if (t.type === "collection") { const c = cu(t.customer); c.paid += t.amount; c.back += t.trays;
    } else if (t.type === "scrap") {
      S.company += t.amount; S.scrap += t.amount;
      if (t.kind === "trays") S.trays -= t.count;
      else if (t.kind === "asset") { S.profit += t.amount - (S.assets[t.item] || 0); delete S.assets[t.item]; }
      else if (t.kind === "eggs") { S.profit += t.amount - take(t.eggs); S.eggs -= t.eggs; }
      else S.profit += t.amount;
    } else if (t.type === "expense") { S.expenses += t.amount; S.company -= t.amount;
    } else if (t.type === "trays") { S.trays += t.count; S.company -= t.paid; S.traysSpent += t.paid;
    } else if (t.type === "salary") { S.company -= t.amount; if (t.kind === "exit") { u(t.by).investment -= t.returned; S.profitPaid += t.profitPaid; } else S.salaries += t.amount;
    } else if (t.type === "asset") { S.company -= t.paid || 0; if (t.value > 0) S.assets[t.name] = t.value; else delete S.assets[t.name];
    } else if (t.type === "petrolpay") { (S.petrol[t.bike] ??= { inc: 0, paid: 0, items: [] }).paid += t.amount; S.company -= t.amount;
    } else if (t.type === "marketing") u(t.by).marketing += t.shops;
    else if (t.type === "investment") { u(t.by).investment += t.amount; S.company += t.amount; }
    else if (t.type === "loan") {
      S.loans[t.lender] = (S.loans[t.lender] || 0) + t.borrowed - t.paid;
      S.company += t.borrowed - t.paid;
    }
  }
  for (const p of Object.values(S.petrol)) {
    let rest = p.paid;
    for (const [id, amt] of p.items) { const ok = rest >= amt - 0.005; if (ok) rest -= amt; S.calc[id].petrolCleared = ok; }
    p.inc = round2(p.inc); p.paid = round2(p.paid); p.pending = round2(p.inc - p.paid); delete p.items;
  }
  S.company = round2(S.company); S.profit = round2(S.profit); S.spent = round2(S.spent);
  S.assetsTotal = round2(Object.values(S.assets).reduce((a, v) => a + v, 0));
  S.expensesTotal = round2(S.expenses + S.petrolInc + S.salaries);
  S.netProfit = round2(S.profit - S.expensesTotal);
  S.stockValue = round2(lots.reduce((a, l) => a + l.n * l.c, 0));
  for (const k of Object.keys(S.loans)) { S.loans[k] = round2(S.loans[k]); if (S.loans[k] <= 0) delete S.loans[k]; }
  return S;
}

// Business sheet: one row per customer
function sheet(S, docs) {
  const now = Date.now();
  return docs.map((c) => {
    const x = S.cust[c._id] || { eggs: 0, sold: 0, paid: 0, back: 0, given: 0, profit: 0, deliveries: 0, first: null, last: null };
    const days = x.first ? Math.max(1, Math.ceil((now - new Date(x.first)) / 864e5)) : 1;
    return { name: c._id, location: c.location || "", avg: round2(x.eggs / TRAY / days),
      km: c.km || 0, trays: round2((c.openTrays || 0) + x.given - x.back), pending: round2((c.openPending || 0) + x.sold - x.paid),
      sales: round2(x.sold), avgPrice: x.eggs ? round2(x.sold / x.eggs) : 0, profit: round2(x.profit), deliveries: x.deliveries, last: x.last };
  });
}

// Hyderabad wholesale (NECC) rate from e2necc.com. Table: one row per day, one column per city.
function parseNecc(html, day) {
  const rows = [...html.matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((m) => [...m[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => c[1].replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim()));
  const hi = rows.findIndex((r) => r.some((c) => /hyderabad/i.test(c)));
  if (hi < 0) fail("Hyderabad column not found on the page");
  const col = rows[hi].findIndex((c) => /hyderabad/i.test(c));
  let pick = null;
  for (const r of rows.slice(hi + 1)) {
    const v = parseFloat(String(r[col] || "").replace(/,/g, ""));
    if (!(v > 0)) continue;
    pick = { day: r[0], v };
    if (parseInt(r[0]) === day) break;
  }
  if (!pick) fail("No Hyderabad rate found on the page");
  return { rate: round2(pick.v > 50 ? pick.v / 100 : pick.v), day: pick.day };
}
async function necc() {
  if (global._necc && Date.now() - global._necc.t < 30 * 60e3) return global._necc.v;
  const r = await fetch("https://e2necc.com/home/eggprice", { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) fail("e2necc.com answered " + r.status);
  const v = parseNecc(await r.text(), new Date(Date.now() + 19800e3).getUTCDate());
  global._necc = { t: Date.now(), v };
  return v;
}

// ---------- handler ----------
async function handler(req, res) {
  const o = req.headers.origin; // mobile apps run from these origins; auth uses a bearer token, not cookies
  if (o === "capacitor://localhost" || o === "https://localhost") {
    res.setHeader("Access-Control-Allow-Origin", o); res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization"); res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  }
  if (req.method === "OPTIONS") return res.status(204).end();
  try {
    const d = await db(), b = req.body || {};
    const users = d.collection("users"), txc = d.collection("tx"), bikes = d.collection("bikes"), customers = d.collection("customers"), settings = d.collection("settings");

    if (b.a === "login") {
      const u = await users.findOne({ username: String(b.username || "").toLowerCase().trim(), active: true });
      if (!u || !verify(String(b.password || ""), u.hash)) fail("Wrong username or password", 401);
      return res.status(200).json({ token: sign({ u: u.username, exp: Date.now() + 12 * 3600e3 }) });
    }

    const tk = unsign((req.headers.authorization || "").slice(7));
    const me = tk && (await users.findOne({ username: tk.u, active: true }));
    if (!me) fail("Please sign in again", 401);
    const [st, bks, cus] = await Promise.all([settings.findOne({ _id: "main" }), bikes.find().toArray(), customers.find().toArray()]);
    CFG = { price: (st || {}).petrolPrice || 0, kmpl: Object.fromEntries(bks.map((x) => [x._id, x.kmpl || 40])), km: Object.fromEntries(cus.map((x) => [x._id, x.km || 0])) };
    const adm = me.roles.includes("admin");
    const has = (r) => adm || me.roles.includes(r);
    const only = (ok) => { if (!ok) fail("You don't have access to this", 403); };
    const exists = async (n) => { if (!(await users.findOne({ username: n, active: true }))) fail("Unknown person"); };
    const ok = () => res.status(200).json({ ok: true });

    switch (b.a) {
      case "summary": {
        const all = await txc.find().sort({ at: -1 }).toArray();
        const S = summarize(all);
        const bikeDocs = await bikes.find().sort({ _id: 1 }).toArray();
        const ann = (t) => { const c = S.calc[String(t._id)]; if (adm) return c ? { ...t, ...c } : t; if (t.type === "delivery" || t.type === "stockin") { const { petrol, km, ...r } = t; return r; } return t; };
        const v = {
          me: { username: me.username, name: me.name, roles: me.roles }, mine: S.by[me.username] || blank(),
          bikes: bikeDocs.map((x) => x._id),
          tx: (adm ? all.slice(0, 300) : all.filter((t) => t.by === me.username).slice(0, 100)).map(ann),
        };
        if (has("investor") || has("delivery")) v.stock = { eggs: S.eggs };
        if (has("delivery")) v.bikeCounts = S.bikes;
        if (has("investor")) {
          const total = Object.values(S.by).reduce((a, x) => a + x.investment, 0);
          v.fin = { company: S.company, profit: S.profit, netProfit: S.netProfit, expenses: S.expensesTotal, assetsTotal: S.assetsTotal, stockValue: S.stockValue, loans: S.loans, invTotal: total, share: total ? round2((v.mine.investment / total) * 100) : 0 };
        }
        if (adm) {
          v.stock = { eggs: S.eggs, trays: S.trays };
          v.bikeCounts = S.bikes;
          v.people = await users.find({}, { projection: { hash: 0 } }).sort({ username: 1 }).toArray();
          v.team = S.by; v.petrol = S.petrol; v.assets = S.assets; v.bikeInfo = bikeDocs.map((x) => ({ name: x._id, kmpl: x.kmpl || 40 }));
          v.settings = (await settings.findOne({ _id: "main" })) || { petrolPrice: 0 };
        }
        const rows = sheet(S, await customers.find().sort({ _id: 1 }).toArray());
        if (has("delivery")) v.customers = rows.map((r) => ({ km: r.km, name: r.name, location: r.location, avg: r.avg, trays: r.trays, pending: r.pending }));
        if (has("investor")) v.details = rows;
        if (v.stock || v.fin) v.notes = {
          trays: rows.filter((r) => r.trays > 0).map((r) => ({ name: r.name, trays: r.trays })),
          amounts: rows.filter((r) => r.pending > 0).map((r) => ({ name: r.name, pending: r.pending })),
        };
        return res.status(200).json(v);
      }

      case "add": {
        const t = b.type, by = adm && b.by ? String(b.by) : me.username;
        if (t === "delivery" || t === "collection") only(has("delivery"));
        else if (t === "marketing") only(has("marketer"));
        else only(adm);
        const doc = { type: t, by, rec: me.username, at: new Date() };
        if (t === "delivery") {
          await exists(by);
          const eggs = parseEggs(b.qty);
          const bk = await bikes.findOne({ _id: b.bike });
          if (!bk) fail("Choose a bike");
          const cu = await customers.findOne({ _id: String(b.customer || "") });
          if (!cu) fail("Choose a customer");
          const price = ((await settings.findOne({ _id: "main" })) || {}).petrolPrice || 0;
          const petrol = round2((cu.km || 0) * 2 * price / (bk.kmpl || 40));
          const received = b.received ? num(b.received, "Amount received") : 0, traysBack = b.traysBack ? num(b.traysBack, "Trays returned") : 0, traysGiven = num(b.traysGiven, "Trays given");
          if (received < 0 || traysBack < 0 || traysGiven < 0) fail("Amounts can't be negative");
          const soldAt = num(b.soldAt, "Sold at");
          if (soldAt <= 0) fail("Sold at must be above 0");
          if (summarize(await txc.find().toArray()).eggs < eggs) fail("Not enough eggs in stock");
          Object.assign(doc, { customer: b.customer, received, traysBack, traysGiven, qty: String(b.qty).replace(/\s/g, ""), eggs, bike: b.bike, soldAt, price: Math.round((soldAt / eggs) * 1000) / 1000, petrol, km: cu.km || 0 });
        } else if (t === "marketing") {
          await exists(by);
          const shops = Math.floor(num(b.shops, "No. of shops"));
          if (shops < 1) fail("Shops must be at least 1");
          Object.assign(doc, { shops, area: String(b.area || "").trim(), bike: b.bike || "" });
        } else if (t === "investment") {
          await exists(by);
          const amount = num(b.amount, "Amount");
          if (amount <= 0) fail("Amount must be above 0");
          doc.amount = amount;
        } else if (t === "loan") {
          const lender = String(b.lender || "").trim();
          const paid = b.paid ? num(b.paid, "Amount paid") : 0, borrowed = b.borrowed ? num(b.borrowed, "Amount borrowed") : 0;
          if (!lender || (paid <= 0 && borrowed <= 0)) fail("Enter a lender and an amount paid or borrowed");
          Object.assign(doc, { lender, paid, borrowed, by: lender });
        } else if (t === "stockin") {
          await exists(by);
          const eggs = parseEggs(b.qty), paid = num(b.paid, "Amount paid"), km = num(b.km, "Shop distance (km)"), dealer = String(b.dealer || "").trim();
          if (paid <= 0) fail("Amount paid must be above 0");
          if (!dealer) fail("Dealer name is required");
          if (km <= 0) fail("Shop distance must be above 0 km");
          if (!(await bikes.findOne({ _id: b.bike }))) fail("Choose the bike used");
          Object.assign(doc, { dealer, km, bike: b.bike, eggs, qty: String(b.qty).replace(/\s/g, ""), paid, cost: Math.round((paid / eggs) * 1000) / 1000 });
        } else if (t === "collection") {
          if (!(await customers.findOne({ _id: String(b.customer || "") }))) fail("Choose a customer");
          const amount = b.amount ? num(b.amount, "Amount") : 0, trays = b.trays ? num(b.trays, "Trays") : 0;
          if (amount < 0 || trays < 0 || (amount <= 0 && trays <= 0)) fail("Enter an amount received or trays returned");
          Object.assign(doc, { customer: b.customer, amount, trays, by: me.username });
        } else if (t === "scrap") {
          const kind = b.kind, amount = num(b.amount, "Scrap amount");
          if (amount < 0) fail("Amount can't be negative");
          const S = summarize(await txc.find().toArray());
          if (kind === "asset") {
            if (!Object.hasOwn(S.assets, b.item)) fail("Choose an asset");
            Object.assign(doc, { kind, item: b.item, amount });
          } else if (kind === "trays") {
            const count = num(b.count, "Trays");
            if (count <= 0 || count > S.trays) fail("You don't have that many trays");
            Object.assign(doc, { kind, count, amount });
          } else if (kind === "eggs") {
            const eggs = parseEggs(b.qty);
            if (eggs > S.eggs) fail("Not enough eggs in stock");
            Object.assign(doc, { kind, eggs, qty: String(b.qty).replace(/\s/g, ""), amount });
          } else if (kind === "other") {
            const label = String(b.label || "").trim();
            if (!label) fail("Enter what was sold");
            Object.assign(doc, { kind, label, amount });
          } else fail("Unknown scrap type");
        } else if (t === "expense") {
          const label = String(b.label || "").trim(), amount = num(b.amount, "Amount");
          if (!label || amount <= 0) fail("Enter what it was for and an amount above 0");
          Object.assign(doc, { label, amount });
        } else if (t === "trays") {
          const count = num(b.count, "Trays bought"), paid = num(b.paid, "Amount paid");
          if (count <= 0 || paid < 0) fail("Enter the trays bought and the amount paid");
          Object.assign(doc, { count, paid });
        } else if (t === "salary") {
          const kind = b.kind, who = String(b.who || "");
          if (!["delivery", "marketer", "rent", "exit", "other"].includes(kind)) fail("Unknown payment type");
          let label = String(b.label || "").trim(), amount, extra = {};
          if (["delivery", "marketer", "exit"].includes(kind)) await exists(who);
          if (kind === "exit") {
            const returned = num(b.returned, "Investment returned"), profitPaid = b.profitPaid ? num(b.profitPaid, "Profit paid") : 0;
            if (returned < 0 || profitPaid < 0 || returned + profitPaid <= 0) fail("Enter the investment returned and profit paid");
            amount = returned + profitPaid; extra = { returned, profitPaid }; label = "Investor exit";
          } else {
            amount = num(b.amount, "Amount");
            if (amount <= 0) fail("Amount must be above 0");
            if (kind === "delivery") label = "Delivery salary"; else if (kind === "marketer") label = "Marketer salary";
            else if (!label) fail("Enter a name for this payment");
          }
          Object.assign(doc, { kind, label, amount, by: ["delivery", "marketer", "exit"].includes(kind) ? who : "", ...extra });
        } else if (t === "asset") {
          const name = String(b.name || "").trim(), value = num(b.value, "Value"), paid = b.paid ? num(b.paid, "Amount paid") : 0;
          if (!name || value < 0 || paid < 0) fail("Enter the asset name and its value");
          Object.assign(doc, { name, value, paid });
        } else if (t === "petrolpay") {
          const amount = num(b.amount, "Amount"), pend = (summarize(await txc.find().toArray()).petrol[b.bike] || {}).pending || 0;
          if (amount <= 0 || amount > pend + 0.01) fail("Amount must be above 0 and not more than the pending petrol");
          Object.assign(doc, { bike: b.bike, amount });
        } else fail("Unknown entry type");
        await txc.insertOne(doc);
        return ok();
      }

      case "void": {
        only(adm);
        const t = await txc.findOne({ _id: new ObjectId(String(b.id)) });
        if (!t || t.type === "opening") fail("This entry can't be changed");
        await txc.updateOne({ _id: t._id }, { $set: { void: !t.void } });
        return ok();
      }

      case "userAdd": {
        only(adm);
        const username = String(b.username || "").toLowerCase().trim();
        if (!/^[a-z0-9_.-]{3,30}$/.test(username)) fail("Username: 3-30 letters, numbers, . _ -");
        if (String(b.password || "").length < 8) fail("Password needs at least 8 characters");
        const roles = [].concat(b.roles || []).filter((r) => ROLES.includes(r));
        if (!roles.length) fail("Pick at least one role");
        try { await users.insertOne({ username, name: String(b.name || username).trim(), roles, hash: hash(b.password), active: true, created: new Date() }); }
        catch { fail("That username is taken"); }
        return ok();
      }
      case "userUpdate": {
        only(adm);
        const set = {};
        if (b.password) { if (b.password.length < 8) fail("Password needs at least 8 characters"); set.hash = hash(b.password); }
        if (typeof b.active === "boolean") { if (b.username === me.username) fail("You can't deactivate yourself"); set.active = b.active; }
        if (Array.isArray(b.roles)) set.roles = b.roles.filter((r) => ROLES.includes(r));
        await users.updateOne({ username: b.username }, { $set: set });
        return ok();
      }
      case "userRemove": {
        only(adm);
        if (b.username === me.username) fail("You can't remove yourself");
        await users.deleteOne({ username: b.username });
        return ok();
      }
      case "bikeAdd": {
        only(adm);
        const n = String(b.name || "").trim();
        if (!n) fail("Bike name is required");
        try { await bikes.insertOne({ _id: n, kmpl: b.kmpl ? num(b.kmpl, "Mileage") : 40 }); } catch { fail("That bike already exists"); }
        return ok();
      }
      case "bikeRemove": { only(adm); await bikes.deleteOne({ _id: b.name }); return ok(); }
      case "bikeSet": { only(adm); const k = num(b.kmpl, "Mileage"); if (k <= 0) fail("Mileage must be above 0"); await bikes.updateOne({ _id: b.name }, { $set: { kmpl: k } }); return ok(); }
      case "settings": { only(adm); const p = num(b.petrolPrice, "Petrol price"); if (p < 0) fail("Petrol price can't be negative"); await settings.updateOne({ _id: "main" }, { $set: { petrolPrice: p } }, { upsert: true }); return ok(); }
      case "rate": only(has("investor")); return res.status(200).json(await necc());
      case "custAdd": {
        only(adm);
        const n = String(b.name || "").trim(), km = num(b.km, "Distance (km)"), loc = String(b.location || "").trim();
        if (!n) fail("Customer name is required");
        if (km <= 0) fail("Distance from godown must be above 0 km");
        if (loc && !/^https?:\/\//i.test(loc)) fail("Location must be a link starting with http:// or https://");
        const openTrays = b.openTrays ? num(b.openTrays, "Trays with them") : 0, openPending = b.openPending ? num(b.openPending, "Pending amount") : 0;
        try { await customers.insertOne({ _id: n, km, location: loc, openTrays, openPending, created: new Date() }); } catch { fail("That customer already exists"); }
        return ok();
      }
      case "custKm": { only(adm); const k = num(b.km, "Distance (km)"); if (k <= 0) fail("Distance must be above 0"); await customers.updateOne({ _id: b.name }, { $set: { km: k } }); return ok(); }
      case "custRemove": { only(adm); await customers.deleteOne({ _id: b.name }); return ok(); }
      default: fail("Unknown request");
    }
  } catch (e) {
    return res.status(e.code || 400).json({ error: e.message });
  }
}
module.exports = handler;
Object.assign(module.exports, { db, hash, summarize, parseNecc, setCfg: (c) => { CFG = c; } });

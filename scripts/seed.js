// Run once: npm run seed  (creates admin, your two team members, bikes and your opening balances)
const api = require("../api/index.js");
(async () => {
  const d = await api.db();
  if (await d.collection("tx").findOne({ type: "opening" })) { console.log("Already seeded."); process.exit(0); }
  const ap = process.env.ADMIN_PASSWORD, sp = process.env.SEED_PASSWORD;
  if (!ap || !sp) throw new Error("Set ADMIN_PASSWORD and SEED_PASSWORD in .env");
  const mk = (username, name, roles, pw) => ({ username, name, roles, hash: api.hash(pw), active: true, created: new Date() });
  await d.collection("users").insertMany([
    mk("admin", "Admin", ["admin"], ap),
    mk("abubakar", "Abubakar", ["delivery", "marketer", "investor"], sp),
    mk("abdurrahman", "Abdurrahman", ["delivery", "marketer", "investor"], sp),
  ]);
  await d.collection("bikes").insertMany([{ _id: "Abubakar bike", kmpl: 40 }, { _id: "Abdurrahman bike", kmpl: 40 }]);
  await d.collection("customers").insertOne({ _id: "Gani Food", km: 5, location: "", openTrays: 0, openPending: 0, created: new Date() });
  const at = new Date();
  await d.collection("tx").insertMany([
    { type: "opening", rec: "seed", at, eggs: 7 * 30 + 3, eggCost: 5.6, trays: 16, company: 1614.2, bikeCounts: { "Abubakar bike": 4, "Abdurrahman bike": 0 } },
    { type: "opening", rec: "seed", at, by: "abubakar", delivered: "45+10t+15+2t+15+10+5t+3t+3t+3t".split("+"), marketing: 18, investment: 2980, trips: 4 },
    { type: "opening", rec: "seed", at, by: "abdurrahman", delivered: "45+15+2t+15+5t".split("+"), marketing: 6, investment: 250, trips: 2 },
  ]);
  console.log("Seeded. Sign in as admin, then change passwords under People.");
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });

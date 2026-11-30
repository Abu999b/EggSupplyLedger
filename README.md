# Egg Ledger v2

Role-based egg stock and delivery tracker. Node serverless API + plain HTML front end + MongoDB Atlas. Free to host on Vercel.

## Mobile apps
See `mobile/README.md` for Android and iOS builds and store publishing.

## Roles
| Role | Can see | Can do |
|---|---|---|
| admin | everything | add/remove people and bikes, add investments, loans, stock-in, void any entry |
| delivery | stock, own deliveries, bike counts | add own deliveries |
| marketer | own marketing points | add own marketing trips |
| investor | company amount, profit, loans, own investment and share | view only |

A person can hold several roles (Abubakar is delivery + marketer + investor).

## Run locally
1. Install Node 20+. Create a free cluster at mongodb.com/atlas (user + password, network access `0.0.0.0/0`) and copy the connection string.
2. `npm install`
3. Copy `.env.example` to `.env` and fill it in. Make `AUTH_SECRET` long and random (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
4. `npm run seed` (once). Creates `admin`, `abubakar`, `abdurrahman`, two bikes and your opening balances.
5. `npm start`, open http://localhost:3000. Sign in as `admin`.

## Deploy (Vercel, free)
1. Push this folder to a GitHub repo (`.env` is git-ignored).
2. vercel.com → Add New Project → import the repo. Leave build settings empty.
3. Add environment variables: `MONGODB_URI`, `AUTH_SECRET`.
4. Deploy. Run `npm run seed` once from your own computer (it uses the same `MONGODB_URI`).
5. Sign in, then change every password under People.

## Expenses, assets and petrol
- **Misc expenses, Trays bought, Salaries (delivery, marketer, godown rent or any new payment name, investor exit), Other assets, Petrol** are admin pages. Each one changes company amount as described on its page.
- **Petrol:** each delivery gets a petrol cost = customer distance x 2 (round trip) x petrol price / bike mileage. It stays *pending* until you press Clear on the Petrol page; only then does company amount go down. Set the petrol price on the Petrol page and the mileage on the Bikes page.
- **Net profit** = gross profit minus misc expenses, petrol and salaries (investor exits and trays/asset purchases are not counted as expenses).
- Admin adds customers (with distance in km); delivery boys can only pick existing ones.

## Scrap
The Scrap page sells assets, trays, broken eggs or other items. The amount received is added to company amount. Assets and trays leave their totals. Profit changes by scrap amount minus book value for assets and minus cost for eggs; trays have no cost tracked, so they do not change profit.

## Business sheet
The Business sheet page lists each customer with a map link, average trays per day, trays still with them and pending amount. A delivery records the amount received and trays returned; the rest stays pending until you save a collection. Notes next to Trays and Company amount on the dashboard list who owes what.

## How the numbers work
Every action is stored as an entry; stock, company amount, profit, bike counts, points and loans are calculated from entries, so **Void** on the History page undoes a mistake everywhere.
- **Stock in:** eggs bought and amount paid are entered. Stock goes up, company amount goes down by the amount paid, and the batch gets a cost per egg.
- **Delivery:** quantity and sold-at amount are entered. Price per egg = sold-at / eggs. Profit = sold-at minus the cost of the eggs used, taking the oldest stock first (FIFO). Company amount goes up by the sold-at amount.
- The opening stock (7t+3) is costed at 5.6 per egg (`eggCost` on the opening entry in the `tx` collection; edit it in Atlas if wrong).
- **Customer details** (admin, investors): sales, price per egg, profit and pending per customer, plus today's Hyderabad NECC rate read from e2necc.com (cached 30 minutes).

## Optimization suggestions
- Totals are recalculated from all entries on each request. Fine for thousands of entries. Beyond that, store a monthly snapshot entry and sum only entries after it, or use a MongoDB aggregation.
- Add a login rate limit (for example Upstash Redis free tier) and a longer password rule before sharing the link widely.
- Atlas free tier pauses after inactivity, so the first request can be slow. A free uptime monitor pinging the site every few days avoids it.
- Add customers as their own list for autocomplete and per-customer sales reports.
- Add CSV export, daily WhatsApp or email summaries, and low-stock alerts.
- Keep tray (empty crate) counts as entries too, if you want trays to track automatically.

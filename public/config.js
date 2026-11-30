// Before building the mobile apps, set API_URL to your deployed website (no trailing slash).
// The website itself keeps using its own address, so nothing else needs changing.
window.API_URL = "https://egg-supply-ledger.vercel.app";
window.API_BASE = (location.protocol === "capacitor:" || location.origin === "https://localhost") ? window.API_URL : "";

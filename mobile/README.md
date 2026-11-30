# Egg Ledger mobile apps (Android + iOS)

The apps are the same screens as the website, packaged with Capacitor. They talk to your deployed Vercel API, which talks to MongoDB. Every phone, tablet and browser therefore sees the same live data. The apps never connect to MongoDB directly (that would expose your database password).

## 0. Quick option first: install the website as an app (free, today)
Open your Vercel link on a phone. Android Chrome: menu > Install app. iPhone Safari: Share > Add to Home Screen. You get an icon and full-screen app on every device with no store.

## 1. One-time setup
1. Deploy the website to Vercel first (see the main README). Redeploy after pulling this update.
2. Edit `public/config.js`: set `API_URL` to your Vercel address (https://yourname.vercel.app). Commit and redeploy so the website and apps stay in step.
3. Edit `mobile/capacitor.config.json`: change `appId` to something unique like `com.yourbusiness.eggledger`. It cannot be changed after you publish.
4. Edit `public/privacy.html` (business name and email). The stores need its public address: https://yourname.vercel.app/privacy.html
5. Install Node 20+, then:
```
cd mobile
npm install
npm run assets        # makes icons and splash screens from resources/icon.png and splash.png
npx cap add android
npx cap add ios       # needs a Mac; skip on Windows
npx cap sync
```
Run `npx cap sync` again every time you change anything in `public/`.

## 2. Google Play (Android, works on Windows)
1. Create a Play Console developer account (one-time fee, about 25 USD) and verify your identity.
2. Install Android Studio. Run `npm run android`. Wait for Gradle to finish.
3. Build > Generate Signed App Bundle > Android App Bundle. Create a keystore and **back it up safely with its passwords**. Losing it blocks future updates.
4. Play Console > Create app. Fill: app name, category Business, privacy policy URL, Data safety form (you collect name, username, user IDs and business records; data is encrypted in transit; users can request deletion), content rating, target audience (adults), and a test login for reviewers under App access.
5. Upload the .aab to **Internal testing** first and install it on your own phones. Then Closed testing, then Production.
6. Note: personal developer accounts created recently must run a closed test with about 12 testers for 14 days before Production is allowed. Check the current rule in Play Console. A business (organization) account avoids this.

## 3. Apple App Store (needs a Mac)
1. Join the Apple Developer Program (about 99 USD/year). Use a Mac with Xcode. No Mac: use a cloud build service such as Codemagic, or rent a cloud Mac.
2. `npm run ios`. In Xcode select the App target > Signing & Capabilities: choose your team and set the bundle ID to your `appId`.
3. Product > Archive > Distribute App > App Store Connect > Upload.
4. In App Store Connect create the app. Fill: description, keywords, screenshots (6.9" and 6.5" iPhone; iPad only if you support it), privacy policy URL, App Privacy answers (name, user ID, other business data, not used for tracking), and **review notes with a demo login for each role**.
5. Use **TestFlight** to test with your team first, then Submit for Review.
6. Review risk: Apple rejects apps that feel like a plain website (guideline 4.2) and may ask about account deletion (5.1.1). This app is a real tool with login, forms and data, and admin removes accounts. Say in review notes that it is a private business operations app with admin-created accounts. If you only need it for your own team, use **Unlisted App Distribution** (request form on Apple's site) or Custom Apps through Apple Business Manager, which avoid public listing.

## 4. Updating later
Change code, run `npx cap sync`, bump the version (Android: `versionCode` and `versionName` in android/app/build.gradle; iOS: Version and Build in Xcode), build, upload. Changes to the API or database need only a Vercel redeploy, and every installed app gets them straight away. Only screen changes (public/ files) need a new store release.

## 5. Multiple devices
- Everything is stored on the server. The app refreshes whenever you return to it.
- Entries are append-only, so two phones saving at once never overwrite each other. A delivery is rejected if another phone just used the stock.
- Sessions last 12 hours, then ask for the password again. Remove a person's access instantly with Deactivate on the People page.

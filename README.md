# PlayWallPoint

Official Rewards & Offerwall Website powered by **GaintWall**, **Netlify Functions**, and **Firebase Realtime Database**.

## 1. Netlify Environment Variables Setup
In **Netlify Dashboard → Site Configuration → Environment Variables**, add:

| Variable | Value |
| --- | --- |
| `GAINTWALL_POSTBACK_SECRET` | `939491b04912110998a298ebb0472c70` |
| `GAINTWALL_PLACEMENT_ID` | `7f030b44dd856f4d874d691d38222eca` |
| `GAINTWALL_API_KEY` | *(Your GaintWall Placement API Key)* |
| `GAINTWALL_OFFERS_ENDPOINT` | *(Your GaintWall API Offers JSON URL, if using API placement)* |
| `FIREBASE_DATABASE_URL` | `https://playwallpoint-default-rtdb.firebaseio.com` |
| `FIREBASE_WEB_API_KEY` | *(Your Firebase Web API Key)* |
| `FIREBASE_SERVICE_ACCOUNT` | *(Full JSON content from Firebase Console → Project Settings → Service Accounts → Generate new private key)* |
| `ADMIN_EMAILS` | *(Comma-separated admin email addresses)* |

## 2. Firebase Setup
1. **Authentication**: Enable **Google** & **Email/Password**, and add `playwallpoint.netlify.app` under **Authorized domains**.
2. **Realtime Database Rules**: Publish `database.rules.json` so users cannot self-edit their Gems balance.
3. **First Admin**: Set `/admins/<YOUR_FIREBASE_UID>: true` in Firebase RTDB to access `/admin.html`.

## 3. GaintWall Postback URL
```text
https://playwallpoint.netlify.app/.netlify/functions/postback?user_id={user_id}&offer_id={offer_id}&offer_name={offer_name}&payout={payout}&reward={reward}&transaction_id={transaction_id}&status={status}&ip={ip}&country={country}&aff_sub={aff_sub}&aff_sub2={aff_sub2}&hash={hash}
```

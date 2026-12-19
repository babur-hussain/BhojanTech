# Cashier Quick Guide — Loyalty, Offers & Wallet POS

**DRAFT: requires legal review**

## At Every Bill
1. **Ask politely for the guest's 10-digit mobile number** (required for loyalty lookup, earning points, vouchers, or wallet payments).
2. **Wait for the server billing preview** to calculate discounts and GST automatically — never compute loyalty or tier discounts by hand.
3. **Rule of One Offer:** A single bill accepts **either** one Coupon **or** one Reward Voucher (applying one replaces the other). Points and Tier discounts follow restaurant settings.

## Points Redemption & OTP
- Enter points up to the displayed **MAX** limit.
- If the guest redeems above the store's **OTP threshold**, click **Send OTP** and enter the 6-digit code shared by the guest.

## Wallet Split Payments & Counter Top-Ups
- Guests can pay fully or partially using their **Store Wallet** plus Cash / UPI / Card (`SPLIT`).
- Counter top-up (`WALLET_TOPUP` permission): collect Cash, UPI (`transactionRef` required), or Card (`transactionRef` required), verify the receipt, and share/print confirmation.

## Gift Cards & Consent
- **Gift Card Issue:** The plaintext code is shown **ONCE**. Share/print it for the buyer immediately; leaving the screen clears it from memory.
- **New Guest Consent:** Leave both WhatsApp/SMS boxes **unticked by default**. Ask the guest which updates they want before ticking, and read out the short counter notice.
- **Offline Rule:** Loyalty redemptions, coupons, vouchers, wallet payments, top-ups, and gift cards require an active network connection — do not complete loyalty/wallet bills offline.

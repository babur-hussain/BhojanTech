# मालिक त्वरित गाइड — लॉयल्टी, नियंत्रण और इनसाइट्स

**DRAFT: requires legal review**

## दैनिक सुबह की जाँच (5–10 मिनट)
1. **Loyalty -> Readiness** (`GET /ops/readiness`) खोलें और सुनिश्चित करें कि कोई लाल **FAIL** चेतावनी नहीं है (रात के क्रॉन जॉब, Redis और Mongo सही चले हैं)।
2. **Open Incidents** देखें (जैसे Razorpay रिफंड/डिस्प्यूट, `GIFTCARD_REVEAL_FAILED` री-इश्यू अनुरोध, या वॉलेट मिलान अलर्ट)।
3. कल की **Wallet Counter Daily Report** का मिलान नकद दराज और UPI/कार्ड बैच रसीदों से करें।

## नियंत्रण और इनसाइट्स
- **निवारक नियंत्रण:** बड़े रिडेम्पशन सुरक्षित रखने के लिए `redemptionOtpThresholdPoints`, `maxPointsRedeemedPerCustomerPerDay` और `walletSpendOtpThresholdINR` सेट करें।
- **इनसाइट्स (`ANALYTICS_VIEW`):** Overview KPIs, Cohort रिटेंशन, RFM सेगमेंट, ऑफ़र ROI (ध्यान दें: attributed revenue सहसंबंध दर्शाता है, जब तक होल्डआउट न हो कारण-प्रभाव नहीं) और स्टाफ तुलना देखें।
- **एक्सपोर्ट और डेटा हटाना (DPDP):** कच्चा CSV एक्सपोर्ट (`ANALYTICS_EXPORT`) और ग्राहक डेटा अनामकरण (`OWNER` केवल) ऑडिट लॉग में दर्ज होते हैं; GST टैक्स चालान सुरक्षित रहते हैं।
- **वैकल्पिक AI सारांश:** डिफ़ॉल्ट रूप से बंद है; केवल आपकी स्पष्ट सहमति के बाद और बिना किसी ग्राहक PII के केवल समग्र आंकड़ों पर चलता है।

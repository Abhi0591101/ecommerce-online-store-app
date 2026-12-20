# Japto Admin Panel — Design Reference

यह फ़ाइल Admin panel की मौजूदा design, look और responsive व्यवहार का reference है। Seller, Franchise, Customer और Rider panels पर यही look लगानी हो तो इसी फ़ाइल को आधार मानें।

Source of truth:

- `client/src/admin-panel.css`
- `client/src/pages/AdminPanel.jsx`
- `client/src/components/image-upload-tile.css`
- `client/src/components/MobileInput.jsx`

Admin panel URL route नहीं है। Login के बाद panel view खुलता है। दूसरे panels पर design लगाते समय उनका अपना login, tabs और business logic वैसा ही रखें। सिर्फ look, layout, spacing, fields, tables, buttons, toast और responsive व्यवहार बदलें।

Fees, commission, earning calculation, inventory, checkout, Razorpay signature/webhook, और approved policies इस design काम में नहीं बदलनी हैं।

---

## 1. Design लक्ष्य

Admin panel का look सादा और खुला है।

- Page background हल्का नीला-स्लेटी है। सफेद कार्ड, गोल कोने और भारी shadow वाले popup-style फॉर्म नहीं हैं।
- Content सीधे page पर बैठता है। Form के चारों ओर अलग सफेद बॉक्स नहीं है।
- Text normal visibility वाला है। Body text पर भारी bold नहीं है।
- Lines के बीच जगह साफ है। Text congested नहीं होना चाहिए।
- Fields, tables, previews और page cards के border सीधे कोने वाले हैं।
- Buttons का radius Look & feel से आता है। Default `8px` है।
- Light और Dark दोनों थीम में text पढ़ने लायक रहना चाहिए। Dark थीम में सफेद background पर सफेद text नहीं आना चाहिए।

---

## 2. रंग और tokens

ये values `.admin-shell` पर CSS variables हैं।

### Light

| Token | Value | इस्तेमाल |
|---|---|---|
| `--admin-bg` | `#f3f5fb` | Page background |
| `--admin-surface` | `#ffffff` | Table, topbar |
| `--admin-surface-2` | `#f8fafc` | Table header |
| `--admin-text` | `#0f172a` | मुख्य text |
| `--admin-muted` | `#64748b` | छोटा / सहायक text |
| `--admin-line` | `#e2e8f0` | Border |
| `--admin-accent` | saved color, default `#6d4aff` | Active menu, primary button, focus |
| `--admin-accent-soft` | `#eef2ff` | Table row hover |
| `--admin-sidebar` | `#0f172a` | Sidebar |
| `--admin-sidebar-text` | `#e2e8f0` | Sidebar text |
| `--admin-sidebar-muted` | `#94a3b8` | Sidebar sub text |

CSS file में accent fallback `#4f46e5` लिखा है। Admin panel चलते समय saved accent `#6d4aff` लगता है। दूसरे panels पर भी यही saved accent इस्तेमाल करें, जब तक Look & feel से रंग न बदला जाए।

### Dark (`.admin-shell.admin-dark`)

| Token | Value |
|---|---|
| `--admin-bg` | `#0b1220` |
| `--admin-surface` | `#111827` |
| `--admin-surface-2` | `#0f172a` |
| `--admin-text` | `#f8fafc` |
| `--admin-muted` | `#94a3b8` |
| `--admin-line` | `#1f2a3d` |
| `--admin-accent` | `#818cf8` जब तक saved accent अलग न हो |
| `--admin-accent-soft` | `#1e1b4b` |
| `--admin-sidebar` | `#070b14` |

Dark थीम में input, select, textarea और dropdown का background पारदर्शी या panel surface हो। Text हल्का रहे। Button और dropdown पर सफेद background + सफेद text न आए।

---

## 3. Layout

```text
.admin-shell
  sidebar 272px, collapsed 84px
  main
    sticky topbar
    .admin-content padding 16px
```

- Shell: `min-height: 100vh`, background `--admin-bg`, text `--admin-text`.
- Sidebar हमेशा गहरा है, light थीम में भी।
- Sidebar brand में logo `40x40` है।
- Menu group खुलता और बंद होता है। Active item accent background और सफेद text लेता है।
- Topbar sticky है, नीचे `1px` line, हल्का blur। Title `calc(var(--admin-font) + 6px)`, weight `600`.
- Topbar के दाईं ओर theme, Storefront जैसा बाहर जाने वाला बटन, Refresh, Logout।
- Content padding `16px`. Mobile पर `12px`.

दूसरे panels पर भी यही ढांचा रखें: बाईं ओर menu, ऊपर title और actions, नीचे page content।

---

## 4. Responsive

| चौड़ाई | व्यवहार |
|---|---|
| `> 1100px` | Dashboard cards 4 columns |
| `<= 1100px` | Dashboard cards 2 columns, hero ऊपर-नीचे |
| `<= 1023px` | Sidebar छिप जाता है। Menu बटन से drawer खुलता है। Drawer चौड़ाई `min(86vw, 300px)`. पीछे गहरा backdrop। Collapse icon छिपता है। |
| `<= 900px` | Commission जैसे  stats/form 2 columns |
| `<= 640px` | Content padding `12px`. Dashboard 1 column. Filter fields पूरी चौड़ाई। Banner upload और preview ऊपर-नीचे। छोटे topbar actions छिप सकते हैं। |
| `>= 640px` | Detail grid 2 columns |
| `>= 1024px` | Detail grid 3 columns |

नियम:

- Tables छोटी स्क्रीन पर कटें नहीं। Wrapper में horizontal scroll रहे।
- Form fields mobile पर एक column में आएँ।
- Buttons एक row में न समाएँ तो wrap हों। All products जैसे page पर सारे बटन एक ही पंक्ति में ठूँसने की ज़रूरत नहीं।
- Sidebar mobile पर overlay है, content को धकेलता नहीं।

---

## 5. Typography

- Base font: Small `13px`, Medium `14px`, Large `16px`. Default Medium.
- Shell line-height `1.6`. Content text line-height `1.65`.
- Body, label, table cell, nav: normal weight। Admin CSS कई जगह `font-weight: 400 !important` लगाता है।
- Page title topbar में `600` रह सकता है।
- भारी `font-black` / `font-extrabold` वाला congested look नहीं चाहिए।
- दो lines के बीच साफ gap रखें। Paragraph और table cell चिपके हुए न दिखें।

दूसरे panels पर Tailwind के `font-bold`, `font-black`, `text-[10px]` वाले छोटे मोटे labels को इसी normal scale पर लाएँ।

---

## 6. Page सतह

Page cards और form wrappers:

- Background पारदर्शी
- Border नहीं
- Radius `0`
- Shadow नहीं

Table wrapper अलग है:

- Background `--admin-surface`
- Border `1px solid var(--admin-line)`
- Radius `0`

ये चीज़ें भी सीधे कोने वाली हैं:

- Input, select, textarea
- Searchable select का बंद बटन
- Mobile number wrapper
- Image, thumbnail, upload tile, banner preview, category preview
- Email HTML preview
- Dashboard hero, stat card, needs-attention box

गोल रह सकती हैं:

- Buttons, Look & feel के radius के हिसाब से
- Status pill
- Active/Off switch
- Upload tile का छोटा plus icon

Page पर `rounded-xl`, `rounded-2xl`, `rounded-3xl` वाले सफेद कार्ड दूसरे panels पर भी हटाने हैं।

---

## 7. Forms और fields

Field look:

- Height कम से कम `44px`
- Border `1px solid #d0d5dd`
- Radius `0`
- Background पारदर्शी
- Text `#101828`, weight `400`
- Focus पर border accent रंग, कोई भारी glow नहीं
- Label floating है। खाली field में label अंदर placeholder जैसा दिखता है। Focus या value होने पर label ऊपर border पर चला जाता है, size `12px`.
- Label का ऊपर वाला background page background जैसा हो, ताकि border कटा हुआ न दिखे।
- Textarea का placeholder input जैसा ही व्यवहार करे। Placeholder text के ऊपर न चढ़े।
- Form rows के बीच gap `18px`.
- Required field के label पर `*` हो।
- खाली required form save न हो। Warning toast आए, success toast न आए।

Mobile number:

- `MobileInput` के बाहर `+91` wrapper है। Admin में उसका background पारदर्शी है, एक ही border, radius `0`.
- अंदर वाले `tel` input पर दूसरी border न हो।

Searchable select:

- बंद बटन field जैसा दिखे: height `44px`, radius `0`, पारदर्शी background.
- इसे普通 button जैसा छोटा गोल बटन न बनाएँ।

Checkbox, radio, file, color, hidden, range पर floating label वाला input style न लगाएँ।

Look & feel page पर बदलाव तुरंत पूरे panel पर न लगें। Sample बटन draft दिखाए। Theme, font, accent और button style सिर्फ **Update** पर लागू हों। **Reset look** सिर्फ draft वापस करे।

Button options:

- Border: `0`, `1px`, `2px`
- Radius: Square, `4px`, `8px`, `16px`, Pill
- Width: Auto, `120px`, `160px`, `220px`, Full
- Text size: `12`, `13`, `14`, `16`
- Font family: Default, Arial, Georgia, Times New Roman, Verdana, Trebuchet MS, Courier New
- Style: Normal, Italic, Bold

Default button: border `1px`, radius `8px`, width auto, text `13px`, family default, style normal.

---

## 8. Buttons

Content और topbar के action buttons एक जैसे हों।

- Min height `36px`
- Padding `8px 12px`
- Border, radius, width, font Look & feel variables से
- Primary button: accent background, सफेद text
- Secondary button: पारदर्शी या surface background, accent border और accent text
- Disabled: opacity कम, pointer बंद
- एक page पर button का size और font बाकी panel जैसा हो

अपवाद:

- Image upload tile बटन नहीं, `96x96` dashed tile है
- Category name जैसा text बटन field/button height न ले
- Searchable select field है, action button नहीं

---

## 9. Tables, lists, details

List page:

- ऊपर छोटा toolbar: search, filter, count, primary action
- Search बहुत चौड़ा न हो। Customers search लगभग `180px` है।
- Table पूरी उपलब्ध चौड़ाई ले
- Header sticky, background `--admin-surface-2`, muted text, weight `600`
- Cell padding `12px 14px`
- Row hover पर `--admin-accent-soft`
- नीचे pager: Previous / Next, page size जहाँ पहले से है

List में कम columns रखें। लंबी जानकारी **Details** page पर जाए।

उदाहरण:

- Customers list: Name, Phone, Orders, Status, Active, Details
- Application ID, email, address, complaints Details पर
- Catalog list में भी मुख्य जानकारी और Details
- Refunds में कम columns और Details बटन

Details page:

- ऊपर नाम / title और status
- जानकारी label + value में
- Desktop पर 2 या 3 columns
- वापस list पर जाने का साफ रास्ता

बड़ी lists को form के नीचे न रखें। Add/upload अलग, saved list अगले view या अलग हिस्से में। यह Banners, Notifications, Coupons, Commission list पर लागू है।

---

## 10. Toast

Page के अंदर हरा banner न दिखाएँ। संदेश popup toast है।

- Class: `.admin-toast`
- जगह: top center, `top: 72px`, `left: 50%`, `translateX(-50%)`
- लगभग `2500ms` बाद अपने आप गायब
- Success: हरा
- Warning: पीला
- Error: लाल
- Light और Dark दोनों में यही तीन रंग

`notify(message, tone)` tone न मिले तो message से तय करे:

- fail, error, invalid, denied जैसी बात: error
- required, please, must, select, enter जैसी बात: warning
- बाकी: success

"Banner image uploaded" जैसे success message को warning न बनाएँ।

---

## 11. Upload, preview, email view

- Upload control `ImageUploadTile` है: `96x96`, dashed border, बीच में plus और "Add Images"
- Admin में tile का radius `0` है
- Preview पास में दिखे। Banner पर upload लगभग `30%` चौड़ाई, preview बाकी जगह
- Mobile पर upload और preview ऊपर-नीचे
- Email template पर **HTML view** बटन हो। View में subject और rendered HTML दिखे। **Edit HTML** से editor वापस आए। Applicant template और Admin alert template दोनों पर यही pattern है।

---

## 12. छोटे components

- Status pill: छोटा, गोल, रंग status के हिसाब से। Approved हरा, pending पीला, rejected/suspended लाल।
- Active switch: हरा track, गोल thumb। इसे page card न समझें।
- Confirm जहाँ ज़रूरी हो, हाँ / नहीं से हो। Mark paid जैसे काम बिना पुष्टि न हों।
- Empty table में साफ "No records" जैसा text, टूटी हुई layout नहीं।

---

## 13. दूसरे panels पर लगाने का तरीका

अभी ये panels पुराने look पर हैं: सफेद sidebar, `rounded-xl` / `rounded-3xl` cards, छोटे bold buttons, `font-black` labels.

| Panel | File |
|---|---|
| Seller | `client/src/pages/SellerPanel.jsx` |
| Franchise | `client/src/pages/FranchisePanel.jsx` |
| Customer account | `client/src/pages/CustomerAccountPanel.jsx` |
| Rider | `client/src/pages/RiderHub.jsx` |

एक panel पर काम करते समय:

1. Panel को `admin-shell` जैसा shell दें, या उसी CSS को panel class पर लागू करें। Public storefront और login pages पर यह admin look न लगाएँ।
2. Sidebar गहरा, topbar sticky, content padding `16px` / mobile `12px`.
3. Light/Dark और accent Admin Look & feel से मिलाएँ, ताकि panels एक जैसे दिखें।
4. Forms से सफेद गोल कार्ड हटाएँ। Fields floating label, height `44px`, radius `0`, row gap `18px`.
5. Tables को admin table जैसा बनाएँ। List छोटी, बाकी Details पर।
6. Buttons एक size और एक Look & feel style पर लाएँ।
7. Inline हरे banners हटाकर top-center toast लगाएँ।
8. `<= 1023px` पर menu drawer बनाएँ। Tables को scroll दें।
9. Dark थीम में text, dropdown, button contrast चेक करें।
10. Mobile पर एक page खोलकर menu, form, table, toast और Details चेक करें। Desktop पर भी वही page चेक करें।

किसी panel का काम, API, fees या status flow design के नाम पर न बदलें।

---

## 14. दूसरे panel के लिए छोटा prompt

इस फ़ाइल के साथ यह निर्देश दिया जा सकता है:

```text
ADMIN_PANEL_DESIGN.md पढ़ो। इस panel की design Admin panel जैसी करो।
Layout, colors, font, spacing, floating fields, square borders, tables, Details page,
buttons, toast, light/dark और responsive menu उसी reference से लो।
Business logic, fees, commission, checkout और permissions मत बदलो।
काम के बाद desktop और mobile दोनों पर चेक करो।
```

---

## 15. जाँच सूची

- Page पर सफेद गोल कार्ड नहीं बचा
- Fields सीधे कोने वाले हैं, label text के ऊपर नहीं चढ़ता
- Form row gap `18px` है
- Text congested नहीं है, body bold नहीं है
- Buttons एक जैसे हैं
- Table scroll होती है, columns कम हैं, Details खुलता है
- Toast top center पर आता है, success हरा, warning पीला, error लाल
- Dark थीम में text दिखता है
- `1023px` से नीचे menu drawer से खुलता है
- Mobile पर form और table कटते नहीं
- Save, fee, commission और order flow पहले जैसा काम करते हैं

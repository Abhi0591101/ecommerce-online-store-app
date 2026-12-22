# Japto Admin और Seller panels — Rider और Franchise के लिए design guide

Admin, Seller, Rider, Franchise और Customer एक ही [panel-shell.css](client/src/panel-shell.css) इस्तेमाल करते हैं। अगले बदलावों के लिए [panel structure](#13-panel-migration) और [जाँच सूची](#15-checklist) देखें।

Source of truth:

- [panel-shell.css](client/src/panel-shell.css) सभी panels सीधे import करते हैं। [admin-panel.css](client/src/admin-panel.css) केवल इसी फ़ाइल को import करती है। अलग से दोनों imports लगाने की ज़रूरत नहीं है।
- [AdminPanel.jsx](client/src/pages/AdminPanel.jsx) में grouped menu, Look & feel, tables और product dialogs देखें।
- [SellerPanel.jsx](client/src/pages/SellerPanel.jsx) में flat tabs, theme, mobile drawer, forms और explicit action buttons देखें। Rider और Franchise के मौजूदा flat tabs के लिए यह सबसे नज़दीकी उदाहरण है।
- [CustomerAccountPanel.jsx](client/src/pages/CustomerAccountPanel.jsx) Storefront के ऊपर खुलता है। इसके लिए भी shared sidebar, mobile drawer, `usePanelLook` और `usePanelConfirm` इस्तेमाल करें।
- [index.css](client/src/index.css) में Tailwind और global styles हैं। Panel के बदलाव `.admin-shell` के अंदर रखें। छोटी design changes के लिए नई CSS file या पूरे panel की CSS copy न बनाएँ।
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
.admin-shell.panel-shell.flex  (dark में .admin-dark भी)
  .admin-backdrop
  .admin-sidebar  (272px, collapsed 84px)
    .admin-sidebar-brand
    .admin-side-notice
    .admin-nav
    .admin-sidebar-foot
  .admin-main
    .admin-topbar (sticky) + .admin-top-actions
    .admin-content padding 16px
  dialogs और .admin-toast
```

- Shell: `min-height: 100vh`, background `--admin-bg`, text `--admin-text`.
- Sidebar हमेशा गहरा है, light थीम में भी।
- Sidebar brand में logo `40x40` है।
- Menu group खुलता और बंद होता है। Active item accent background और सफेद text लेता है।
- Topbar sticky है, नीचे `1px` line, हल्का blur। Title `calc(var(--admin-font) + 6px)`, weight `600`.
- Topbar के दाईं ओर theme, Storefront जैसा बाहर जाने वाला बटन, Refresh, Logout।
- Content padding `16px`. Mobile पर `12px`.

Seller root पर `.seller-panel` कुछ खास dark styles के लिए है। इसे Rider या Franchise में न लगाएँ। दोनों वर्तमान panels अपने-अपने JSX में layout बनाते हैं। केवल CSS import करने से menu, drawer और theme toggle काम नहीं करेंगे।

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
- [SearchableSelect.jsx](client/src/components/SearchableSelect.jsx) की खुली list की चौड़ाई field और `26rem` में जो बड़ी हो, उतनी है। उपलब्ध जगह कम हो तो list panel और viewport के भीतर खिसकती और सिकुड़ती है। दोनों किनारों पर `8px` जगह रखें।
- Options पूरी चौड़ाई लें। हर option पर अलग button border, radius या ellipsis न लगाएँ। लंबे नाम, फ़ोन और बिना spaces वाले शब्द wrap हों। सामान्य button CSS से `[role="option"]` को बाहर रखें। Search, ↑/↓, Enter और Escape जाँचें।

[FormField.jsx](client/src/components/FormField.jsx) से floating label और `openPanelDatePicker` लें। Panel root पर `onClickCapture={openPanelDatePicker}` एक बार लगाएँ। Enabled date input के किसी भी हिस्से पर click से native calendar खुले। Read-only, disabled और दूसरे inputs को छोड़ें। जहाँ `showPicker()` उपलब्ध नहीं है वहाँ native input काम करता रहे।

Seller Support में **New profile (pending Admin approval)** section पर दोनों themes में अलग रंगीन background हटाया गया है। इसी तरह के field groups को page surface पर रखें।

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

Saved preferences के लिए Seller का `panelLookStyle` और Admin का `lookButtonVars` देखें। Theme की key `japto_admin_theme` है। Accent और font के लिए `japto_admin_accent`, `japto_admin_font` हैं। Button settings में `japto_admin_btn_` के बाद `border`, `radius`, `width`, `size`, `family`, `style` आते हैं। इन्हें root पर `--admin-accent`, `--admin-font` और `--admin-btn-*` में map करें। नए panel की अपनी tab और session keys न बदलें।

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
- Category नाम साधारण text रहे। Subcategories दिखाने के लिए अलग Show/Hide button हो।
- Searchable select field है, action button नहीं

### Dark theme में button visibility

- [ProductReturnSettings.jsx](client/src/components/ProductReturnSettings.jsx) का **Save return settings** उदाहरण है। Primary action पर `admin-btn admin-btn-primary` दोनों classes हैं। Popup अक्सर `.admin-content` के बाहर होता है, इसलिए केवल content के अंदर वाले selectors पर निर्भर न रहें।
- Dark में इन दोनों classes वाले button का background `#4f46e5`, border `#a5b4fc` और text सफेद है। Hover और keyboard focus पर background `#4338ca` और border `#c7d2fe` है। सामान्य स्थिति में भी button की सीमा साफ दिखे।
- Seller के product, package और report tabs में चुना हुआ विकल्प `aria-pressed` से पहचाना जाता है। नए panel में selected, disabled, normal, hover और focus states अलग जाँचें। Approve और Delete के हरे और लाल संकेत बनाए रखें।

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

### सिर्फ़ तय control से action

Notifications की rows को छोड़कर, पूरी row, card, photo या खाली जगह पर click से detail, popup, download या save न हो। केवल button जैसा दिखने वाला action या साफ link इस्तेमाल करें। पूरे card को `<button>` में लपेटने से भी यही समस्या होती है।

| उदाहरण | किस control से काम हो |
|---|---|
| Admin customers, riders, franchises, products, orders | Actions में Details या Details / docs। `PanelTable` में `onRowClick` नहीं है। |
| Dashboard | Open |
| Notifications | पूरी row एक button है। उसे खोलने पर ही उस notification की read status बदलती है। |
| Product photo, document और banner | Zoom, View, attachment link या Add Images। Banner के खाली हिस्से पर file picker न खुले। Drag-and-drop बना रहे। |
| Seller payment history और reports | Download PDF, Download Excel/CSV या Print |
| Seller stock और listing packages | Save stock या Select। Input से focus हटाने पर stock save न करें। |

इन नियमों से date input, dropdown, checkbox और switch का सीधा उपयोग नहीं बदलता। Form के अंदर सामान्य actions पर `type="button"` और Save पर `type="submit"` रखें।

### Notifications

पाँचों panels की bell और list के लिए [useNotificationPages](client/src/hooks/useNotificationPages.jsx) इस्तेमाल करें। List और bell खोलने पर unread status नहीं बदलता। Row से अलग detail view खोलें, वहीं attachments और related actions दिखाएँ। Mark read या Mark all read button न जोड़ें। Admin में Inbox, Send notification और Sent notifications अलग हैं। Sent खोलने से किसी recipient का status नहीं बदलता। Alternating background और Read/Unread label अलग रखें।

Text और files के लिए [NoticeAttachmentPreview.jsx](client/src/components/NoticeAttachmentPreview.jsx) देखें। यह `notice-attachment.css` खुद import करता है। `filesOnly` केवल documents के लिए और `compact` छोटी preview के लिए है। Image, PDF और दूसरे documents के links अलग रहें।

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

### Popup और confirmation का क्रम

| Layer | मौजूदा z-index |
|---|---:|
| Product / refund details | 115 |
| Product edit | 118 |
| Attachment preview / photo zoom | 120 |
| Toast | 125 |
| [ConfirmModal.jsx](client/src/components/ConfirmModal.jsx) | 130 |

Rider और Franchise में [usePanelConfirm](client/src/hooks/usePanelConfirm.jsx) से Yes/No पूछें। Delete, status change, approval और rejection के लिए Yes के बाद ही API call करें। No, Escape या backdrop पर कोई बदलाव न हो। Bell का View all केवल list खोले। Confirmation के लिए shared `.panel-confirm-dialog` की solid `--admin-surface` रखें। Page के transparent background rules को dialog पर लागू न करें।

Customer के My Orders, Tracking और Invoice के लिए [CustomerOrderDialog](client/src/components/CustomerOrderDialog.jsx) और shared product modal classes इस्तेमाल करें। Cancellation का reason और Yes/No [ConfirmModal](client/src/components/ConfirmModal.jsx) में रहें।

Confirmation को panel root पर detail popup के साथ sibling रखें। Parent के `overflow` या अलग stacking context में फँसने पर बड़ा z-index भी काम नहीं करेगा। Admin → All Products → Details → Delete में confirmation सामने दिखना चाहिए। Cancel या Escape से पिछली details खुली रहें और delete request न जाए।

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

## 13. Panel migration

### पहले एक panel चुनें

| | Rider | Franchise |
|---|---|---|
| Entry file | [RiderHub.jsx](client/src/pages/RiderHub.jsx) | [FranchisePanel.jsx](client/src/pages/FranchisePanel.jsx) |
| मौजूदा tab IDs | `dashboard`, `orders`, `active`, `history`, `earnings`, `notifications`, `requests`, `profile` | `dashboard`, `partners`, `pins`, `commission`, `payments`, `profile`, `bank`, `support`, `notices`, `contact`, `security` |
| Dashboard banner audience | `delivery` | `franchise` |
| Inbox | `notifications` और `markRiderNotificationRead` | `notices` और `markFranchiseNoticeRead` |
| विशेष जाँच | Orders, Active run, OTP, COD, earnings और pending account की पाबंदियाँ | Delivery partners, PIN approval, commission, payments, bank, support और security |

Rider में `.admin-shell.panel-shell.rider-panel` और Franchise में `.admin-shell.panel-shell.franchise-panel` है। दोनों में sidebar, mobile drawer और Support के अलग New Support Request और Your requests views हैं। Seller, Rider और Franchise की saved theme और button settings [usePanelLook](client/src/hooks/usePanelLook.js) से आती हैं। Rider और Franchise में हर panel की bell और notification list [useNotificationInbox](client/src/hooks/useNotificationInbox.js) का एक ही data इस्तेमाल करती हैं।

### काम का क्रम

1. चुने हुए page में `import '../panel-shell.css';` लगाएँ। Section 3 के ढाँचे में उसी page का content रखें। Sidebar के लिए मौजूदा `TABS`, labels, counts और navigation callbacks इस्तेमाल करें। Seller के store controls या Admin की permissions दूसरे panel में न ले जाएँ।
2. Seller के उदाहरण से desktop collapse, mobile drawer, backdrop और theme toggle जोड़ें। `.is-collapsed` और `.is-open` सही जगह लगाएँ। Tab बदलने पर drawer और bell बंद हों। Rider के sidebar और drawer में Storefront और Logout रखें। Admin का navigation button न जोड़ें।
3. Theme tokens, floating fields, date picker और dropdown लागू करें। पुराने `bg-white`, `rounded-3xl`, fixed widths और inline colors जाँचें। Shared component बदलने पर उसके दूसरे consumers भी जाँचें।
4. List, Details, attachment और confirmation actions अलग करें। Rider में Mark as read और Franchise में Mark read अलग buttons हैं। दोनों में bell का fetch, unread count, mark-all और existing refresh व्यवहार बनाए रखें।
5. अस्थायी feedback को toast में दिखाएँ। Account pending, approval restrictions और payment instructions जैसी स्थायी जानकारी page पर रहने दें।
6. Rider में `ConfirmModal`, `CodRemittancePanel` और OTP flow जाँचें। Franchise में `PartyEarningStatement`, PIN requests और profile/bank approval का मौजूदा flow जाँचें। Design के लिए API payload, status transitions या calculation न बदलें।

## 14. Prompt

नीचे पहली पंक्ति में केवल एक panel का नाम रखें।

```text
Target panel = Rider (RiderHub.jsx) या Franchise (FranchisePanel.jsx)

ADMIN_PANEL_DESIGN.md पढ़कर सिर्फ़ चुने हुए panel की design अपडेट करो।
पहले उसका current code, SellerPanel.jsx, AdminPanel.jsx और panel-shell.css देखो।
Existing shared CSS और components reuse करो। नई panel CSS file मत बनाओ।
Sidebar, responsive drawer, topbar, theme, forms, tables, notifications और dialogs
इस guide के अनुसार बनाओ। पूरी row या card से कोई action न हो।
मौजूदा tabs, role permissions, API, business logic और payment flows सुरक्षित रखो।
Section 15 की checklist से काम जाँचो और बताओ कि क्या verify हुआ और क्या बाकी है।
```

## 15. Checklist

- [ ] Desktop पर sidebar collapse और expand होता है। Mobile पर drawer खुलता है और tab चुनने पर बंद होता है। 1023px और 1024px पर layout जाँचें।
- [ ] Light और Dark में dashboard, list, form और popup खोलें। Theme बदलकर reload करें। Text, icons, badges और selected tabs साफ दिखें।
- [ ] छोटे viewport पर floating label, date और लंबे dropdown options न कटें। दाएँ किनारे का dropdown, keyboard selection और empty results जाँचें।
- [ ] Table अपने wrapper में scroll हो। खाली row, text या photo पर click से popup, download या save न चले। सही button से एक ही action हो।
- [ ] Normal, hover, keyboard focus और disabled buttons जाँचें। खासकर popup के अंदर primary action का background और border बिना hover के भी दिखें।
- [ ] Confirmation सबसे ऊपर खुले। Cancel और Escape से data न बदले। सिर्फ़ जाँच के लिए असली delete, payment या delivery complete न करें।
- [ ] Notification में लंबे text, attachments, unread count, Mark read और Mark all read जाँचें। Success, warning और error toast पढ़ने लायक हों।
- [ ] चुने हुए role के section 13 वाले flows और shared styles से प्रभावित Admin/Seller screens जाँचें। Login और storefront की styling सुरक्षित रहे।
- [ ] Repo root से `npm run build --prefix client` और बदली हुई JSX files पर lint चलाएँ। Desktop और mobile की visual जाँच का परिणाम अलग लिखें। Browser या login उपलब्ध न हो तो कौन-सी screen नहीं जाँची गई, स्पष्ट लिखें।

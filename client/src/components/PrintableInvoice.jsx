import CustomerOrderDialog from './CustomerOrderDialog';
import { JAPTO_LOGO_SRC } from '../brandAssets';

export default function PrintableInvoice({ open, order, onClose }) {
  if (!open || !order) return null;

  const invoiceNumber = `INV-${String(order.orderNumber || order._id || Date.now()).replace(/\s/g, '')}`;
  const invoiceDate = order.createdAt || order.placedAt
    ? new Date(order.createdAt || order.placedAt).toLocaleString('en-IN')
    : new Date().toLocaleString('en-IN');
  const itemsTotal =
    order.itemsTotal ??
    (order.items?.reduce((s, i) => s + (i.price || i.unitPrice || 0) * i.quantity, 0) || 0);
  const deliveryFee = order.deliveryFee ?? 0;
  const savings = order.savings || order.discountAmount || 0;
  const gstAmount = order.gstAmount != null ? Number(order.gstAmount) : null;
  const gstPct = order.gstPct != null ? Number(order.gstPct) : null;
  const grandTotal = order.grandTotal ?? Math.max(0, itemsTotal - savings) + deliveryFee;

  const storeName = order.storeName || order.storeId?.name || '';
  const storeAddress = order.storeAddress || order.storeId?.address || '';
  const storePhone = order.storePhone || order.storeId?.phone || '';
  const storeGstin = order.storeGstin || order.storeId?.gstin || '';
  const storeFssai = order.storeFssai || order.storeId?.fssai || '';
  const supportPhone = order.platformPhone || '';
  const supportEmail = order.platformEmail || '';

  const handlePrint = () => {
    window.print();
  };

  return (
    <CustomerOrderDialog
      id="invoiceModal"
      title="Order Invoice & Receipt"
      onClose={onClose}
      actions={<button type="button" className="admin-btn admin-btn-primary" onClick={handlePrint}>Print / PDF</button>}
    >
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row justify-between items-start gap-4 border-b-2 border-slate-900 pb-4">
          <div>
            <div className="flex items-center gap-2 text-slate-900 font-black text-xl tracking-tight">
              <img
                src={JAPTO_LOGO_SRC}
                alt="Japto.in"
                className="h-20 w-20 object-contain border border-slate-200 bg-white"
              />
              <span>
                Japto<span className="text-orange-500">.in</span>
              </span>
            </div>
            <p className="text-xs text-slate-500 font-medium mt-0.5">Your Local Online Marketplace</p>
          </div>
          <div className="text-left sm:text-right">
            <span className="text-xs font-black text-slate-900 uppercase tracking-wider block bg-slate-100 px-2 py-0.5 rounded">
              INVOICE / RECEIPT
            </span>
            <p className="font-black text-slate-900 text-sm mt-1">{invoiceNumber}</p>
            <p className="text-xs text-slate-500 font-mono">Date: {invoiceDate}</p>
            <p className="text-[11px] text-slate-500">
              Order ID: <strong>{order.orderNumber || '—'}</strong>
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="bg-slate-50 p-3.5 border border-slate-100 space-y-1">
            <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block">
              Sold By (Fulfilling Merchant):
            </span>
            <h4 className="font-black text-slate-900 text-sm">{storeName || '—'}</h4>
            {storeAddress ? <p className="text-slate-600">{storeAddress}</p> : null}
            {storeGstin ? (
              <p className="text-slate-500 font-mono text-[11px]">GSTIN: {storeGstin}</p>
            ) : null}
            {storeFssai ? (
              <p className="text-slate-500 font-mono text-[11px]">FSSAI: {storeFssai}</p>
            ) : null}
            {storePhone ? <p className="text-slate-500">Contact: +91 {storePhone}</p> : null}
          </div>
          <div className="bg-slate-50 p-3.5 border border-slate-100 space-y-1">
            <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block">
              Billed & Delivered To:
            </span>
            <h4 className="font-black text-slate-900 text-sm">{order.customerName || '—'}</h4>
            <p className="text-slate-600">{order.deliveryAddress || '—'}</p>
            <p className="text-slate-500">PIN: {order.pincode || '—'}</p>
            {order.customerPhone ? (
              <p className="text-slate-500">Phone: +91 {order.customerPhone}</p>
            ) : null}
            <p className="text-slate-500 font-bold">
              Mode: {order.orderType === 'pickup' ? 'Store Pickup' : 'Doorstep Delivery'}
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-100 text-slate-700 uppercase font-black text-[10px]">
                <th className="py-2.5 px-2">#</th>
                <th className="py-2.5 px-2">Item</th>
                <th className="py-2.5 px-2 text-right">Unit Price</th>
                <th className="py-2.5 px-2 text-center">Qty</th>
                <th className="py-2.5 px-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(order.items || []).map((item, idx) => {
                const unitPrice = item.price || item.unitPrice || 0;
                const line = unitPrice * item.quantity;
                return (
                  <tr key={`${item.productId || item.name}-${idx}`}>
                    <td className="py-2.5 px-2 text-slate-400 font-mono">{idx + 1}</td>
                    <td className="py-2.5 px-2 font-bold text-slate-800">
                      <div>{item.name || item.productName}</div>
                      <div className="text-[10px] text-slate-400 font-normal">
                        {item.unit || item.unitSpec || ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono text-slate-700">₹{unitPrice}</td>
                    <td className="py-2.5 px-2 text-center font-bold text-slate-900">{item.quantity}</td>
                    <td className="py-2.5 px-2 text-right font-bold text-slate-900 font-mono">
                      ₹{line}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="border-t border-slate-200 pt-3 flex flex-col sm:flex-row justify-between items-start gap-4 text-xs">
          <div className="space-y-1 text-slate-500 text-[11px]">
            <p>
              <strong>Payment Mode:</strong> {order.paymentMode || '—'}
            </p>
            {order.timeSlot ? (
              <p>
                <strong>Time Slot:</strong> {order.timeSlot}
              </p>
            ) : null}
            {gstPct != null ? (
              <p>
                <strong>Tax:</strong> GST {gstPct}%
                {gstAmount != null ? ` (₹${gstAmount})` : ''}
              </p>
            ) : null}
            <p className="text-[10px] text-slate-400 max-w-xs">
              This is a system-generated receipt from Japto.in.
            </p>
          </div>
          <div className="w-full sm:w-64 space-y-1.5 text-right">
            <div className="flex justify-between text-slate-600">
              <span>Items Subtotal:</span>
              <span className="font-mono font-bold text-slate-900">₹{itemsTotal}</span>
            </div>
            {savings > 0 && (
              <div className="flex justify-between text-emerald-600 font-bold">
                <span>Discount / Savings:</span>
                <span className="font-mono">-₹{savings}</span>
              </div>
            )}
            {gstAmount != null && gstAmount > 0 ? (
              <div className="flex justify-between text-slate-500 text-[11px]">
                <span>GST:</span>
                <span className="font-mono">₹{gstAmount}</span>
              </div>
            ) : null}
            <div className="flex justify-between text-slate-600">
              <span>Delivery:</span>
              <span
                className={`font-mono font-bold ${
                  deliveryFee === 0 ? 'text-emerald-600' : 'text-slate-900'
                }`}
              >
                {deliveryFee === 0 ? 'FREE' : `₹${deliveryFee}`}
              </span>
            </div>
            <div className="border-t-2 border-slate-900 pt-1.5 flex justify-between text-sm font-black text-slate-900">
              <span>Grand Total:</span>
              <span className="text-base text-slate-900 font-mono">₹{grandTotal}</span>
            </div>
          </div>
        </div>

        <div className="border-t border-slate-100 pt-4 text-center text-[10px] text-slate-400 space-y-1">
          <p>Computer-generated receipt — no signature required.</p>
          {(supportEmail || supportPhone) && (
            <p>
              Support:
              {supportEmail ? ` ${supportEmail}` : ''}
              {supportPhone ? ` · +91 ${supportPhone}` : ''}
            </p>
          )}
        </div>
      </div>
    </CustomerOrderDialog>
  );
}

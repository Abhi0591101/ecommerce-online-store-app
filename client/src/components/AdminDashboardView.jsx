import {
  Bike,
  Building2,
  CheckCircle2,
  Clock3,
  IndianRupee,
  Package,
  Percent,
  ShoppingBag,
  Store,
  Users,
  XCircle
} from 'lucide-react';

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

const CARDS = [
  { key: 'totalSales', label: 'Total sales', icon: IndianRupee, money: true, tone: 'indigo' },
  { key: 'totalCommission', label: 'Commission', icon: Percent, money: true, tone: 'emerald' },
  { key: 'orders', label: 'Orders', icon: ShoppingBag, tone: 'sky' },
  { key: 'pendingOrders', label: 'Pending orders', icon: Clock3, tone: 'amber' },
  { key: 'customers', label: 'Customers', icon: Users, tone: 'violet' },
  { key: 'sellers', label: 'Sellers', icon: Store, tone: 'indigo' },
  { key: 'deliveryPartners', label: 'Delivery partners', icon: Bike, tone: 'sky' },
  { key: 'franchises', label: 'Franchises', icon: Building2, tone: 'emerald' },
  { key: 'products', label: 'Products', icon: Package, tone: 'violet' },
  { key: 'completedOrders', label: 'Completed', icon: CheckCircle2, tone: 'emerald' },
  { key: 'cancelledOrders', label: 'Cancelled', icon: XCircle, tone: 'rose' }
];

const QUICK = [
  { tab: 'orders', label: 'Orders' },
  { tab: 'products_pending', label: 'Pending products' },
  { tab: 'sellers', label: 'Sellers' },
  { tab: 'banners', label: 'Banners' },
  { tab: 'notifications', label: 'Notifications' }
];

export default function AdminDashboardView({ dashboard, badges = {}, userName, onOpen }) {
  if (!dashboard) {
    return <p className="admin-dash-empty">Dashboard numbers are loading…</p>;
  }

  const attention = [
    { label: 'Pending orders', value: dashboard.pendingOrders, tab: 'orders' },
    { label: 'Seller approvals', value: badges.pendingSellers, tab: 'sellers' },
    { label: 'Product approvals', value: badges.pendingProducts, tab: 'products_pending' },
    { label: 'Support requests', value: badges.pendingSupport, tab: 'complaints' }
  ];

  return (
    <div className="admin-dash">
      <section className="admin-dash-hero">
        <div>
          <p className="admin-dash-kicker">Overview</p>
          <h3>Welcome back{userName ? `, ${userName}` : ''}</h3>
          <p>Live counts from the store.</p>
        </div>
        <div className="admin-dash-quick">
          {QUICK.map((item) => (
            <button key={item.tab} type="button" onClick={() => onOpen(item.tab)}>
              {item.label}
            </button>
          ))}
        </div>
      </section>

      <section className="admin-dash-grid">
        {CARDS.map((card) => {
          const Icon = card.icon;
          const raw = dashboard[card.key];
          return (
            <article key={card.key} className={`admin-dash-card tone-${card.tone}`}>
              <span className="admin-dash-icon">
                <Icon size={18} />
              </span>
              <p>{card.label}</p>
              <strong>{card.money ? money(raw) : Number(raw || 0).toLocaleString('en-IN')}</strong>
            </article>
          );
        })}
      </section>

      <section className="admin-dash-attention">
        <div className="admin-dash-attention-head">
          <h4>Needs attention</h4>
          <p>Open the queue and clear what is waiting.</p>
        </div>
        <div className="admin-dash-attention-grid">
          {attention.map((item) => (
            <div key={item.label}>
              <span>{item.label}</span>
              <strong>{Number(item.value || 0).toLocaleString('en-IN')}</strong>
              <button type="button" aria-label={`Open ${item.label}`} onClick={() => onOpen(item.tab)}>Open</button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

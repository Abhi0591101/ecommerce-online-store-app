/** JAPTO.IN — Product Listing & Management price list (seller IT-team path) */

export const IT_LISTING_NEW = [
  { id: 'basic_listing', label: 'Basic Product Listing', amount: 20, unit: '/Product' },
  { id: 'variant', label: 'Additional Size/Colour Variant', amount: 5, unit: '/Variant' }
];

export const IT_LISTING_UPDATES = [
  { id: 'stock_qty', label: 'Stock / Quantity Update', amount: 2 },
  { id: 'selling_price', label: 'Selling Price Update', amount: 2 },
  { id: 'mrp', label: 'MRP Update', amount: 2 },
  { id: 'discount', label: 'Discount Update', amount: 2 },
  { id: 'in_out_stock', label: 'In Stock / Out of Stock Update', amount: 2 },
  { id: 'stock_price', label: 'Stock & Price Update', amount: 3 },
  { id: 'name', label: 'Product Name Update', amount: 5 },
  { id: 'category', label: 'Product Category Update', amount: 5 },
  { id: 'image', label: 'Product Image Update', amount: 5 },
  { id: 'description', label: 'Product Description Update', amount: 10 },
  { id: 'complete', label: 'Complete Product Update', amount: 15 }
];

export const IT_LISTING_BULK = [
  { id: 'starter', label: 'Starter', products: 10, amount: 199 },
  { id: 'basic', label: 'Basic', products: 25, amount: 449 },
  { id: 'standard', label: 'Standard', products: 50, amount: 799 },
  { id: 'business', label: 'Business', products: 100, amount: 1499 },
  { id: 'professional', label: 'Professional', products: 200, amount: 2499 },
  { id: 'enterprise', label: 'Enterprise', products: 500, amount: 4999 },
  { id: 'wholesale', label: 'Wholesale', products: 1000, amount: 8999 }
];

export const IT_LISTING_MONTHLY = [
  {
    id: 'monthly_basic',
    label: 'Basic',
    amount: 299,
    listings: 5,
    stockPriceUpdates: 100,
    detailUpdates: 5
  },
  {
    id: 'monthly_standard',
    label: 'Standard',
    amount: 599,
    listings: 10,
    stockPriceUpdates: 250,
    detailUpdates: 15
  },
  {
    id: 'monthly_premium',
    label: 'Premium',
    amount: 999,
    listings: 20,
    stockPriceUpdates: 500,
    detailUpdates: 30
  },
  {
    id: 'monthly_business',
    label: 'Business',
    amount: 1999,
    listings: 50,
    stockPriceUpdates: 1000,
    detailUpdates: 50
  }
];

export const IT_LISTING_FREE = [
  'Self Product Listing',
  'Self Product Update',
  'Self Stock & Price Update',
  'Self Bulk Product Upload',
  'Automatic Inventory Management',
  'Seller Dashboard Access'
];

export const moneyInr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

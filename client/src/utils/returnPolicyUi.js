export const RETURN_WINDOWS = [
  { value: '24h', label: '24 hours' },
  { value: '2d', label: '2 days' },
  { value: '3d', label: '3 days' },
  { value: '7d', label: '7 days' }
];

const WINDOW_LABEL = Object.fromEntries(RETURN_WINDOWS.map((row) => [row.value, row.label]));

export function emptyReturnDraft() {
  return { perishable: '', returnEligible: '', returnWindow: '', returnPolicyLocked: false };
}

export function draftFromProduct(product) {
  if (!product || (product.perishable !== true && product.perishable !== false)) {
    return emptyReturnDraft();
  }
  return {
    perishable: product.perishable ? 'yes' : 'no',
    returnEligible: product.perishable ? 'no' : product.returnEligible ? 'yes' : 'no',
    returnWindow: product.returnEligible && !product.perishable ? product.returnWindow || '' : '',
    returnPolicyLocked: product.returnPolicyLocked === true
  };
}

export function returnSettingsPayload(draft, { includeLock = false } = {}) {
  if (draft.perishable !== 'yes' && draft.perishable !== 'no') {
    return { ok: false, message: 'Choose whether this product is perishable' };
  }
  const perishable = draft.perishable === 'yes';
  if (!perishable && draft.returnEligible !== 'yes' && draft.returnEligible !== 'no') {
    return { ok: false, message: 'Choose whether normal returns are allowed' };
  }
  const returnEligible = !perishable && draft.returnEligible === 'yes';
  if (returnEligible && !WINDOW_LABEL[draft.returnWindow]) {
    return { ok: false, message: 'Choose a return window of 24 hours, 2 days, 3 days, or 7 days' };
  }
  const payload = {
    perishable,
    returnEligible,
    returnWindow: returnEligible ? draft.returnWindow : ''
  };
  if (includeLock) payload.returnPolicyLocked = draft.returnPolicyLocked === true;
  return { ok: true, payload };
}

export function returnPolicyText(product) {
  if (!product || product.returnPolicySet === false) return 'Return policy not set';
  if (product.perishable !== true && product.perishable !== false && product.returnPolicySet !== true) {
    return 'Return policy not set';
  }
  if (product.perishable === true) {
    return 'Perishable. Normal returns are not available. Damaged, wrong or defective items can still be reported.';
  }
  if (product.returnEligible === true && WINDOW_LABEL[product.returnWindow]) {
    return `Returnable within ${WINDOW_LABEL[product.returnWindow]} of confirmed delivery.`;
  }
  if (product.returnEligible === false) return 'Not returnable.';
  return 'Return policy not set';
}

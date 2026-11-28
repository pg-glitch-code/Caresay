export function normalizePhone(phone) {
  let cleaned = String(phone || "").replace(/\D/g, "");
  if (cleaned.length === 10) {
    cleaned = "91" + cleaned;
  }
  return /^91[6-9]\d{9}$/.test(cleaned) ? cleaned : null;
}

export function formatIndianDisplay(phone) {
  const norm = normalizePhone(phone);
  if (!norm) return phone;
  return `+91 ${norm.slice(2, 7)} ${norm.slice(7)}`;
}
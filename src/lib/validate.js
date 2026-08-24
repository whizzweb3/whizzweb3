export const isAddr = (a) => /^(0x)?[0-9a-fA-F]{40}$/.test(a.trim());

export function norm(a) {
  a = a.trim();
  return a.startsWith('0x') ? a.toLowerCase() : ('0x' + a).toLowerCase();
}

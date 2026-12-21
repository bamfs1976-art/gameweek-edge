/** Finds an FPL team ID in what someone typed or pasted: the number, or any link to their team. */
export function parseTeamId(text: string): string | null {
  const t = text.trim();
  const link = /\/entry\/(\d{1,9})(?=[/?#]|$)/.exec(t);
  const id = link ? link[1] : /^\d{1,9}$/.test(t) ? t : null;
  return id && Number(id) > 0 ? String(Number(id)) : null;
}

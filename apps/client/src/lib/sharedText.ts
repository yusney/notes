/** What Android's share menu hands over (ACTION_SEND, text/plain). */
export interface SharedText {
  text: string;
  /** Set by browsers to the page title when sharing a link. */
  subject?: string;
}

export interface SharedNote {
  title: string;
  content: string;
}

const MAX_TITLE = 100;
const URL_PATTERN = /https?:\/\/[^\s<>"]+/g;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Escapes a line and turns its http(s) links into anchors. */
function lineToHtml(line: string): string {
  let html = "";
  let last = 0;
  for (const match of line.matchAll(URL_PATTERN)) {
    const url = match[0];
    const index = match.index ?? 0;
    html += escapeHtml(line.slice(last, index));
    html += `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`;
    last = index + url.length;
  }
  return html + escapeHtml(line.slice(last));
}

function truncate(text: string): string {
  return text.length > MAX_TITLE ? `${text.slice(0, MAX_TITLE - 1)}…` : text;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

/** Builds the title and HTML content of a note from shared text. */
export function sharedTextToNote({ text, subject }: SharedText): SharedNote {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  const content = lines.map((l) => `<p>${lineToHtml(l)}</p>`).join("");

  const firstLine = lines[0] ?? "";
  const onlyUrl = /^https?:\/\/\S+$/.test(firstLine) ? firstLine : null;
  const title =
    subject?.trim() ||
    (onlyUrl ? hostOf(onlyUrl) : null) ||
    firstLine ||
    "Nota compartida";

  return { title: truncate(title), content };
}

/** Parses the JSON the Android bridge hands over; null when unusable. */
export function parseSharedText(raw: string | null | undefined): SharedText | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<SharedText>;
    if (typeof value.text !== "string") return null;
    return { text: value.text, subject: typeof value.subject === "string" ? value.subject : undefined };
  } catch {
    return null;
  }
}

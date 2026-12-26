// BSD-209: Embed-Block – Link eines bekannten Anbieters in eine einbettbare Adresse übersetzen (wie Notion-Embeds).
// Nur diese Anbieter werden als iframe gezeigt (sie erlauben das Einbetten); alles andere bleibt eine Link-Karte.
// Reine Funktion ohne Netz; die Oberfläche lädt das iframe erst beim Anzeigen des Blocks.

export interface EmbedTarget {
  provider: string;
  src: string;
  /** Seitenverhältnis Breite/Höhe für die Fläche. */
  aspect: number;
  /** YouTube: Kennung des Videos (Vorschaubild, Player). */
  video?: string;
  /** Seite des Videos beim Anbieter. Eine Einbettadresse direkt im Browser geöffnet zeigt dort nur einen Fehler. */
  page?: string;
}

const ID = /^[A-Za-z0-9_-]+$/;

export function embedTarget(raw: string): EmbedTarget | undefined {
  let u: URL;
  try {
    // alte Webseiten binden ohne Schema ein: //www.youtube.com/embed/…
    const text = raw.trim();
    u = new URL(text.startsWith("//") ? "https:" + text : text);
  } catch {
    return undefined;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return undefined;
  const host = u.hostname.replace(/^www\./, "").replace(/^m\./, "");
  const parts = u.pathname.split("/").filter(Boolean);
  // Use only the public document identifier. Never forward edit parameters, account
  // selectors, credentials or arbitrary redirect targets to a preview frame.
  if (u.protocol === "https:" && !u.username && !u.password && !u.port) {
    const kind = parts[0] ?? "";
    const slot = parts[1] === "u" && /^\d+$/.test(parts[2] ?? "") ? 3 : 1;
    const file = parts[slot + 1];
    if (parts[slot] === "d" && file && ID.test(file)) {
      if (u.hostname === "drive.google.com" && kind === "file") {
        return { provider: "Google Drive", src: "https://drive.google.com/file/d/" + file + "/preview", aspect: 4 / 3 };
      }
      if (u.hostname === "docs.google.com" && ["document", "spreadsheets", "presentation", "drawings"].includes(kind)) {
        return { provider: "Google Drive", src: "https://docs.google.com/" + kind + "/d/" + file + "/preview", aspect: kind === "presentation" ? 16 / 9 : 4 / 3 };
      }
    }
  }
  // YouTube (ohne Cookies)
  if (host === "youtube.com" || host === "youtu.be" || host === "youtube-nocookie.com") {
    let id: string | undefined;
    if (host === "youtu.be") id = parts[0];
    else if (parts[0] === "watch") id = u.searchParams.get("v") ?? undefined;
    else if (parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live" || parts[0] === "v") id = parts[1];
    if (!id || !ID.test(id)) return undefined;
    const t = u.searchParams.get("t") ?? u.searchParams.get("start");
    const at = t && /^\d+s?$/.test(t) ? parseInt(t, 10) : 0;
    return { provider: "YouTube", src: `https://www.youtube-nocookie.com/embed/${id}${at ? `?start=${at}` : ""}`, aspect: 16 / 9, video: id, page: `https://www.youtube.com/watch?v=${id}${at ? `&t=${at}s` : ""}` };
  }
  if (host === "vimeo.com" && parts[0] && /^\d+$/.test(parts[0])) return { provider: "Vimeo", src: `https://player.vimeo.com/video/${parts[0]}`, aspect: 16 / 9 };
  if (host === "player.vimeo.com" && parts[0] === "video" && parts[1] && /^\d+$/.test(parts[1])) return { provider: "Vimeo", src: `https://player.vimeo.com/video/${parts[1]}`, aspect: 16 / 9 };
  if (host === "loom.com" && (parts[0] === "share" || parts[0] === "embed") && parts[1] && ID.test(parts[1])) return { provider: "Loom", src: `https://www.loom.com/embed/${parts[1]}`, aspect: 16 / 9 };
  if (host === "figma.com" && ["file", "design", "proto", "board"].includes(parts[0] ?? "")) {
    return { provider: "Figma", src: `https://www.figma.com/embed?embed_host=based&url=${encodeURIComponent(u.toString())}`, aspect: 4 / 3 };
  }
  if (host === "codepen.io" && parts[1] === "pen" && parts[2] && ID.test(parts[2])) return { provider: "CodePen", src: `https://codepen.io/${parts[0]}/embed/${parts[2]}?default-tab=result`, aspect: 4 / 3 };
  if (host === "open.spotify.com" && ["track", "album", "playlist", "episode", "show"].includes(parts[0] ?? "") && parts[1] && ID.test(parts[1])) {
    return { provider: "Spotify", src: `https://open.spotify.com/embed/${parts[0]}/${parts[1]}`, aspect: parts[0] === "track" ? 4 : 16 / 9 };
  }
  if ((host === "google.com" || host === "maps.google.com") && parts[0] === "maps" && parts[1] === "embed") return { provider: "Google Maps", src: u.toString(), aspect: 4 / 3 };
  return undefined;
}

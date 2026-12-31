// Sheet prose as plain words (pure): dnd5e's inline references rendered as what they name.

export interface ProseNames {
  actor?: string;
  item?: string;
  /** The name of an item on the same sheet, by its id ("[[/item .abc]]"). */
  itemOf?: (id: string) => string | undefined;
}

export function sheetText(html: unknown, cap: number, names: ProseNames = {}): string {
  const s = String(html ?? "")
    // Slips in the books' own data: "[[/item X]]attacks", "attacks.It can".
    .replace(/(\]\]|\})(?=[a-z])/g, "$1 ")
    .replace(/([a-z\]}]\.)(?=[A-Z])/g, "$1 ")
    .replace(/\[\[lookup @name[^\]]*\]\]/gi, names.actor ?? "it")
    .replace(/\[\[lookup @item\.name[^\]]*\]\]/gi, names.item ?? "it")
    .replace(/\[\[\/item ([^\]]+)\]\](?:\{([^}]*)\})?/gi, (_, ref: string, label?: string) => {
      if (label) return label;
      const id = ref.trim().match(/^\.?([A-Za-z0-9]{16})\b/)?.[1];
      return (id && names.itemOf?.(id)) || ref.replace(/\s+\w+=\S+/g, "").replace(/^\./, "");
    })
    .replace(/&(?:amp;)?Reference\[([^\]\s=]+)[^\]]*\](?:\{([^}]*)\})?/gi, (_, id, label) => {
      const word = String(label ?? id);
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .replace(/@\w+\[[^\]]*\]\{([^}]*)\}/g, "$1")
    .replace(/\[\[[^\]]*\]\]/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&rsquo;|&#39;/gi, "’")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
  return s.length > cap ? `${s.slice(0, cap - 1)}…` : s;
}

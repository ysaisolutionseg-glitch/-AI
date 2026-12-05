export function buildLeadsCSV(leads) {
  const headers = [
    "Timestamp",
    "Name",
    "Phone",
    "PropertyType",
    "Purpose",
    "Budget",
    "Location",
    "Score",
    "Classification",
    "Status",
    "Summary",
    "ContactedAt",
    "StatusChangedAt",
    "HandoffStatus",
    "HandoffSentAt",
  ];
  const escapeCell = (value) => {
    if (value === null || value === undefined) return "";
    let str = String(value);
    // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR).
    if (/^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [headers.map(escapeCell).join(",")];
  for (const lead of leads) {
    lines.push(
      [
        lead?.Timestamp,
        lead?.Name,
        lead?.Phone,
        lead?.PropertyType,
        lead?.Purpose,
        lead?.Budget,
        lead?.Location,
        lead?.Score,
        lead?.Classification,
        lead?.Status,
        lead?.Summary,
        lead?.ContactedAt,
        lead?.StatusChangedAt,
        lead?.HandoffStatus,
        lead?.HandoffSentAt,
      ]
        .map(escapeCell)
        .join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}`;
}

if (typeof window !== "undefined") {
  window.buildLeadsCSV = buildLeadsCSV;
}

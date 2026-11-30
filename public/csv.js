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
  ];
  const escapeCell = (value) => {
    if (value === null || value === undefined) return "";
    const str = String(value);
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

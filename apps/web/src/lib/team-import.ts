import type { Park, ParkTeam } from "./domain";

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

// Aceita vírgula, ponto e vírgula ou tabulação (o Excel em português exporta com ponto e vírgula).
export function parseCsv(text: string) {
  const source = text.replace(/^\uFEFF/, "");
  const firstLine = source.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = [";", "\t", ","].map(candidate => [candidate, firstLine.split(candidate).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') { cell += '"'; index++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) { row.push(cell); cell = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index++;
      row.push(cell); cell = "";
      if (row.some(value => value.trim())) rows.push(row);
      row = [];
    } else cell += char;
  }
  row.push(cell);
  if (row.some(value => value.trim())) rows.push(row);
  return rows;
}

const pickColumn = (headers: string[], terms: string[]) => {
  const candidates = headers.map((header, index) => ({ header: normalize(header), index })).filter(({ header }) => terms.some(term => header.includes(term)) && !/mail|\bid\b/.test(header));
  return candidates.sort((a, b) => a.header.length - b.header.length)[0]?.index ?? -1;
};

const cleanPeople = (value: string) => value.split(/[;\n]+/).map(name => name.replace(/<[^>]*>/g, "").trim()).filter(Boolean).join(", ");

export type TeamImport = { teams: Record<string, ParkTeam>; matched: number; total: number; missing: string[] };

// Cada linha da lista traz o parque em alguma coluna de texto; a equipe vem das colunas Supervisor, Líder e Stock Keeper.
export function buildTeams(rows: string[][], parks: Park[]): TeamImport {
  const headerIndex = rows.findIndex(row => row.some(cell => /supervisor|stock|l[ií]der|leader/i.test(cell)));
  if (headerIndex < 0) throw new Error("colunas");
  const headers = rows[headerIndex];
  const columns = { supervisor: pickColumn(headers, ["supervisor"]), leader: pickColumn(headers, ["lider", "leader"]), stockKeeper: pickColumn(headers, ["stock"]) };
  const teamColumns = new Set(Object.values(columns));
  const data = rows.slice(headerIndex + 1).map(row => ({
    cells: row.map((cell, index) => teamColumns.has(index) ? "" : normalize(cell)),
    team: { supervisor: columns.supervisor >= 0 ? cleanPeople(row[columns.supervisor] ?? "") : "", leader: columns.leader >= 0 ? cleanPeople(row[columns.leader] ?? "") : "", stockKeeper: columns.stockKeeper >= 0 ? cleanPeople(row[columns.stockKeeper] ?? "") : "" }
  })).filter(item => item.team.supervisor || item.team.leader || item.team.stockKeeper);
  const teams: Record<string, ParkTeam> = {};
  const missing: string[] = [];
  const parkNames = new Set(parks.map(park => normalize(park.name)));
  // A coluna do parque é a que mais bate com os nomes dos parques; outras colunas (ex.: Cliente "Copel") não podem competir com ela.
  let parkColumn = -1;
  let bestMatches = 0;
  for (let index = 0; index < headers.length; index++) {
    if (teamColumns.has(index)) continue;
    const matches = data.filter(item => parkNames.has(item.cells[index] ?? "")).length;
    if (matches > bestMatches) { bestMatches = matches; parkColumn = index; }
  }
  for (const park of parks) {
    const name = normalize(park.name);
    const boundary = new RegExp(`(^|[^a-z0-9])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`);
    let found;
    if (parkColumn >= 0) {
      // Texto que é exatamente o nome de outro parque (ex.: "Vilas IV") nunca vale para este (ex.: "Vilas").
      found = data.find(item => item.cells[parkColumn] === name) ?? data.find(item => { const text = item.cells[parkColumn] ?? ""; return text.length >= 4 && !parkNames.has(text) && boundary.test(text); });
    } else {
      const texts = (item: (typeof data)[number]) => item.cells.filter(Boolean);
      found = data.find(item => texts(item).includes(name)) ?? data.find(item => texts(item).some(text => text.length >= 4 && !parkNames.has(text) && boundary.test(text)));
    }
    if (found) teams[park.id] = found.team; else missing.push(park.name);
  }
  return { teams, matched: Object.keys(teams).length, total: parks.length, missing };
}

// Entradas enviadas pelo fluxo do Power Automate: objetos com parque, supervisor, lider e stockKeeper.
// Aceita texto, número, pessoa ({DisplayName}) ou lista de pessoas, pois o conector do SharePoint devolve esses formatos.
const entryText = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(entryText).filter(Boolean).join("; ");
  if (value && typeof value === "object") {
    const person = value as Record<string, unknown>;
    return entryText(person.DisplayName ?? person.displayName ?? person.Title ?? person.Value ?? person.LookupValue ?? "");
  }
  return "";
};
const entryField = (entry: Record<string, unknown>, ...names: string[]) => {
  const key = Object.keys(entry).find(candidate => names.includes(normalize(candidate).replace(/[^a-z]/g, "")));
  return key ? entryText(entry[key]) : "";
};
export function teamsFromEntries(entries: unknown[], parks: Park[]) {
  const rows = [["Parque", "Supervisor", "Líder Técnico", "Stock Keeper"]];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    rows.push([entryField(item, "parque", "park", "title", "titulo"), entryField(item, "supervisor"), entryField(item, "lider", "lidertecnico", "leader"), entryField(item, "stockkeeper", "stock")]);
  }
  return buildTeams(rows, parks);
}

// Resumo do que o app recebeu, para diagnosticar colunas ou parques não reconhecidos.
export function describeRows(rows: string[][], parks: Park[]) {
  const headers = rows[0] ?? [];
  const body = rows.slice(1);
  const filled = (index: number) => body.filter(row => (row[index] ?? "").trim()).length;
  const teamHeaders = headers.map((header, index) => ({ header, index })).filter(({ header }) => /supervisor|stock|l[ií]der|leader/i.test(header));
  const lines = [
    `Linhas recebidas: ${body.length}. Colunas (${headers.length}): ${headers.join(" | ") || "nenhuma"}.`,
    teamHeaders.length ? `Colunas de equipe: ${teamHeaders.map(({ header, index }) => `${header} (${filled(index)} preenchidas)`).join("; ")}.` : "Nenhuma coluna com Supervisor, Líder/Leader ou Stock Keeper no cabeçalho.",
  ];
  const known = new Set(parks.map(park => normalize(park.name)));
  const best = headers.map((header, index) => ({ header, matches: body.filter(row => known.has(normalize(row[index] ?? ""))).length })).sort((a, b) => b.matches - a.matches)[0];
  lines.push(best && best.matches ? `Coluna com nomes de parque: ${best.header} (${best.matches} linhas batem com os 54 parques do app).` : "Nenhuma coluna tem nomes iguais aos dos parques do app.");
  const sample = body.find(row => row.some(cell => cell.trim()));
  if (sample) lines.push(`Primeira linha: ${headers.map((header, index) => `${header}=${(sample[index] ?? "").slice(0, 40)}`).slice(0, 14).join(" | ")}.`);
  return lines.join("\n");
}

export async function readTextFile(file: File) {
  const buffer = await file.arrayBuffer();
  const utf8 = new TextDecoder("utf-8").decode(buffer);
  return utf8.includes("\uFFFD") ? new TextDecoder("windows-1252").decode(buffer) : utf8;
}

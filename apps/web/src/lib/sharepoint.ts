import { PublicClientApplication } from "@azure/msal-browser";
import type { ParkTeam } from "./domain";

const clientId = process.env.NEXT_PUBLIC_MSAL_CLIENT_ID;
const tenantId = process.env.NEXT_PUBLIC_MSAL_TENANT_ID ?? "c0701940-7b3f-4116-a59f-159078bc3c63";
const SITE = "vestas.sharepoint.com:/sites/DEP-PlanningBR5";
const LIST = "MRP AREA";
const SCOPES = ["https://graph.microsoft.com/Sites.Read.All"];
const GRAPH = "https://graph.microsoft.com/v1.0";

export const sharepointConfigured = Boolean(clientId);

type Column = { name: string; displayName: string };
type Fields = Record<string, unknown>;
type Row = { fields: Fields };
type Cache = { siteId: string; columns: Column[]; rows: Row[]; users: Map<string, string> };

let application: Promise<PublicClientApplication> | undefined;
let cache: Promise<Cache> | undefined;

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

function msal() {
  application ??= (async () => {
    const instance = new PublicClientApplication({
      auth: { clientId: clientId!, authority: `https://login.microsoftonline.com/${tenantId}`, redirectUri: `${window.location.origin}${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/auth-popup.html` },
      cache: { cacheLocation: "sessionStorage" }
    });
    await instance.initialize();
    return instance;
  })();
  return application;
}

export async function sharepointSignedIn() {
  if (!sharepointConfigured) return false;
  const instance = await msal();
  return instance.getAllAccounts().length > 0;
}

export async function sharepointSignIn() {
  const instance = await msal();
  const result = await instance.loginPopup({ scopes: SCOPES });
  instance.setActiveAccount(result.account);
}

async function accessToken() {
  const instance = await msal();
  const account = instance.getActiveAccount() ?? instance.getAllAccounts()[0];
  if (!account) throw new Error("login");
  try { return (await instance.acquireTokenSilent({ scopes: SCOPES, account })).accessToken; }
  catch { return (await instance.acquireTokenPopup({ scopes: SCOPES, account })).accessToken; }
}

async function graph<T>(path: string): Promise<T> {
  const response = await fetch(path.startsWith("http") ? path : `${GRAPH}${path}`, { headers: { Authorization: `Bearer ${await accessToken()}` } });
  if (!response.ok) throw new Error(response.status === 403 || response.status === 401 ? "permissao" : `graph-${response.status}`);
  return response.json() as Promise<T>;
}

async function loadList(): Promise<Cache> {
  const site = await graph<{ id: string }>(`/sites/${SITE}`);
  const base = `/sites/${site.id}/lists/${encodeURIComponent(LIST)}`;
  const columns = (await graph<{ value: Column[] }>(`${base}/columns`)).value;
  const rows: Row[] = [];
  let next: string | undefined = `${base}/items?$expand=fields&$top=999`;
  while (next && rows.length < 10000) {
    const page: { value: Row[]; "@odata.nextLink"?: string } = await graph(next);
    rows.push(...page.value);
    next = page["@odata.nextLink"];
  }
  return { siteId: site.id, columns, rows, users: new Map() };
}

async function userName(data: Cache, id: string) {
  if (!data.users.has(id)) {
    try {
      const user = await graph<{ fields?: { Title?: string } }>(`/sites/${data.siteId}/lists/${encodeURIComponent("User Information List")}/items/${id}?$expand=fields`);
      data.users.set(id, user.fields?.Title ?? "");
    } catch { data.users.set(id, ""); }
  }
  return data.users.get(id) ?? "";
}

async function readColumn(data: Cache, fields: Fields, column: Column) {
  const names: string[] = [];
  const push = async (value: unknown): Promise<void> => {
    if (typeof value === "string" || typeof value === "number") names.push(String(value));
    else if (Array.isArray(value)) for (const item of value) await push(item);
    else if (value && typeof value === "object") {
      const entry = value as Record<string, unknown>;
      const text = entry.LookupValue ?? entry.Title ?? entry.DisplayName ?? entry.displayName;
      if (typeof text === "string") names.push(text);
    }
  };
  await push(fields[column.name]);
  if (!names.length) {
    const ids = fields[`${column.name}LookupId`];
    for (const id of Array.isArray(ids) ? ids : ids ? [ids] : []) { const name = await userName(data, String(id)); if (name) names.push(name); }
  }
  return names.join(", ");
}

const findColumn = (columns: Column[], ...terms: string[]) => columns.find(column => terms.some(term => normalize(column.displayName).includes(term)));

// A lista pode trazer o parque em qualquer coluna de texto; compara o nome do parque com os valores textuais de cada linha.
function matchRow(rows: Row[], parkName: string, ignored: Set<string>) {
  const target = normalize(parkName);
  const texts = (row: Row) => Object.entries(row.fields).filter(([key, value]) => typeof value === "string" && !ignored.has(key) && !key.startsWith("@")).map(([, value]) => normalize(value as string));
  return rows.find(row => texts(row).some(text => text === target))
    ?? rows.find(row => texts(row).some(text => text.length >= 3 && (text.includes(target) || target.includes(text))));
}

export type TeamLookup = { team?: ParkTeam; reason?: "sem-linha" | "sem-colunas" };

export async function lookupParkTeam(parkName: string): Promise<TeamLookup> {
  cache ??= loadList().catch(failure => { cache = undefined; throw failure; });
  const data = await cache;
  const supervisor = findColumn(data.columns, "supervisor");
  const leader = findColumn(data.columns, "lider", "leader");
  const stockKeeper = findColumn(data.columns, "stock");
  if (!supervisor && !leader && !stockKeeper) return { reason: "sem-colunas" };
  const ignored = new Set([supervisor, leader, stockKeeper].filter(Boolean).map(column => column!.name));
  const row = matchRow(data.rows, parkName, ignored);
  if (!row) return { reason: "sem-linha" };
  const read = async (column?: Column) => column ? readColumn(data, row.fields, column) : "";
  return { team: { supervisor: await read(supervisor), leader: await read(leader), stockKeeper: await read(stockKeeper) } };
}

import { PublicClientApplication, type AccountInfo } from "@azure/msal-browser";

const clientId = process.env.NEXT_PUBLIC_MSAL_CLIENT_ID;
const tenantId = process.env.NEXT_PUBLIC_MSAL_TENANT_ID ?? "c0701940-7b3f-4116-a59f-159078bc3c63";
const SITE = "vestas.sharepoint.com:/sites/DEP-PlanningBR5";
const LIST = "MRP AREA";
const SCOPES = ["https://graph.microsoft.com/Sites.Read.All"];
const GRAPH = "https://graph.microsoft.com/v1.0";

export const sharepointConfigured = Boolean(clientId);

type Column = { name: string; displayName: string; hidden?: boolean };
type Fields = Record<string, unknown>;
type Row = { fields: Fields };

let application: Promise<PublicClientApplication> | undefined;
let cachedRows: Promise<string[][]> | undefined;

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

function msal() {
  application ??= (async () => {
    const instance = new PublicClientApplication({
      auth: { clientId: clientId!, authority: `https://login.microsoftonline.com/${tenantId}`, redirectUri: `${window.location.origin}${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/auth-popup.html` },
      cache: { cacheLocation: "localStorage" }
    });
    await instance.initialize();
    return instance;
  })();
  return application;
}

async function account(): Promise<AccountInfo | undefined> {
  const instance = await msal();
  return instance.getActiveAccount() ?? instance.getAllAccounts()[0];
}

// Tenta entrar sem interação (sessão Microsoft já aberta no navegador); retorna falso se for preciso clicar em "Conectar".
export async function sharepointSignedIn() {
  if (!sharepointConfigured) return false;
  if (await account()) return true;
  try {
    const result = await (await msal()).ssoSilent({ scopes: SCOPES });
    (await msal()).setActiveAccount(result.account);
    return true;
  } catch { return false; }
}

export async function sharepointSignIn() {
  const instance = await msal();
  const result = await instance.loginPopup({ scopes: SCOPES });
  instance.setActiveAccount(result.account);
}

async function accessToken() {
  const instance = await msal();
  const current = await account();
  if (!current) throw new Error("login");
  try { return (await instance.acquireTokenSilent({ scopes: SCOPES, account: current })).accessToken; }
  catch { return (await instance.acquireTokenPopup({ scopes: SCOPES, account: current })).accessToken; }
}

async function graph<T>(path: string): Promise<T> {
  const response = await fetch(path.startsWith("http") ? path : `${GRAPH}${path}`, { headers: { Authorization: `Bearer ${await accessToken()}` } });
  if (!response.ok) throw new Error(response.status === 403 || response.status === 401 ? "permissao" : response.status === 404 ? "lista" : `graph-${response.status}`);
  return response.json() as Promise<T>;
}

// Colunas de pessoa chegam como "<Coluna>LookupId" (id na User Information List); resolve para o nome de exibição.
async function resolveUser(siteId: string, users: Map<string, string>, id: string) {
  if (!users.has(id)) {
    try {
      const user = await graph<{ fields?: { Title?: string } }>(`/sites/${siteId}/lists/${encodeURIComponent("User Information List")}/items/${id}?$expand=fields($select=Title)`);
      users.set(id, user.fields?.Title ?? "");
    } catch { users.set(id, ""); }
  }
  return users.get(id) ?? "";
}

function plainText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(plainText).filter(Boolean).join("; ");
  if (value && typeof value === "object") {
    const entry = value as Record<string, unknown>;
    return plainText(entry.LookupValue ?? entry.DisplayName ?? entry.Title ?? entry.displayName ?? "");
  }
  return "";
}

const isTeamColumn = (column: Column) => /supervisor|lider|leader|stock/.test(normalize(column.displayName)) && !/mail/.test(normalize(column.displayName));

async function loadRows(): Promise<string[][]> {
  const site = await graph<{ id: string }>(`/sites/${SITE}`);
  const base = `/sites/${site.id}/lists/${encodeURIComponent(LIST)}`;
  const columns = (await graph<{ value: Column[] }>(`${base}/columns`)).value.filter(column => !column.hidden && !/^(_|id$|content ?type|attachments|edit|version|folder|item ?child|compliance|app )/i.test(column.name));
  const rows: Row[] = [];
  let next: string | undefined = `${base}/items?$expand=fields&$top=999`;
  while (next && rows.length < 10000) {
    const page: { value: Row[]; "@odata.nextLink"?: string } = await graph(next);
    rows.push(...page.value);
    next = page["@odata.nextLink"];
  }
  const users = new Map<string, string>();
  const table: string[][] = [columns.map(column => column.displayName)];
  for (const row of rows) {
    const cells: string[] = [];
    for (const column of columns) {
      let value = plainText(row.fields[column.name]);
      if (!value && isTeamColumn(column)) {
        const ids = row.fields[`${column.name}LookupId`];
        const names: string[] = [];
        for (const id of Array.isArray(ids) ? ids : ids ? [ids] : []) { const name = await resolveUser(site.id, users, String(id)); if (name) names.push(name); }
        value = names.join("; ");
      }
      cells.push(value);
    }
    table.push(cells);
  }
  return table;
}

// Linhas da lista em texto (cabeçalho + valores), lidas com o login do próprio usuário; mantidas em memória na sessão.
export function loadMrpAreaRows(force = false) {
  if (force || !cachedRows) cachedRows = loadRows().catch(failure => { cachedRows = undefined; throw failure; });
  return cachedRows;
}

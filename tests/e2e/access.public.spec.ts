import { test, expect, type Page } from "@playwright/test";
import { parksSeed, type Minute, type Park } from "../../apps/web/src/lib/domain";

const accessPassword = "senha-de-teste-e2e-123";
const parks: Park[] = parksSeed;

function cloudMock(extra: Record<string, unknown> = {}) {
  let state: { minutes: Minute[]; parks: Park[] } & Record<string, unknown> = { minutes: [], parks: structuredClone(parks), ...extra };
  let revision = 1;
  return async (page: Page, options: { offline?: boolean; saveFails?: boolean } = {}) => {
    await page.route("https://windplanner-test.supabase.co/**", async route => {
      const url = route.request().url();
      const body = route.request().method() === "POST" ? route.request().postDataJSON() : null;
      if (url.includes("/rpc/wp_load_workspace")) {
        if (options.offline) { await route.fulfill({ status: 503, json: { message: "Offline" } }); return; }
        if (body.access_password !== accessPassword) { await route.fulfill({ status: 401, json: { code: "42501", message: "Invalid access password" } }); return; }
        await route.fulfill({ json: { data: state, revision } });
      } else if (url.includes("/rpc/save_wp_workspace")) {
        if (options.saveFails) { await route.fulfill({ status: 503, json: { message: "Offline" } }); return; }
        if (body.access_password !== accessPassword) { await route.fulfill({ status: 401, json: { code: "42501", message: "Invalid access password" } }); return; }
        expect(body.expected_revision).toBe(revision);
        state = body.payload; revision++;
        await route.fulfill({ json: revision });
      } else await route.fulfill({ status: 404, json: { message: "Not found" } });
    });
  };
}

async function unlock(page: Page, password = accessPassword) {
  await page.getByLabel("Senha de acesso").fill(password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
}

async function navigate(page: Page, name: string) {
  if (await page.getByRole("button", { name: "Abrir menu", exact: true }).isVisible()) await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.getByRole("navigation", { name: "Navegação principal" }).getByRole("button", { name, exact: true }).click();
}

test("sem senha não consulta a nuvem nem revela atas, mesmo com dados locais no navegador", async ({ page }) => {
  const reads: string[] = [];
  page.on("request", request => { if (request.url().includes("/rpc/wp_load_workspace")) reads.push(request.url()); });
  await page.addInitScript(() => {
    sessionStorage.setItem("wind-planner-access-v1", "unlocked");
    localStorage.setItem("wind-planner-v1", JSON.stringify({ parks: [{ id: "local", name: "CONTEUDO LOCAL PRIVADO" }], minutes: [], role: "Administrador" }));
  });
  await cloudMock()(page);
  await page.goto("./");
  await expect(page.getByText("Acesso privado · senha compartilhada", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Senha de acesso")).toBeVisible();
  await expect(page.getByRole("button", { name: "Nova ata", exact: true })).toHaveCount(0);
  await expect(page.locator(".topbar")).toHaveCount(0);
  await expect(page.getByText("CONTEUDO LOCAL PRIVADO")).toHaveCount(0);
  expect(reads).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("senha errada mostra erro e não libera as atas", async ({ page }) => {
  await cloudMock()(page);
  await page.goto("./");
  await unlock(page, "senha-errada-123");
  await expect(page.locator("#login-error")).toContainText("Senha incorreta. Tente novamente.");
  await expect(page.locator(".topbar")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Nova ata", exact: true })).toHaveCount(0);
});

test("senha correta libera as pastas, cria uma ata e a recupera em outra sessão", async ({ page, browser }) => {
  const mock = cloudMock();
  await mock(page);
  await page.goto("./");
  await unlock(page);
  await expect(page.getByRole("button", { name: "Nova ata", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Nova ata", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Parque eólico *").locator("option")).toHaveCount(54);
  await dialog.getByLabel("Parque eólico *").selectOption({ label: "Vilas IV" });
  await dialog.getByLabel(/^Dispatcher/).fill("ATRRO");
  await dialog.getByLabel("Participantes *").fill("Equipe de planejamento");
  const saved = page.waitForResponse(response => response.url().includes("/rpc/save_wp_workspace"));
  await dialog.getByRole("button", { name: "Salvar rascunho", exact: true }).click();
  expect((await saved).ok()).toBe(true);
  await expect(page.getByText("Atas privadas na nuvem")).toHaveCount(0);
  const second = await browser.newContext();
  try {
    const secondPage = await second.newPage(); await mock(secondPage);
    await secondPage.goto("http://127.0.0.1:3100/Ata_Prog_Semanal/");
    await unlock(secondPage);
    await expect(secondPage.locator(".table-title")).toContainText("Vilas IV");
    await secondPage.locator(".table-title").click();
    await expect(secondPage.getByLabel("Participantes *")).toHaveValue("Equipe de planejamento");
  } finally { await second.close(); }
});

test("lista MRP AREA importada é salva na nuvem e carrega a equipe em outra sessão", async ({ page, browser }) => {
  const mock = cloudMock();
  await mock(page);
  await page.goto("./");
  await unlock(page);
  await page.getByRole("button", { name: "Nova ata", exact: true }).click();
  const saved = page.waitForResponse(response => response.url().includes("/rpc/save_wp_workspace"));
  await page.getByRole("dialog").locator('input[type="file"][accept*=".csv"]').setInputFiles({ name: "MRP AREA.csv", mimeType: "text/csv", buffer: Buffer.from("Parque;Supervisor;Líder Técnico;Stock Keeper\r\nAngicos;Ana Souza;Bruno Lima;Carla Dias\r\n", "utf8") });
  expect((await saved).ok()).toBe(true);
  const second = await browser.newContext();
  try {
    const secondPage = await second.newPage(); await mock(secondPage);
    await secondPage.goto("http://127.0.0.1:3100/Ata_Prog_Semanal/");
    await unlock(secondPage);
    await secondPage.getByRole("button", { name: "Nova ata", exact: true }).click();
    await expect(secondPage.getByRole("dialog").getByLabel(/^Participantes/)).toHaveValue(/Supervisor: Ana Souza\nLíder Técnico: Bruno Lima\nStock Keeper: Carla Dias/);
  } finally { await second.close(); }
});

test("lista enviada pelo SharePoint fica retida até a senha e é salva na nuvem", async ({ page }) => {
  await cloudMock()(page);
  await page.goto("./");
  await page.evaluate(() => window.dispatchEvent(new MessageEvent("message", { origin: "https://vestas.sharepoint.com", data: { type: "wind-planner-teams", rows: [["Parque", "Supervisor", "Líder Técnico", "Stock Keeper"], ["Angicos", "Ana Souza", "Bruno Lima", "Carla Dias"]] } })));
  await expect(page.getByLabel("Senha de acesso")).toBeVisible();
  const saved = page.waitForResponse(response => response.url().includes("/rpc/save_wp_workspace"));
  await unlock(page);
  await expect(page.getByRole("status").filter({ hasText: "sincronizada do SharePoint: 1 de 54" })).toBeVisible();
  expect((await saved).ok()).toBe(true);
});

test("equipe sincronizada automaticamente pelo servidor preenche a ata sem nenhuma ação do usuário", async ({ page }) => {
  const entries = [
    { parque: "Angicos", supervisor: { DisplayName: "Ana Souza", Email: "ana@x.com" }, lider: [{ DisplayName: "Bruno Lima" }, { DisplayName: "Elisa Rocha" }], stockKeeper: "Carla Dias" },
    { parque: "Vilas IV", supervisor: "Diego Alves", lider: "Fábio Neto", stockKeeper: "" }
  ];
  await cloudMock({ parkTeamEntries: entries, parkTeamEntriesInfo: { updatedAt: "2026-12-01T09:00:00Z", source: "SharePoint · MRP AREA (automático)" } })(page);
  await page.goto("./");
  await unlock(page);
  await page.getByRole("button", { name: "Nova ata", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Parque eólico *").selectOption({ label: "Angicos" });
  await expect(dialog.getByLabel(/^Participantes/)).toHaveValue(/Supervisor: Ana Souza\nLíder Técnico: Bruno Lima, Elisa Rocha\nStock Keeper: Carla Dias/);
  await expect(dialog.getByText(/carregados da lista MRP AREA/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: /lista MRP AREA/ })).toHaveCount(0);
  await dialog.getByLabel(/^Participantes/).fill("Supervisor: Nome Ajustado");
  await expect(dialog.getByLabel(/^Participantes/)).toHaveValue("Supervisor: Nome Ajustado");
});

test("pasta abre histórico filtrado e permite criar ata", async ({ page }) => {
  await cloudMock()(page);
  await page.goto("./");
  await unlock(page);
  await expect(page.locator(".topbar")).toBeVisible();
  await navigate(page, "Parques eólicos");
  await expect(page.locator(".parks-table tbody tr")).toHaveCount(54);
  await page.locator(".parks-table tbody tr").filter({ hasText: "Vilas IV" }).last().getByRole("button", { name: /Consultar atas/ }).click();
  await expect(page.getByRole("button", { name: "Nova ata", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Nova ata", exact: true }).click();
  await expect(page.getByLabel("Parque eólico *")).toHaveValue(parks[20].id);
});

test("sair remove o workspace privado da tela", async ({ page }) => {
  await cloudMock()(page);
  await page.goto("./");
  await unlock(page);
  await expect(page.getByRole("button", { name: "Nova ata", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sair", exact: true }).click();
  await expect(page.getByLabel("Senha de acesso")).toBeVisible();
  await expect(page.getByText("Acesso privado · senha compartilhada", { exact: true })).toHaveCount(0);
  await expect(page.locator(".topbar")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Nova ata", exact: true })).toHaveCount(0);
});

test("falha de nuvem ao ler não libera criação nem demonstração local", async ({ page }) => {
  await cloudMock()(page, { offline: true });
  await page.goto("./");
  await unlock(page);
  await expect(page.locator("#login-error")).toContainText("Não foi possível ler a nuvem", { timeout: 20000 });
  await expect(page.locator(".topbar")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Nova ata", exact: true })).toHaveCount(0);
});

test("falha de salvamento é explícita e preserva o rascunho para exportar", async ({ page }) => {
  await cloudMock()(page, { saveFails: true });
  await page.goto("./");
  await unlock(page);
  await page.getByRole("button", { name: "Nova ata", exact: true }).click();
  await page.getByRole("dialog").getByLabel(/^Dispatcher/).fill("ATRRO");
  await page.getByRole("dialog").getByLabel("Participantes *").fill("Equipe de planejamento");
  await page.getByRole("button", { name: "Salvar rascunho", exact: true }).click();
  await expect(page.getByText(/Não foi possível salvar na nuvem/)).toBeVisible({ timeout: 20000 });
  await expect(page.locator(".table-title")).toContainText("Angicos");
  await page.getByRole("button", { name: "Sair", exact: true }).click();
  await expect(page.getByText(/Existem alterações não publicadas/)).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exportar", exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/\.json$/);
});

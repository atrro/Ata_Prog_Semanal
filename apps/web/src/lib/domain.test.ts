import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTeams, parseCsv, teamsFromEntries } from "./team-import";
import { canSend, checklistLabels, defaultLinks, defaultParticipants, mergeParticipants, minuteSchema, minutesSeed, nextVersion, parksSeed, safeUrl, sectionLabels } from "./domain";

test("entradas do fluxo do Power Automate aceitam texto, pessoa e lista de pessoas", () => {
  const result = teamsFromEntries([
    { parque: "Angicos", supervisor: { DisplayName: "Ana Souza", Email: "a@x.com" }, lider: [{ DisplayName: "Bruno" }, { DisplayName: "Elisa" }], stockKeeper: "Carla" },
    { Title: "Vilas IV", Supervisor: "Diego", Lider: null, "Stock Keeper": 7 },
    null
  ], parksSeed);
  assert.equal(result.matched, 2);
  assert.deepEqual(result.teams["park-01"], { supervisor: "Ana Souza", leader: "Bruno, Elisa", stockKeeper: "Carla" });
  assert.deepEqual(result.teams["park-21"], { supervisor: "Diego", leader: "", stockKeeper: "7" });
});

test("lista com o layout do SharePoint (parque na coluna Site) não confunde o cliente com o parque", () => {
  const rows = [
    ["Plant", "MRP Area", "Cliente", "Area", "Site", "Manager", "Supervisor", "Leader", "Stock Keeper", "Dispatcher"],
    ["56D0", "56D01010", "QAIR", "A1.1", "Angicos", "Paulo E.", "Arthur H.", "Francisco W.", "Gorgonio B.", "Fiamma R."],
    ["56C6", "56C61010", "Copel", "A1.1", "Aventura", "Paulo E.", "Arthur H.", "Nagdiel B.", "Gorgonio B.", "Fiamma R."],
    ["56A8", "56A81010", "Copel", "A1.5", "Copel", "Paulo E.", "Darley G.", "João Victor", "Edgar H.", "Lindemberg"],
    ["56A5", "56A51010", "CGN", "A1.5", "CGN", "Paulo E.", "Darley G.", "Carlos M.", "Elias A.", "Lindemberg"],
    ["56H8", "56H81010", "Rio Energy", "A1.4", "Esquina do Vento", "Paulo E.", "Cleilton B.", "", "", ""]
  ];
  const result = buildTeams(rows, parksSeed);
  assert.equal(result.matched, 5);
  assert.deepEqual(result.teams["park-40"], { supervisor: "Darley G.", leader: "João Victor", stockKeeper: "Edgar H." });
  assert.deepEqual(result.teams["park-02"], { supervisor: "Arthur H.", leader: "Nagdiel B.", stockKeeper: "Gorgonio B." });
  assert.deepEqual(result.teams["park-54"], { supervisor: "Cleilton B.", leader: "", stockKeeper: "" });
});

test("importa a lista MRP AREA em CSV (ponto e vírgula, aspas e acentos) e liga cada parque à sua equipe", () => {
  const csv = '\uFEFFÁrea MRP;Parque;Supervisor;Líder Técnico;Stock Keeper;Supervisor E-mail\r\n1;Angicos;"Ana Souza";"Bruno Lima";Carla Dias;ana@x.com\r\n2;"Vilas IV";Diego Alves;"Elisa; Fábio";;d@x.com\r\n3;Outro Parque;Zé;Zé;Zé;z@x.com\r\n';
  const result = buildTeams(parseCsv(csv), parksSeed);
  assert.equal(result.matched, 2);
  assert.deepEqual(result.teams["park-01"], { supervisor: "Ana Souza", leader: "Bruno Lima", stockKeeper: "Carla Dias" });
  assert.deepEqual(result.teams["park-21"], { supervisor: "Diego Alves", leader: "Elisa, Fábio", stockKeeper: "" });
  assert.equal(result.missing.length, parksSeed.length - 2);
  assert.throws(() => buildTeams(parseCsv("a;b\r\n1;2"), parksSeed), /colunas/);
});

test("equipe do parque substitui só as linhas de supervisor, líder e stock keeper", () => {
  const filled = mergeParticipants("Supervisor:\nLíder Técnico: Antigo\nStock Keeper:\nOutros participantes: Equipe de campo", { supervisor: "Ana Souza", leader: "Bruno Lima", stockKeeper: "" });
  assert.equal(filled, "Supervisor: Ana Souza\nLíder Técnico: Bruno Lima\nStock Keeper:\nOutros participantes: Equipe de campo");
  assert.equal(mergeParticipants("Outros participantes:", { supervisor: "Ana" }), "Supervisor: Ana\nOutros participantes:");
  assert.ok(!defaultParticipants.includes("Planejador"));
});

test("modelo da ata tem Capacity Levelling e Documentação após Feriados, sem Ações Necessárias e com links padrão", () => {
  const holidays = sectionLabels.indexOf("Feriados da Semana");
  assert.equal(sectionLabels[holidays + 1], "Capacity Levelling");
  assert.equal(sectionLabels[holidays + 2], "Documentação");
  assert.ok(!sectionLabels.includes("Ações Necessárias"));
  assert.ok(checklistLabels.includes("Documentação"));
  assert.deepEqual(defaultLinks.map(link => link.title), ["Dash programação semanal", "Documentação", "Ordens abertas", "Planejamento mensal", "Eficiência semanal"]);
  assert.ok(defaultLinks.every(link => safeUrl(link.url)));
});

test("envio exige checklist completo, participantes e conteúdo", () => {
  assert.equal(canSend(minutesSeed[0]), false);
  assert.equal(canSend({ ...minutesSeed[0], checklist: checklistLabels }), true);
  assert.equal(canSend({ ...minutesSeed[0], checklist: checklistLabels, sections: [] }), false);
});
test("versionamento preserva auditoria anterior", () => {
  const original = minutesSeed[0];
  const updated = nextVersion(original, "Ana Martins", "Ata editada");
  assert.equal(updated.version, original.version + 1);
  assert.equal(updated.audit.length, original.audit.length + 1);
  assert.equal(original.audit.length, 1);
});
test("links rejeitam protocolos executáveis", () => {
  assert.equal(safeUrl("javascript:alert(1)"), null);
  assert.equal(safeUrl("data:text/html,test"), null);
  assert.equal(safeUrl("https://teams.microsoft.com"), "https://teams.microsoft.com/");
});
test("campos obrigatórios e semana são validados", () => {
  assert.equal(minuteSchema.safeParse({ ...minutesSeed[0], week: 54 }).success, false);
  assert.equal(minuteSchema.safeParse(minutesSeed[0]).success, true);
});

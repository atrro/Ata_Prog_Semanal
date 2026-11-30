import { test } from "node:test";
import assert from "node:assert/strict";
import { canSend, checklistLabels, defaultLinks, defaultParticipants, mergeParticipants, minuteSchema, minutesSeed, nextVersion, safeUrl, sectionLabels } from "./domain";

test("equipe do parque substitui só as linhas de supervisor, líder e stock keeper", () => {
  const filled = mergeParticipants("Supervisor:\nLíder Técnico: Antigo\nStock Keeper:\nOutros participantes: Equipe de campo", { supervisor: "Ana Souza", leader: "Bruno Lima", stockKeeper: "" });
  assert.equal(filled, "Supervisor: Ana Souza\nLíder Técnico: Bruno Lima\nStock Keeper:\nOutros participantes: Equipe de campo");
  assert.equal(mergeParticipants("Outros participantes:", { supervisor: "Ana" }), "Supervisor: Ana\nOutros participantes:");
  assert.ok(!defaultParticipants.includes("Planejador"));
});

test("modelo da ata tem Documentação após Feriados, sem Ações Necessárias e com links padrão", () => {
  assert.equal(sectionLabels[sectionLabels.indexOf("Feriados da Semana") + 1], "Documentação");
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

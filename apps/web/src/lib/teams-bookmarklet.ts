export const SHAREPOINT_ORIGIN = "https://vestas.sharepoint.com";
export const TEAMS_MESSAGE = "wind-planner-teams";
export const TEAMS_ACK = "wind-planner-ack";

const SITE = "/sites/DEP-PlanningBR5";
const LIST = "MRP AREA";

// Roda na página do SharePoint (mesma origem, com a sessão do usuário): lê todos os itens da lista como texto de exibição
// e envia ao app por postMessage. A janela do app é aberta antes do fetch para não ser bloqueada como pop-up.
export function teamsBookmarkletSource(appUrl: string) {
  const code = `(async()=>{
if(location.hostname!==${JSON.stringify(new URL(SHAREPOINT_ORIGIN).hostname)}){alert("Este favorito só funciona com a lista MRP AREA aberta no SharePoint da Vestas (vestas.sharepoint.com). Abra a lista lá e clique no favorito de novo; você está em "+location.hostname+".");return}
var A=${JSON.stringify(appUrl)},O=${JSON.stringify(new URL(appUrl).origin)};
var w=window.open(A,"windplanner");
var U="";
try{
var B=location.origin+${JSON.stringify(SITE)}+"/_api/web/lists/getbytitle('"+encodeURIComponent(${JSON.stringify(LIST)})+"')";
var H={credentials:"include",headers:{Accept:"application/json;odata=nometadata"}};
var G=async function(u){U=u;var r=await fetch(u,H);if(!r.ok)throw new Error("HTTP "+r.status);return r.json()};
var F=(await G(B+"/fields?$select=Title,InternalName,Hidden,TypeAsString&$filter=Hidden eq false")).value.filter(function(f){return ["Computed","Attachments","ContentTypeId","File","Thumbnail"].indexOf(f.TypeAsString)<0}).slice(0,80);
var R=[F.map(function(f){return f.Title})];
var u=B+"/items?$select="+F.map(function(f){return "FieldValuesAsText/"+f.InternalName}).join(",")+"&$expand=FieldValuesAsText&$top=5000";
while(u){var d=await G(u);d.value.forEach(function(i){var t=i.FieldValuesAsText||{};R.push(F.map(function(f){var v=t[f.InternalName];return v==null?"":String(v)}))});u=d["odata.nextLink"]||d["@odata.nextLink"]}
if(!R.slice(1).some(function(r){return r.some(function(c){return c})}))throw new Error("a leitura não trouxe valores (colunas: "+R[0].slice(0,12).join(", ")+")");
var t=setInterval(function(){if(w.closed){clearInterval(t);return}w.postMessage({type:${JSON.stringify(TEAMS_MESSAGE)},rows:R},O)},700);
window.addEventListener("message",function(e){if(e.origin===O&&e.data&&e.data.type===${JSON.stringify(TEAMS_ACK)}){clearInterval(t);alert("Lista MRP AREA enviada ao Wind Planner ("+(R.length-1)+" linhas, "+R[0].length+" colunas). Entre no app para concluir a importação.")}});
setTimeout(function(){clearInterval(t)},900000)
}catch(e){if(w)w.close();alert("Não foi possível ler a lista MRP AREA: "+e.message+(U?" em "+U:"")+". Confirme que a lista está aberta no SharePoint da Vestas e que você tem acesso a ela.")}
})()`;
  return code.replace(/\n/g, "");
}

export const teamsBookmarkletHref = (appUrl: string) => `javascript:${encodeURIComponent(teamsBookmarkletSource(appUrl))}`;

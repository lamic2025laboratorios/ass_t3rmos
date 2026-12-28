/* ===================================================================
   LAMIC · Assinatura de Termos · paciente.js
   Página do paciente (assinar.html#t=TOKEN). Não usa login nem innerHTML:
   tudo o que vem do banco entra na tela com textContent.
   =================================================================== */
"use strict";

/* =====================================================
   PÁGINA DO PACIENTE (não precisa de login — o link secreto é a chave)
   ===================================================== */
const criar = (tag, props, ...filhos) => { const e = Object.assign(document.createElement(tag), props); e.append(...filhos); return e; };
function auditarPaciente(evento, token, p, detalhe = ""){
  return db.ref("auditoria").push({
    em: TS(), evento, uid: "paciente", nome: "paciente", token, pedido: p.pedido || "", unidade: p.unidade || "", detalhe: String(detalhe).slice(0, 400)
  }).catch(() => {});
}

/* ---------- Telas: aviso, token de acesso e termo ---------- */
function mostrarTela(id, esperando = false){   // esperando: a tela de carregamento continua por cima
  ["tAviso", "tEntrada", "tTermo"].forEach(t => { $("#" + t).hidden = t !== id; }); scrollTo(0, 0);
  if (!esperando) fimCarga();
}
function aviso(titulo, texto = "", tipo = "alerta"){   // tipo: alerta, ok ou espera
  document.body.classList.remove("sig-cheia");
  $("#avIcone").hidden = tipo === "espera"; $("#avIcone").classList.toggle("alerta", tipo === "alerta");
  $("#avAlerta").toggleAttribute("hidden", tipo !== "alerta"); $("#avOk").toggleAttribute("hidden", tipo !== "ok");
  $("#avTitulo").textContent = titulo; $("#avTexto").textContent = texto; $("#copia").hidden = true;
  mostrarTela("tAviso", tipo === "espera"); if (tipo !== "espera") $("#avTitulo").focus({preventScroll: true});
}
const semPermissao = e => /permission/i.test(String(e && (e.code || e.message)));
const LAB = "Peça um novo link ao atendimento do Laboratório LAMIC.";

/* Situação do link: o banco mostra isto a qualquer um, sem revelar o termo nem dados do paciente.
   "aberto" diz se o token certo já foi digitado (o banco só libera essa leitura nesse caso). */
async function situacao(token){
  const ler = c => db.ref("termos/" + token + "/" + c).once("value").then(s => s.val());
  const pode = c => ler(c).then(() => true, () => false);
  const [status, expiraEm, assinadoEm, bloqueadoEm, tentativas, cpfs, aberto, cpfOk] = await Promise.all([
    ...["publico/status", "publico/expiraEm", "publico/assinadoEm"].map(ler),
    ler("publico/bloqueadoEm").catch(() => null),
    ...["acesso/n", "conferencia/n"].map(ler),
    pode("acesso/aberto"), pode("conferencia/ok")
  ]);
  return {status, expiraEm, assinadoEm, bloqueadoEm, tentativas, cpfs, aberto, cpfOk};
}
/* Mostra o aviso certo quando o link não pode mais ser assinado; devolve true se mostrou.
   Assinado, vencido, cancelado ou bloqueado, o link fica encerrado: o banco não entrega mais o termo. */
const avisoExpirou = expiraEm => aviso("Este link expirou", `O prazo de ${CONFIG.VALIDADE_MIN} minutos para assinar terminou${expiraEm ? " em " + fmt(expiraEm) : ""}. ${LAB}`);
const bloqueado = em => aviso("Link encerrado por segurança", `Houve tentativas erradas demais de token ou de CPF, e este link foi encerrado${em ? " em " + fmt(em) : ""}. Ele não abre mais. ${LAB}`);
const jaAberto = () => aviso("Este link já foi aberto", "Por segurança, cada link abre em um único aparelho, e este já foi aberto em outro. Se foi você, abra de novo no mesmo celular e no mesmo navegador. Se não foi você, avise o atendimento do Laboratório LAMIC e peça um novo link.");
function linkEncerrado(s, token){
  const st = s.status && statusReal(s);
  if (!st) aviso("Link inválido", "Não encontramos este termo. " + LAB);
  else if (st === "ASSINADO") aviso("Este termo já foi assinado", `Assinado em ${fmt(s.assinadoEm)}. Por segurança, este link foi encerrado e não abre mais. Se precisar de uma cópia, peça ao atendimento do Laboratório LAMIC.`, "ok");
  else if (st === "EXPIRADO") avisoExpirou(s.expiraEm);
  else if (st === "CANCELADO") aviso("Este link foi cancelado", "Se você ainda precisa assinar, peça um novo link ao atendimento do Laboratório LAMIC.");
  else if (st === "BLOQUEADO") bloqueado(s.bloqueadoEm);
  else return false;
  $("#tTermo").replaceChildren();   // tira o termo e os dados digitados da página
  if (token) esquecerSessao(token);
  return true;
}
/* Encerra o link depois de 3 tokens errados ou 5 CPFs que não conferem (o banco confere a contagem) */
async function encerrar(token, motivo){
  await registrarEvento(token, "BLOQUEADO", motivo);   // antes de encerrar: depois o banco não aceita mais eventos
  try { await db.ref("termos/" + token + "/publico").update({status: "BLOQUEADO", bloqueadoEm: TS()}); } catch(e){ registrarErro("encerrar link", e); }
  esquecerSessao(token);
  bloqueado(Date.now());
  $("#tTermo").replaceChildren();   // tira o termo e os dados digitados da página
}

/* Acesso único: o link fica preso à primeira sessão que digitar o token certo. Depois disso o banco
   não aceita outra tentativa, então outro aparelho não abre o termo, mesmo com o link e o token.
   A sessão fica guardada só neste navegador (não é dado do paciente), para reabrir aqui mesmo. */
const chaveSessao = token => "lamic_sessao_" + token;
function sessaoGuardada(token){
  try { const v = JSON.parse(localStorage.getItem(chaveSessao(token))); return v && /^[a-f0-9]{40}$/.test(v.s) ? v.s : null; } catch(e){ return null; }
}
function guardarSessao(token, sessao, ate){ try { localStorage.setItem(chaveSessao(token), JSON.stringify({s: sessao, ate})); } catch(e){} }
function esquecerSessao(token){ try { localStorage.removeItem(chaveSessao(token)); } catch(e){} }
function limparSessoesVencidas(){   // de links de outros dias, já vencidos
  try { Object.keys(localStorage).filter(k => k.startsWith("lamic_sessao_")).forEach(k => {
    let v = null; try { v = JSON.parse(localStorage.getItem(k)); } catch(e){}
    if (!v || !(v.ate > Date.now())) localStorage.removeItem(k);
  }); } catch(e){}
}
const lerTermo = (token, sessao) => db.ref("termos/" + token + "/publico").orderByChild("sessao").endAt(sessao).once("value").then(s => s.val());   // as regras só liberam com a sessão certa

/* Token de acesso: cada tentativa é gravada antes da conferência, e as regras do banco param na 3ª.
   Sem servidor, é isso que impede alguém de testar todas as combinações. */
async function abrirSessao(token, codigo){   // devolve {p, sessao}, {restam} ou {ocupado}
  const ref = db.ref("termos/" + token + "/acesso"), n = (await ref.child("n").once("value")).val() || 0;
  if (n >= MAX_TOKEN) return {restam: 0};
  const sessao = aleatorioHex(20);
  try { await ref.set({n: n + 1, codigo, sessao}); }
  catch(e){   // o banco recusa nova tentativa quando o token certo já foi digitado em outro aparelho
    if (semPermissao(e) && (await situacao(token)).aberto) return {ocupado: true};
    throw e;
  }
  try { const p = await lerTermo(token, sessao); guardarSessao(token, sessao, p.expiraEm); return {p, sessao}; }
  catch(e){ if (!semPermissao(e)) throw e; return {restam: MAX_TOKEN - n - 1}; }
}

/* CPF de quem assina: o atendimento informou ao gerar o link. Cada conferência é contada no banco
   (no máximo 5), e o banco só confirma quando o CPF é o mesmo. O CPF esperado nunca vem para esta página. */
let cpfConferido = "";
async function conferirCpf(token, cpf, sessao){   // devolve {ok} ou {restam}
  const ref = db.ref("termos/" + token + "/conferencia"), n = (await ref.child("n").once("value")).val() || 0;
  if (n >= MAX_CPF){   // as 5 já foram usadas: só segue se a última conferiu (a assinatura ainda confere o CPF no banco)
    try { await ref.child("ok").once("value"); return {ok: true}; } catch(e){ if (!semPermissao(e)) throw e; return {restam: 0}; }
  }
  await ref.set({n: n + 1, cpf, sessao});
  try { await ref.child("ok").once("value"); return {ok: true}; }
  catch(e){ if (!semPermissao(e)) throw e; return {restam: MAX_CPF - n - 1}; }
}
/* Aparelho, sem dados pessoais: "Android · Chrome" */
function aparelho(){
  const u = navigator.userAgent;
  const so = /iPhone|iPad/.test(u) ? "iPhone/iPad" : /Android/.test(u) ? "Android" : /Windows/.test(u) ? "Windows" : /Mac OS/.test(u) ? "Mac" : "outro sistema";
  const nav = /SamsungBrowser/.test(u) ? "Samsung Internet" : /Edg\//.test(u) ? "Edge" : /Chrome\//.test(u) ? "Chrome" : /Firefox\//.test(u) ? "Firefox" : /Safari\//.test(u) ? "Safari" : "outro navegador";
  return so + " · " + nav;
}

async function iniciar(){
  aviso("Carregando o termo…", "", "espera");
  if (!firebaseOk) return aviso("Não foi possível carregar a página", "Verifique a sua conexão com a internet e abra o link de novo.");
  const token = location.hash.replace(/^#t=/, "");
  if (!/^[a-f0-9]{40}$/.test(token)) return aviso("Link inválido", "Este link está incompleto ou foi alterado. " + LAB);
  limparSessoesVencidas();
  let s;
  try { s = await situacao(token); } catch(e){ return aviso("Não foi possível abrir o termo", msgErro(e)); }
  if (linkEncerrado(s, token)) return;
  if (s.tentativas === null || s.cpfs === null) return aviso("Link inválido", "Este link é de uma versão antiga do sistema. " + LAB);
  if (!s.aberto && s.tentativas >= MAX_TOKEN) return encerrar(token, `${MAX_TOKEN} tokens incorretos`);
  if (s.cpfs >= MAX_CPF && !s.cpfOk) return encerrar(token, `${MAX_CPF} CPFs que não conferem`);
  if (s.aberto){   // o token certo já foi digitado: só a mesma sessão (este aparelho) continua
    const sessao = sessaoGuardada(token);
    if (sessao){
      try { const p = await lerTermo(token, sessao); if (p) return await telaTermo(token, p, sessao); }
      catch(e){ if (!semPermissao(e)) return aviso("Não foi possível abrir o termo", msgErro(e)); }
    }
    esquecerSessao(token);
    registrarEvento(token, "OUTRO_APARELHO", aparelho());
    return jaAberto();
  }
  registrarEvento(token, "ABERTO", aparelho());
  const restam = MAX_TOKEN - (s.tentativas || 0);
  $("#validade").textContent = `Você tem ${restam === 1 ? "1 tentativa" : restam + " tentativas"}. O link vale até ${fmtHora(s.expiraEm)} e abre em um único aparelho: use este mesmo celular até assinar.`;
  mostrarTela("tEntrada"); $("#senha").focus();
  $("#senha").oninput = e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 5); $("#senhaErr").textContent = ""; };
  $("#fEntrada").onsubmit = async e => {
    e.preventDefault();
    const err = m => { $("#senhaErr").textContent = m; }, b = $("#entrar"), codigo = $("#senha").value;
    if (b.disabled) return;
    if (codigo.length !== 5) return err("O token tem 5 letras e números.");
    err(""); b.disabled = true; b.textContent = "Conferindo…"; mostrarCarga("Conferindo o token…");
    try {
      const r = await abrirSessao(token, codigo);
      if (r.p){ registrarEvento(token, "TOKEN_OK", ""); return await telaTermo(token, r.p, r.sessao); }
      if (r.ocupado){ registrarEvento(token, "OUTRO_APARELHO", aparelho()); return jaAberto(); }
      if (!r.restam) return await encerrar(token, `${MAX_TOKEN} tokens incorretos`);
      registrarEvento(token, "TOKEN_ERRADO", `restam ${r.restam}`);
      err(`Token incorreto. Confira a mensagem do laboratório. ${r.restam === 1 ? "Resta 1 tentativa: se errar de novo, o link é encerrado." : `Restam ${r.restam} tentativas.`}`);
      $("#validade").textContent = `${r.restam === 1 ? "Resta 1 tentativa" : "Restam " + r.restam + " tentativas"}. O link vale até ${fmtHora(s.expiraEm)}.`;
      $("#senha").select();
    } catch(x){
      registrarErro("acesso", x);
      try { if (linkEncerrado(await situacao(token), token)) return; } catch(_){}
      err(semPermissao(x) ? "Não foi possível conferir o token. Tente de novo." : msgErro(x));
    } finally { b.disabled = false; b.textContent = "Acessar o termo"; fimCarga(); }
  };
}

async function telaTermo(token, p, sessao){
  const mod = await carregarModelo(p.modelo);
  if (!mod) return aviso("Termo indisponível", "Este modelo de termo não está disponível nesta página. Avise o laboratório.");
  const m = mod.m, doSistema = !!MODELOS[p.modelo];

  db.ref("termos/" + token + "/abertoEm").set(TS()).catch(() => {});   // registra a 1ª abertura (as seguintes o banco recusa)
  auditarPaciente("LINK_ABERTO", token, p, navigator.userAgent.slice(0, 300));

  $("#titulo").textContent = m.titulo;
  $("#menorItem").hidden = !doSistema; $("#privacidade").hidden = doSistema;
  const textoDoAviso = () => $("#termoBody").content.cloneNode(true);
  if (!doSistema){ $("#aceiteNome").textContent = `termo “${m.nome}”`; $("#textoPriv").replaceChildren(textoDoAviso()); }
  $("#venceEm").textContent = `Assine até ${fmtHora(p.expiraEm)}. Depois desse horário o link vence e não abre mais.`;
  mostrarTela("tTermo");

  const visor = $("#visor"), url = urlModelo(p.modelo, mod.bytes);
  visorPdf(visor, mod.bytes, url).catch(e => {
    registrarErro("leitor de PDF", e);
    visor.replaceChildren(criar("p", {className: "hint visor-falha"}, "Não foi possível mostrar o PDF aqui. ", criar("a", {href: url, target: "_blank", rel: "noopener"}, "Abrir o termo em PDF")));
    if (doSistema) visor.append(criar("div", {className: "visor-area"}, criar("div", {className: "termo"}, textoDoAviso())));
  });
  const aceitou = () => $("#aceite").checked && (doSistema || $("#aceitePriv").checked);
  let enviando = false;
  /* Venceram os 60 minutos com a página aberta: tira o termo da tela (o banco já recusa a assinatura).
     Se a assinatura estiver sendo enviada, o resultado do envio decide o aviso. */
  setTimeout(() => {
    if (enviando || $("#tTermo").hidden) return;
    avisoExpirou(p.expiraEm); $("#tTermo").replaceChildren();
  }, Math.max(0, p.expiraEm - agoraServidor()));
  $("#assin").addEventListener("input", () => { $("#err").textContent = ""; $("#assinar").disabled = enviando || !aceitou(); });   // só conclui com o aceite marcado
  /* Celular deitado: o quadro de assinatura ocupa a tela inteira */
  const deitado = matchMedia("(orientation:landscape) and (max-height:500px)");
  const telaCheia = sim => { $("#sigArea").classList.toggle("cheia", sim); document.body.classList.toggle("sig-cheia", sim); };
  const aoGirar = () => { if ($("#assin")) telaCheia(deitado.matches && !$("#assin").hidden && !$("#tTermo").hidden); };
  deitado.addEventListener("change", aoGirar);
  $("#sigAbre").onclick = () => telaCheia(true);
  $("#sigFecha").onclick = () => { telaCheia(false); $("#aceite").scrollIntoView({block: "center"}); };
  const etapa = n => {   // só troca o que aparece: dados, assinatura e posição da leitura continuam lá
    $("#ler").hidden = n !== 1; $("#assin").hidden = n !== 2;
    [1, 2].forEach(i => { if (i === n) $("#et" + i).setAttribute("aria-current", "step"); else $("#et" + i).removeAttribute("aria-current"); });
    scrollTo(0, 0); $(n === 2 ? "#assinT" : "#titulo").focus({preventScroll: true});
    aoGirar();
  };
  $("#avancar").onclick = async () => {
    const eCpf = vCpf(), eNasc = vNasc(), b = $("#avancar");
    if (eCpf || eNasc) return $(eCpf ? "#cpf" : "#nasc").focus();
    const cpf = maskCPF($("#cpf").value);
    if (cpf !== cpfConferido){
      if (b.disabled) return;
      b.disabled = true; b.textContent = "Conferindo o CPF…"; mostrarCarga("Conferindo o CPF…");
      try {
        const r = await conferirCpf(token, cpf, sessao);
        if (!r.ok){
          if (!r.restam) return await encerrar(token, `${MAX_CPF} CPFs que não conferem`);
          registrarEvento(token, "CPF_ERRADO", `restam ${r.restam}`);
          marcar("#cpf", `Este não é o CPF informado no atendimento. Confira os números. ${r.restam === 1 ? "Resta 1 tentativa: se errar de novo, o link é encerrado." : `Restam ${r.restam} tentativas.`}`);
          return $("#cpf").focus();
        }
        cpfConferido = cpf; registrarEvento(token, "CPF_OK", "");
      } catch(e){
        registrarErro("CPF", e);
        try { if (linkEncerrado(await situacao(token), token)) return; } catch(_){}
        return marcar("#cpf", "Não foi possível conferir o CPF. Tente de novo.");
      } finally { b.disabled = false; b.textContent = "Avançar"; fimCarga(); }
    }
    etapa(2);
  };
  $("#voltar").onclick = () => etapa(1);

  const marcar = (campo, msg) => { $(campo).setAttribute("aria-invalid", msg ? "true" : "false"); $(campo + "Msg").textContent = msg; return msg; };
  const vCpf = () => { const n = digits($("#cpf").value).length; return marcar("#cpf", !n ? "Informe o CPF." : n < 11 ? "CPF incompleto." : cpfValido($("#cpf").value) ? "" : "CPF inválido. Confira os números."); };
  const vNasc = () => {
    const v = $("#nasc").value, n = digits(v).length, d = lerData(v);
    $("#menor").hidden = !(d && idade(d) < 18);
    return marcar("#nasc", !n ? "Informe a data de nascimento." : n < 8 ? "Data incompleta. Use dd/mm/aaaa." : d ? "" : "Data inválida. Confira o dia, o mês e o ano.");
  };
  const limparMarca = campo => { $(campo).removeAttribute("aria-invalid"); $(campo + "Msg").textContent = ""; };
  $("#cpf").oninput = e => { e.target.value = maskCPF(e.target.value); if (digits(e.target.value).length === 11) vCpf(); else limparMarca("#cpf"); };
  $("#nasc").oninput = e => { e.target.value = maskData(e.target.value); if (digits(e.target.value).length === 8) vNasc(); else { limparMarca("#nasc"); $("#menor").hidden = true; } };
  $("#cpf").onblur = () => { if ($("#cpf").value) vCpf(); };
  $("#nasc").onblur = () => { if ($("#nasc").value) vNasc(); };
  const pad = quadroAssinatura($("#sig"), $("#ph"));
  $("#limparSig").onclick = () => pad.limpar();

  $("#assinar").onclick = async () => {
    const err = s => { $("#err").textContent = s; };
    const cpf = $("#cpf").value, nasc = $("#nasc").value, eCpf = vCpf(), eNasc = vNasc();
    if (eCpf || eNasc) return etapa(1);
    if (maskCPF(cpf) !== cpfConferido) return etapa(1);   // mudou o CPF depois de conferido
    if (pad.vazio()) return err("Desenhe sua assinatura no quadro.");
    if (!$("#aceite").checked) return err("Marque a confirmação de que leu e concorda com o termo.");
    if (!doSistema && !$("#aceitePriv").checked) return err("Marque a confirmação de que leu e concorda com o Aviso de Privacidade.");
    err(""); const b = $("#assinar"); enviando = b.disabled = true; b.textContent = "Assinando…";
    mostrarCarga("Registrando a assinatura…", false);   // fecha na tela de sucesso (aviso) ou no erro
    try {
      let ip = "não identificado";
      try { const ac = new AbortController(); setTimeout(() => ac.abort(), 3500); ip = (await (await fetch("https://api.ipify.org?format=json", {signal: ac.signal})).json()).ip || ip; } catch(e){}
      const hashModelo = await sha256(mod.bytes);
      const r = Object.assign({}, p, {cpf: maskCPF(cpf), nascimento: nasc, assinatura: pad.png(), assinadoEm: Math.round(agoraServidor()),
        ip: String(ip).slice(0, 60), dispositivo: navigator.userAgent.slice(0, 400), hashModelo});
      r.hash = await sha256([hashModelo, r.id, r.pedido, r.unidade, digits(cpf), nasc, r.assinadoEm, r.ip, r.assinatura].join("|"));
      b.textContent = "Gerando o PDF…"; mostrarCarga("Gerando o termo assinado…", false);
      const bytes = await gerarPdfAssinado(r, m, mod.bytes);
      const hashPdf = await sha256(bytes);
      const copia = await gerarPdfAssinado(r, m, mod.bytes, true);   // via do paciente: sem a página de registro
      b.textContent = "Enviando…"; mostrarCarga("Enviando a assinatura…", false);
      const chaveAud = db.ref("auditoria").push().key;
      const enviar = () => db.ref().update({            // grava tudo de uma vez: ou tudo, ou nada
        ["termos/" + token + "/publico/status"]: "ASSINADO",
        ["termos/" + token + "/publico/assinadoEm"]: r.assinadoEm,
        ["termos/" + token + "/assinatura"]: {cpf: r.cpf, nascimento: nasc, ip: r.ip, dispositivo: r.dispositivo,
          hashConteudo: r.hash, hashModelo, hashPdf, registradoEm: TS(), sessao},
        ["assinaturas/" + token]: {png: r.assinatura},
        ["auditoria/" + chaveAud]: {em: TS(), evento: "ASSINADO", uid: "paciente", nome: "paciente", token, pedido: p.pedido, unidade: p.unidade, detalhe: "Hash do PDF: " + hashPdf},
        ["termos/" + token + "/eventos/" + chaveAud]: {em: TS(), tipo: "ASSINADO", detalhe: aparelho()}
      });
      await enviar();
      esquecerSessao(token);   // assinado: o link está encerrado
      try { db.goOffline(); } catch(e){}  // libera a conexão (o plano gratuito tem limite de conexões simultâneas)
      concluido(r, copia);
    } catch(e){
      fimCarga();
      registrarErro("assinatura", e);
      registrarEvento(token, "ASSINATURA_FALHOU", String((e && (e.code || e.name)) || "erro").slice(0, 60));
      if (semPermissao(e)){ try { if (linkEncerrado(await situacao(token), token)) return; } catch(_){} }
      err(semPermissao(e) ? "O banco não aceitou a assinatura. Recarregue a página e tente de novo." : "Não foi possível concluir: " + msgErro(e));
      enviando = false; b.disabled = !aceitou(); b.textContent = "Assinar";
    }
  };
}

function concluido(r, bytes){
  aviso("Termo assinado com sucesso", `${rotuloPedido(r)} · assinado em ${fmt(r.assinadoEm)}. O Laboratório LAMIC já recebeu o seu termo assinado. Você pode fechar esta página.`, "ok");
  $("#tTermo").replaceChildren();   // tira CPF, nascimento e assinatura da página
  $("#copia").hidden = false;
  $("#copia").onclick = () => baixarArquivo(bytes, `Termo assinado - ${r.pedido ? "Pedido " + r.pedido : r.id}.pdf`);
}

/* =====================================================
   LEITOR DO TERMO (página do paciente)
   Quadro de altura fixa com rolagem e zoom. Só as páginas próximas ficam desenhadas, para
   não pesar em celulares simples.
   ===================================================== */
async function visorPdf(el, bytes, url){
  const doc = await abrirPdfJs(bytes), tam = [];
  for (let n = 1; n <= doc.numPages; n++){ const v = (await doc.getPage(n)).getViewport({scale: 1}); tam.push([v.width, v.height]); }
  if (!el.isConnected) return;
  const botao = (z, texto, rotulo) => { const b = criar("button", {className: "ic"}, texto); b.dataset.z = z; b.setAttribute("aria-label", rotulo); return b; };
  const saida = criar("output", {}, "100%"); saida.setAttribute("aria-live", "polite");
  const caixa = criar("div", {className: "visor-area", tabIndex: 0}, criar("div", {className: "visor-fl"}, ...tam.map(([w, h], i) => {
    const pg = criar("div", {className: "visor-pg"}); pg.dataset.n = i + 1; pg.style.aspectRatio = w + "/" + h; return pg;
  })));
  caixa.setAttribute("role", "region"); caixa.setAttribute("aria-label", "Termo para leitura");
  el.replaceChildren(criar("div", {className: "visor-bar"}, botao(-1, "−", "Diminuir o texto"), saida, botao(1, "+", "Aumentar o texto"), criar("a", {href: url, target: "_blank", rel: "noopener"}, "Abrir em PDF")), caixa);
  const area = $(".visor-area", el), fl = $(".visor-fl", el), perto = new Set(); let zoom = 1, espera;
  const desenhar = async pg => {
    const vez = pg._vez = (pg._vez || 0) + 1, {cv} = await desenharPagina(doc, Number(pg.dataset.n), pg.clientWidth);
    if (vez === pg._vez && perto.has(pg)) pg.replaceChildren(cv);
  };
  const falhou = e => registrarErro("página do termo", e);
  const io = new IntersectionObserver(l => l.forEach(x => {
    const pg = x.target;
    if (x.isIntersecting){ if (!perto.has(pg)){ perto.add(pg); desenhar(pg).catch(falhou); } }
    else if (perto.delete(pg)){ pg._vez++; pg.replaceChildren(); }
  }), {root: area, rootMargin: "100% 0px"});
  el.querySelectorAll(".visor-pg").forEach(pg => io.observe(pg));
  const redesenhar = () => { clearTimeout(espera); espera = setTimeout(() => perto.forEach(pg => desenhar(pg).catch(falhou)), 150); };
  $(".visor-bar", el).onclick = e => {
    const b = e.target.closest("[data-z]"); if (!b) return;
    const novo = Math.min(3, Math.max(1, zoom + Number(b.dataset.z) * .25)); if (novo === zoom) return;
    const cx = (area.scrollLeft + area.clientWidth / 2) / area.scrollWidth, cy = (area.scrollTop + area.clientHeight / 2) / area.scrollHeight;
    zoom = novo; fl.style.width = zoom * 100 + "%"; $("output", el).textContent = Math.round(zoom * 100) + "%";
    area.scrollLeft = cx * area.scrollWidth - area.clientWidth / 2; area.scrollTop = cy * area.scrollHeight - area.clientHeight / 2;   // mantém o mesmo trecho à vista
    redesenhar();
  };
  let larg = area.clientWidth;
  new ResizeObserver(() => { if (area.clientWidth && area.clientWidth !== larg){ larg = area.clientWidth; redesenhar(); } }).observe(area);   // celular girado ou janela redimensionada
}

/* =====================================================
   QUADRO DE ASSINATURA (canvas)
   Os traços ficam guardados: se o celular girar, a assinatura é redesenhada inteira, sem distorcer.
   ===================================================== */
function quadroAssinatura(cv, ph){
  const ctx = cv.getContext("2d"); let tracos = [], atual = null, tracado = 0, w = 0, h = 0, v = {s: 1, x: 0, y: 0};
  const traco = (a, b) => { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x === a.x && b.y === a.y ? b.x + .01 : b.x, b.y); ctx.stroke(); };
  function redesenhar(){
    const d = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.setTransform(d * v.s, 0, 0, d * v.s, d * v.x, d * v.y);
    ctx.lineWidth = 2.8; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#0A1A3A";
    tracos.forEach(t => t.forEach((p, i) => traco(t[Math.max(0, i - 1)], p)));
  }
  function ajustar(){
    const r = cv.getBoundingClientRect(); if (!r.width || !r.height || (r.width === w && r.height === h)) return;
    w = r.width; h = r.height; const d = window.devicePixelRatio || 1;
    cv.width = Math.round(w * d); cv.height = Math.round(h * d);
    const ps = tracos.flat();
    if (!ps.length) v = {s: 1, x: 0, y: 0};
    else {   // centraliza e só encolhe se não couber
      const xs = ps.map(p => p.x), ys = ps.map(p => p.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const s = Math.min(1, (w - 16) / Math.max(1, x1 - x0), (h - 16) / Math.max(1, y1 - y0));
      v = {s, x: w / 2 - s * (x0 + x1) / 2, y: h / 2 - s * (y0 + y1) / 2};
    }
    redesenhar();
  }
  ajustar(); new ResizeObserver(ajustar).observe(cv);
  const pos = e => { const r = cv.getBoundingClientRect(); return {x: (e.clientX - r.left - v.x) / v.s, y: (e.clientY - r.top - v.y) / v.s}; };
  cv.addEventListener("pointerdown", e => {
    if (atual) return;   // segundo dedo não conta
    e.preventDefault(); cv.setPointerCapture(e.pointerId); const p = pos(e);
    atual = {id: e.pointerId, pts: [p]}; tracos.push(atual.pts); traco(p, p); ph.style.display = "none";
  });
  cv.addEventListener("pointermove", e => {
    if (!atual || e.pointerId !== atual.id) return;
    e.preventDefault(); const p = pos(e), u = atual.pts[atual.pts.length - 1];
    traco(u, p); tracado += Math.hypot(p.x - u.x, p.y - u.y); atual.pts.push(p);
  });
  ["pointerup", "pointercancel"].forEach(ev => cv.addEventListener(ev, e => { if (atual && e.pointerId === atual.id) atual = null; }));
  return {
    limpar(){ tracos = []; atual = null; tracado = 0; v = {s: 1, x: 0, y: 0}; redesenhar(); ph.style.display = "flex"; },
    vazio: () => tracado < 25,
    png(){ // recorta as bordas vazias e reduz para no máx. 600 px
      const w = cv.width, h = cv.height, d = ctx.getImageData(0, 0, w, h).data;
      let x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 10){ if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      const p = Math.round(6 * (window.devicePixelRatio || 1)); x0 = Math.max(0, x0 - p); y0 = Math.max(0, y0 - p); x1 = Math.min(w - 1, x1 + p); y1 = Math.min(h - 1, y1 + p);
      const cw = x1 - x0 + 1, ch = y1 - y0 + 1, s = Math.min(1, 600 / cw, 260 / ch);
      const o = document.createElement("canvas"); o.width = Math.max(1, Math.round(cw * s)); o.height = Math.max(1, Math.round(ch * s));
      o.getContext("2d").drawImage(cv, x0, y0, cw, ch, 0, 0, o.width, o.height);
      return o.toDataURL("image/png");
    }
  };
}


/* ================== Início ================== */
firebaseOk = iniciarFirebase();
addEventListener("hashchange", () => location.reload());   // outro link colado na mesma aba
iniciar();

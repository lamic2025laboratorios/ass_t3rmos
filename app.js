/* ===================================================================
   LAMIC · Assinatura de Termos · app.js
   Painel da equipe: login, Atendimento, Dashboard e Configurações.
   =================================================================== */
"use strict";

let usuarioFb = null, perfil = null, authPronto = false, msgLogin = "";
const ehAdmin = () => perfil && perfil.perfil === "ADMIN";
const ehAdminGeral = () => ehAdmin() && perfil.unidade === "TODAS";

function auditar(evento, t = {}, detalhe = ""){
  if (!usuarioFb || !perfil) return Promise.resolve();
  return db.ref("auditoria").push({
    em: TS(), evento, uid: usuarioFb.uid, nome: String(perfil.nome || usuarioFb.email).slice(0, 120),
    token: t.token || "", pedido: t.pedido || "", unidade: t.unidade || "", detalhe: String(detalhe || "").slice(0, 400)
  }).catch(e => registrarErro("auditoria", e));
}

/* =====================================================
   CONFIGURAÇÕES GRAVADAS NO BANCO
   config/geral · config/unidades · modelos (dados) · modelosPdf (arquivo)
   ===================================================== */
let cfgGeral = {}, modelosBanco = {}, cfgLiberada = false, pararConfig = () => {};
const pedidoObrigatorio = () => cfgGeral.pedidoObrigatorio !== false;
const validadeDias = () => Math.min(30, Math.max(1, Math.round(Number(cfgGeral.validadeDias) || CONFIG.VALIDADE_DIAS)));
const unidadesAtivas = () => UNIDADES.filter(u => u[2] !== false);
const todosModelos = () => {
  const l = Object.entries(MODELOS).map(([id, m]) => Object.assign({id, padrao: true, ativo: cfgGeral.termoPadraoAtivo !== false}, m));
  Object.entries(modelosBanco).forEach(([id, m]) => l.push(Object.assign({id}, m)));
  return l;
};
const nomeModelo = id => { const m = MODELOS[id] || modelosBanco[id]; return m ? (m.curto || m.nome) : (id || "—"); };

/* Acompanha as configurações ao vivo; a promessa termina quando a primeira leitura chega */
function ouvirConfig(){
  pararConfig();
  const refs = [], ok = [false, false, false];
  const ler = (i, caminho, aplicar) => new Promise(fim => {
    const ref = db.ref(caminho);
    const cb = ref.on("value", s => { ok[i] = true; cfgLiberada = ok.every(Boolean); aplicar(s.val() || {}); aoMudarConfig(); fim(); },
      e => { registrarErro(caminho, e); ok[i] = false; cfgLiberada = false; fim(); });
    refs.push(() => ref.off("value", cb));
  });
  cfgLiberada = false; cfgGeral = {}; modelosBanco = {}; UNIDADES = UNIDADES_PADRAO.slice();
  pararConfig = () => { refs.forEach(f => f()); pararConfig = () => {}; };
  return Promise.all([
    ler(0, "config/geral", v => { cfgGeral = v; }),
    ler(1, "config/unidades", v => {
      const l = Object.keys(v).sort().map(c => [c, v[c].nome, v[c].ativa !== false]);
      UNIDADES = l.length ? l : UNIDADES_PADRAO.slice();
    }),
    ler(2, "modelos", v => { modelosBanco = v; })
  ]);
}
function aoMudarConfig(){
  if ($("#modelo")) preencherAtendimento();
  if ($("#cfgUnidades")) desenharUnidades();
  if ($("#cfgTermos")) desenharTermos();
}

/* ================== Rotas ================== */
let desligar = [];   // listeners a desligar ao trocar de tela
function pararListeners(){ desligar.forEach(f => { try { f(); } catch(e){} }); desligar = []; }
function rota(){
  pararListeners();
  const h = location.hash;
  if (h.startsWith("#assinar=")) return location.replace(linkDo(h.slice(9)));   // links antigos
  cabecalho();
  if (!firebaseOk) return telaConfig();
  if (!authPronto){ $("#app").innerHTML = `<main class="wrap narrow"><section class="card"><p class="vazio">Carregando…</p></section></main>`; return; }
  if (!usuarioFb || !perfil) return telaLogin();
  const aba = h.slice(1).split("/")[0];
  telaPainel(aba === "dashboard" && ehAdmin() ? "dashboard" : aba === "configuracoes" || aba === "usuarios" ? "configuracoes" : "atendimento");
}
addEventListener("hashchange", rota);

function cabecalho(){
  const painel = firebaseOk && authPronto && !!usuarioFb && !!perfil;
  mostrarSidebar(painel);
  $("#hsub").textContent = painel ? "" : "Assinatura de termos";
}

function telaConfig(){
  $("#app").innerHTML = `<main class="wrap narrow"><section class="card">
    <h2>Não foi possível carregar o Firebase</h2>
    <p>Verifique a conexão com a internet e se os scripts do Firebase estão no <b>index.html</b>. Depois recarregue a página.</p>
  </section></main>`;
}

/* =====================================================
   LOGIN POR USUÁRIO E SENHA
   O Firebase só entra por e-mail; cada usuário ganha um e-mail interno
   (usuario@termos.laboratoriolamic.com.br), que ninguém precisa conhecer.
   O nó público logins/{usuario} diz qual é o e-mail interno atual.
   ===================================================== */
const DOMINIO_LOGIN = "termos.laboratoriolamic.com.br";
const emailInterno = (usuario, versao) => `${usuario}${versao > 1 ? "+" + versao : ""}@${DOMINIO_LOGIN}`;
const normUsuario = s => String(s || "").trim().toLowerCase();
const usuarioValido = u => /^[a-z0-9._-]{3,30}$/.test(u);
const chaveLogin = u => "logins/" + u.replace(/\./g, ",");   // o banco não aceita "." no nome do nó
let emConfiguracao = false;

function erroAuth(e){
  const c = e && e.code || "";
  if (/invalid-credential|wrong-password|user-not-found|invalid-login/.test(c)) return "Usuário ou senha incorretos.";
  if (/too-many-requests/.test(c)) return "Muitas tentativas. Aguarde alguns minutos e tente de novo.";
  if (/weak-password/.test(c)) return "Senha fraca: use pelo menos 6 caracteres.";
  if (/email-already-in-use/.test(c)) return "Este usuário já existe.";
  if (/requires-recent-login/.test(c)) return "Por segurança, saia e entre de novo antes de trocar a senha.";
  if (/network/.test(c)) return "Sem conexão com a internet.";
  return "Não foi possível concluir (" + (c || (e && e.message)) + ").";
}

async function telaLogin(){
  $("#app").innerHTML = `<main class="wrap narrow"><section class="card login"><p class="vazio">Carregando…</p></section></main>`;
  let configurado = true;
  try { configurado = (await db.ref("config/configurado").once("value")).val() === true; } catch(e){}
  if (!configurado) return telaPrimeiroAcesso();
  $("#app").innerHTML = `
  <main class="wrap narrow"><section class="card login">
    <h2>Entrar</h2>
    <p class="hint" style="margin-top:-6px">Painel de termos do atendimento LAMIC.</p>
    <label>Usuário <input id="lg" autocomplete="username" autocapitalize="none" spellcheck="false"></label>
    <label>Senha <input id="pw" type="password" autocomplete="current-password"></label>
    <div class="err" id="err" role="alert">${esc(msgLogin)}</div>
    <button id="entrar" class="full">Entrar</button>
    <p class="hint" style="text-align:center;margin:12px 0 0">Esqueceu a senha? Peça ao administrador do sistema uma nova senha.</p>
  </section></main>`;
  msgLogin = "";
  const entrar = async () => {
    const b = $("#entrar"), err = $("#err"), usuario = normUsuario($("#lg").value);
    err.textContent = "";
    if (!usuario || !$("#pw").value){ err.textContent = "Informe usuário e senha."; return; }
    b.disabled = true; b.textContent = "Entrando…";
    try {
      const l = usuarioValido(usuario) ? (await db.ref(chaveLogin(usuario)).once("value")).val() : null;
      if (!l || !l.email) throw {code: "auth/invalid-credential"};
      try { sessionStorage.setItem("lamic_login_novo", "1"); } catch(e){}
      await auth.signInWithEmailAndPassword(l.email, $("#pw").value);
    } catch(e){ err.textContent = erroAuth(e); b.disabled = false; b.textContent = "Entrar"; }
  };
  $("#entrar").onclick = entrar;
  $("#pw").onkeydown = e => { if (e.key === "Enter") entrar(); };
  $("#lg").focus();
}

/* Primeiro acesso: só aparece enquanto o sistema não tem nenhum usuário. Cria o administrador geral. */
function telaPrimeiroAcesso(){
  $("#app").innerHTML = `
  <main class="wrap narrow"><section class="card login">
    <h2>Configuração inicial</h2>
    <p class="hint" style="margin-top:-6px">O sistema ainda não tem usuários. Crie agora o <b>administrador</b>: ele vê todas as unidades, o Dashboard e cadastra as atendentes. Esta tela não aparece mais depois disso.</p>
    <label>Seu nome <input id="pnome" autocomplete="name" placeholder="Ex.: Felipe Santana (TI)"></label>
    <label>Usuário <input id="pusr" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="Ex.: felipe"></label>
    <small class="hint" style="display:block;margin:-8px 0 12px">Letras minúsculas, números, ponto, traço ou _ (3 a 30).</small>
    <label>Senha <input id="psen" type="password" autocomplete="new-password" placeholder="mínimo 6 caracteres"></label>
    <label>Repita a senha <input id="psen2" type="password" autocomplete="new-password"></label>
    <div class="err" id="err" role="alert"></div>
    <button id="pcriar" class="full">Criar administrador e entrar</button>
  </section></main>`;
  $("#pusr").oninput = e => { e.target.value = normUsuario(e.target.value).replace(/\s/g, ""); };
  $("#pcriar").onclick = async () => {
    const err = m => { $("#err").textContent = m; }, b = $("#pcriar");
    const nome = $("#pnome").value.trim(), usuario = normUsuario($("#pusr").value), senha = $("#psen").value;
    if (!nome) return err("Informe seu nome.");
    if (!usuarioValido(usuario)) return err("Usuário inválido. Use 3 a 30 letras minúsculas, números, ponto, traço ou _.");
    if (senha.length < 6) return err("A senha precisa ter pelo menos 6 caracteres.");
    if (senha !== $("#psen2").value) return err("As duas senhas não são iguais.");
    err(""); b.disabled = true; b.textContent = "Criando…";
    emConfiguracao = true;
    let cred = null;
    try {
      const email = emailInterno(usuario, 1);
      cred = await auth.createUserWithEmailAndPassword(email, senha);
      const uid = cred.user.uid;
      await db.ref().update({
        ["usuarios/" + uid]: {nome: nome.slice(0, 80), usuario, email, unidade: "TODAS", perfil: "ADMIN", ativo: true, versao: 1},
        [chaveLogin(usuario)]: {email, uid},
        ["config/configurado"]: true
      });
      try { sessionStorage.setItem("lamic_login_novo", "1"); } catch(e){}
      emConfiguracao = false;
      await aoMudarLogin(auth.currentUser);
    } catch(e){
      emConfiguracao = false;
      if (cred && cred.user) { try { await cred.user.delete(); } catch(_){} }
      err(/PERMISSION_DENIED|permission/i.test(String(e && (e.code || e.message))) ? "O sistema já foi configurado. Recarregue a página e entre com seu usuário." : erroAuth(e));
      b.disabled = false; b.textContent = "Criar administrador e entrar";
    }
  };
  $("#pnome").focus();
}

async function aoMudarLogin(u){
  if (emConfiguracao) return;
  usuarioFb = u; perfil = null; pararConfig();
  ultimoUso = Date.now();
  if (u){
    try {
      const p = (await db.ref("usuarios/" + u.uid).once("value")).val();
      if (p && p.ativo === true && !p.substituido) perfil = p;
      else { msgLogin = "Seu usuário não tem acesso liberado ao painel. Fale com o administrador."; await auth.signOut(); return; }
      let novo = false; try { novo = sessionStorage.getItem("lamic_login_novo") === "1"; sessionStorage.removeItem("lamic_login_novo"); } catch(e){}
      if (novo) auditar("LOGIN");
      await ouvirConfig();
      if (usuarioFb !== u) return;   // saiu enquanto carregava
    } catch(e){ msgLogin = "Não foi possível carregar seu perfil: " + msgErro(e); await auth.signOut(); return; }
  }
  authPronto = true;
  rota();
}

/* Sai sozinho depois de um tempo sem uso (computador compartilhado no balcão) */
let ultimoUso = Date.now();
["pointerdown", "keydown", "wheel", "touchstart"].forEach(ev => addEventListener(ev, () => { if (!sessaoVencida()) ultimoUso = Date.now(); }, {capture: true, passive: true}));
function sessaoVencida(){
  if (!usuarioFb || !perfil || Date.now() - ultimoUso < CONFIG.INATIVIDADE_MIN * 60000) return false;
  msgLogin = `Sessão encerrada após ${CONFIG.INATIVIDADE_MIN} minutos sem uso. Entre de novo.`;
  document.querySelectorAll(".modal").forEach(m => m.remove());
  perfil = null; auth.signOut();
  return true;
}
setInterval(sessaoVencida, 15000);
document.addEventListener("visibilitychange", sessaoVencida);   // o relógio pode ter parado com a aba escondida

/* Cada usuário troca a própria senha (pede a senha atual) */
function abrirTrocaSenha(){
  if ($("#trocaSenha")) return;
  const d = document.createElement("div");
  d.id = "trocaSenha"; d.className = "modal";
  d.innerHTML = `<div class="card modal-c" role="dialog" aria-modal="true" aria-labelledby="tsT">
    <h2 id="tsT">Alterar minha senha</h2>
    <label>Senha atual <input id="tsAt" type="password" autocomplete="current-password"></label>
    <label>Nova senha <input id="tsN1" type="password" autocomplete="new-password" placeholder="mínimo 6 caracteres"></label>
    <label>Repita a nova senha <input id="tsN2" type="password" autocomplete="new-password"></label>
    <div class="err" id="tsErr" role="alert"></div>
    <div class="row"><button id="tsOk">Salvar nova senha</button><button class="sec" id="tsX">Cancelar</button></div></div>`;
  document.body.appendChild(d);
  const fechar = () => d.remove();
  $("#tsX").onclick = fechar; d.onclick = e => { if (e.target === d) fechar(); };
  $("#tsAt").focus();
  $("#tsOk").onclick = async () => {
    const err = m => { $("#tsErr").textContent = m; }, b = $("#tsOk"), n1 = $("#tsN1").value;
    if (n1.length < 6) return err("A nova senha precisa ter pelo menos 6 caracteres.");
    if (n1 !== $("#tsN2").value) return err("As duas senhas novas não são iguais.");
    b.disabled = true;
    try {
      const u = auth.currentUser;
      await u.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(u.email, $("#tsAt").value));
      await u.updatePassword(n1);
      fechar(); toast("Senha alterada");
    } catch(e){ err(erroAuth(e)); b.disabled = false; }
  };
}

/* =====================================================
   PAINEL
   ===================================================== */
function telaPainel(aba){
  desenharSidebar(aba);
  $("#app").innerHTML = `
  <main class="${{configuracoes: "cfg-pagina", atendimento: "wrap atend"}[aba] || "wrap"}">
    <div id="conteudo"></div>
  </main>
  <div class="toast" id="toast" role="status"></div>`;
  if (aba === "dashboard") telaDashboard(); else if (aba === "configuracoes") telaConfiguracoes(); else telaAtendimento();
}

/* ---------- Barra lateral ---------- */
const SB_CHAVE = "lamic_sb_recolhida";
const sbCelular = matchMedia("(max-width:768px)");
const sbRecolhida = () => !sbCelular.matches && $("#sidebar").classList.contains("sb-collapsed");
let sbAssinatura = "";

function mostrarSidebar(sim){
  document.body.classList.toggle("com-sb", sim);
  if (sim) return;
  $("#principal").classList.remove("sb-anim");   // ao entrar de novo, o conteúdo já nasce no lugar
  sbAssinatura = "";
  abrirGaveta(false); abrirMenuConta(false); esconderDica();
}

function desenharSidebar(aba){
  const itens = [["atendimento", "Atendimento", ICON.file]];
  if (ehAdmin()) itens.push(["dashboard", "Dashboard", ICON.chart]);
  itens.push(["configuracoes", "Configurações", ICON.config]);
  const funcao = ehAdmin() ? "Administrador" : "Atendente", nome = String(perfil.nome || perfil.usuario || "");
  const assinatura = JSON.stringify([itens.map(i => i[0]), nome, funcao]);
  if (assinatura !== sbAssinatura){   // só redesenha se mudar o usuário, para não perder o foco do teclado
    sbAssinatura = assinatura;
    $("#sbNav").innerHTML = `<div class="sb-rot">Painel</div>` + itens.map(([id, rot, ic]) =>
      `<button type="button" class="sb-item" data-aba="${id}" aria-label="${rot}">${ic}<span class="sb-txt">${rot}</span></button>`).join("");
    $("#sbConta").innerHTML = `<span class="sb-av" aria-hidden="true">${esc((Array.from(nome.trim())[0] || "?").toUpperCase())}</span><span class="sb-quem"><b>${esc(nome)}</b><small>${funcao}</small></span>${ICON.seta}`;
    $("#sbConta").setAttribute("aria-label", `Conta: ${nome}, ${funcao}`);
  }
  document.querySelectorAll(".sb-item").forEach(b => {
    if (b.dataset.aba === aba) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
}

function atualizarHamburguer(){
  const aberta = !sbRecolhida(), b = $("#sbToggle");
  b.setAttribute("aria-expanded", String(aberta));
  b.setAttribute("aria-label", aberta ? "Recolher menu" : "Expandir menu");
}
function recolherSidebar(sim){
  $("#sidebar").classList.toggle("sb-collapsed", sim);
  $("#principal").classList.toggle("main-expanded", sim);
  atualizarHamburguer();
}
function abrirGaveta(sim){   // celular: a barra abre por cima do conteúdo
  const sb = $("#sidebar"), estava = sb.classList.contains("sb-open");
  if (sim === estava) return;
  sb.classList.toggle("sb-open", sim);
  $("#principal").inert = sim;
  $("#sbAbrir").setAttribute("aria-expanded", String(sim));
  if (sim) $("#sbToggle").focus(); else if (sbCelular.matches) $("#sbAbrir").focus();
}
function abrirMenuConta(sim){
  const m = $("#sbMenu"), c = $("#sbConta");
  c.setAttribute("aria-expanded", String(sim));
  m.hidden = !sim;
  if (!sim) return;
  esconderDica();
  const r = c.getBoundingClientRect();
  m.style.left = r.left + "px"; m.style.bottom = (innerHeight - r.top + 8) + "px"; m.style.width = r.width + "px";
  $("#sair").focus();
}
function mostrarDica(item){
  if (!item || !sbRecolhida()) return esconderDica();
  const r = item.getBoundingClientRect(), d = $("#sbTip");
  d.textContent = item.getAttribute("aria-label");
  d.style.left = (r.right + 12) + "px"; d.style.top = (r.top + r.height / 2) + "px";
  d.hidden = false;
}
function esconderDica(){ $("#sbTip").hidden = true; }

function iniciarSidebar(){
  const sb = $("#sidebar"), nav = $("#sbNav"), menu = $("#sbMenu"), conta = $("#sbConta");
  let salvo = false; try { salvo = localStorage.getItem(SB_CHAVE) === "1"; } catch(e){}
  recolherSidebar(salvo);

  $("#sbToggle").onclick = () => {
    abrirMenuConta(false); esconderDica();
    if (sbCelular.matches) return abrirGaveta(false);
    const sim = !sb.classList.contains("sb-collapsed");
    $("#principal").classList.add("sb-anim");
    recolherSidebar(sim);
    try { localStorage.setItem(SB_CHAVE, sim ? "1" : "0"); } catch(e){}
    setTimeout(() => { if (dadosDash && $("#gdia")) graficoDia($("#gdia"), dadosDash.porDia); }, 260);   // o gráfico do Dashboard se ajusta à nova largura
  };
  $("#sbAbrir").onclick = () => abrirGaveta(true);
  $("#sbFundo").onclick = () => { abrirMenuConta(false); abrirGaveta(false); };

  nav.onclick = e => {
    const b = e.target.closest(".sb-item"); if (!b) return;
    esconderDica(); abrirGaveta(false);
    location.hash = b.dataset.aba;
  };
  nav.onmouseover = e => mostrarDica(e.target.closest(".sb-item"));
  nav.onmouseleave = esconderDica;
  nav.addEventListener("focusin", e => { if (e.target.matches(":focus-visible")) mostrarDica(e.target.closest(".sb-item")); });
  nav.addEventListener("focusout", esconderDica);
  sb.addEventListener("scroll", () => { esconderDica(); abrirMenuConta(false); });

  $("#sair").innerHTML = `${ICON.sair} Sair do sistema`;
  $("#sair").onclick = () => { abrirMenuConta(false); location.hash = ""; auth.signOut(); };
  conta.onclick = () => abrirMenuConta(menu.hidden);
  document.addEventListener("pointerdown", e => { if (!menu.hidden && !menu.contains(e.target) && !conta.contains(e.target)) abrirMenuConta(false); });
  menu.addEventListener("focusout", e => { if (e.relatedTarget && !menu.contains(e.relatedTarget) && !conta.contains(e.relatedTarget)) abrirMenuConta(false); });
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    esconderDica();
    if (!menu.hidden){ abrirMenuConta(false); conta.focus(); }
    else abrirGaveta(false);
  });
  addEventListener("resize", () => { esconderDica(); abrirMenuConta(false); });
  sbCelular.addEventListener("change", () => { abrirGaveta(false); atualizarHamburguer(); });
}

let toastT;
function toast(t, erro){
  const el = $("#toast"); if (!el) return;
  el.textContent = t; el.classList.toggle("erro", !!erro); el.classList.add("show");
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("show"), 3800);
}
const linkDo = token => new URL("assinar.html", CONFIG.LINK_BASE || location.href).href + "#t=" + token;

/* Token de acesso que o paciente digita: 5 letras e números, sem os que se confundem (0/O, 1/I/L) */
const LETRAS_SENHA = "ABCDEFGHJKMNPQRSTUVWXYZ", NUMEROS_SENHA = "23456789";
function gerarSenha(){
  const todos = LETRAS_SENHA + NUMEROS_SENHA;
  for (;;){
    let s = "";
    while (s.length < 5){ const n = crypto.getRandomValues(new Uint8Array(1))[0]; if (n < 248) s += todos[n % 31]; }   // 248 = 8 x 31: todos com a mesma chance
    if (/[A-Z]/.test(s) && /[0-9]/.test(s)) return s;
  }
}
const mensagemDo = (token, pedido, senha) => `Olá! Aqui é do Laboratório LAMIC. Para seguirmos com o seu atendimento${pedido ? ` (pedido nº ${pedido})` : ""}, leia e assine o Termo de Consentimento pelo link: ${linkDo(token)}`
  + (senha ? `\n\nUse este token para acessar: ${senha}` : "");

/* ---------- Aba Atendimento ---------- */
function telaAtendimento(){
  const fixa = perfil.unidade !== "TODAS";
  $("#conteudo").innerHTML = `
    <div class="cols">
      <section class="card">
        <div class="lh"><h2>Novo termo</h2><button class="sec" id="abreHist">${ICON.hist} Histórico</button></div>
        <label>Modelo do termo
          <select id="modelo"></select></label>
        <div class="grid2">
          <label>Nº do pedido <span id="pedOpc"></span><input id="pedido" inputmode="numeric" autocomplete="off" placeholder="Ex.: 230054865"></label>
          <label>Unidade
            <select id="unidade" ${fixa ? "disabled" : ""}></select></label>
        </div>
        <div class="unit-hint"><small id="uhint">${fixa ? "Seu usuário gera links só para a sua unidade." : "A unidade é preenchida pelos 2 primeiros dígitos do pedido."}</small></div>
        <div class="err" id="err" role="alert"></div>
        <button id="gerar" class="full">${ICON.link} Gerar link</button>
        <div id="res"></div>
      </section>
      <section class="card pv">
        <div class="ph"><h2>Modelo do termo</h2><span><small id="pvinfo"></small><a id="pvopen" target="_blank" rel="noopener">Abrir em nova aba</a></span></div>
        <iframe id="pdfv" title="Prévia do termo em PDF"></iframe>
      </section>
    </div>
`;
  preencherAtendimento();
  $("#modelo").onchange = mostrarPrevia;

  $("#pedido").oninput = e => {
    e.target.value = digits(e.target.value).slice(0, 15);
    if (fixa || e.target.value.length < 2) return;
    const x = unidadesAtivas().find(y => y[0] === e.target.value.slice(0, 2));
    if (x){ $("#unidade").value = x[0]; $("#uhint").textContent = `Unidade identificada pelo pedido: ${x[0]} – ${x[1]}.`; }
    else $("#uhint").textContent = "Não reconheci a unidade pelos 2 primeiros dígitos. Selecione manualmente.";
  };
  $("#pedido").onkeydown = e => { if (e.key === "Enter") gerarLink(); };
  $("#gerar").onclick = gerarLink;
  $("#abreHist").onclick = abrirHistorico;
  ouvirHoje();
  const relogio = setInterval(() => { if (hojeISO() !== diaHoje) ouvirHoje(); else desenharHistorico(); }, 60000);   // vira o dia e atualiza "EXPIRADO"
  desligar.push(() => { clearInterval(relogio); if (consultaHoje) consultaHoje.off(); consultaHoje = null; });
}

/* Opções do formulário; roda de novo quando o administrador muda as configurações */
function preencherAtendimento(){
  const fixa = perfil.unidade !== "TODAS", mod = $("#modelo"), un = $("#unidade"), mAtual = mod.value, uAtual = fixa ? perfil.unidade : un.value;
  const ms = todosModelos().filter(m => m.ativo), us = unidadesAtivas();
  mod.innerHTML = ms.map(m => `<option value="${esc(m.id)}">${esc(m.nome)}</option>`).join("") || '<option value="">Nenhum termo ativo</option>';
  if (ms.some(m => m.id === mAtual)) mod.value = mAtual;
  un.innerHTML = '<option value="">Selecione…</option>' + us.map(x => `<option value="${esc(x[0])}">${esc(x[0])} – ${esc(x[1])}</option>`).join("");
  un.value = us.some(x => x[0] === uAtual) ? uAtual : "";
  if (fixa) $("#uhint").textContent = un.value ? "Seu usuário gera links só para a sua unidade." : "Sua unidade está inativa. Fale com o administrador.";
  $("#pedOpc").textContent = pedidoObrigatorio() ? "" : "(opcional)";
  if ($("#pdfv").dataset.id !== mod.value) mostrarPrevia();
}
async function mostrarPrevia(){
  const id = $("#modelo").value, fr = $("#pdfv"), info = $("#pvinfo"), abrir = $("#pvopen");
  fr.dataset.id = id; abrir.hidden = true; info.textContent = id ? "Carregando…" : ""; fr.removeAttribute("src");
  if (!id) return;
  const atual = () => $("#pdfv") === fr && fr.dataset.id === id;   // a pessoa pode ter trocado de termo enquanto carregava
  try {
    const r = await carregarModelo(id); if (!atual()) return;
    if (!r) throw new Error("arquivo não encontrado");
    const u = urlModelo(id, r.bytes); fr.src = u + "#toolbar=0&navpanes=0&view=FitH"; abrir.href = u; abrir.hidden = false;
    info.textContent = `PDF · ${r.m.paginas} página${r.m.paginas > 1 ? "s" : ""} · assinatura na ${r.m.paginaAssinatura ? "pág. " + r.m.paginaAssinatura : "página de assinatura"}`;
  } catch(e){ if (atual()){ info.textContent = "Não foi possível abrir: " + msgErro(e); delete fr.dataset.id; } }
}

async function gerarLink(){
  const err = m => { $("#err").textContent = m; }, b = $("#gerar");
  const modelo = $("#modelo").value, pedido = digits($("#pedido").value), unidade = $("#unidade").value;
  if (!modelo) return err("Nenhum termo ativo. Peça ao administrador para ativar um termo.");
  if (pedido && pedido.length < 4) return err("Número do pedido incompleto: use pelo menos 4 dígitos.");
  if (!pedido && pedidoObrigatorio()) return err("Informe o número do pedido.");
  if (!unidade) return err("Selecione a unidade.");
  err(""); b.disabled = true; b.innerHTML = "Gerando…";
  try {
    const token = aleatorioHex(20), senha = gerarSenha(), id = aleatorioHex(5).toUpperCase(), agora = Math.round(agoraServidor()), dias = validadeDias();
    const publico = {id, modelo, pedido, unidade, criadoEm: TS(), expiraEm: agora + dias * 864e5, status: "PENDENTE"};
    if (cfgLiberada) publico.unidadeNome = UNIDADES.find(u => u[0] === unidade)[1];   // o PDF assinado não muda se a unidade for renomeada
    await db.ref("termos/" + token).set({
      uc: unidade + "_" + agora,
      up: unidade + "_" + pedido,
      criadoPor: {uid: usuarioFb.uid, nome: String(perfil.nome).slice(0, 80)},
      senha, acesso: {n: 0},
      publico
    });
    auditar("LINK_GERADO", {token, pedido, unidade}, nomeModelo(modelo));
    const link = linkDo(token);
    const msg = mensagemDo(token, pedido, senha);
    $("#res").innerHTML = `<div class="res">
      <h3>${ICON.ok} Link gerado${pedido ? " · pedido " + esc(pedido) : ""}</h3>
      <div class="linkbox">${esc(link)}</div>
      <p class="senha-pac">Use este token para acessar: <b>${esc(senha)}</b></p>
      <div class="row">
        <button id="cpMsg">${ICON.copy} Copiar mensagem com o token</button>
        <button class="sec" id="cpLink">Copiar só o link</button>
        <a class="btn sec" href="${esc(link)}" target="_blank" rel="noopener">${ICON.open} Testar como paciente</a>
      </div>
      <p class="hint">Cole a mensagem no WhatsApp do paciente. Sem o token ele não abre o termo. O link vale ${dias} dia${dias > 1 ? "s" : ""} e só pode ser assinado uma vez.</p></div>`;
    $("#cpLink").onclick = async () => { await copiar(link); $("#cpLink").textContent = "Link copiado"; };
    $("#cpMsg").onclick  = async () => { await copiar(msg);  $("#cpMsg").textContent = "Mensagem copiada"; };
    $("#pedido").value = "";
    if (perfil.unidade === "TODAS"){ $("#unidade").value = ""; $("#uhint").textContent = "A unidade é preenchida pelos 2 primeiros dígitos do pedido."; }
  } catch(e){ err(/permission/i.test(String(e && (e.code || e.message))) ? "O banco recusou o link. Verifique se as regras novas (regras-database.json) foram publicadas no Firebase." : "Não foi possível gerar o link: " + msgErro(e)); }
  b.disabled = false; b.innerHTML = `${ICON.link} Gerar link`;
}

/* ---------- Histórico do dia (janela do Atendimento) ----------
   Só os links gerados hoje; vira sozinho à meia-noite. O restante fica em Configurações → Dados. */
let consultaHoje = null, diaHoje = "", termosHoje = [], estadoLista = new Map();
function ouvirHoje(){
  if (consultaHoje) consultaHoje.off();
  diaHoje = hojeISO(); estadoLista = new Map(); termosHoje = [];
  const de = Date.parse(diaHoje + "T00:00:00-03:00"), un = perfil.unidade, ref = db.ref("termos");
  const q = un === "TODAS" ? ref.orderByChild("publico/criadoEm").startAt(de) : ref.orderByChild("uc").startAt(un + "_" + de).endAt(un + "_~");
  consultaHoje = q;
  q.on("value", snap => {
    const arr = [];
    snap.forEach(c => { const v = c.val(); if (v && v.publico) arr.push(Object.assign({token: c.key}, v)); });
    arr.sort((a, b) => (b.publico.criadoEm || 0) - (a.publico.criadoEm || 0));
    const novos = arr.filter(t => { const a = estadoLista.get(t.token); return a && a !== "ASSINADO" && t.publico.status === "ASSINADO"; });
    arr.forEach(t => estadoLista.set(t.token, t.publico.status));
    if (novos.length) toast(novos[0].publico.pedido ? `Pedido ${novos[0].publico.pedido} assinado` : "Termo assinado");
    termosHoje = arr; desenharHistorico(new Set(novos.map(t => t.token)));
  }, e => { const el = $("#hLista"); if (el) el.innerHTML = `<p class="vazio erro">${esc(msgErro(e))}</p>`; });
  desenharHistorico();
}
function abrirHistorico(){
  if ($("#historico")) return;
  const d = document.createElement("div"), botao = document.activeElement;
  d.id = "historico"; d.className = "modal";
  d.innerHTML = `<div class="card modal-c modal-g" role="dialog" aria-modal="true" aria-labelledby="hT">
    <div class="lh"><div><h2 id="hT">Histórico de hoje</h2><small id="hSub"></small></div><button class="ic" id="hX" title="Fechar" aria-label="Fechar">${ICON.x}</button></div>
    <div class="filtros"><input id="hBusca" placeholder="Pedido ou ID do documento" aria-label="Buscar por pedido ou ID">
      <select id="hStatus" aria-label="Status"><option value="">Todos os status</option>${Object.keys(ROT_STATUS).map(s => `<option>${s}</option>`).join("")}</select></div>
    <div id="hLista" class="modal-rola"></div>
    <p class="hint">Recomeça vazio todos os dias. Os termos de outros dias ficam em <a href="#configuracoes/dados">Configurações → Dados</a>.</p></div>`;
  document.body.appendChild(d);
  const tecla = e => { if (e.key === "Escape") fechar(); };
  const fechar = () => { d.remove(); document.removeEventListener("keydown", tecla); if (botao && botao.isConnected) botao.focus(); };
  document.addEventListener("keydown", tecla);
  desligar.push(() => { if (d.isConnected) fechar(); });   // ao trocar de tela, a janela fecha junto
  $("#hX").onclick = fechar; d.onclick = e => { if (e.target === d) fechar(); };
  $("#hBusca").oninput = $("#hStatus").onchange = () => desenharHistorico();
  $("#hLista").onclick = e => acaoTermo(e, termosHoje);
  desenharHistorico(); $("#hX").focus();
}
function desenharHistorico(flash = new Set()){
  const el = $("#hLista"); if (!el) return;
  const q = $("#hBusca").value.trim().toUpperCase(), s = $("#hStatus").value;
  const l = termosHoje.filter(t => (!s || statusReal(t.publico) === s) && (!q || String(t.publico.pedido).includes(q) || t.publico.id.includes(q)));
  const as = termosHoje.filter(t => t.publico.status === "ASSINADO").length;
  $("#hSub").textContent = `${diaHoje.split("-").reverse().join("/")} · ${termosHoje.length} gerado${termosHoje.length === 1 ? "" : "s"} · ${as} assinado${as === 1 ? "" : "s"}`;
  el.innerHTML = !l.length ? `<p class="vazio">${termosHoje.length ? "Nenhum termo neste filtro." : "Nenhum termo gerado hoje."}</p>`
    : `<div class="tbw"><table class="tb"><thead><tr><th>Pedido</th><th>Termo</th><th>Unidade</th><th>Gerado</th><th>Status</th><th>Ações</th></tr></thead><tbody>${l.map(t => {
      const p = t.publico;
      return `<tr data-token="${esc(t.token)}" class="${flash.has(t.token) ? "flash" : ""}"><td><b>${esc(p.pedido || "Sem nº")}</b><br><small>${esc(p.id)}</small></td><td>${esc(nomeModelo(p.modelo))}</td><td>${esc(nomeUnidade(p.unidade))}</td>
        <td>${esc(fmtHora(p.criadoEm))}<br><small>${esc(t.criadoPor ? t.criadoPor.nome : "")}</small></td><td>${statusTermo(t)}</td><td>${acoesTermo(t)}</td></tr>`; }).join("")}</tbody></table></div>`;
}

/* Status e botões de um termo: usados no Histórico e em Configurações → Dados */
const ROT_STATUS = {PENDENTE: "pend", ASSINADO: "ok", EXPIRADO: "exp", CANCELADO: "can"};
function statusTermo(t){
  const p = t.publico, st = statusReal(p), c = t.cancelamento;
  const quando = st === "ASSINADO" ? fmt(p.assinadoEm) : st === "CANCELADO" ? (c ? fmt(c.em) + " · " + c.nome : "") : st === "EXPIRADO" ? "venceu " + fmt(p.expiraEm) : t.abertoEm ? "aberto pelo paciente " + fmt(t.abertoEm) : "ainda não aberto";
  return `<span class="st ${ROT_STATUS[st] || ""}">${esc(st)}</span><br><small>${esc(quando)}</small>`;
}
function acoesTermo(t){
  const st = statusReal(t.publico), id = esc(t.publico.id);
  if (st === "ASSINADO") return `<div class="stc"><button class="ic dl" data-act="dl" title="Baixar PDF assinado" aria-label="Baixar PDF assinado do documento ${id}">${ICON.dl}</button></div>`;
  if (st !== "PENDENTE") return "";
  return `<div class="stc"><button class="ic" data-act="copy" title="Copiar mensagem com link e token" aria-label="Copiar mensagem do documento ${id}">${ICON.copy}</button><a class="btn ic" href="${esc(linkDo(t.token))}" target="_blank" rel="noopener" title="Abrir link (testar como paciente)" aria-label="Abrir link do documento ${id}">${ICON.open}</a><button class="ic cancel" data-act="cancel" title="Cancelar link" aria-label="Cancelar link do documento ${id}">${ICON.x}</button></div>`;
}
async function acaoTermo(e, lista, depois){
  const b = e.target.closest("[data-act]"); if (!b) return;
  const token = b.closest("tr").dataset.token, t = lista.find(x => x.token === token); if (!t) return;
  const act = b.dataset.act, p = t.publico;
  if (act === "copy"){ await copiar(mensagemDo(token, p.pedido, t.senha)); toast(t.senha ? "Mensagem copiada, com link e token" : "Mensagem copiada"); return; }
  if (act === "cancel"){
    if (!b.classList.contains("armado")){ b.classList.add("armado"); b.title = "Clique de novo para cancelar"; toast("Clique de novo no X para cancelar o link" + (p.pedido ? " do pedido " + p.pedido : "")); setTimeout(() => b.classList.remove("armado"), 4000); return; }
    b.disabled = true;
    try {
      await db.ref().update({
        ["termos/" + token + "/publico/status"]: "CANCELADO",
        ["termos/" + token + "/cancelamento"]: {em: TS(), uid: usuarioFb.uid, nome: String(perfil.nome).slice(0, 80)}
      });
      auditar("LINK_CANCELADO", {token, pedido: p.pedido, unidade: p.unidade});
      toast("Link cancelado"); if (depois) depois();
    } catch(err){ toast("Não foi possível cancelar: " + msgErro(err), true); b.disabled = false; }
    return;
  }
  if (act === "dl"){
    b.disabled = true;
    try { await baixarAssinado(token); } catch(err){ registrarErro("PDF assinado", err); toast("Não foi possível gerar o PDF: " + msgErro(err), true); }
    b.disabled = false;
  }
}

/* O PDF é refeito a partir dos dados gravados e conferido pelo SHA-256 registrado na assinatura */
async function baixarAssinado(token){
  const [ts, as] = await Promise.all([db.ref("termos/" + token).once("value"), db.ref("assinaturas/" + token).once("value")]);
  const t = ts.val(), png = as.val() && as.val().png;
  if (!t || !t.assinatura || !png) throw new Error("dados da assinatura não encontrados");
  const a = t.assinatura;
  const r = Object.assign({}, t.publico, {cpf: a.cpf, nascimento: a.nascimento, ip: a.ip, dispositivo: a.dispositivo, hash: a.hashConteudo, hashModelo: a.hashModelo, assinatura: png});
  const mod = await carregarModelo(r.modelo); if (!mod) throw new Error("arquivo do termo não encontrado");
  const bytes = await gerarPdfAssinado(r, mod.m, mod.bytes);
  const hash = await sha256(bytes), confere = hash === a.hashPdf;
  baixarArquivo(bytes, `Termo assinado - ${r.pedido ? "Pedido " + r.pedido : "sem pedido"} - ${r.id}.pdf`);
  auditar("PDF_BAIXADO", {token, pedido: r.pedido, unidade: r.unidade}, confere ? "integridade conferida" : "ATENÇÃO: hash diferente do registrado");
  if (confere) toast("PDF baixado · conferido: idêntico ao assinado");
  else toast("Atenção: o PDF gerado difere do registrado na assinatura (o modelo do termo pode ter mudado).", true);
}

/* ---------- Aba Usuários (somente ADMIN de TODAS as unidades) ---------- */
let appSecundario = null;
function authSecundario(){   // cria contas sem desconectar o administrador
  if (!appSecundario){
    appSecundario = firebase.initializeApp(CONFIG.firebase, "cadastro");
    if (CONFIG.EMULADOR) appSecundario.auth().useEmulator("http://127.0.0.1:9099");
  }
  return appSecundario.auth();
}
async function criarContaAuth(usuario, versao, senha){
  const sec = authSecundario();
  const cred = await sec.createUserWithEmailAndPassword(emailInterno(usuario, versao), senha);
  const uid = cred.user.uid; await sec.signOut();
  return uid;
}
let listaUsuarios = [];
/* =====================================================
   CONFIGURAÇÕES · Gerais, Usuário, Termos e Dados
   Endereço: #configuracoes/{aba}/{subaba}
   ===================================================== */
function abasConfig(){
  const geral = ehAdminGeral(), l = [];
  if (geral) l.push({id: "gerais", nome: "Gerais", sub: "O que vale para todas as solicitações.", dica: "Pedido, validade do link e unidades.",
    subs: [["solicitacao", "Solicitação", cfgSolicitacao], ["unidades", "Unidades", cfgUnidades]]});
  l.push({id: "usuario", nome: "Usuário", sub: geral ? "Quem acessa o sistema e o que pode fazer." : "Seus dados de acesso.", dica: geral ? "Acessos e senhas." : "Sua senha.",
    subs: [["usuarios", geral ? "Usuários" : "Meu usuário", geral ? telaUsuarios : cfgMeuUsuario]]});
  if (geral) l.push({id: "termos", nome: "Termos", sub: "Os PDFs que podem ser escolhidos no Atendimento.", dica: "Cadastro dos termos em PDF.",
    subs: [["cadastrados", "Cadastrados", cfgTermos], ["novo", "Novo termo", cfgNovoTermo]]});
  l.push({id: "dados", nome: "Dados", sub: perfil.unidade === "TODAS" ? "Status de todos os termos gerados." : "Status de todos os termos da sua unidade.", dica: "Auditoria dos termos.",
    subs: [["termos", "Status dos termos", cfgDados]].concat(geral ? [["historico", "Histórico de eventos", cfgHistorico]] : [])});
  return l;
}
function telaConfiguracoes(){
  const [, a, s] = location.hash.slice(1).split("/"), abas = abasConfig();
  const aba = abas.find(x => x.id === a) || abas[0], sub = aba.subs.find(x => x[0] === s) || aba.subs[0];
  $("#conteudo").innerHTML = `
    <div class="cfg-top"><h1>Configurações</h1><p>Solicitação, usuários, termos e dados</p></div>
    <div class="cfg"><section class="cfg-painel">
      <h2 class="cfg-tit">${aba.nome}</h2><p class="cfg-sub">${aba.sub}</p>
      <div class="cfg-barra"><span class="cfg-rot">Configurações</span>
        <nav class="cfg-seg" aria-label="Configurações">${abas.map(x => `<a href="#configuracoes/${x.id}" ${x === aba ? 'aria-current="page"' : ""}>${x.nome}</a>`).join("")}</nav>
        <span class="cfg-dica">${aba.dica}</span></div>
      <nav class="cfg-subs" aria-label="${aba.nome}">${aba.subs.map(x => `<a href="#configuracoes/${aba.id}/${x[0]}" ${x === sub ? 'aria-current="page"' : ""}>${x[1]}</a>`).join("")}</nav>
      ${ehAdminGeral() && !cfgLiberada ? `<div class="cfg-aviso">${ICON.alert}<span><b>Regras do banco desatualizadas</b> Publique o arquivo regras-database.json no Firebase para salvar configurações, unidades e termos.</span></div>` : ""}
      <div id="cfgCorpo"></div>
    </section></div>`;
  sub[2]();
}
async function salvarConfig(gravar, ok, detalhe, evento = "CONFIG_SALVA"){
  try { await gravar(); auditar(evento, {}, detalhe); toast(ok); return true; }
  catch(e){ toast("Não foi possível salvar: " + msgErro(e), true); return false; }
}

/* ---------- Gerais ---------- */
function cfgSolicitacao(){
  $("#cfgCorpo").innerHTML = `
    <section class="card"><h2>Número do pedido</h2>
      <p class="hint">Se não for obrigatório, a atendente pode gerar o link sem informar o pedido.</p>
      <label class="chk"><input type="checkbox" id="cPedido" ${pedidoObrigatorio() ? "checked" : ""}><span>Exigir o número do pedido para gerar o link</span></label></section>
    <section class="card"><h2>Validade do link</h2>
      <p class="hint">Quantos dias o paciente tem para assinar (1 a 30). Vale para os próximos links.</p>
      <div class="cfg-linha"><input type="number" id="cDias" min="1" max="30" value="${validadeDias()}" aria-label="Dias de validade"><button id="cDiasOk">Salvar</button></div></section>`;
  $("#cPedido").onchange = async e => {
    const v = e.target.checked;
    if (!await salvarConfig(() => db.ref("config/geral/pedidoObrigatorio").set(v), v ? "Pedido agora é obrigatório" : "Pedido agora é opcional", "pedido obrigatório = " + v)) e.target.checked = !v;
  };
  $("#cDiasOk").onclick = () => {
    const n = Number($("#cDias").value);
    if (!Number.isInteger(n) || n < 1 || n > 30) return toast("Informe de 1 a 30 dias.", true);
    salvarConfig(() => db.ref("config/geral/validadeDias").set(n), "Validade salva", "validade = " + n + " dias");
  };
}

/* Unidades não são apagadas: os termos já gerados continuam apontando para elas */
function cfgUnidades(){
  $("#cfgCorpo").innerHTML = `
    <section class="card"><h2>Nova unidade</h2>
      <p class="hint">O código são os 2 primeiros dígitos do número do pedido.</p>
      <div class="cfg-linha"><input id="unCod" inputmode="numeric" maxlength="2" placeholder="Código" aria-label="Código da unidade">
        <input id="unNome" class="cresce" maxlength="60" placeholder="Nome da unidade" aria-label="Nome da unidade"><button id="unOk">Cadastrar unidade</button></div></section>
    <section class="card"><h2>Unidades cadastradas</h2>
      <p class="hint">Unidade inativa não aparece no Atendimento.</p><div id="cfgUnidades"></div></section>`;
  desenharUnidades();
  $("#unCod").oninput = e => { e.target.value = digits(e.target.value).slice(0, 2); };
  $("#unOk").onclick = async () => {
    const c = $("#unCod").value, nome = $("#unNome").value.trim();
    if (c.length !== 2) return toast("O código precisa ter 2 dígitos.", true);
    if (!nome) return toast("Informe o nome da unidade.", true);
    if (UNIDADES.some(u => u[0] === c)) return toast("Já existe uma unidade com o código " + c + ".", true);
    if (await gravarUnidade(c, nome, true, "Unidade cadastrada") && $("#unCod")){ $("#unCod").value = ""; $("#unNome").value = ""; }
  };
  $("#cfgUnidades").onclick = e => {
    const b = e.target.closest("[data-act=nome]"); if (!b) return;
    const tr = b.closest("tr"); gravarUnidade(tr.dataset.cod, $("[data-nome]", tr).value.trim(), $("[data-ativa]", tr).checked, "Unidade salva");
  };
  $("#cfgUnidades").onchange = async e => {
    if (!e.target.matches("[data-ativa]")) return;
    const c = e.target.closest("tr").dataset.cod, u = UNIDADES.find(x => x[0] === c), v = e.target.checked;
    if (!await gravarUnidade(c, u[1], v, v ? "Unidade ativada" : "Unidade desativada") && $("#cfgUnidades")) desenharUnidades();
  };
}
function gravarUnidade(cod, nome, ativa, ok){
  if (!nome){ toast("Informe o nome da unidade.", true); return Promise.resolve(false); }
  const todas = {};   // grava a lista inteira: na 1ª vez, leva junto as unidades que vinham no sistema
  UNIDADES.forEach(u => { todas["config/unidades/" + u[0]] = {nome: u[1], ativa: u[2] !== false}; });
  todas["config/unidades/" + cod] = {nome, ativa};
  return salvarConfig(() => db.ref().update(todas), ok, `unidade ${cod} – ${nome} · ${ativa ? "ativa" : "inativa"}`);
}
function desenharUnidades(){
  $("#cfgUnidades").innerHTML = `<div class="tbw"><table class="tb cfg-tb"><thead><tr><th>Código</th><th>Nome</th><th>Ativa</th><th></th></tr></thead><tbody>${UNIDADES.map(u =>
    `<tr data-cod="${esc(u[0])}"><td><b>${esc(u[0])}</b></td><td><input data-nome maxlength="60" value="${esc(u[1])}" aria-label="Nome da unidade ${esc(u[0])}"></td>
     <td><input type="checkbox" data-ativa ${u[2] !== false ? "checked" : ""} aria-label="Unidade ${esc(u[0])} ativa"></td><td><button class="linkbtn2" data-act="nome">Salvar nome</button></td></tr>`).join("")}</tbody></table></div>`;
}

/* ---------- Usuário (quem não é administrador geral vê só o próprio) ---------- */
function cfgMeuUsuario(){
  $("#cfgCorpo").innerHTML = `<section class="card"><h2>Meu usuário</h2>
    <div class="meu-usuario"><div><b>${esc(perfil.nome)}</b><br><small>usuário: ${esc(perfil.usuario || "")} · ${perfil.unidade === "TODAS" ? "Todas as unidades" : esc(nomeUnidade(perfil.unidade))} · ${ehAdmin() ? "Administrador" : "Atendente"}</small></div>
    <button class="linkbtn2" id="minhaSenha">Alterar senha</button></div></section>`;
  $("#minhaSenha").onclick = abrirTrocaSenha;
}

/* ---------- Termos ----------
   O PDF assinado é refeito a partir do termo original. Por isso um termo cadastrado não é
   editado nem apagado: para mudar o texto, cadastre outro e desative o antigo. */
function cfgTermos(){
  $("#cfgCorpo").innerHTML = `<section class="card"><h2>Termos cadastrados</h2>
    <p class="hint">Só os ativos aparecem no Atendimento. Para mudar o texto de um termo, cadastre um novo e desative o antigo: os já assinados continuam disponíveis.</p>
    <div id="cfgTermos"></div></section><div id="cfgPrevia"></div>`;
  desenharTermos();
  $("#cfgTermos").onchange = async e => {
    const id = e.target.closest("tr").dataset.id, v = e.target.checked;
    const caminho = MODELOS[id] ? "config/geral/termoPadraoAtivo" : "modelos/" + id + "/ativo";
    if (!await salvarConfig(() => db.ref(caminho).set(v), v ? "Termo ativado" : "Termo desativado", `${nomeModelo(id)} · ativo = ${v}`, "TERMO_SALVO") && $("#cfgTermos")) desenharTermos();
  };
  $("#cfgTermos").onclick = async e => {
    const b = e.target.closest("[data-act=ver]"); if (!b) return;
    const id = b.closest("tr").dataset.id; b.disabled = true;
    try {
      const r = await carregarModelo(id); if (!r) throw new Error("arquivo não encontrado");
      const el = $("#cfgPrevia"); if (!el) return;
      el.innerHTML = `<section class="card pv"><div class="ph"><h2>${esc(nomeModelo(id))}</h2></div><iframe title="Prévia do termo em PDF"></iframe></section>`;
      $("iframe", el).src = urlModelo(id, r.bytes) + "#toolbar=0&navpanes=0&view=FitH";
      el.scrollIntoView({behavior: "smooth"});
    } catch(err){ toast("Não foi possível abrir o termo: " + msgErro(err), true); }
    b.disabled = false;
  };
}
function desenharTermos(){
  $("#cfgTermos").innerHTML = `<div class="tbw"><table class="tb cfg-tb"><thead><tr><th>Termo</th><th>Páginas</th><th>Assinatura</th><th>Cadastrado em</th><th>Ativo</th><th></th></tr></thead><tbody>${todosModelos().map(m =>
    `<tr data-id="${esc(m.id)}"><td><b>${esc(m.nome)}</b></td><td>${num(m.paginas)}</td><td>${m.paginaAssinatura ? "página " + num(m.paginaAssinatura) : "página de assinatura"}</td>
     <td>${m.padrao ? "termo do sistema" : esc(fmt(m.criadoEm))}</td><td><input type="checkbox" ${m.ativo ? "checked" : ""} aria-label="Termo ativo: ${esc(m.nome)}"></td>
     <td><button class="linkbtn2" data-act="ver">Ver PDF</button></td></tr>`).join("")}</tbody></table></div>`;
}

const PDF_MAX_MB = 3, ASS_LARG = 275, ASS_ALT = 125;   // espaço da assinatura no papel, em pontos
function cfgNovoTermo(){
  const registro = "Uma página só para a assinatura é criada depois da última página do termo.";
  const opRegistro = '<option value="0">Numa página de assinatura, criada no final</option>';
  $("#cfgCorpo").innerHTML = `<div class="cols">
    <section class="card"><h2>Novo termo</h2>
      <label>Nome do termo <input id="tNome" maxlength="120" placeholder="Ex.: Consentimento para coleta domiciliar"></label>
      <label>Arquivo PDF (até ${PDF_MAX_MB} MB) <input id="tArq" type="file" accept="application/pdf,.pdf"></label>
      <label>Onde fica a assinatura <select id="tPag" disabled>${opRegistro}</select></label>
      <p class="hint" id="tDica">${registro}</p>
      <div class="err" id="tErr" role="alert"></div>
      <button id="tOk" class="full">Cadastrar termo</button></section>
    <section class="card pv"><div class="ph"><h2>Prévia</h2><small id="tInfo"></small></div><div id="tPrevia" class="cfg-previa"><p class="vazio">Escolha um arquivo PDF.</p></div></section></div>`;
  const el = $("#tPrevia"), naTela = () => $("#tPrevia") === el;
  let bytes = null, doc = null, pos = null, vez = 0;
  const err = m => { if (naTela()) $("#tErr").textContent = m; };

  const mostrar = async () => {
    const minha = ++vez, vale = () => minha === vez && naTela(), n = Number($("#tPag").value); pos = null; err("");
    $("#tDica").textContent = n ? "Clique na página, no lugar onde a assinatura deve ficar. A caixa mostra o espaço usado pela assinatura e pelos dados." : registro;
    try {
      if (!n) return await desenharPdf(bytes, el, vale);
      const {cv, pg} = await desenharPagina(doc, n, Math.max(280, el.clientWidth));
      if (!vale()) return;
      const [vx0, vy0, vx1, vy1] = pg.view, pw = vx1 - vx0, ph = vy1 - vy0;
      if (pg.rotate || pw < ASS_LARG || ph < ASS_ALT){
        $("#tPag").value = "0"; mostrar();
        return err("Essa página está girada ou é pequena demais para receber a assinatura. Use a página de assinatura.");
      }
      const folha = document.createElement("div"), caixa = document.createElement("div");
      folha.className = "cfg-folha"; caixa.className = "cfg-caixa"; caixa.textContent = "Assinatura do paciente"; caixa.hidden = true;
      folha.append(cv, caixa); el.innerHTML = ""; el.append(folha);
      folha.onclick = e => {
        const r = cv.getBoundingClientRect(), entre = (v, max) => Math.min(max, Math.max(0, v));
        const x = entre((e.clientX - r.left) / r.width * pw - ASS_LARG / 2, pw - ASS_LARG), y = entre((e.clientY - r.top) / r.height * ph - ASS_ALT / 2, ph - ASS_ALT);
        pos = {x: vx0 + x, y: vy1 - y};   // canto superior esquerdo, nas coordenadas do PDF
        caixa.hidden = false; caixa.style.cssText = `left:${x / pw * 100}%;top:${y / ph * 100}%;width:${ASS_LARG / pw * 100}%;height:${ASS_ALT / ph * 100}%`; err("");
      };
    } catch(e){ registrarErro("prévia", e); if (vale()) el.innerHTML = `<p class="vazio erro">Não foi possível mostrar a prévia: ${esc(msgErro(e))}</p>`; }
  };

  $("#tArq").onchange = async e => {
    const f = e.target.files[0], minha = ++vez; bytes = doc = pos = null;
    $("#tPag").innerHTML = opRegistro; $("#tPag").disabled = true; $("#tInfo").textContent = ""; err("");
    el.innerHTML = '<p class="vazio">Escolha um arquivo PDF.</p>';
    if (!f) return;
    if (f.size > PDF_MAX_MB * 1048576) return err(`O arquivo tem mais de ${PDF_MAX_MB} MB. Reduza o PDF e tente de novo.`);
    const b = new Uint8Array(await f.arrayBuffer());
    if (String.fromCharCode(...b.subarray(0, 5)) !== "%PDF-") return err("Este arquivo não é um PDF.");
    let d;
    try { await PDFLib.PDFDocument.load(b); d = await abrirPdfJs(b); }
    catch(x){ registrarErro("leitura do PDF", x); return err("Não foi possível ler este PDF. Verifique se ele não tem senha e se há internet."); }
    if (minha !== vez || !naTela()) return;
    bytes = b; doc = d;
    if (!$("#tNome").value) $("#tNome").value = f.name.replace(/\.pdf$/i, "").slice(0, 120);
    $("#tPag").innerHTML = opRegistro + Array.from({length: d.numPages}, (_, i) => `<option value="${i + 1}">Na página ${i + 1}</option>`).join("");
    $("#tPag").disabled = false; $("#tInfo").textContent = `PDF · ${d.numPages} página${d.numPages > 1 ? "s" : ""}`;
    mostrar();
  };
  $("#tPag").onchange = mostrar;
  $("#tOk").onclick = async () => {
    const nome = $("#tNome").value.trim(), pag = Number($("#tPag").value), b = $("#tOk"), arq = bytes, lugar = pos;
    if (!nome) return err("Informe o nome do termo.");
    if (!arq) return err("Escolha o arquivo PDF.");
    if (pag && !lugar) return err("Clique na página para marcar o lugar da assinatura.");
    err(""); b.disabled = true; b.textContent = "Enviando…";
    const id = aleatorioHex(8), m = {nome, titulo: nome, paginas: doc.numPages, paginaAssinatura: pag, hash: await sha256(arq), ativo: true, criadoEm: TS(), criadoPor: String(perfil.nome).slice(0, 80)};
    if (pag){   // gerarPdfAssinado mede a partir do topo da folha e começa a desenhar 6 pt acima de "top"
      const top = (await PDFLib.PDFDocument.load(arq)).getPages()[pag - 1].getHeight() - lugar.y + 6, z = v => Math.round(v * 10) / 10;
      m.quadro = {x0: z(lugar.x), top: z(top), x1: z(lugar.x + ASS_LARG), bottom: z(top + ASS_ALT - 6)};
    }
    const feito = await salvarConfig(() => db.ref().update({["modelos/" + id]: m, ["modelosPdf/" + id]: {b64: bytesToB64(arq)}}), "Termo cadastrado", "novo: " + nome, "TERMO_SALVO");
    if (!naTela()) return;
    if (feito) location.hash = "configuracoes/termos/cadastrados"; else { b.disabled = false; b.textContent = "Cadastrar termo"; }
  };
}

/* ---------- Dados ---------- */
const LIMITE_TABELA = 300;
function periodoMs(de, ate){
  const a = Date.parse(de + "T00:00:00-03:00"), b = Date.parse(ate + "T23:59:59.999-03:00");
  if (!(b >= a)) throw new Error("Período inválido.");
  if ((b - a) / 864e5 > 400) throw new Error("Escolha um período de até 400 dias.");
  return [a, b];
}
const camposPeriodo = () => `<input type="date" id="xde" value="${somaDias(hojeISO(), -29)}" aria-label="De"><input type="date" id="xate" value="${hojeISO()}" aria-label="Até">`;
function cfgDados(){
  const fixa = perfil.unidade !== "TODAS";
  $("#cfgCorpo").innerHTML = `
    <div class="filtros">${camposPeriodo()}
      <select id="xst" aria-label="Status"><option value="">Todos os status</option>${Object.keys(ROT_STATUS).map(s => `<option>${s}</option>`).join("")}</select>
      ${fixa ? "" : `<select id="xun" aria-label="Unidade"><option value="">Todas as unidades</option>${UNIDADES.map(u => `<option value="${esc(u[0])}">${esc(u[0])} – ${esc(u[1])}</option>`).join("")}</select>`}
      <select id="xmod" aria-label="Termo"><option value="">Todos os termos</option>${todosModelos().map(m => `<option value="${esc(m.id)}">${esc(m.curto || m.nome)}</option>`).join("")}</select>
      <input id="xbusca" placeholder="Pedido ou ID do documento" aria-label="Buscar por pedido ou ID">
      <button class="sec" id="xcsv">${ICON.dl} Baixar planilha (.csv)</button></div>
    <div class="cfg-nums" id="xnums"></div>
    <section class="card"><div id="xlista"><p class="vazio">Carregando…</p></div></section>`;
  const el = $("#xlista");
  let regs = [], vez = 0;
  const base = () => {   // tudo, menos o filtro de status
    const un = $("#xun") ? $("#xun").value : "", mod = $("#xmod").value, q = $("#xbusca").value.trim().toUpperCase();
    return regs.filter(t => (!un || t.publico.unidade === un) && (!mod || t.publico.modelo === mod) && (!q || String(t.publico.pedido).includes(q) || t.publico.id.includes(q)));
  };
  const filtrados = () => { const s = $("#xst").value; return base().filter(t => !s || statusReal(t.publico) === s); };
  const linha = t => {
    const p = t.publico;
    return `<tr data-token="${esc(t.token)}"><td><b>${esc(p.pedido || "Sem nº")}</b><br><small>${esc(p.id)}</small></td><td>${esc(nomeModelo(p.modelo))}</td><td>${esc(nomeUnidade(p.unidade))}</td>
      <td>${esc(fmt(p.criadoEm))}<br><small>${esc(t.criadoPor ? t.criadoPor.nome : "")}</small></td><td>${esc(fmt(t.abertoEm))}</td><td>${statusTermo(t)}</td><td>${acoesTermo(t)}</td></tr>`;
  };
  const desenhar = () => {
    const b = base(), l = filtrados(), qt = s => b.filter(t => statusReal(t.publico) === s).length;
    $("#xnums").innerHTML = [["Gerados", b.length], ["Assinados", qt("ASSINADO")], ["Pendentes", qt("PENDENTE")], ["Expirados", qt("EXPIRADO")], ["Cancelados", qt("CANCELADO")]].map(([r, v]) => `<div><b>${num(v)}</b><span>${r}</span></div>`).join("");
    el.innerHTML = !l.length ? '<p class="vazio">Nenhum termo neste filtro.</p>'
      : `<div class="tbw"><table class="tb"><thead><tr><th>Pedido</th><th>Termo</th><th>Unidade</th><th>Gerado</th><th>Aberto</th><th>Status</th><th>Ações</th></tr></thead><tbody>${l.slice(0, LIMITE_TABELA).map(linha).join("")}</tbody></table></div>`
      + (l.length > LIMITE_TABELA ? `<p class="hint">Mostrando ${LIMITE_TABELA} de ${num(l.length)}. A planilha traz todos.</p>` : "");
  };
  const carregar = async () => {
    const minha = ++vez, vale = () => minha === vez && $("#xlista") === el; el.classList.add("carregando");
    try {
      const [de, ate] = periodoMs($("#xde").value, $("#xate").value), ref = db.ref("termos"), un = perfil.unidade;
      const snap = await (fixa ? ref.orderByChild("uc").startAt(un + "_" + de).endAt(un + "_" + ate) : ref.orderByChild("publico/criadoEm").startAt(de).endAt(ate)).once("value");
      if (!vale()) return;
      regs = []; snap.forEach(c => { const v = c.val(); if (v && v.publico) regs.push(Object.assign({token: c.key}, v)); });
      regs.sort((a, b) => b.publico.criadoEm - a.publico.criadoEm); desenhar();
    } catch(e){ if (vale()){ regs = []; $("#xnums").innerHTML = ""; el.innerHTML = `<p class="vazio erro">${esc(msgErro(e))}</p>`; } }
    if (vale()) el.classList.remove("carregando");
  };
  $("#xde").onchange = $("#xate").onchange = carregar;
  ["#xst", "#xun", "#xmod"].forEach(s => { if ($(s)) $(s).onchange = desenhar; });
  $("#xbusca").oninput = desenhar;
  $("#xcsv").onclick = () => baixarCsv(`Termos ${$("#xde").value} a ${$("#xate").value}.csv`,
    ["Documento", "Pedido", "Termo", "Unidade", "Status", "Gerado em", "Gerado por", "Aberto em", "Expira em", "Assinado em", "Cancelado em", "Cancelado por"],
    filtrados().map(t => { const p = t.publico, c = t.cancelamento || {}; return [p.id, p.pedido, nomeModelo(p.modelo), nomeUnidade(p.unidade), statusReal(p), fmt(p.criadoEm), t.criadoPor ? t.criadoPor.nome : "", fmt(t.abertoEm), fmt(p.expiraEm), fmt(p.assinadoEm), fmt(c.em), c.nome || ""]; }));
  el.onclick = e => acaoTermo(e, regs, carregar);
  carregar();
}
const ROT_EVENTO = {LOGIN: "Entrou no sistema", LINK_GERADO: "Link gerado", LINK_ABERTO: "Link aberto pelo paciente", ASSINADO: "Termo assinado", LINK_CANCELADO: "Link cancelado", PDF_BAIXADO: "PDF baixado", USUARIO_SALVO: "Usuário alterado", CONFIG_SALVA: "Configuração alterada", TERMO_SALVO: "Cadastro de termo"};
function cfgHistorico(){
  $("#cfgCorpo").innerHTML = `<div class="filtros">${camposPeriodo()}<select id="xev" aria-label="Evento"><option value="">Todos os eventos</option>${Object.entries(ROT_EVENTO).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></div>
    <section class="card"><div id="xlista"><p class="vazio">Carregando…</p></div></section>`;
  const el = $("#xlista");
  let evs = [], vez = 0;
  const desenhar = () => {
    const f = $("#xev").value, l = evs.filter(x => !f || x.evento === f);
    el.innerHTML = !l.length ? '<p class="vazio">Nenhum evento neste filtro.</p>'
      : tabela(["Quando", "Evento", "Quem", "Pedido", "Unidade", "Detalhe"], l.slice(0, LIMITE_TABELA).map(x => [fmtS(x.em), ROT_EVENTO[x.evento] || x.evento, x.nome, x.pedido || "—", x.unidade ? nomeUnidade(x.unidade) : "—", x.detalhe]))
      + (l.length > LIMITE_TABELA ? `<p class="hint">Mostrando os ${LIMITE_TABELA} mais recentes de ${num(l.length)}. Reduza o período para ver os demais.</p>` : "");
  };
  const carregar = async () => {
    const minha = ++vez, vale = () => minha === vez && $("#xlista") === el;
    try {
      const [de, ate] = periodoMs($("#xde").value, $("#xate").value), snap = await db.ref("auditoria").orderByChild("em").startAt(de).endAt(ate).once("value");
      if (!vale()) return;
      evs = []; snap.forEach(c => { evs.push(c.val()); }); evs.sort((a, b) => b.em - a.em); desenhar();
    } catch(e){ if (vale()) el.innerHTML = `<p class="vazio erro">${esc(msgErro(e))}</p>`; }
  };
  $("#xde").onchange = $("#xate").onchange = carregar; $("#xev").onchange = desenhar;
  carregar();
}
function baixarCsv(nome, cab, linhas){
  const cel = v => { v = String(v == null ? "" : v); if (/^[=+\-@\t]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };   // ' evita que o Excel execute fórmulas
  baixarArquivo("\ufeff" + [cab].concat(linhas).map(l => l.map(cel).join(";")).join("\r\n"), nome, "text/csv;charset=utf-8");
}

function telaUsuarios(){
  const optsUn = `<option value="TODAS">Todas as unidades</option>` + UNIDADES.map(x => `<option value="${x[0]}">${x[0]} – ${esc(x[1])}</option>`).join("");
  $("#cfgCorpo").innerHTML = `
      <section class="card">
        <div class="lh"><h2>Usuários cadastrados</h2></div>
        <div id="ulista"><p class="vazio">Carregando…</p></div>
      </section>
      <section class="card cfg-novo">
        <h2>Novo usuário</h2>
        <label>Nome <input id="unome" autocomplete="off" placeholder="Ex.: Maria – Recepção Salesianos"></label>
        <label>Usuário <input id="uusr" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Ex.: maria.salesianos"></label>
        <small class="hint" style="display:block;margin:-8px 0 12px">Letras minúsculas, números, ponto, traço ou _ (3 a 30).</small>
        <label>Senha inicial <input id="usenha" type="password" autocomplete="new-password" placeholder="mínimo 6 caracteres"></label>
        <div class="grid2">
          <label>Unidade <select id="uun">${optsUn}</select></label>
          <label>Perfil <select id="uperf"><option value="ATENDENTE">Atendente</option><option value="ADMIN">Administrador</option></select></label>
        </div>
        <p class="hint" style="margin-top:-4px">Atendente: só a aba Atendimento. Administrador: também o Dashboard (da unidade ou de todas). Só administrador de <b>Todas as unidades</b> gerencia usuários.</p>
        <div class="err" id="uerr" role="alert"></div>
        <button id="usalvar" class="full">Cadastrar usuário</button>
      </section>
    `;
  $("#uun").value = "TODAS";
  $("#uusr").oninput = e => { e.target.value = normUsuario(e.target.value).replace(/\s/g, ""); };
  $("#usalvar").onclick = async () => {
    const err = m => { $("#uerr").textContent = m; }, b = $("#usalvar");
    const nome = $("#unome").value.trim(), usuario = normUsuario($("#uusr").value), senha = $("#usenha").value;
    if (!nome) return err("Informe o nome.");
    if (!usuarioValido(usuario)) return err("Usuário inválido. Use 3 a 30 letras minúsculas, números, ponto, traço ou _.");
    if (senha.length < 6) return err("A senha precisa ter pelo menos 6 caracteres.");
    err(""); b.disabled = true; b.textContent = "Cadastrando…";
    try {
      if ((await db.ref(chaveLogin(usuario)).once("value")).exists()) throw {code: "auth/email-already-in-use"};
      const uid = await criarContaAuth(usuario, 1, senha), email = emailInterno(usuario, 1);
      await db.ref().update({
        ["usuarios/" + uid]: {nome: nome.slice(0, 80), usuario, email, unidade: $("#uun").value, perfil: $("#uperf").value, ativo: true, versao: 1},
        [chaveLogin(usuario)]: {email, uid}
      });
      auditar("USUARIO_SALVO", {}, `novo: ${usuario} · ${$("#uun").value} · ${$("#uperf").value}`);
      ["#unome", "#uusr", "#usenha"].forEach(s => $(s).value = "");
      toast("Usuário " + usuario + " cadastrado");
    } catch(e){ err(/email-already-in-use/.test(e && e.code || "") ? "Já existe um usuário com esse nome. Escolha outro." : erroAuth(e)); }
    b.disabled = false; b.textContent = "Cadastrar usuário";
  };

  const ref = db.ref("usuarios");
  const cb = ref.on("value", snap => {
    const l = []; snap.forEach(c => { const v = c.val(); if (v && !v.substituido) l.push(Object.assign({uid: c.key}, v)); });
    l.sort((a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR"));
    listaUsuarios = l;
    $("#ulista").innerHTML = l.length ? `<div class="tbw"><table class="tb"><thead><tr><th>Nome</th><th>Unidade</th><th>Perfil</th><th>Ativo</th><th></th></tr></thead><tbody>
      ${l.map(u => { const eu = u.uid === usuarioFb.uid; return `<tr data-uid="${esc(u.uid)}">
        <td><b>${esc(u.nome)}</b><br><small>usuário: ${esc(u.usuario)}${eu ? " · você" : ""}</small></td>
        <td><select data-campo="unidade" ${eu ? "disabled" : ""} aria-label="Unidade">${optsUn}</select></td>
        <td><select data-campo="perfil" ${eu ? "disabled" : ""} aria-label="Perfil"><option value="ATENDENTE">Atendente</option><option value="ADMIN">Administrador</option></select></td>
        <td><input type="checkbox" data-campo="ativo" ${u.ativo ? "checked" : ""} ${eu ? "disabled" : ""} aria-label="Ativo"></td>
        <td>${eu ? '<button class="linkbtn2" data-act="minha-senha">Alterar senha</button>' : `<button class="linkbtn2" data-act="senha">Alterar senha</button>`}</td></tr>`; }).join("")}</tbody></table></div>` : '<p class="vazio">Nenhum usuário.</p>';
    l.forEach(u => { const tr = $(`tr[data-uid="${u.uid}"]`); if (!tr) return; $("[data-campo=unidade]", tr).value = u.unidade; $("[data-campo=perfil]", tr).value = u.perfil; });
  }, e => { $("#ulista").innerHTML = `<p class="vazio erro">${esc(msgErro(e))}</p>`; });
  desligar.push(() => ref.off("value", cb));

  $("#ulista").onchange = async e => {
    const el = e.target, campo = el.dataset.campo; if (!campo) return;
    const uid = el.closest("tr").dataset.uid, valor = campo === "ativo" ? el.checked : el.value;
    try { await db.ref("usuarios/" + uid + "/" + campo).set(valor); auditar("USUARIO_SALVO", {}, `${uid} · ${campo} = ${valor}`); toast("Usuário atualizado"); }
    catch(err){ toast("Não foi possível salvar: " + msgErro(err), true); }
  };
  /* Nova senha: o Firebase não deixa um navegador trocar a senha de outra pessoa, então o sistema
     cria uma conta nova para o mesmo usuário (mesmo nome, unidade e perfil) e desativa a antiga. */
  $("#ulista").onclick = e => {
    if (e.target.closest("[data-act=minha-senha]")) return abrirTrocaSenha();
    const b = e.target.closest("[data-act=senha]"); if (!b) return;
    const td = b.parentElement, uid = b.closest("tr").dataset.uid, u = listaUsuarios.find(x => x.uid === uid); if (!u) return;
    td.innerHTML = `<div class="ns"><input type="password" placeholder="nova senha" autocomplete="new-password" aria-label="Nova senha para ${esc(u.usuario)}"><button class="ic" data-ok title="Salvar nova senha" aria-label="Salvar nova senha">${ICON.ok}</button></div>`;
    const inp = $("input", td); inp.focus();
    $("[data-ok]", td).onclick = async () => {
      const senha = inp.value;
      if (senha.length < 6){ toast("A senha precisa ter pelo menos 6 caracteres.", true); return; }
      $("[data-ok]", td).disabled = true;
      try {
        const versao = (u.versao || 1) + 1, novoUid = await criarContaAuth(u.usuario, versao, senha), email = emailInterno(u.usuario, versao);
        await db.ref().update({
          ["usuarios/" + novoUid]: {nome: u.nome, usuario: u.usuario, email, unidade: u.unidade, perfil: u.perfil, ativo: u.ativo === true, versao},
          ["usuarios/" + uid + "/ativo"]: false,
          ["usuarios/" + uid + "/substituido"]: true,
          [chaveLogin(u.usuario)]: {email, uid: novoUid}
        });
        auditar("USUARIO_SALVO", {}, `nova senha: ${u.usuario}`);
        toast("Nova senha definida para " + u.usuario);
      } catch(err){ toast(erroAuth(err), true); $("[data-ok]", td).disabled = false; }
    };
  };
}

/* ---------- Aba Dashboard ---------- */
const COR = { s1: "#257de0", s2: "#f47230", good: "#0aac23", warning: "#fbb315", serious: "#f18a59", neutro: "#b5b5b5" };
let filtroDash = null;
function telaDashboard(){
  const fixa = perfil.unidade !== "TODAS";
  if (!filtroDash) filtroDash = {preset: "30", de: somaDias(hojeISO(), -29), ate: hojeISO(), unidade: fixa ? perfil.unidade : "TODAS"};
  $("#conteudo").innerHTML = `
    <div class="filtros dash">
      <select id="dper" aria-label="Período">
        <option value="7">Últimos 7 dias</option><option value="30">Últimos 30 dias</option><option value="90">Últimos 90 dias</option>
        <option value="mes">Este mês</option><option value="custom">Personalizado…</option></select>
      <span id="dcustom" hidden><input type="date" id="dde" aria-label="De"> <input type="date" id="date" aria-label="Até"></span>
      <select id="dun" aria-label="Unidade" ${fixa ? "disabled" : ""}><option value="TODAS">Todas as unidades</option>${UNIDADES.map(x => `<option value="${x[0]}">${x[0]} – ${esc(x[1])}</option>`).join("")}</select>
      <button class="sec" id="dref">${ICON.ref} Atualizar</button>
      <small id="dupd"></small>
    </div>
    <div id="dash"><p class="vazio">Carregando…</p></div>`;
  $("#dper").value = filtroDash.preset; $("#dun").value = filtroDash.unidade;
  $("#dde").value = filtroDash.de; $("#date").value = filtroDash.ate; $("#dcustom").hidden = filtroDash.preset !== "custom";
  const aplicar = () => {
    const p = $("#dper").value, hoje = hojeISO();
    filtroDash.preset = p; filtroDash.unidade = $("#dun").value;
    if (p === "custom"){ filtroDash.de = $("#dde").value || filtroDash.de; filtroDash.ate = $("#date").value || filtroDash.ate; }
    else if (p === "mes"){ filtroDash.de = hoje.slice(0, 8) + "01"; filtroDash.ate = hoje; }
    else { filtroDash.de = somaDias(hoje, -(Number(p) - 1)); filtroDash.ate = hoje; }
    $("#dcustom").hidden = p !== "custom"; $("#dde").value = filtroDash.de; $("#date").value = filtroDash.ate;
    carregarDash();
  };
  ["#dper", "#dun", "#dde", "#date"].forEach(s => $(s).onchange = aplicar);
  $("#dref").onclick = aplicar;
  carregarDash();
}

let dadosDash = null;
async function carregarDash(){
  const el = $("#dash"); if (!el) return;
  el.classList.add("carregando");
  try {
    const de = Date.parse(filtroDash.de + "T00:00:00-03:00"), ate = Date.parse(filtroDash.ate + "T23:59:59.999-03:00");
    if (!(ate >= de)) throw new Error("Período inválido.");
    if ((ate - de) / 864e5 > 400) throw new Error("Escolha um período de até 400 dias.");
    const un = perfil.unidade !== "TODAS" ? perfil.unidade : filtroDash.unidade, ref = db.ref("termos");
    const q = perfil.unidade === "TODAS"
      ? ref.orderByChild("publico/criadoEm").startAt(de).endAt(ate)
      : ref.orderByChild("uc").startAt(un + "_" + de).endAt(un + "_" + ate);
    const snap = await q.once("value");
    const regs = []; snap.forEach(c => { const v = c.val(); if (v && v.publico && (un === "TODAS" || v.publico.unidade === un)) regs.push(v); });
    const d = calcularDash(regs, de, ate);
    if (!$("#dash")) return;
    dadosDash = d; desenharDash(d);
    $("#dupd").textContent = "Atualizado às " + fmtHora(Date.now());
  } catch(e){ el.innerHTML = `<p class="vazio erro">${esc(msgErro(e))}</p>`; }
  finally { if ($("#dash")) $("#dash").classList.remove("carregando"); }
}

function calcularDash(regs, de, ate){
  const diaDe = ms => new Date(ms - 3 * 36e5).toISOString().slice(0, 10);   // dia em UTC-3
  const dias = {}, chaves = [];
  for (let d = de; d <= ate; d += 864e5){ const k = diaDe(d); if (!dias[k]){ dias[k] = {dia: k, gerados: 0, assinados: 0}; chaves.push(k); } }
  const tot = {gerados: 0, assinados: 0, pendentes: 0, expirados: 0, cancelados: 0};
  const porUnidade = {}, porAtendente = {}, tempos = [], pendentes = [], agora = agoraServidor();
  regs.forEach(r => {
    const p = r.publico, st = statusReal(p), un = p.unidade;
    tot.gerados++;
    if (dias[diaDe(p.criadoEm)]) dias[diaDe(p.criadoEm)].gerados++;
    if (p.assinadoEm && p.assinadoEm >= de && p.assinadoEm <= ate && dias[diaDe(p.assinadoEm)]) dias[diaDe(p.assinadoEm)].assinados++;
    const pu = porUnidade[un] || (porUnidade[un] = {unidade: un, gerados: 0, assinados: 0, pendentes: 0, expirados: 0, cancelados: 0});
    const nomeAt = r.criadoPor ? r.criadoPor.nome : "—";
    const pa = porAtendente[nomeAt] || (porAtendente[nomeAt] = {atendente: nomeAt, gerados: 0, assinados: 0});
    pu.gerados++; pa.gerados++;
    if (st === "ASSINADO"){ tot.assinados++; pu.assinados++; pa.assinados++; if (p.assinadoEm) tempos.push((p.assinadoEm - p.criadoEm) / 60000); }
    else if (st === "PENDENTE"){ tot.pendentes++; pu.pendentes++; pendentes.push({pedido: p.pedido, unidade: un, criadoEm: p.criadoEm, criadoPor: nomeAt, horas: Math.round((agora - p.criadoEm) / 36e5)}); }
    else if (st === "EXPIRADO"){ tot.expirados++; pu.expirados++; }
    else if (st === "CANCELADO"){ tot.cancelados++; pu.cancelados++; }
  });
  tempos.sort((a, b) => a - b);
  const n = tempos.length, mediana = n ? (n % 2 ? tempos[(n - 1) / 2] : (tempos[n / 2 - 1] + tempos[n / 2]) / 2) : null;
  const validos = tot.gerados - tot.cancelados;
  pendentes.sort((a, b) => b.horas - a.horas);
  return {
    totais: tot, taxaAssinatura: validos > 0 ? tot.assinados / validos : null, medianaMinutos: mediana,
    assinadosEm1h: n ? tempos.filter(t => t <= 60).length / n : null,
    porDia: chaves.map(k => dias[k]),
    porUnidade: Object.values(porUnidade).sort((a, b) => b.gerados - a.gerados),
    porAtendente: Object.values(porAtendente).sort((a, b) => b.gerados - a.gerados).slice(0, 15),
    pendentesAntigos: pendentes.slice(0, 10)
  };
}

function desenharDash(d){
  const t = d.totais, el = $("#dash");
  const tile = (rot, val, sub) => `<div class="kpi"><div class="kv">${val}</div><div class="kl">${rot}</div>${sub ? `<div class="ks">${sub}</div>` : ""}</div>`;
  el.innerHTML = `
    <div class="kpis">
      ${tile("Links gerados", num(t.gerados), "no período")}
      ${tile("Assinados", num(t.assinados), d.taxaAssinatura == null ? "" : pct(d.taxaAssinatura) + " dos links válidos")}
      ${tile("Pendentes", num(t.pendentes), "aguardando o paciente")}
      ${tile("Expirados / cancelados", num(t.expirados + t.cancelados), `${num(t.expirados)} expirados · ${num(t.cancelados)} cancelados`)}
      ${tile("Tempo até assinar", duracao(d.medianaMinutos), d.assinadosEm1h == null ? "mediana" : `mediana · ${pct(d.assinadosEm1h)} em até 1 h`)}
    </div>
    <section class="card">
      <div class="lh"><h2>Links gerados e assinados por dia</h2><button class="linkbtn2" id="vtab">Ver tabela</button></div>
      <div class="leg"><span><i class="lk" style="background:${COR.s1}"></i>Gerados</span><span><i class="lk" style="background:${COR.s2}"></i>Assinados</span></div>
      <div class="chart" id="gdia"></div>
      <div id="tdia" hidden></div>
    </section>
    <section class="card">
      <div class="lh"><h2>Por unidade</h2></div>
      <div class="leg">
        <span><i class="sw" style="background:${COR.good}"></i>Assinados</span><span><i class="sw" style="background:${COR.warning}"></i>Pendentes</span>
        <span><i class="sw" style="background:${COR.serious}"></i>Expirados</span><span><i class="sw" style="background:${COR.neutro}"></i>Cancelados</span></div>
      <div id="tun"></div>
    </section>
    <div class="cols2">
      <section class="card"><div class="lh"><h2>Pendentes mais antigos</h2></div><div id="tpend"></div></section>
      <section class="card"><div class="lh"><h2>Por atendente</h2></div><div id="tat"></div></section>
    </div>`;

  graficoDia($("#gdia"), d.porDia);
  $("#tdia").innerHTML = tabela(["Dia", "Gerados", "Assinados"], d.porDia.map(x => [diaCurto(x.dia), num(x.gerados), num(x.assinados)]), [1, 2]);
  $("#vtab").onclick = () => { const h = $("#tdia").hidden; $("#tdia").hidden = !h; $("#gdia").hidden = h; $("#vtab").textContent = h ? "Ver gráfico" : "Ver tabela"; };

  const maxG = Math.max(1, ...d.porUnidade.map(x => x.gerados));
  $("#tun").innerHTML = d.porUnidade.length ? `<div class="tbw"><table class="tb">
    <thead><tr><th>Unidade</th><th style="width:34%"></th><th class="n">Gerados</th><th class="n">Assinados</th><th class="n">Pendentes</th><th class="n">Expirados</th><th class="n">Cancelados</th><th class="n">% assinados</th></tr></thead>
    <tbody>${d.porUnidade.map(x => {
      const seg = (v, cor, nome) => v ? `<i style="flex:${v};background:${cor}" title="${nome}: ${v}"></i>` : "";
      const val = x.gerados - x.cancelados;
      return `<tr><td>${esc(nomeUnidade(x.unidade))}</td>
        <td><div class="sbar" style="width:${(x.gerados / maxG * 100).toFixed(1)}%">${seg(x.assinados, COR.good, "Assinados")}${seg(x.pendentes, COR.warning, "Pendentes")}${seg(x.expirados, COR.serious, "Expirados")}${seg(x.cancelados, COR.neutro, "Cancelados")}</div></td>
        <td class="n">${num(x.gerados)}</td><td class="n">${num(x.assinados)}</td><td class="n">${num(x.pendentes)}</td><td class="n">${num(x.expirados)}</td><td class="n">${num(x.cancelados)}</td>
        <td class="n"><b>${val > 0 ? pct(x.assinados / val) : "—"}</b></td></tr>`;
    }).join("")}</tbody></table></div>` : '<p class="vazio">Nenhum link no período.</p>';

  $("#tpend").innerHTML = d.pendentesAntigos.length
    ? tabela(["Pedido", "Unidade", "Gerado em", "Por", "Há"], d.pendentesAntigos.map(p => [`<b>${esc(p.pedido || "Sem nº")}</b>`, esc(nomeUnidade(p.unidade)), esc(fmt(p.criadoEm)), esc(p.criadoPor), duracao(p.horas * 60)]), [4], true)
    : '<p class="vazio">Nenhum link pendente.</p>';
  $("#tat").innerHTML = d.porAtendente.length
    ? tabela(["Atendente", "Gerados", "Assinados", "% assinados"], d.porAtendente.map(a => [esc(a.atendente), num(a.gerados), num(a.assinados), a.gerados ? pct(a.assinados / a.gerados) : "—"]), [1, 2, 3], true)
    : '<p class="vazio">Sem dados no período.</p>';
}

function tabela(cab, linhas, numericas = [], html = false){
  const n = i => numericas.includes(i) ? ' class="n"' : "";
  return `<div class="tbw"><table class="tb"><thead><tr>${cab.map((c, i) => `<th${n(i)}>${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>${linhas.map(l => `<tr>${l.map((v, i) => `<td${n(i)}>${html ? v : esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

/* Gráfico de linhas (SVG) com cruz de leitura e dica */
function graficoDia(el, dados){
  const series = [{k: "gerados", nome: "Gerados", cor: COR.s1}, {k: "assinados", nome: "Assinados", cor: COR.s2}];
  const W = Math.max(320, el.clientWidth || 760), H = 260, m = {t: 14, r: 84, b: 30, l: 40};
  const iw = W - m.l - m.r, ih = H - m.t - m.b, n = dados.length;
  const max = Math.max(1, ...dados.map(d => Math.max(d.gerados, d.assinados)));
  const passo = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find(s => max / s <= 4) || Math.ceil(max / 4);
  const topo = Math.ceil(max / passo) * passo;
  const X = i => m.l + (n <= 1 ? iw / 2 : i * iw / (n - 1)), Y = v => m.t + ih - v / topo * ih;
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Links gerados e assinados por dia">`;
  for (let v = 0; v <= topo; v += passo){
    s += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="${v ? "#e7e7e7" : "#c2c2c2"}" stroke-width="1"/>`;
    s += `<text x="${m.l - 8}" y="${Y(v) + 4}" text-anchor="end" class="tk">${v}</text>`;
  }
  const qtdRot = Math.min(n, Math.max(2, Math.floor(iw / 70)));
  for (let j = 0; j < qtdRot; j++){ const i = Math.round(j * (n - 1) / Math.max(1, qtdRot - 1)); s += `<text x="${X(i)}" y="${H - 8}" text-anchor="middle" class="tk">${diaCurto(dados[i].dia)}</text>`; }
  const fins = [];
  series.forEach(se => {
    s += `<path d="${dados.map((d, i) => (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(d[se.k]).toFixed(1)).join(" ")}" fill="none" stroke="${se.cor}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    fins.push({y: Y(dados[n - 1][se.k]), se});
  });
  fins.sort((a, b) => a.y - b.y); if (fins[1].y - fins[0].y < 15){ const meio = (fins[0].y + fins[1].y) / 2; fins[0].y = meio - 7.5; fins[1].y = meio + 7.5; }
  fins.forEach(f => s += `<text x="${X(n - 1) + 8}" y="${f.y + 4}" class="dl">${f.se.nome}</text>`);
  s += `<g id="xh" style="display:none"><line id="xhl" y1="${m.t}" y2="${m.t + ih}" stroke="#9c9c9c" stroke-width="1"/>${series.map(se => `<circle class="xhd" r="4.5" fill="${se.cor}" stroke="#fff" stroke-width="2"/>`).join("")}</g>`;
  s += `<rect x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent" tabindex="0" id="xhr" aria-label="Use as setas para ver cada dia"/></svg><div class="tip" id="tip" hidden></div>`;
  el.innerHTML = s;

  const g = $("#xh", el), linha = $("#xhl", el), pts = el.querySelectorAll(".xhd"), tip = $("#tip", el), r = $("#xhr", el);
  let atual = -1;
  const mostrar = i => {
    atual = Math.max(0, Math.min(n - 1, i)); const d = dados[atual], x = X(atual);
    g.style.display = ""; linha.setAttribute("x1", x); linha.setAttribute("x2", x);
    series.forEach((se, k) => { pts[k].setAttribute("cx", x); pts[k].setAttribute("cy", Y(d[se.k])); });
    tip.replaceChildren();
    const h = document.createElement("div"); h.className = "th"; h.textContent = new Date(d.dia + "T12:00:00-03:00").toLocaleDateString("pt-BR", {weekday: "short", day: "2-digit", month: "2-digit"}); tip.appendChild(h);
    series.forEach(se => { const row = document.createElement("div"); row.className = "tr";
      const k = document.createElement("i"); k.className = "lk"; k.style.background = se.cor;
      const v = document.createElement("b"); v.textContent = num(d[se.k]);
      const nm = document.createElement("span"); nm.textContent = se.nome; row.append(k, v, nm); tip.appendChild(row); });
    tip.hidden = false;
    const esc_ = el.getBoundingClientRect(), px = x / W * esc_.width;
    tip.style.left = Math.min(esc_.width - tip.offsetWidth - 4, Math.max(4, px + 12)) + "px"; tip.style.top = "8px";
  };
  const esconder = () => { g.style.display = "none"; tip.hidden = true; };
  r.addEventListener("pointermove", e => { const b = el.querySelector("svg").getBoundingClientRect(); const x = (e.clientX - b.left) / b.width * W; mostrar(n <= 1 ? 0 : Math.round((x - m.l) / iw * (n - 1))); });
  r.addEventListener("pointerleave", esconder);
  r.addEventListener("focus", () => mostrar(atual < 0 ? n - 1 : atual));
  r.addEventListener("blur", esconder);
  r.addEventListener("keydown", e => { if (e.key === "ArrowLeft"){ mostrar(atual - 1); e.preventDefault(); } if (e.key === "ArrowRight"){ mostrar(atual + 1); e.preventDefault(); } });
}
addEventListener("resize", () => { clearTimeout(window._rz); window._rz = setTimeout(() => { if (dadosDash && $("#gdia")) graficoDia($("#gdia"), dadosDash.porDia); }, 200); });


/* Em telas pequenas o CSS mostra cada linha de tabela como cartão; aqui cada célula recebe o título da sua coluna */
new MutationObserver(() => document.querySelectorAll("table.tb:not([data-rot])").forEach(t => {
  const cab = [...t.querySelectorAll("thead th")].map(x => x.textContent.trim()); t.dataset.rot = "1";
  t.querySelectorAll("tbody tr").forEach(tr => [...tr.children].forEach((td, i) => { if (cab[i]) td.dataset.r = cab[i]; }));
})).observe(document.body, {childList: true, subtree: true});

/* ================== Início ================== */
iniciarSidebar();
firebaseOk = iniciarFirebase();
if (firebaseOk) auth.setPersistence(firebase.auth.Auth.Persistence.SESSION).catch(e => registrarErro("sessão", e)).then(() => auth.onAuthStateChanged(aoMudarLogin));   // fechar o navegador encerra a sessão
rota();
